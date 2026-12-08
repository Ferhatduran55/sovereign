/**
 * Determinism gate: the same seed + same command sequence must produce a bit-identical world.
 *
 * Runs the full simulation pipeline (all systems, same order as SimWorker) twice in-process and
 * compares a sha256 of the serialized world. A third run with a different seed must differ — that
 * guards against a broken comparison (e.g. hashing a constant).
 *
 * Usage: npx tsx scripts/determinism.ts [years=5] [seed=123456]
 */
import { createHash } from 'node:crypto';
import { defaultNewGame } from '../src/shared/types/config';
import { createWorldState, checkVictory } from '../src/engine/sim/WorldState';
import type { SimContext, WorldState } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { Rng, hashString } from '../src/engine/util/math';
import { dailyEconomy, governorInvestments, monthlyEconomy, recalcRealms } from '../src/engine/sim/EconomySystem';
import { dailySupply, monthlySupply } from '../src/engine/sim/SupplySystem';
import { dailyGovernance, monthlyDivan, monthlyGovernance } from '../src/engine/sim/VassalGovernance';
import { checkRealmDeath, dailyDiplomacy, monthlyDiplomacy } from '../src/engine/sim/DiplomacySystem';
import { monthlyDynasty, seasonTransition, updateWeather } from '../src/engine/sim/DynastySystem';
import { tickAI } from '../src/engine/sim/AISystem';
import { dailyArmies, monthlyArmies, tickArmies } from '../src/engine/combat/ArmyManager';
import { tickCombat } from '../src/engine/combat/CombatResolver';
import { tickCouriers } from '../src/engine/sim/CourierSystem';

const years = Number(process.argv[2] ?? 5);
const seedStr = process.argv[3] ?? '123456';

/** Mirrors SimWorker.daily()/step() ordering exactly — keep in sync when systems move. */
function daily(c: SimContext): void {
  const w = c.world;
  updateWeather(c);
  seasonTransition(c);
  dailyEconomy(c);
  dailySupply(c);
  dailyGovernance(c);
  dailyDiplomacy(c);
  dailyArmies(c);
  tickAI(c);
  checkVictory(c);
  const day = Math.floor(w.tick / 10);
  if (day % 30 === 0) {
    monthlyEconomy(c);
    governorInvestments(c);
    monthlySupply(c);
    monthlyGovernance(c);
    monthlyDivan(c);
    monthlyDynasty(c);
    monthlyDiplomacy(c);
    monthlyArmies(c);
    recalcRealms(c);
    checkRealmDeath(c);
  }
}

function run(seed: string): WorldState {
  const cfg = { ...defaultNewGame(), seed, difficulty: 'normal' as const, rivals: 5, victory: 'endless' as const };
  const seedNum = hashString(cfg.seed);
  const geo = generateWorld({
    seed: seedNum,
    provinceCount: cfg.provinceCount,
    cityCount: cfg.cityCount,
    villagesPerCity: cfg.villagesPerCity,
    realmCount: cfg.rivals + 1,
    worldType: cfg.worldType,
    waterRatio: cfg.waterRatio,
    riverDensity: cfg.riverDensity,
    lakeDensity: cfg.lakeDensity,
    provinceScale: cfg.provinceScale,
    playerCulture: cfg.culture,
  });
  setActiveHeightfield(geo.hf);
  const world = createWorldState(cfg, geo, seedNum);
  world.paused = false;
  world.realms[0]!.isPlayer = false; // play out without a human so the same code paths run
  for (const r of world.realms) r.manpower = Math.round(r.manpowerMax * 0.6);
  const ctx: SimContext = { world, geo, rng: new Rng(world.rngState), pf: geo.pathfinder, riskCache: new Map() };
  recalcRealms(ctx);
  const endTick = years * 360 * 10;
  while (world.tick < endTick && !world.victory) {
    world.tick++;
    tickArmies(ctx);
    tickCombat(ctx);
    tickCouriers(ctx);
    if (world.tick % 10 === 0) daily(ctx);
  }
  world.rngState = ctx.rng.state;
  return world;
}

const hashOf = (w: WorldState): string => createHash('sha256').update(JSON.stringify(w)).digest('hex');

const t0 = Date.now();
const a = run(seedStr);
const t1 = Date.now();
const b = run(seedStr);
const t2 = Date.now();
const c = run('987654');
const t3 = Date.now();

const ha = hashOf(a);
const hb = hashOf(b);
const hc = hashOf(c);
const same = ha === hb;
const differentSeedDiffers = ha !== hc;

const ms = (x: number): string => `${x}ms`;
console.log(`seed=${seedStr} years=${years}  run1=${ha.slice(0, 16)} run2=${hb.slice(0, 16)} other=${hc.slice(0, 16)}`);
console.log(`timing: run1 ${ms(t1 - t0)}  run2 ${ms(t2 - t1)}  other ${ms(t3 - t2)}`);
console.log(`tick=${a.tick} wars=${a.diplomacy.wars.length} armies=${a.armies.length} events=${a.log.length}`);

if (!same) {
  // narrow down the first top-level divergence so the failure is actionable
  const ja = JSON.parse(JSON.stringify(a)) as Record<string, unknown>;
  const jb = JSON.parse(JSON.stringify(b)) as Record<string, unknown>;
  for (const k of Object.keys(ja)) {
    if (JSON.stringify(ja[k]) !== JSON.stringify(jb[k])) {
      console.error(`MISMATCH first differing key: "${k}"`);
      break;
    }
  }
  console.error('FAIL: same seed produced different worlds (non-deterministic behavior)');
  process.exit(1);
}
if (!differentSeedDiffers) {
  console.error('FAIL: different seeds produced identical worlds (comparison is broken)');
  process.exit(1);
}
console.log('PASS: deterministic across runs, and seed-sensitive');
