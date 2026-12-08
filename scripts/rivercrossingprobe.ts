/**
 * River crossing + march liveness (engine/map + engine/combat). Gates `verify`.
 *
 * The user-reported bug: "while trying to cross a river the army keeps cancelling the order — I click
 * the far bank and the army stops dead the moment it reaches the water". Two independent causes were
 * found, and both are pinned here as user-visible consequences:
 *
 *   1. Rivers were not a barrier at all. `costs()` priced a deep, unbridged river at 22, so an
 *      optimal path ran *through* the river — the army crawled in at ~1 unit/day and the march looked
 *      cancelled at the water's edge. Water is now a barrier and crossings are places (ford or
 *      bridge). If any optimal route ever crosses a deep river where there is no crossing, an army
 *      can wade into a river it cannot leave and strand there.
 *   2. `startSieges()` grabbed any army within `SIEGE_BALANCE.siegeProximity` of a hostile seat and
 *      did `a.path = []`, silently discarding the player's march. Because castles sit ~30 units
 *      apart, a march toward the far bank was hijacked as it passed a hostile castle — which looks
 *      exactly like "the army stops at the river". A marching army is now never conscripted into a
 *      siege it did not order.
 *
 * Also pinned: every province seat must be reachable. A barrier river can cut a landmass in two, so
 * the pathfinder repairs the graph with the fewest possible fords (and, for a real island, a ferry);
 * a province no army can march to is a province the player can see but never take.
 *
 * Run: npx tsx scripts/rivercrossingprobe.ts [seed]
 */
import { defaultNewGame } from '../src/shared/types/config';
import { createWorldState } from '../src/engine/sim/WorldState';
import type { SimContext } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { recalcRealms } from '../src/engine/sim/EconomySystem';
import { Rng, hashString } from '../src/shared/util/math';
import { orderMove } from '../src/engine/combat/ArmyManager';
import { advanceTick } from '../src/engine/sim/advance';
import { BLOCK } from '../src/engine/map/Pathfinder';
import { SIEGE_BALANCE } from '../src/engine/content/balance/siege';

const seedText = process.argv[2] ?? '123456';
const cfg = { ...defaultNewGame(), seed: seedText, victory: 'endless' as const };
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
const pf = geo.pathfinder;
const pfRaw = pf as unknown as { costs: (s: string, b: boolean) => Float32Array; components: (k: string, c: Float32Array) => Int32Array };

let fail = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) fail++;
};

// ---- 1. deep water is a barrier, and the barrier has doors --------------------------------
const costs = pfRaw.costs('summer', false);
let deep = 0;
let deepOpen = 0;
for (let k = 0; k < pf.n * pf.n; k++) {
  if (pf.river[k] !== 2 || pf.bridge[k]) continue;
  deep++;
  if (costs[k]! < BLOCK) deepOpen++;
}
check(`a deep unbridged river blocks the summer army graph (${deep} nodes)`, deep > 0 && deepOpen / deep < 0.08);

let fords = 0;
let bridges = 0;
let ferries = 0;
for (let k = 0; k < pf.crossing.length; k++) {
  const c = pf.crossing[k]!;
  if (c === 1) fords++;
  else if (c === 2) bridges++;
  else if (c === 3) ferries++;
}
check(`crossings exist and are places, not everywhere (${fords} ford nodes, ${bridges} bridge nodes)`, fords + bridges > 0);

// ---- 2. no optimal route crosses a river where no crossing exists -------------------------
let pairs = 0;
let wading = 0;
const P = geo.provinces.length;
for (let i = 0; i < P; i += 5) {
  for (let j = i + 1; j < P; j += 7) {
    const a = geo.provinces[i]!;
    const b = geo.provinces[j]!;
    if (!pf.isWalkable(a.x, a.z) || !pf.isWalkable(b.x, b.z)) continue;
    pairs++;
    const path = pf.findPath({ x: a.x, z: a.z }, { x: b.x, z: b.z }, {});
    if (path && path.some((p) => pf.isRiverAt(p.x, p.z) && pf.crossingAt(p.x, p.z) === 0)) wading++;
  }
}
check(`of ${pairs} sampled routes, none wades through a river with no crossing (${wading})`, pairs > 0 && wading === 0);

// ---- 3. every province seat is reachable --------------------------------------------------
const seats: number[] = [];
for (const p of geo.provinces) {
  const pt = pf.nearestWalkablePoint(p.x, p.z);
  if (!pt) continue;
  seats.push(pf.idxOf(pt.x, pt.z));
}
const comp = pfRaw.components('summer|0', costs);
const comps = new Set(seats.map((k) => comp[k]!));
check(`all ${seats.length} province seats are in one walkable component (found ${comps.size})`, seats.length > 0 && comps.size === 1);

