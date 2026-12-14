/**
 * World state shape and the campaign clock arithmetic.
 *
 * Shape rationale. The browser build keeps one object graph in a Web Worker and
 * sends delta packets to the client. Roblox already has a replication layer, so
 * the port uses it: this table lives on the server, clients receive a filtered
 * projection of it, and nothing the client computes can change it. Two
 * consequences are baked into the shape:
 *
 * - Provinces carry the list of realms that can see them, because the server
 *   filters by "who can see this province" rather than sending all 580 and
 *   trusting the client to hide the fog.
 * - The RNG state is a field, not a closure, exactly as in the browser build, so
 *   a save is a serialisation of this table and nothing else. Determinism then
 *   follows from the table plus the seed.
 *
 * This module lives in `shared` because the client needs to name the type of a
 * frame it receives, and the layer rules forbid `engine` importing `server`.
 */

import { START_YEAR, TICKS_PER_DAY } from "shared/types/clock";
import type { CultureId } from "shared/types/culture";
import type { Army } from "shared/types/army";

/** Save format version, bumped whenever the shape below changes. */
export const SAVE_VERSION = 1;

export interface RealmState {
  id: number;
  name: string;
  culture: CultureId;
  isPlayer: boolean;
  /** Treasury in gold. May go negative; that is bankruptcy, not an error. */
  gold: number;
  /** Men available to raise, regenerated daily in peace. */
  manpower: number;
  manpowerMax: number;
  /** Provinces held, by index into WorldState.provinces. */
  provinces: Array<number>;
  /** Court prestige, spent on edicts. */
  prestige: number;
  stability: number;
  /** 0..1, realm-wide; provinces deviate from it. */
  loyalty: number;
  /** Realm-level focus chosen by the player or the governor AI. */
  focus: string;
  alive: boolean;
  defeatedYear: number;
  /**
   * Year this realm last made peace, or a large negative number if it never has.
   *
   * Stored rather than derived from `w.wars`, because a war that ends is removed from
   * that list and its memory of when it ended is exactly what a war cooldown needs.
   * Deriving it from a list of *current* wars would silently let every realm restart
   * the war the month after making peace.
   */
  lastPeaceYear: number;
}

export interface ProvinceState {
  id: number;
  name: string;
  realm: number;
  /** Province centre in world units. */
  x: number;
  z: number;
  terrain: string;
  kind: "city" | "castle" | "village" | "none";
  /** Population in people; drives manpower and the tax base. */
  population: number;
  /** 0..100, the pool tax is extracted from. */
  prosperity: number;
  development: number;
  fertility: number;
  unrest: number;
  devastation: number;
  /** Suppression from recent extraction; recovers daily. */
  heat: number;
  /** Realms that can see this province; drives the replication filter. */
  visibleTo: Array<number>;
  buildings: Array<string>;
  roads: number;
  irrigation: number;
  market: number;
}

/** A war between two realms. Alliances are not modelled yet, so a pair suffices. */
export interface WarState {
  a: number;
  b: number;
  startedYear: number;
}

export interface WorldState {
  version: number;
  seed: number;
  /** Absolute simulation tick since campaign start. */
  tick: number;
  /**
   * The calendar year the campaign opened in, as voted by the lobby.
   *
   * Every "year" in the world is relative to this: `yearOfTick` returns `startYear` at
   * tick 0, a war records the absolute year it began, and the HUD prints the result
   * directly. Storing the offset rather than baking it into the tick arithmetic is what
   * lets one save format describe a match that starts in 0 and one that starts in 2020.
   */
  startYear: number;
  /** 0 stopped, otherwise one of SPEEDS. */
  speed: number;
  paused: boolean;
  /** Carry state for the deterministic generator. */
  rngState: number;
  nextArmyId: number;
  realms: Array<RealmState>;
  provinces: Array<ProvinceState>;
  /** Every army in the world, addressed by `army.id`. */
  armies: Array<Army>;
  /** Active wars, as undirected pairs. */
  wars: Array<WarState>;
  /**
   * Province adjacency, index -> neighbour indices.
   *
   * This is the world's road network: armies march along it, the AI asks who
   * borders whom, and a siege is only meaningful between neighbours. The
   * generator produces it with the geography, and it is carried in the save
   * because recomputing it would make the world's connectivity depend on the
   * cell-to-province map rather than on the saved provinces.
   */
  neighbours: Array<Array<number>>;
  /** Number of realms still holding ground. */
  aliveRealms: number;
  /** Year the campaign ended, 0 while running. */
  endedYear: number;
  /** Which victory fired, empty while running. */
  victory: string;
}

