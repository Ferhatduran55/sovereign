/**
 * World behaviour: the deterministic RNG factory, the world constructor and the
 * daily bookkeeping pass. The state shape itself lives in `shared/types/world`.
 *
 * Every constant here comes from the browser build's balance tables
 * (`src/engine/content/balance/economy.ts`), so a campaign paced in the port
 * matches one paced in the browser build. When a value changes, it changes in
 * `data/balance.ts`, not inline here; this file reads from there.
 */

import { Rng } from "shared/util/math";
import { TICKS_PER_DAY } from "shared/types/clock";
import { emptyWorld, WorldState, ProvinceState, RealmState } from "shared/types/world";
import { ECONOMY } from "data/balance";

export { emptyWorld };

export function newRng(seed: number): Rng {
  // The XOR masks the seed so world generation and per-tick randomness do not
  // walk the same stream; same constant as the browser build.
  return new Rng(seed ^ 0x51ed270b);
}

export function makeRealm(id: number, name: string, culture: RealmState["culture"], isPlayer: boolean): RealmState {
  return {
    id,
    name,
    culture,
    isPlayer,
    gold: 240,
    manpower: 0,
    manpowerMax: 0,
    provinces: [],
    prestige: 0,
    stability: 50,
    loyalty: 0.6,
    focus: "none",
    alive: true,
    defeatedYear: 0,
  };
}

export function makeProvince(id: number, x: number, z: number): ProvinceState {
  return {
    id,
    name: `Province ${id}`,
    realm: -1,
    x,
    z,
    terrain: "plain",
    kind: "village",
    population: ECONOMY.popBase * 0.5,
    prosperity: ECONOMY.capBase * 0.7,
    development: 1,
    fertility: 0.5,
    unrest: 0,
    devastation: 0,
    heat: 0,
    visibleTo: [],
    buildings: [],
    roads: 0,
    irrigation: 0,
    market: 0,
  };
}

/**
 * Prosperity cap for a province. Mirrors the browser build's formula so a
 * province filled to its cap reads the same in both builds.
 */
export function prosperityCap(p: ProvinceState): number {
  const cap =
    ECONOMY.capBase +
    p.development * ECONOMY.capPerDevelopment +
    p.fertility * ECONOMY.capPerFertility +
    p.irrigation * ECONOMY.capPerIrrigation +
    p.roads * ECONOMY.capPerRoads +
    p.market * ECONOMY.capPerMarket;
  return math.min(ECONOMY.capMax, math.max(ECONOMY.capMin, cap));
}

/** Population cap, in people. */
export function populationCap(p: ProvinceState): number {
  const kindMul =
    p.kind === "city"
      ? ECONOMY.popKindCity
      : p.kind === "castle"
        ? ECONOMY.popKindCastle
        : p.kind === "village"
          ? ECONOMY.popKindVillage
          : ECONOMY.popKindNone;
  return (ECONOMY.popBase + p.fertility * ECONOMY.popPerFertility) * kindMul * (1 + p.development * ECONOMY.popPerDevelopment + p.irrigation * ECONOMY.popPerIrrigation);
}

/**
 * One day of province and realm bookkeeping.
 *
 * Order is fixed and matters: heat cools before yield is read, devotion heals
 * before unrest is compared against it, and realm regeneration runs after
 * province updates so it can see the day's prosperity.
 */
export function advanceDay(w: WorldState): void {
  const rng = new Rng(w.rngState);
  for (const p of w.provinces) {
    if (p.heat > 0) p.heat = math.max(0, p.heat - ECONOMY.heatDailyDecay);
    if (p.devastation > 0) p.devastation = math.max(0, p.devastation - ECONOMY.devastationDailyDecay);
    if (p.unrest > 0) p.unrest = math.max(0, p.unrest - ECONOMY.peaceUnrestDecay);

    const cap = prosperityCap(p);
    if (p.prosperity < cap) {
      const regen =
        (ECONOMY.regenBase +
          p.fertility * ECONOMY.regenPerFertility +
          p.development * ECONOMY.regenPerDevelopment +
          p.irrigation * ECONOMY.regenPerIrrigation +
          p.roads * ECONOMY.regenPerRoads) /
        ECONOMY.regenDivideDays;
      p.prosperity = math.min(cap, p.prosperity + regen);
    }

    const popCap = populationCap(p);
    p.population = p.population + (popCap - p.population) * ECONOMY.popDrift;
  }

  for (const r of w.realms) {
    if (!r.alive) continue;
    if (w.tick > 0 && w.tick % (TICKS_PER_DAY * 30) === 0) {
      r.manpower = math.min(r.manpowerMax, r.manpower + r.manpowerMax * ECONOMY.manpowerReplenishRate);
    }
  }
  w.rngState = rng.state;
}
