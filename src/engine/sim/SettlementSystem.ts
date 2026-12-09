/** Dynamic settlement operations: village migration and player-built roads & bridges. */
import type { BridgeSite, RoadPath, Vec2 } from '../../shared/types/world';
import { WORLD_SIZE } from '../../shared/types/world';
import { clamp, lerp } from '../../shared/util/math';
import { generateName } from '../../shared/util/names';
import { emit } from './WorldState';
import type { SimContext } from './WorldState';
import { ECONOMY_BALANCE } from '../content/balance/economy';
import { provinceAt } from '../map/WorldGenerator';

// The prices live in the balance file, not here: the UI captions quote them, and a price with two
// homes is a price that will disagree with itself.
const MIGRATE_COST = ECONOMY_BALANCE.migrateCost;
const BRIDGE_COST = ECONOMY_BALANCE.bridgeCost;

function flowAngleAt(ctx: SimContext, x: number, z: number): number | null {
  const d = ctx.geo.hf.data;
  const n = d.n;
  const cell = d.size / (n - 1);
  const i = clamp(Math.round(x / cell), 0, n - 1);
  const j = clamp(Math.round(z / cell), 0, n - 1);
  const k = j * n + i;
  const fx = d.flowX[k]!;
  const fz = d.flowZ[k]!;
  if (Math.hypot(fx, fz) < 0.02) return null;
  return Math.atan2(fz, fx) + Math.PI / 2;
}

/** Terrain surcharges: a road costs what the ground costs, not a flat fee per province pair. */
const ROAD_TERRAIN_MUL: Record<string, number> = {
  plains: 1,
  farmland: 1,
  steppe: 1.1,
  desert: 1.5,
  forest: 1.35,
  hills: 1.6,
  marsh: 1.9,
  mountain: 2.6,
};

/**
 * Price a road drawn between two arbitrary points.
 *
 * Length is the real ground the road covers, and each sample is priced by the terrain under it, so
 * a short mountain road can cost more than a long one across the plain. The old flat price is the
 * baseline, so a road of its old length stays affordable.
 */
export function roadCostFor(ctx: SimContext, a: Vec2, b: Vec2): number {
  const straight = Math.hypot(b.x - a.x, b.z - a.z);
  const samples = Math.max(2, Math.ceil(straight / 16));
  let mul = 0;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    mul += ROAD_TERRAIN_MUL[ctx.geo.hf.biomeAt(x, z)] ?? 1;
  }
  mul /= samples + 1;
  // 60 units is the length the flat price was balanced against.
  return Math.max(10, Math.round(ECONOMY_BALANCE.roadCost * (straight / 60) * mul));
}

/**
 * Build a road and auto-bridge river crossings (reusing bridges within 32 units).
 *
 * Two forms, both kept because each is the right tool somewhere:
 *   - province ids: the "connect these two seats" shortcut, straight between the province centres
 *   - two arbitrary points: the player draws the road where they want it, in their own province
 *
 * `free` is for scripted/investment roads that already paid for themselves.
 */