/** A world with no provinces and no realms, paused at tick 0. */
export function emptyWorld(seed: number, startYear: number = START_YEAR): WorldState {
  return {
    version: SAVE_VERSION,
    seed,
    tick: 0,
    startYear,
    speed: 1,
    paused: true,
    rngState: seed ^ 0x51ed270b,
    nextArmyId: 1,
    realms: [],
    provinces: [],
    armies: [],
    wars: [],
    neighbours: [],
    aliveRealms: 0,
    endedYear: 0,
    victory: "",
  };
}

/** Simulation tick to calendar year, counting from 1200. */
/**
 * The year a tick falls in, for a given world.
 *
 * Takes the world rather than a tick, because the starting year is now a property of the
 * campaign: the lobby votes on it, and a realm's `lastPeaceYear` and a war's
 * `startedYear` are absolute years that only make sense against the world's own clock.
 */
export function yearOfTick(w: { tick: number; startYear: number }): number {
  return w.startYear + math.floor(w.tick / (TICKS_PER_DAY * 360));
}

/** Total provinces the world holds; 580 is the design target. */
export function provinceCount(w: WorldState): number {
  return w.provinces.size();
}

/**
 * The province with a given id.
 *
 * `ProvinceState.id` is zero-based and `w.provinces` is a Luau array, so it is
 * one-based: `w.provinces[id]` returns the province *after* the one you asked for.
 * That off-by-one was live in seventeen places — sieges applied to the wrong province,
 * garrisons read from a neighbour, the AI marching on a province adjacent to its
 * target — and every one of them looked like a balance problem rather than a bug,
 * because the game kept running and the map kept looking plausible.
 *
 * Index by scanning rather than by arithmetic so the accessor stays correct if the
 * array is ever sparse or reordered, and so a mismatch between `id` and position is a
 * real failure rather than a silent shift. Called once per army per day, not per
 * province per tick, so the linear scan is affordable; if it ever is not, a map built
 * alongside the array is the fix.
 */
export function provinceOf(w: WorldState, id: number): ProvinceState | undefined {
  if (id < 0) return undefined;
  const direct = w.provinces[id];
  if (direct !== undefined && direct.id === id) return direct;
  for (const p of w.provinces) {
    if (p.id === id) return p;
  }
  return undefined;
}

/**
 * The neighbour list of a province.
 *
 * `w.neighbours` is parallel to `w.provinces`, so it is one-based for the same reason
 * the province array is: `w.neighbours[id]` is the road list of the province *after*
 * the one asked for. The first version of `neighboursOf` did exactly that, which made
 * the AI believe a province bordered the wrong neighbours and quietly produced a map
 * where almost nobody shared a border with anyone.
 */
export function neighboursAt(w: WorldState, provinceId: number): Array<number> {
  if (provinceId < 0) return [];
  // The slot is the province's position in the array, found by id -- the same lookup
  // `provinceOf` does, for the same reason.
  for (let i = 0; i < w.provinces.size(); i++) {
    if (w.provinces[i].id === provinceId) {
      const ns = w.neighbours[i];
      return ns === undefined ? [] : ns;
    }
  }
  return [];
}