// ---- 4. a march is not hijacked by a siege it did not order -------------------------------
const world = createWorldState(cfg, geo, seed);
world.paused = false;
world.realms[0]!.isPlayer = true;
const ctx: SimContext = { world, geo, rng: new Rng(world.rngState), pf, riskCache: new Map() };
recalcRealms(ctx);
for (let i = 0; i < 200; i++) advanceTick(ctx);

let siegeHijack = 0;
let marchOrders = 0;
const rng = new Rng(4242);
for (let i = 0; i < 40; i++) {
  const army = world.armies.find((a) => a.owner === 0 && a.battle < 0);
  if (!army) break;
  const target = geo.provinces[Math.floor(rng.next() * geo.provinces.length)]!;
  army.x = 60 + rng.next() * 1480;
  army.z = 60 + rng.next() * 1480;
  if (!pf.isWalkable(army.x, army.z)) continue;
  army.path = [];
  army.battle = -1;
  army.siege = -1;
  army.attachedTo = -1;
  army.stance = 'idle';
  army.summonTo = -1;
  army.order = { ...army.order, kind: 'none' };
  orderMove(ctx, 0, [army.id], target.x, target.z, false, 'fastest');
  if (army.path.length === 0) continue;
  marchOrders++;
  // march until the route is spent, the army fights, or the order is thrown away
  for (let t = 0; t < 400 && army.path.length > 0; t++) {
    advanceTick(ctx);
    if (army.stance === 'battle' || army.stance === 'rout') break;
    if (army.stance === 'siege') break;
  }
  // a siege may legitimately start once the army is standing on the target province; anything else
  // is the hijack this probe exists for
  const atTarget = Math.hypot(army.x - target.x, army.z - target.z) < SIEGE_BALANCE.siegeProximity;
  if (army.stance === 'siege' && !atTarget) siegeHijack++;
}
check(`no march was converted into a siege it did not order (${siegeHijack} of ${marchOrders})`, marchOrders > 0 && siegeHijack === 0);

// ---- 5. rivers are crossable, not impassable ----------------------------------------------
// A click on the far bank must produce a route that ends on the *other side* of the water. "Other
// side" is measured against the river's own flow direction: the perpendicular offset of the route's
// end point from the start must flip sign. Before the fix this is where the army "stopped at the
// river": the order was accepted and then thrown away at the bank.
const sideOf = (river: { points: { x: number; z: number }[] }, idx: number, x: number, z: number): number => {
  const a = river.points[Math.max(0, idx - 1)]!;
  const b = river.points[Math.min(river.points.length - 1, idx + 1)]!;
  let tx = b.x - a.x;
  let tz = b.z - a.z;
  const l = Math.hypot(tx, tz) || 1;
  tx /= l;
  tz /= l;
  const p = river.points[idx]!;
  return (x - p.x) * -tz + (z - p.z) * tx;
};
let riverOrders = 0;
let noRoute = 0;
let crossed = 0;
let sameBank = 0;
for (const r of geo.rivers) {
  for (let i = 5; i < r.points.length - 5; i += 11) {
    const p = r.points[i]!;
    const army = world.armies.find((a) => a.owner === 0 && a.battle < 0);
    if (!army) break;
    const from = { x: p.x + 34, z: p.z + 21 };
    if (!pf.isWalkable(from.x, from.z)) continue;
    army.x = from.x;
    army.z = from.z;
    army.path = [];
    army.battle = -1;
    army.siege = -1;
    army.attachedTo = -1;
    army.stance = 'idle';
    army.summonTo = -1;
    army.order = { ...army.order, kind: 'none' };
    // the click lands past the water: roughly 30 units beyond the bank on the far side
    const sgn = sideOf(r, i, from.x, from.z) > 0 ? -1 : 1;
    const a = r.points[Math.max(0, i - 1)]!;
    const b = r.points[Math.min(r.points.length - 1, i + 1)]!;
    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    const click = { x: p.x + -tz * 30 * sgn, z: p.z + tx * 30 * sgn };
    if (!pf.isWalkable(click.x, click.z)) continue;
    riverOrders++;
    orderMove(ctx, 0, [army.id], click.x, click.z, false, 'fastest');
    if (army.path.length === 0) {
      noRoute++;
      continue;
    }
    const end = army.path[army.path.length - 1]!;
    if (Math.sign(sideOf(r, i, end.x, end.z)) === Math.sign(sideOf(r, i, from.x, from.z))) sameBank++;
    else crossed++;
  }
}
check(`river-side orders produce a route (${riverOrders - noRoute}/${riverOrders})`, riverOrders > 0 && noRoute === 0);
check(`those routes end on the opposite bank (${crossed}/${riverOrders}, ${sameBank} stayed on the near bank)`, riverOrders > 0 && sameBank === 0);

console.log(fail === 0 ? `PASS: river crossings verified (${fords} fords, ${bridges} bridge nodes, ${ferries} ferry nodes)` : `FAIL: ${fail} check(s) failed`);
process.exit(fail === 0 ? 0 : 1);