export function constructRoad(ctx: SimContext, realmId: number, fromId: number, toId: number, free?: boolean): boolean;
export function constructRoad(ctx: SimContext, realmId: number, from: Vec2, to: Vec2, free?: boolean): boolean;
export function constructRoad(
  ctx: SimContext,
  realmId: number,
  arg3: number | Vec2,
  arg4: number | Vec2,
  arg5: boolean | Vec2 = false,
  arg6 = false,
): boolean {
  // Normalise the two call shapes into one pair of points plus an owning province.
  let from: Vec2;
  let to: Vec2;
  let free: boolean;
  let aId: number;
  let bId: number;
  if (typeof arg3 === 'number' && typeof arg4 === 'number' && typeof arg5 === 'boolean') {
    const A = ctx.geo.provinces[arg3];
    const B = ctx.geo.provinces[arg4];
    if (!A || !B) return false;
    from = { x: A.x, z: A.z };
    to = { x: B.x, z: B.z };
    free = arg5;
    aId = arg3;
    bId = arg4;
  } else {
    from = arg3 as Vec2;
    to = arg4 as Vec2;
    free = arg5 === true || arg6;
    aId = provinceAt(ctx.geo, from.x, from.z);
    bId = provinceAt(ctx.geo, to.x, to.z);
  }

  const w = ctx.world;
  const r = w.realms[realmId];
  const pA = w.provinces[aId];
  if (!r || !pA || pA.owner !== realmId) return false;
  if (!free) {
    const cost = roadCostFor(ctx, from, to);
    if (r.gold < cost) return false;
    r.gold -= cost;
  }
  const path = ctx.pf.findPath({ x: from.x, z: from.z }, { x: to.x, z: to.z }, { buildRoad: true, anyAngle: false });
  if (!path || path.length === 0) return false;
  const line: Vec2[] = [{ x: from.x, z: from.z }, ...path, { x: to.x, z: to.z }];
  const roadId = ctx.geo.roads.length + w.dynamicRoads.length;
  const allBridges = [...ctx.geo.bridges, ...w.dynamicBridges];
  let runIdx: number[] = [];
  let strength = 0;
  const flush = (): void => {
    if (runIdx.length === 0) return;
    const f = line[runIdx[0]!]!;
    const l = line[runIdx[runIdx.length - 1]!]!;
    const mx = (f.x + l.x) / 2;
    const mz = (f.z + l.z) / 2;
    const existing = allBridges.find((br) => Math.hypot(br.x - mx, br.z - mz) < 32);
    if (existing) {
      for (const idx of runIdx) line[idx] = { x: existing.x, z: existing.z };
      ctx.pf.markBridge(existing.x, existing.z, existing.length * 0.5 + 10);
    } else {
      const len = clamp(Math.hypot(l.x - f.x, l.z - f.z) + 10, 14, 34);
      const ang = flowAngleAt(ctx, mx, mz) ?? Math.atan2(l.z - f.z, l.x - f.x);
      const br: BridgeSite = { id: allBridges.length, x: mx, z: mz, angle: ang, length: len, kind: strength > 0.45 ? 'stone' : 'timber', roadId };
      w.dynamicBridges.push(br);
      allBridges.push(br);
      ctx.pf.markBridge(mx, mz, len * 0.5 + 10);
    }
    runIdx = [];
    strength = 0;
  };
  for (let i = 0; i < line.length; i++) {
    const pt = line[i]!;
    const rs = ctx.geo.hf.riverStrength(pt.x, pt.z);
    if (rs > 0.08) {
      runIdx.push(i);
      strength = Math.max(strength, rs);
    } else if (runIdx.length) flush();
  }
  flush();
  const road: RoadPath = { id: roadId, a: aId, b: bId, points: line, major: false };
  w.dynamicRoads.push(road);
  ctx.pf.markRoad(line, false);
  pA.buildings.roads = Math.min(3, pA.buildings.roads + 1);
  const B = ctx.geo.provinces[bId];
  emit(ctx, 'build', realmId, { kind: 'road', province: B?.name ?? '' }, 'good', { province: bId });
  return true;
}