export function realmOf(w: WorldState, id: number): RealmState {
  const r = w.realms[id];
  if (r === undefined) {
    error(`realm ${id} does not exist`);
  }
  return r;
}

/**
 * Deep copy of a world.
 *
 * Written out field by field rather than by round-tripping through a serialiser.
 * A serialiser would silently drop a field the day someone adds a table without
 * noticing, and the determinism check would then pass on two worlds that differ.
 * Explicit copying fails loudly at compile time instead.
 */
export function cloneWorld(w: WorldState): WorldState {
  const realms: Array<RealmState> = [];
  for (const r of w.realms) {
    const provinces: Array<number> = [];
    for (const p of r.provinces) provinces.push(p);
    realms.push({
      id: r.id,
      name: r.name,
      culture: r.culture,
      isPlayer: r.isPlayer,
      gold: r.gold,
      manpower: r.manpower,
      manpowerMax: r.manpowerMax,
      provinces,
      prestige: r.prestige,
      stability: r.stability,
      loyalty: r.loyalty,
      focus: r.focus,
      alive: r.alive,
      defeatedYear: r.defeatedYear,
      lastPeaceYear: r.lastPeaceYear,
    });
  }
  const provinces: Array<ProvinceState> = [];
  for (const p of w.provinces) {
    const visibleTo: Array<number> = [];
    for (const v of p.visibleTo) visibleTo.push(v);
    const buildings: Array<string> = [];
    for (const b of p.buildings) buildings.push(b);
    provinces.push({
      id: p.id,
      name: p.name,
      realm: p.realm,
      x: p.x,
      z: p.z,
      terrain: p.terrain,
      kind: p.kind,
      population: p.population,
      prosperity: p.prosperity,
      development: p.development,
      fertility: p.fertility,
      unrest: p.unrest,
      devastation: p.devastation,
      heat: p.heat,
      visibleTo,
      buildings,
      roads: p.roads,
      irrigation: p.irrigation,
      market: p.market,
    });
  }
  const neighbours: Array<Array<number>> = [];
  for (const ns of w.neighbours) {
    const copy: Array<number> = [];
    for (const n of ns) copy.push(n);
    neighbours.push(copy);
  }
  const wars: Array<WarState> = [];
  for (const war of w.wars) wars.push({ a: war.a, b: war.b, startedYear: war.startedYear });
  const armies: Array<Army> = [];
  for (const a of w.armies) {
    const slots: Array<{ type: typeof a.slots[number]["type"]; count: number; xp: number; line: typeof a.slots[number]["line"] }> = [];
    for (const slot of a.slots) {
      slots.push({ type: slot.type, count: slot.count, xp: slot.xp, line: slot.line });
    }
    const path: Array<{ x: number; z: number }> = [];
    for (const waypoint of a.path) path.push({ x: waypoint.x, z: waypoint.z });
    armies.push({
      id: a.id,
      owner: a.owner,
      name: a.name,
      skill: a.skill,
      x: a.x,
      z: a.z,
      province: a.province,
      destination: a.destination,
      path,
      slots,
      organisation: a.organisation,
      morale: a.morale,
      supplies: a.supplies,
      stance: a.stance,
      order: { kind: a.order.kind, province: a.order.province, army: a.order.army },
      battle: a.battle,
      siege: a.siege,
      routUntil: a.routUntil,
      retreatTarget: a.retreatTarget,
      isRebel: a.isRebel,
      arrivedTick: a.arrivedTick,
      raisedTick: a.raisedTick,
    });
  }
  return {
    version: w.version,
    seed: w.seed,
    tick: w.tick,
    startYear: w.startYear,
    speed: w.speed,
    paused: w.paused,
    rngState: w.rngState,
    nextArmyId: w.nextArmyId,
    realms,
    provinces,
    armies,
    wars,
    neighbours,
    aliveRealms: w.aliveRealms,
    endedYear: w.endedYear,
    victory: w.victory,
  };
}
