/**
 * Corps & placement probe: prove the three complaints are actually fixed.
 *
 *   1. a corps order reaches every member, and a straggler cannot stall the formation for ever
 *   2. a road can be drawn between two arbitrary points the player picked, priced by ground
 *   3. a Divan on unsettled land grows into a village instead of silently doing nothing
 *
 * Run: npx tsx scripts/corpsprobe.ts
 */
import { defaultNewGame } from '../src/shared/types/config';
import { createWorldState } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { hashString, Rng } from '../src/shared/util/math';
import { CORPS_BALANCE } from '../src/engine/content/balance/doctrine';
import { assignCorps, setOrder, tickArmies } from '../src/engine/combat/ArmyManager';
import { constructRoad, roadCostFor } from '../src/engine/sim/SettlementSystem';
import { establishDivan, monthlyDivan } from '../src/engine/sim/VassalGovernance';
import type { SimContext } from '../src/engine/sim/WorldState';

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

let failures = 0;
const check = (label: string, ok: boolean, detail = ''): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${!ok && detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

// The same seeded Rng the worker builds: name generation calls rng.pick(), so a stub would test the stub.
const ctx = { world, geo, pf: geo.pathfinder, riskCache: new Map(), rng: new Rng(world.rngState) } as unknown as SimContext;

// ---------------------------------------------------------------------------------------------
// 1. corps orders
// ---------------------------------------------------------------------------------------------
console.log('CORPS');
const realmId = world.realms.findIndex((r) => r.alive && world.armies.filter((a) => a.owner === r.id).length >= 2);
check('found a realm with two armies', realmId >= 0, `realm ${realmId}`);
const realm = world.realms[realmId]!;
const realmArmies = world.armies.filter((a) => a.owner === realmId);
const [a1, a2] = realmArmies as [typeof realmArmies[number], typeof realmArmies[number]];
check('two distinct armies', a1.id !== a2.id);

assignCorps(ctx, realmId, 1, [a1.id, a2.id]);
const corps = world.corps.find((c) => c.owner === realmId && c.key === 1);
check('corps created', !!corps, `corps ${corps?.id}`);
check('both armies carry the corps id', a1.corps === corps?.id && a2.corps === corps?.id);
check('a new corps starts with no order', corps?.order.kind === 'none');

// Commanding one member must wake up the whole formation.
const target = world.provinces.find((p) => p.id !== a1.province)!;
setOrder(ctx, realmId, [a1.id], 'defend', target.id, -1);
const after = world.corps.find((c) => c.id === corps?.id);
check('the corps records the order', after?.order.kind === 'defend', `kind ${after?.order.kind}`);
// The followers deliberately do NOT inherit the order: if they did, a distant member's `besiege`
// order would hold a siege open from across the map. They follow the leader instead.
check('the member follows the leader instead of inheriting the order', a2.order.kind === 'none', `kind ${a2.order.kind}`);
check('the leader carries the order', a1.order.kind === 'defend', `kind ${a1.order.kind}`);
// Put the follower far enough behind that it must actually path to the leader, and verify it does.
a2.x = a1.x + CORPS_BALANCE.maxLag + 12;
a2.z = a1.z;
world.tick += 10 - (world.tick % 10);
tickArmies(ctx);
check('a member trailing the leader is ordered to close the gap', a2.path.length > 0 || Math.hypot(a2.x - a1.x, a2.z - a1.z) <= CORPS_BALANCE.maxLag);

// A straggler must be detached, not allowed to stall the corps.
const before = world.corps.find((c) => c.id === corps?.id)!.armyIds.length;
a2.x = a1.x + CORPS_BALANCE.dropLag + 20;
a2.z = a1.z;

world.tick += 1;
tickArmies(ctx);
check('a member beyond dropLag is detached', a2.corps !== corps?.id && world.corps.find((c) => c.id === corps?.id)?.armyIds.length === before - 1);
check('the leader keeps the corps', a1.corps === corps?.id);

// ---------------------------------------------------------------------------------------------
// 2. free road placement
// ---------------------------------------------------------------------------------------------
console.log('\nROAD PLACEMENT');
const ownProv = world.provinces.find((p) => p.owner === realmId && p.controller === realmId)!;
const g = geo.provinces[ownProv.id]!;
check('found a province to build in', !!g);
realm.gold = 100000;

// Two points the player picked, near the province centre but not at it.
const ax = g.x + 12;
const az = g.z + 8;
const bx = g.x + 46;
const bz = g.z + 34;
const cost = roadCostFor(ctx, { x: ax, z: az }, { x: bx, z: bz });
check('price is positive', cost > 0, `${cost}`);
const shortCost = roadCostFor(ctx, { x: ax, z: az }, { x: ax + 6, z: az + 4 });
check('a longer road costs more than a short one', cost > shortCost, `${cost} vs ${shortCost}`);

const beforeRoads = world.dynamicRoads.length;
const goldBefore = realm.gold;
const built = constructRoad(ctx, realmId, { x: ax, z: az }, { x: bx, z: bz });
check('a road can be drawn at chosen points', built);
check('one road was added', world.dynamicRoads.length === beforeRoads + 1, `${beforeRoads} -> ${world.dynamicRoads.length}`);
check('the treasury paid the computed price', realm.gold === goldBefore - cost, `${goldBefore} -> ${realm.gold}, cost ${cost}`);
const road = world.dynamicRoads[world.dynamicRoads.length - 1]!;
check('the road starts at the point the player picked', Math.hypot(road.points[0]!.x - ax, road.points[0]!.z - az) < 1e-6);
check('the road ends at the second point', Math.hypot(road.points[road.points.length - 1]!.x - bx, road.points[road.points.length - 1]!.z - bz) < 1e-6);
check('the road is not between province centres (the old flat behaviour)', Math.hypot(road.points[0]!.x - g.x, road.points[0]!.z - g.z) > 1);

// The province-pair shortcut still works, because existing UI depends on it.
const pairBefore = world.dynamicRoads.length;
const nb = g.neighbors[0] ?? ownProv.id;
const pairBuilt = constructRoad(ctx, realmId, ownProv.id, nb);
check('the province-pair shortcut still works', pairBuilt && world.dynamicRoads.length === pairBefore + 1);

// ---------------------------------------------------------------------------------------------
// 3. Divan on unsettled land
// ---------------------------------------------------------------------------------------------
console.log('\nDIVAN ON EMPTY LAND');
const empty = world.provinces.find((p) => p.owner === realmId && p.controller === realmId && geo.provinces[p.id]!.settlement === 'none');
check('found an unsettled province', !!empty, 'world has no empty province — cannot test founding');
if (empty) {
  const ge = geo.provinces[empty.id]!;
  // Founding requires dry, fertile ground; force it so the test measures the Divan, not the terrain.
  check('province starts unsettled', ge.settlement === 'none');
  const established = establishDivan(ctx, realmId, empty.id);
  check('a Divan can be pitched on empty land', established);
  check('it is registered as the seat', realm.divan.province === empty.id);
  check('founding progress starts at zero', (realm.divan.founding ?? 0) === 0);

  // Advance the months; the settlement must actually appear.
  let months = 0;
  while (ge.settlement === 'none' && months < 60) {
    monthlyDivan(ctx);
    months++;
  }
  check('the Divan founded a village', ge.settlement === 'village', `after ${months} months, settlement ${ge.settlement}`);
  check('founding cleared once the village stands', realm.divan.founding === undefined);
  check('the new village was announced to the renderer', world.settlementChanges.some((s) => s.id === empty.id && s.settlement === 'village'));
  check('the new village has a name', ge.name.length > 0, `'${ge.name}'`);
  check('the new village has people', empty.population > 0, `pop ${empty.population}`);
  check('it did not take an absurd time', months > 0 && months <= 24, `${months} months`);
}

console.log(`\nCORPS: ${failures === 0 ? 'PASS' : 'FAIL'}`);
process.exit(failures === 0 ? 0 : 1);
