/**
 * Save migrations (shared layer — pure functions, no DOM, no engine imports).
 *
 * A save carries the world exactly as it was; when the world *shape* changes we must upgrade old
 * saves instead of rejecting them. Every migration is a small, deterministic transform.
 */
import type { SaveGame } from '../types/protocol';
import { DEFAULT_MULTIPLAYER_VICTORY } from '../types/config';

/** Oldest format we can still open. */
export const MIN_SUPPORTED_VERSION = 3;
/** Current format; the engine's `WORLD_VERSION` aliases this shared constant. */
export const CURRENT_SAVE_VERSION = 12;

type MutableSave = SaveGame & { world: Record<string, unknown> & SaveGame['world'] };

/**
 * v3 -> v4: War Council sessions lived in a module-level Map inside `WarCouncil.ts`. They were never
 * saved, so an old save simply has no open councils — start empty.
 */
function migrateV3toV4(save: MutableSave): void {
  const world = save.world;
  if (!world.councils || typeof world.councils !== 'object') world.councils = {};
}

/**
 * v4 -> v5: `Realm.lastWarTick` was added so post-war recovery can expire. An old save has no war
 * history, so the honest default is "at war until proven otherwise" (-1 stays -1) — no realm gets a
 * free recovery window it did not earn.
 */
function migrateV4toV5(save: MutableSave): void {
  const realms = save.world.realms;
  if (!Array.isArray(realms)) return;
  for (const r of realms as { lastWarTick?: number }[]) {
    if (r && typeof r.lastWarTick !== 'number') r.lastWarTick = -1;
  }
}

/**
 * v5 -> v6: sieges are now kept alive by the armies that are actually at the walls, and a siege whose
 * besiegers are gone is lifted instead of freezing the province. A v5 save can therefore contain
 * sieges that no living army claims (`a.siege` pointing at them, but no army there, or an `attacker`
 * that has since become the province owner). Drop them and clear the stale pointers, so an old save
 * does not inherit the very freeze this version fixes.
 */
function migrateV5toV6(save: MutableSave): void {
  const world = save.world as MutableSave['world'] & {
    sieges?: { id: number; attacker: number; province: number }[];
    provinces?: { siegeId?: number; controller?: number }[];
  };
  if (!Array.isArray(world.sieges)) world.sieges = [];
  const dead = new Set<number>();
  world.sieges = world.sieges.filter((s) => {
    // no besiegers left at all, or the walls already belong to the besieger: nothing to siege
    const p = world.provinces?.[s.province] as { controller?: number } | undefined;
    if (p && p.controller === s.attacker) {
      dead.add(s.id);
      return false;
    }
    return true;
  });
  const kept = new Set(world.sieges.map((s) => s.id));
  for (const p of world.provinces ?? []) {
    if (typeof p.siegeId === 'number' && p.siegeId >= 0 && (!kept.has(p.siegeId) || dead.has(p.siegeId))) p.siegeId = -1;
  }
}

/**
 * v6 -> v7: water became a barrier. Deep rivers now block an army except at a real ford or bridge,
 * and the map generator places those crossings itself, so a v6 world's saved routes can run straight
 * across a river that no longer allows it. Drop every stored route (armies re-plan from where they
 * stand) and clear the marching stance that only made sense while the route existed.
 */
function migrateV6toV7(save: MutableSave): void {
  const armies = save.world.armies;
  if (!Array.isArray(armies)) return;
  for (const a of armies as { path?: unknown[]; stance?: string }[]) {
    if (a && Array.isArray(a.path)) a.path = [];
    if (a && a.stance === 'march') a.stance = 'idle';
  }
}

/**
 * v7 -> v8: tax stopped being instant. A province now holds its assessed tax (`heldTax`) and only a
 * caravan turns it into treasury gold. A v7 save has no such field, so every province would read
 * `undefined` and its tax would vanish on the first assessment — backfill it to zero, and give every
 * realm a fresh caravan timer so the first wagon leaves on schedule rather than immediately.
 *
 * `divan.founding` is deliberately left `undefined`: that means "not founding", which is exactly the
 * state a v7 save's Divan is in.
 */