/** Build a bridge on the nearest river crossing near a province seat or coordinates. */
export function constructBridge(ctx: SimContext, realmId: number, provId: number, x?: number, z?: number): boolean {
  const w = ctx.world;
  const r = w.realms[realmId];
  const g = ctx.geo.provinces[provId];
  const p = w.provinces[provId];
  if (!r || !g || !p || p.owner !== realmId || r.gold < BRIDGE_COST) return false;
  let bx = x ?? g.x;
  let bz = z ?? g.z;
  let bestRs = ctx.geo.hf.riverStrength(bx, bz);
  if (bestRs <= 0.08) {
    let bd = 1e9;
    for (let rad = 8; rad <= 72; rad += 8) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const tx = clamp(g.x + Math.cos(ang) * rad, 8, WORLD_SIZE - 8);
        const tz = clamp(g.z + Math.sin(ang) * rad, 8, WORLD_SIZE - 8);
        const rs = ctx.geo.hf.riverStrength(tx, tz);
        if (rs > 0.08) {
          const dd = Math.hypot(tx - g.x, tz - g.z);
          if (dd < bd) {
            bd = dd;
            bx = tx;
            bz = tz;
            bestRs = rs;
          }
        }
      }
      if (bestRs > 0.08) break;
    }
  }
  if (bestRs <= 0.08) return false;
  const allBridges = [...ctx.geo.bridges, ...w.dynamicBridges];
  if (allBridges.some((br) => Math.hypot(br.x - bx, br.z - bz) < 26)) return false;
  r.gold -= BRIDGE_COST;
  const ang = flowAngleAt(ctx, bx, bz) ?? 0;
  const len = 22;
  const br: BridgeSite = { id: allBridges.length, x: bx, z: bz, angle: ang, length: len, kind: 'stone', roadId: -1 };
  w.dynamicBridges.push(br);
  ctx.pf.markBridge(bx, bz, len * 0.5 + 10);
  emit(ctx, 'build', realmId, { kind: 'bridge', province: g.name }, 'good', { province: provId });
  return true;
}

/** Migrate a village into an eligible dry wilderness province, connecting it to the road network. */
export function migrateVillage(ctx: SimContext, realmId: number, fromId: number, toId: number): boolean {
  const w = ctx.world;
  const r = w.realms[realmId];
  const fromG = ctx.geo.provinces[fromId];
  const toG = ctx.geo.provinces[toId];
  const fromP = w.provinces[fromId];
  const toP = w.provinces[toId];
  if (!r || !fromG || !toG || !fromP || !toP) return false;
  if (fromP.owner !== realmId || toP.owner !== realmId || fromP.controller !== realmId || toP.controller !== realmId) return false;
  if (fromG.settlement !== 'village' || toG.settlement !== 'none') return false;
  if (r.gold < MIGRATE_COST || toG.fertility < 0.22) return false;
  if (ctx.geo.hf.getHeight(toG.x, toG.z) <= 1.0 || ctx.geo.hf.waterDepth(toG.x, toG.z) > 0.05) return false;

  r.gold -= MIGRATE_COST;
  const movedPop = Math.max(120, Math.round(fromP.population * 0.7));
  fromP.population = Math.max(80, fromP.population - movedPop);
  toP.population = Math.min(Math.round(4500 * toG.fertility), toP.population + movedPop);
  toP.prosperity = Math.min(toP.prosperityCap, Math.max(toP.prosperity, fromP.prosperity * 0.85));
  toP.garrison = Math.max(toP.garrison, 80);
  fromP.garrison = 0;

  fromG.settlement = 'none';
  toG.settlement = 'village';
  toG.name = generateName(r.culture, 'village', ctx.rng);
  w.settlementChanges.push(
    { id: fromId, settlement: 'none', x: fromG.x, z: fromG.z },
    { id: toId, settlement: 'village', x: toG.x, z: toG.z, name: toG.name },
  );

  // Connect the new village to the closest settled province via a branch road
  let nearest = toG.hubCity >= 0 && ctx.geo.provinces[toG.hubCity]?.settlement !== 'none' ? toG.hubCity : -1;
  if (nearest < 0) {
    let bd = 1e18;
    for (const pr of ctx.geo.provinces) {
      if (pr.id === toId || pr.settlement === 'none' || w.provinces[pr.id]?.owner !== realmId) continue;
      const dd = Math.hypot(pr.x - toG.x, pr.z - toG.z);
      if (dd < bd) {
        bd = dd;
        nearest = pr.id;
      }
    }
  }
  if (nearest >= 0) constructRoad(ctx, realmId, toId, nearest, true);
  emit(ctx, 'migration', realmId, { from: fromG.name, to: toG.name }, 'good', { province: toId });
  void lerp;
  return true;
}
