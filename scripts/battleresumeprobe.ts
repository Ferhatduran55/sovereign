/**
 * Targeted mid-battle save/resume probe for the opening-organization baseline.
 *
 * Creates a real battle through `tickCombat`, snapshots it before the decisive round, then resolves the
 * same serialized save in-process and in a fresh Node process. A deliberately low opening baseline
 * makes loss of the persisted field observable: it must produce a shattered overrun, not a rout.
 *
 * Usage: `npx tsx scripts/battleresumeprobe.ts`
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultNewGame } from '../src/shared/types/config';
import { migrateSave, CURRENT_SAVE_VERSION } from '../src/shared/save/migrate';
import type { SaveGame } from '../src/shared/types/protocol';
import { advanceTick } from '../src/engine/sim/advance';
import { createWorldState } from '../src/engine/sim/WorldState';
import type { SimContext, WorldState } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { tickCombat } from '../src/engine/combat/CombatResolver';
import { Rng, hashString } from '../src/shared/util/math';
import type { Army } from '../src/shared/types/entities';

interface ResumeResult {
  hash: string;
  verdict: string;
  targetArmyPresent: boolean;
  activeBattles: number;
  trackedBaselines: number;
}

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = resolve(dirname(scriptPath), '..');
const hashWorld = (world: WorldState): string => createHash('sha256').update(JSON.stringify(world)).digest('hex').slice(0, 16);

function geometryFor(config: ReturnType<typeof defaultNewGame>): ReturnType<typeof generateWorld> {
  const seed = hashString(config.seed);
  const geo = generateWorld({
    seed,
    provinceCount: config.provinceCount,
    cityCount: config.cityCount,
    villagesPerCity: config.villagesPerCity,
    realmCount: config.rivals + 1,
    worldType: config.worldType,
    waterRatio: config.waterRatio,
    riverDensity: config.riverDensity,
    lakeDensity: config.lakeDensity,
    provinceScale: config.provinceScale,
    playerCulture: config.culture,
  });
  setActiveHeightfield(geo.hf);
  return geo;
}

function resumeAndResolve(input: SaveGame, targetArmyId: number): ResumeResult {
  const targetName = input.world.armies.find((army) => army.id === targetArmyId)?.commander.name;
  if (!targetName) throw new Error(`target army ${targetArmyId} is missing from the save`);
  const save = migrateSave(input).save;
  const geo = geometryFor(save.config);
  const world = save.world;
  const ctx: SimContext = { world, geo, rng: new Rng(world.rngState), pf: geo.pathfinder, riskCache: new Map() };
  advanceTick(ctx);
  world.rngState = ctx.rng.state;

  let verdict = 'none';
  for (const event of world.log) {
    if (event.kind === 'overrun' && event.params.army === targetName) verdict = String(event.params.reason ?? 'overrun');
    else if (event.kind === 'rout' && event.params.army === targetName) verdict = 'rout';
  }
  return {
    hash: hashWorld(world),
    verdict,
    targetArmyPresent: world.armies.some((army) => army.id === targetArmyId),
    activeBattles: world.battles.length,
    trackedBaselines: Object.keys(world.battleStartOrg).length,
  };
}

function setProbeForce(army: Army, slotId: number, x: number, z: number, province: number): void {
  army.x = x;
  army.z = z;
  army.lastProvince = province;
  army.organization = 0.8;
  army.morale = 0.8;
  army.supplies = 1;
  army.stance = 'idle';
  army.path = [];
  army.attachedTo = -1;
  army.summonTo = -1;
  army.battle = -1;
  army.siege = -1;
  army.isHero = false;
  army.order = { ...army.order, kind: 'none' };
  army.slots = [{ id: slotId, type: 'infantry', count: 100, maxCount: 100, line: 'center', xp: 0 }];
}

function makeMidBattleSave(): {
  save: SaveGame;
  attackerId: number;
  defenderId: number;
  joinerId: number;
  openingAttackerOrg: number;
  openingDefenderOrg: number;
  openingJoinerOrg: number;
} {
  const config = { ...defaultNewGame(), seed: 'battle-resume-123456', victory: 'endless' as const };
  const seed = hashString(config.seed);
  const geo = geometryFor(config);
  const world = createWorldState(config, geo, seed);
  const attacker = world.armies.find((army) => army.owner === 0 && !army.isHero);
  const defender = world.armies.find((army) => army.owner === 1 && !army.isHero);
  const reserves = world.armies.filter((army) => army.owner === 1 && army.id !== defender?.id);
  const reinforcementLead = reserves[0];
  const reinforcement = reserves[1];
  if (!attacker || !defender || !reinforcementLead || !reinforcement) {
    throw new Error('probe world needs an attacker and a three-army force for realms 0 and 1');
  }

  const provinceId = world.realms[1]!.capital;
  const province = geo.provinces[provinceId]!;
  setProbeForce(attacker, attacker.id, province.x, province.z, provinceId);
  setProbeForce(defender, defender.id, province.x, province.z, provinceId);
  setProbeForce(reinforcementLead, reinforcementLead.id, province.x, province.z, provinceId);
  setProbeForce(reinforcement, reinforcement.id, province.x, province.z, provinceId);
  reinforcement.organization = 0.1;
  reinforcement.attachedTo = reinforcementLead.id;
  world.armies = [attacker, defender, reinforcementLead, reinforcement];
  world.battles = [];
  world.battleStartOrg = {};
  world.tick = 1;
  world.realms[0]!.isPlayer = true;
  world.realms[1]!.isPlayer = true;
  world.diplomacy.wars = [{
    id: world.diplomacy.nextId++,
    attackers: [0],
    defenders: [1],
    started: world.tick,
    warscore: 0,
    battleScore: 0,
    leaderA: 0,
    leaderD: 1,
  }];

  const ctx: SimContext = { world, geo, rng: new Rng(world.rngState), pf: geo.pathfinder, riskCache: new Map() };
  tickCombat(ctx); // initial engagement records the first two opening organizations
  if (world.battles.length !== 1 || attacker.battle < 0 || defender.battle < 0) {
    throw new Error('probe armies did not form exactly one initial battle');
  }
  tickCombat(ctx); // a fresh field force joins; its attached low-org army must also be recorded
  const battle = world.battles[0]!;
  if (!battle.defender.armyIds.includes(reinforcementLead.id) || !battle.defender.armyIds.includes(reinforcement.id)) {
    throw new Error('probe reinforcement group did not join the battle');
  }
  const openingAttackerOrg = world.battleStartOrg[attacker.id];
  const openingDefenderOrg = world.battleStartOrg[defender.id];
  const openingJoinerOrg = world.battleStartOrg[reinforcement.id];
  if (!Number.isFinite(openingAttackerOrg) || !Number.isFinite(openingDefenderOrg) || openingJoinerOrg !== 0.1) {
    throw new Error('battle entry did not persist opening organization for every participant');
  }

  // Stop AI council/report side effects in this isolated combat fixture.
  world.realms[0]!.isPlayer = false;
  world.realms[1]!.isPlayer = false;
  world.tick = 4; // advanceTick() below reaches the combat resolution tick at 5
  battle.round = 59;
  battle.attacker.sectors = [0.5, 0.8, 0.5];
  battle.defender.sectors = [0.5, 0.05, 0.5];
  battle.attacker.strength = battle.attacker.startStrength = 100;
  battle.defender.strength = battle.defender.startStrength = 300;

  const save: SaveGame = {
    version: CURRENT_SAVE_VERSION,
    name: 'Mid-battle resume probe',
    savedAt: 0,
    checksum: geo.checksum,
    config,
    world,
    client: null,
  };
  return { save, attackerId: attacker.id, defenderId: defender.id, joinerId: reinforcement.id, openingAttackerOrg, openingDefenderOrg, openingJoinerOrg };
}

function check(label: string, ok: boolean): number {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  return ok ? 0 : 1;
}

const mode = process.argv[2];
if (mode === '--resume') {
  const save = JSON.parse(readFileSync(process.argv[3]!, 'utf8')) as SaveGame;
  const targetArmyId = Number(process.argv[4]);
  console.log(`BATTLE_RESUME_RESULT=${JSON.stringify(resumeAndResolve(save, targetArmyId))}`);
} else {
  let failures = 0;
  const fixture = makeMidBattleSave();
  const serialized = JSON.stringify(fixture.save);
  const control = resumeAndResolve(JSON.parse(serialized) as SaveGame, fixture.joinerId);

  const tempDir = mkdtempSync(join(tmpdir(), 'sovereign-battle-resume-'));
  try {
    const savePath = join(tempDir, 'mid-battle-save.json');
    writeFileSync(savePath, serialized);
    const child = spawnSync(process.execPath, ['--import', 'tsx', scriptPath, '--resume', savePath, String(fixture.joinerId)], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    });
    if (child.error) throw child.error;
    if (child.status !== 0) throw new Error(`fresh-process resume failed:\n${child.stderr || child.stdout}`);
    const resultLine = child.stdout.split(/\r?\n/).find((line) => line.startsWith('BATTLE_RESUME_RESULT='));
    if (!resultLine) throw new Error(`fresh-process result missing:\n${child.stdout}`);
    const resumed = JSON.parse(resultLine.slice('BATTLE_RESUME_RESULT='.length)) as ResumeResult;

    failures += check('engagement and reinforcement join persist each opening-org baseline',
      fixture.save.world.battleStartOrg[fixture.attackerId] === fixture.openingAttackerOrg &&
      fixture.openingAttackerOrg > 0 && fixture.save.world.battleStartOrg[fixture.defenderId] === fixture.openingDefenderOrg &&
      fixture.openingDefenderOrg > 0 && fixture.save.world.battleStartOrg[fixture.joinerId] === fixture.openingJoinerOrg &&
      fixture.openingJoinerOrg === 0.1);
    failures += check('save snapshot is mid-battle with the reinforcement attached',
      fixture.save.world.battles.length === 1 && fixture.save.world.battles[0]!.round === 59 &&
      fixture.save.world.battles[0]!.defender.armyIds.includes(fixture.joinerId));
    failures += check('fresh process resolves the low-baseline defeat as shattered', resumed.verdict === 'shattered' && !resumed.targetArmyPresent);
    failures += check('fresh-process continuation matches uninterrupted continuation', resumed.hash === control.hash);
    failures += check('battle completion clears persisted opening-organization entries', resumed.activeBattles === 0 && resumed.trackedBaselines === 0);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
  console.log(failures === 0 ? 'PASS: mid-battle save/resume verified' : `FAIL: ${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}
