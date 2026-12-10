/**
 * Save-migration probe: proves an old save is upgraded instead of rejected.
 *
 * Builds a current world, strips fields a v3 save could not have had, then runs the same migration
 * the worker uses on load and asserts the transform is complete and
 * idempotent. Exits non-zero on failure so it can gate a phase.
 */
import { defaultNewGame } from '../src/shared/types/config';
import { WORLD_VERSION, createWorldState } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { hashString } from '../src/shared/util/math';
import { CURRENT_SAVE_VERSION, MIN_SUPPORTED_VERSION, migrateSave } from '../src/shared/save/migrate';
import type { SaveGame } from '../src/shared/types/protocol';

const cfg = { ...defaultNewGame(), seed: '123456' };
const seed = hashString(cfg.seed);
const geo = generateWorld({
  seed,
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
const world = createWorldState(cfg, geo, seed);

const v3 = {
  version: 3,
  name: 'legacy',
  savedAt: 0,
  checksum: geo.checksum,
  config: cfg,
  world: { ...world, version: 3 } as typeof world,
  client: null,
} as SaveGame;
delete (v3.world as unknown as Record<string, unknown>).councils;

let failures = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

check('engine and shared save versions are aligned', WORLD_VERSION === CURRENT_SAVE_VERSION);
check('new worlds use the current save version', world.version === CURRENT_SAVE_VERSION);
check('new worlds start with no active battle baselines', Object.keys(world.battleStartOrg).length === 0);

const expectedVersions = Array.from(
  { length: CURRENT_SAVE_VERSION - MIN_SUPPORTED_VERSION },
  (_, index) => MIN_SUPPORTED_VERSION + index + 1,
);
const r1 = migrateSave(structuredClone(v3));
check(
  `v3 -> v${CURRENT_SAVE_VERSION} applied (${r1.applied.join(' -> ')})`,
  r1.save.version === CURRENT_SAVE_VERSION && r1.applied.join(',') === expectedVersions.join(','),
);
check('war-council registry created', typeof r1.save.world.councils === 'object' && r1.save.world.councils !== null);
check('world version advanced', r1.save.world.version === CURRENT_SAVE_VERSION);
// v4 -> v5: post-war recovery needs a war stamp; an old save must not get a free recovery window
const realmsAfter = (r1.save.world.realms ?? []) as { lastWarTick?: number }[];
check('v5 backfills lastWarTick on every realm', realmsAfter.length > 0 && realmsAfter.every((r) => r.lastWarTick === -1));

// v7 -> v8: tax stopped being instant, so an old province needs a held-tax pool to hold it
const v8Provs = (r1.save.world.provinces ?? []) as { heldTax?: number; id: number }[];
check('v8 backfills heldTax on every province', v8Provs.length > 0 && v8Provs.every((p) => p.heldTax === 0));
const v8Realms = (r1.save.world.realms ?? []) as { taxCaravanTimer?: number }[];
check('v8 gives every realm a caravan timer', v8Realms.every((r) => r.taxCaravanTimer === 0));

// v8 -> v9: the true opening org is unavailable in legacy saves, so active battles use their current
// organization as the explicit best-effort baseline. Non-battling armies get no entry.
const v8Battle = structuredClone(r1.save) as SaveGame & { world: Record<string, unknown> };
v8Battle.version = 8;
v8Battle.world.version = 8;
delete v8Battle.world.battleStartOrg;
const v8BattleWorld = v8Battle.world as unknown as typeof world;
const activeArmy = v8BattleWorld.armies[0]!;
activeArmy.battle = 901;
activeArmy.organization = 0.12;
const idleArmy = v8BattleWorld.armies.find((a) => a.id !== activeArmy.id)!;
idleArmy.battle = -1;
const v9Battle = migrateSave(v8Battle as SaveGame);
const migratedBaselines = (v9Battle.save.world as unknown as { battleStartOrg: Record<number, number> }).battleStartOrg;
check('v8 -> v12 runs battle-baseline, vision and campaign migrations', v9Battle.applied.join(',') === '9,10,11,12' && typeof migratedBaselines === 'object');
check('legacy battle state backfills active army org from its current value', migratedBaselines[activeArmy.id] === 0.12);
check('migration does not add battle-baseline entries for idle armies', !(String(idleArmy.id) in migratedBaselines));
const preseededBattle = structuredClone(v8Battle) as SaveGame & { world: Record<string, unknown> };
preseededBattle.version = 9;
preseededBattle.world.version = 9;
preseededBattle.world.battleStartOrg = { [activeArmy.id]: 0.07 };
const preservedBaseline = migrateSave(preseededBattle as SaveGame).save.world as unknown as { battleStartOrg: Record<number, number> };
check('v9 -> v12 preserves a valid battle-opening baseline', preservedBaseline.battleStartOrg[activeArmy.id] === 0.07);

// v9 -> v10: old saves know their live home territory, but must not infer foreign fog memory.
const legacyFog = structuredClone(r1.save) as SaveGame & { world: Record<string, unknown> };
legacyFog.version = 9;
legacyFog.world.version = 9;
delete legacyFog.world.vision;
const legacyFogWorld = legacyFog.world as unknown as typeof world;
const ownFogProvince = legacyFogWorld.provinces.find((province) => province.owner === 0 && province.controller === 0)!;
const enemyFogProvince = legacyFogWorld.provinces.find((province) => province.owner !== 0)!;
const migratedFog = migrateSave(legacyFog as SaveGame);
const fogForHost = (migratedFog.save.world as unknown as typeof world).vision[0]!;
check('v9 -> v12 creates a vision record for every realm', migratedFog.applied.includes(10) && migratedFog.applied.at(-1) === CURRENT_SAVE_VERSION && migratedFog.save.world.vision.length === world.realms.length);
check('v10 backfills only fully controlled home provinces as explored',
  fogForHost.explored[ownFogProvince.id] === true && fogForHost.lastKnownOwner[ownFogProvince.id] === 0 &&
  fogForHost.explored[enemyFogProvince.id] === false && fogForHost.lastKnownOwner[enemyFogProvince.id] === -2);

// v10 -> v11: ordinary saves acquire multiplayer defaults without a live roster.
const v10Defaults = structuredClone(r1.save) as SaveGame & { world: Record<string, unknown>; config: Record<string, unknown> };
v10Defaults.version = 10;
v10Defaults.world.version = 10;
delete v10Defaults.world.multiplayer;
delete v10Defaults.config.multiplayerVictory;
const migratedDefaults = migrateSave(v10Defaults as SaveGame);
check('v10 -> v11 supplies multiplayer defaults and v12 keeps an empty host roster',
  migratedDefaults.applied.join(',') === '11,12' && migratedDefaults.save.world.multiplayer === null &&
  migratedDefaults.save.config.multiplayerVictory.targetPreset === 'standard' &&
  migratedDefaults.save.config.multiplayerVictory.preparationYears === 10 &&
  migratedDefaults.save.config.multiplayerVictory.targetScore === 80 &&
  migratedDefaults.save.config.multiplayerVictory.allianceCooldownYears === 1);

// v11 -> v12: persisted transport status is reset, while valid host-private credentials survive.
const v11CampaignSave = structuredClone(r1.save) as SaveGame & { world: Record<string, unknown> };
v11CampaignSave.version = 11;
v11CampaignSave.world.version = 11;
const validV11Seat = {
  peerId: 'guest-user-000001',
  realmId: 1,
  resumeToken: 'resume-secret-000001',
  connected: true,
  ready: true,
  aiControlled: true,
  reclaimPending: true,
  disconnectedAtMs: 42,
};
v11CampaignSave.world.multiplayer = {
  sessionId: '12345678-1234-1234-1234-123456789abc',
  roster: [validV11Seat, { ...validV11Seat, peerId: 'short' }, { ...validV11Seat, resumeToken: 'bad' }],
  rosterLocked: true,
  matchStarted: true,
  startedTick: 123,
  preparationYears: 10,
  targetScore: 80,
  allianceCooldownYears: 1,
  objectiveProvinces: [],
  scoredThroughTick: 123,
  scores: new Array<number>(8).fill(0),
  battleScores: new Array<number>(8).fill(0),
  allianceCooldownUntil: new Array<number>(8).fill(0),
};
const migratedCampaign = migrateSave(v11CampaignSave as SaveGame);
const campaignRoster = (migratedCampaign.save.world.multiplayer as unknown as { roster: typeof validV11Seat[] }).roster;
check('v11 -> v12 preserves valid resume credentials and resets connection/readiness state',
  migratedCampaign.applied.join(',') === '12' && campaignRoster.length === 1 &&
  campaignRoster[0]?.peerId === validV11Seat.peerId && campaignRoster[0]?.resumeToken === validV11Seat.resumeToken &&
  campaignRoster[0]?.connected === false && campaignRoster[0]?.ready === false &&
  campaignRoster[0]?.aiControlled === true && campaignRoster[0]?.reclaimPending === false &&
  campaignRoster[0]?.disconnectedAtMs === null && migratedCampaign.save.world.multiplayer?.rosterLocked === true);

// a save that somehow already carries a pool must not be reset: it is the player's money
const withTax = structuredClone(r1.save) as SaveGame & { world: Record<string, unknown> };
(withTax.world.provinces as { heldTax: number }[])[0]!.heldTax = 42;
withTax.version = 7;
withTax.world.version = 7;
const rKeep = migrateSave(withTax);
check('v8 preserves tax a province already holds', ((rKeep.save.world.provinces as { heldTax: number }[])[0]!.heldTax) === 42);

// v5 -> v6: sieges that no army can hold any more must not survive into v6 (that freeze is the bug)
const stale = structuredClone(r1.save) as SaveGame & { world: Record<string, unknown> };
const staleWorld = stale.world as unknown as typeof world;
const prov0 = staleWorld.provinces[0]!;
staleWorld.sieges = [
  { id: 9001, province: prov0.id, attacker: prov0.controller, armyIds: [], progress: 40, wallHP: 100, startTick: 0, mode: 'starve', breached: false, graceUntil: -1 },
  { id: 9002, province: staleWorld.provinces[1]!.id, attacker: -1, armyIds: [], progress: 10, wallHP: 100, startTick: 0, mode: 'starve', breached: false, graceUntil: -1 },
];
prov0.siegeId = 9001;
staleWorld.provinces[1]!.siegeId = 9002;
const v6 = migrateSave({ ...stale, version: 5 } as SaveGame);
const siegesLeft = (v6.save.world as unknown as typeof world).sieges;
check('v6 drops a siege whose walls already belong to the besieger', !siegesLeft.some((s) => s.id === 9001));
check('v6 clears the province pointer of the dropped siege', (v6.save.world as unknown as typeof world).provinces[0]!.siegeId < 0);
check('v6 keeps a legitimate siege', siegesLeft.some((s) => s.id === 9002));

// v6 -> v7: water became a barrier, so a route stored under the old rules may cross a river where no
// ford exists. Every stored route is dropped and the army re-plans from where it stands.
const oldRoute = structuredClone(r1.save) as SaveGame & { world: Record<string, unknown> };
const oldWorld = oldRoute.world as unknown as typeof world;
for (const a of oldWorld.armies) {
  a.path = [{ x: 100, z: 100 }, { x: 140, z: 140 }];
  a.stance = 'march';
}
const v7 = migrateSave({ ...oldRoute, version: 6 } as SaveGame);
const armiesAfter = (v7.save.world as unknown as typeof world).armies;
check('v7 drops routes planned under the old water rules', armiesAfter.every((a) => a.path.length === 0));
check('v7 leaves no army stuck in a march with no route', armiesAfter.every((a) => a.stance !== 'march'));

const r2 = migrateSave(structuredClone(r1.save));
check('migration is idempotent (no steps re-applied)', r2.applied.length === 0 && r2.save.version === CURRENT_SAVE_VERSION);

const current = { ...structuredClone(v3), version: CURRENT_SAVE_VERSION } as SaveGame;
current.world.version = CURRENT_SAVE_VERSION;
check('current save is passed through untouched', migrateSave(current).applied.length === 0);

let rejectedFuture = false;
try {
  migrateSave({ ...structuredClone(v3), version: CURRENT_SAVE_VERSION + 1 });
} catch {
  rejectedFuture = true;
}
check('a save from a newer build is rejected', rejectedFuture);

let rejectedAncient = false;
try {
  migrateSave({ ...structuredClone(v3), version: MIN_SUPPORTED_VERSION - 1 });
} catch {
  rejectedAncient = true;
}
check(`a save older than v${MIN_SUPPORTED_VERSION} is rejected`, rejectedAncient);

console.log(failures === 0 ? 'PASS: save migrations verified' : `FAIL: ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