function migrateV7toV8(save: MutableSave): void {
  const provinces = save.world.provinces;
  if (Array.isArray(provinces)) {
    for (const p of provinces as { heldTax?: number }[]) {
      if (p && typeof p.heldTax !== 'number') p.heldTax = 0;
    }
  }
  const realms = save.world.realms as { taxCaravanTimer?: number }[] | undefined;
  if (Array.isArray(realms)) {
    for (const r of realms) if (r && typeof r.taxCaravanTimer !== 'number') r.taxCaravanTimer = 0;
  }
}

/**
 * v8 -> v9: a battle's opening organization determines whether a defeated army is already shattered.
 * New saves persist that baseline by army id. A v8 save cannot recover the true opening value, so
 * use each participating army's current organization as the least-surprising legacy fallback.
 */
function migrateV8toV9(save: MutableSave): void {
  const world = save.world as MutableSave['world'] & {
    armies?: { id?: number; battle?: number; organization?: number }[];
    battleStartOrg?: Record<string, number>;
  };
  const openingOrg = world.battleStartOrg && typeof world.battleStartOrg === 'object' && !Array.isArray(world.battleStartOrg)
    ? world.battleStartOrg
    : {};
  for (const army of world.armies ?? []) {
    if (
      !army || typeof army.id !== 'number' || !Number.isFinite(army.id) ||
      typeof army.battle !== 'number' || army.battle < 0 ||
      typeof army.organization !== 'number' || !Number.isFinite(army.organization)
    ) continue;
    const key = String(army.id);
    if (typeof openingOrg[key] !== 'number' || !Number.isFinite(openingOrg[key])) {
      openingOrg[key] = Math.max(0, Math.min(1, army.organization));
    }
  }
  world.battleStartOrg = openingOrg;
}

/**
 * v9 -> v10: authoritative per-realm visibility is persisted in multiplayer saves. Legacy worlds only
 * know the live state of their own fully controlled lands; no foreign fog memory is inferred.
 */
function migrateV9toV10(save: MutableSave): void {
  const world = save.world as MutableSave['world'] & {
    tick?: number;
    realms?: { id?: number }[];
    provinces?: { id?: number; owner?: number; controller?: number }[];
    vision?: { realmId?: number; current?: boolean[]; explored?: boolean[]; lastKnownOwner?: number[]; lastSeenTick?: number[] }[];
  };
  const provinces = world.provinces ?? [];
  const tick = Number.isSafeInteger(world.tick) && (world.tick ?? -1) >= 0 ? world.tick! : 0;
  const existing = Array.isArray(world.vision) ? world.vision : [];
  world.vision = (world.realms ?? []).map((_, realmId) => {
    const old = existing.find((entry) => entry?.realmId === realmId);
    const current = new Array<boolean>(provinces.length).fill(false);
    const explored = new Array<boolean>(provinces.length).fill(false);
    const lastKnownOwner = new Array<number>(provinces.length).fill(-2);
    const lastSeenTick = new Array<number>(provinces.length).fill(-1);
    if (old) {
      for (let id = 0; id < provinces.length; id++) {
        current[id] = old.current?.[id] === true;
        explored[id] = old.explored?.[id] === true;
        const owner = old.lastKnownOwner?.[id];
        if (Number.isSafeInteger(owner) && owner! >= -2 && owner! < (world.realms?.length ?? 0)) lastKnownOwner[id] = owner!;
        const seen = old.lastSeenTick?.[id];
        if (Number.isSafeInteger(seen) && seen! >= 0) lastSeenTick[id] = seen!;
        if (!explored[id]) lastKnownOwner[id] = -2;
      }
    }
    for (const province of provinces) {
      if (province?.owner !== realmId || province?.controller !== realmId || !Number.isSafeInteger(province.id)) continue;
      const id = province.id!;
      if (id < 0 || id >= provinces.length) continue;
      explored[id] = true;
      lastKnownOwner[id] = realmId;
      if (lastSeenTick[id]! < 0) lastSeenTick[id] = tick;
    }
    return { realmId, current, explored, lastKnownOwner, lastSeenTick };
  });
}

/**
 * v10 -> v11: multiplayer campaign settings and a host-private seat registry are saved with the
 * authoritative world so a host can resume on the same device. Legacy saves remain single-player.
 */
