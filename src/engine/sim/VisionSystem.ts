/** Authoritative, save-persistent province vision for host-filtered multiplayer snapshots. */
import { WORLD_SIZE } from '../../shared/types/world';
import type { RealmVisionState } from '../../shared/types/worldState';
import { armyRecon } from '../combat/ArmyTemplate';
import { isFriendly } from './WorldState';
import type { SimContext, WorldState } from './WorldState';

const VISION_BUCKET = 16;
const MAX_VISION_RADIUS = 180;

interface VisionSource {
  x: number;
  z: number;
  radius: number;
}

export function emptyRealmVision(realmId: number, provinceCount: number): RealmVisionState {
  return {
    realmId,
    current: new Array<boolean>(provinceCount).fill(false),
    explored: new Array<boolean>(provinceCount).fill(false),
    lastKnownOwner: new Array<number>(provinceCount).fill(-2),
    lastSeenTick: new Array<number>(provinceCount).fill(-1),
  };
}

/** Backfill malformed or older in-memory saves without inventing knowledge of foreign state. */
export function ensureRealmVision(world: WorldState): void {
  const source = Array.isArray(world.vision) ? world.vision : [];
  world.vision = world.realms.map((_, realmId) => {
    const old = source.find((entry) => entry?.realmId === realmId);
    const fresh = emptyRealmVision(realmId, world.provinces.length);
    if (!old) {
      for (const province of world.provinces) {
        if (province.owner === realmId && province.controller === realmId) {
          fresh.explored[province.id] = true;
          fresh.lastKnownOwner[province.id] = realmId;
          fresh.lastSeenTick[province.id] = world.tick;
        }
      }
      return fresh;
    }
    for (let id = 0; id < world.provinces.length; id++) {
      fresh.current[id] = old.current?.[id] === true;
      fresh.explored[id] = old.explored?.[id] === true;
      const owner = old.lastKnownOwner?.[id];
      fresh.lastKnownOwner[id] = Number.isSafeInteger(owner) && owner >= -2 && owner < world.realms.length ? owner : -2;
      const tick = old.lastSeenTick?.[id];
      fresh.lastSeenTick[id] = Number.isSafeInteger(tick) && tick >= 0 ? tick : -1;
      // Never trust a stale save field to reveal an unseen live owner. Own fully controlled lands
      // are safe to initialize as known, but foreign ownership is learned only when visible.
      const province = world.provinces[id];
      if (province?.owner === realmId && province.controller === realmId) {
        fresh.explored[id] = true;
        fresh.lastKnownOwner[id] = realmId;
        if (fresh.lastSeenTick[id]! < 0) fresh.lastSeenTick[id] = world.tick;
      }
      if (!fresh.explored[id]) fresh.lastKnownOwner[id] = -2;
    }
    return fresh;
  });
}

function addSource(buckets: VisionSource[][], source: VisionSource): void {
  const bx = Math.max(0, Math.min(VISION_BUCKET - 1, Math.floor(source.x / WORLD_SIZE * VISION_BUCKET)));
  const bz = Math.max(0, Math.min(VISION_BUCKET - 1, Math.floor(source.z / WORLD_SIZE * VISION_BUCKET)));
  buckets[bz * VISION_BUCKET + bx]!.push(source);
}

function isVisibleAt(sources: VisionSource[][], x: number, z: number): boolean {
  const bx = Math.max(0, Math.min(VISION_BUCKET - 1, Math.floor(x / WORLD_SIZE * VISION_BUCKET)));
  const bz = Math.max(0, Math.min(VISION_BUCKET - 1, Math.floor(z / WORLD_SIZE * VISION_BUCKET)));
  const reach = Math.ceil(MAX_VISION_RADIUS / (WORLD_SIZE / VISION_BUCKET));
  for (let dz = -reach; dz <= reach; dz++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const nx = bx + dx;
      const nz = bz + dz;
      if (nx < 0 || nz < 0 || nx >= VISION_BUCKET || nz >= VISION_BUCKET) continue;
      for (const source of sources[nz * VISION_BUCKET + nx]!) {
        if (Math.hypot(source.x - x, source.z - z) <= source.radius) return true;
      }
    }
  }
  return false;
}

/** True only if the realm had a live sensor covering the point at the current tick. */
export function realmCanSeePoint(ctx: SimContext, realmId: number, x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z) || x < 0 || z < 0 || x > WORLD_SIZE || z > WORLD_SIZE) return false;
  if (!ctx.world.sandbox.fogOfWar) return true;
  const buckets = buildSources(ctx, realmId);
  return isVisibleAt(buckets, x, z);
}

function buildSources(ctx: SimContext, realmId: number): VisionSource[][] {
  const buckets = Array.from({ length: VISION_BUCKET * VISION_BUCKET }, () => [] as VisionSource[]);
  const w = ctx.world;
  for (const province of w.provinces) {
    const shared = province.owner >= 0 && isFriendly(w, realmId, province.owner);
    if (!shared || province.controller < 0) continue;
    const g = ctx.geo.provinces[province.id];
    if (!g) continue;
    addSource(buckets, { x: g.x, z: g.z, radius: Math.min(MAX_VISION_RADIUS, 55 + province.buildings.watchtower * 18) });
  }
  for (const army of w.armies) {
    if (army.owner < 0 || !isFriendly(w, realmId, army.owner)) continue;
    addSource(buckets, { x: army.x, z: army.z, radius: Math.min(MAX_VISION_RADIUS, 70 + armyRecon(army) * 55) });
  }
  for (const courier of w.couriers) {
    if (courier.owner !== realmId) continue;
    addSource(buckets, { x: courier.x, z: courier.z, radius: 40 });
  }
  return buckets;
}

/** Recompute all seats after authoritative movement and capture; no RNG or simulation state is changed. */
export function updateRealmVision(ctx: SimContext): void {
  const w = ctx.world;
  ensureRealmVision(w);
  for (let realmId = 0; realmId < w.realms.length; realmId++) {
    const memory = w.vision[realmId]!;
    memory.current.fill(false);
    if (!w.sandbox.fogOfWar) {
      for (const province of w.provinces) {
        memory.current[province.id] = true;
        memory.explored[province.id] = true;
        memory.lastKnownOwner[province.id] = province.owner;
        memory.lastSeenTick[province.id] = w.tick;
      }
      continue;
    }
    const buckets = buildSources(ctx, realmId);
    for (const geo of ctx.geo.provinces) {
      const province = w.provinces[geo.id];
      if (!province) continue;
      const visible = isVisibleAt(buckets, geo.x, geo.z);
      if (!visible) continue;
      memory.current[geo.id] = true;
      memory.explored[geo.id] = true;
      memory.lastKnownOwner[geo.id] = province.owner;
      memory.lastSeenTick[geo.id] = w.tick;
    }
  }
}
