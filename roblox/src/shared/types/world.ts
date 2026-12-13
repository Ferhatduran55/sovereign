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

export interface WorldState {
  version: number;
  seed: number;
  /** Absolute simulation tick since campaign start. */
  tick: number;
  /** 0 stopped, otherwise one of SPEEDS. */
  speed: number;
  paused: boolean;
  /** Carry state for the deterministic generator. */
  rngState: number;
  nextArmyId: number;
  realms: Array<RealmState>;
  provinces: Array<ProvinceState>;
  /** Number of realms still holding ground. */
  aliveRealms: number;
  /** Year the campaign ended, 0 while running. */
  endedYear: number;
  /** Which victory fired, empty while running. */
  victory: string;
}

/** A world with no provinces and no realms, paused at tick 0. */
export function emptyWorld(seed: number): WorldState {
  return {
    version: SAVE_VERSION,
    seed,
    tick: 0,
    speed: 1,
    paused: true,
    rngState: seed ^ 0x51ed270b,
    nextArmyId: 1,
    realms: [],
    provinces: [],
    aliveRealms: 0,
    endedYear: 0,
    victory: "",
  };
}

/** Simulation tick to calendar year, counting from 1200. */
export function yearOfTick(tick: number): number {
  return START_YEAR + math.floor(tick / (TICKS_PER_DAY * 360));
}

/** Total provinces the world holds; 580 is the design target. */
export function provinceCount(w: WorldState): number {
  return w.provinces.size();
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
  return {
    version: w.version,
    seed: w.seed,
    tick: w.tick,
    speed: w.speed,
    paused: w.paused,
    rngState: w.rngState,
    nextArmyId: w.nextArmyId,
    realms,
    provinces,
    aliveRealms: w.aliveRealms,
    endedYear: w.endedYear,
    victory: w.victory,
  };
}