function migrateV10toV11(save: MutableSave): void {
  const world = save.world as MutableSave['world'] & { multiplayer?: unknown };
  if (world.multiplayer === undefined) world.multiplayer = null;
  const config = save.config as SaveGame['config'] & { multiplayerVictory?: unknown };
  if (!config.multiplayerVictory || typeof config.multiplayerVictory !== 'object') {
    config.multiplayerVictory = { ...DEFAULT_MULTIPLAYER_VICTORY };
  }
}

/**
 * v11 -> v12: multiplayer roster seats now carry explicit connection, readiness, AI takeover and
 * reclaim state. A save never claims that a transport survived a browser restart; reconnectable seats
 * begin disconnected with a fresh grace timestamp when the host opens the session.
 */
function migrateV11toV12(save: MutableSave): void {
  const world = save.world as MutableSave['world'] & { multiplayer?: unknown };
  const match = world.multiplayer;
  if (!match || typeof match !== 'object' || Array.isArray(match)) return;
  const state = match as unknown as Record<string, unknown>;
  const roster = Array.isArray(state.roster) ? state.roster as unknown[] : [];
  const validId = /^[a-zA-Z0-9_-]{16,128}$/;
  state.roster = roster.filter((entry: unknown): entry is Record<string, unknown> => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const seat = entry as Record<string, unknown>;
    return typeof seat.peerId === 'string' && validId.test(seat.peerId) && Number.isSafeInteger(seat.realmId) &&
      (seat.realmId as number) >= 0 && (seat.realmId as number) <= 7 &&
      typeof seat.resumeToken === 'string' && validId.test(seat.resumeToken);
  });
  for (const entry of state.roster as Record<string, unknown>[]) {
    entry.connected = false;
    entry.ready = false;
    entry.aiControlled = entry.aiControlled === true;
    entry.reclaimPending = false;
    entry.disconnectedAtMs = null;
  }
  if (typeof state.rosterLocked !== 'boolean') state.rosterLocked = state.matchStarted === true;
  if (typeof state.matchStarted !== 'boolean') state.matchStarted = false;
  if (!Array.isArray(state.objectiveProvinces)) state.objectiveProvinces = [];
  if (!Array.isArray(state.scores)) state.scores = new Array<number>(8).fill(0);
  if (!Array.isArray(state.battleScores)) state.battleScores = new Array<number>(8).fill(0);
  if (!Array.isArray(state.allianceCooldownUntil)) state.allianceCooldownUntil = new Array<number>(8).fill(0);
}

const STEPS: { from: number; to: number; apply: (s: MutableSave) => void }[] = [
  { from: 3, to: 4, apply: migrateV3toV4 },
  { from: 4, to: 5, apply: migrateV4toV5 },
  { from: 5, to: 6, apply: migrateV5toV6 },
  { from: 6, to: 7, apply: migrateV6toV7 },
  { from: 7, to: 8, apply: migrateV7toV8 },
  { from: 8, to: 9, apply: migrateV8toV9 },
  { from: 9, to: 10, apply: migrateV9toV10 },
  { from: 10, to: 11, apply: migrateV10toV11 },
  { from: 11, to: 12, apply: migrateV11toV12 },
];

export interface MigrationResult {
  save: SaveGame;
  /** versions that were applied, in order (empty when the save was already current) */
  applied: number[];
}

/**
 * Upgrade a save to `CURRENT_SAVE_VERSION`.
 * Throws when the save is newer than this build or older than `MIN_SUPPORTED_VERSION`.
 */
export function migrateSave(save: SaveGame): MigrationResult {
  const from = save.version;
  if (from > CURRENT_SAVE_VERSION) {
    throw new Error(`save version ${from} is newer than this build (${CURRENT_SAVE_VERSION})`);
  }
  if (from < MIN_SUPPORTED_VERSION) {
    throw new Error(`save version ${from} is older than the supported minimum (${MIN_SUPPORTED_VERSION})`);
  }
  const applied: number[] = [];
  let version = from;
  const mutable = save as MutableSave;
  while (version < CURRENT_SAVE_VERSION) {
    const step = STEPS.find((s) => s.from === version);
    if (!step) throw new Error(`no migration from save version ${version}`);
    step.apply(mutable);
    applied.push(step.to);
    version = step.to;
    mutable.version = version;
    // the embedded world carries its own version too — keep both in sync
    mutable.world.version = version;
  }
  return { save, applied };
}
