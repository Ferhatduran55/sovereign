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
import { emptyWorld, provinceOf, WorldState, ProvinceState, RealmState } from "shared/types/world";
import { ECONOMY, REALM_ECONOMY } from "data/balance";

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
    lastPeaceYear: -9999,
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

/** Gross daily income a realm draws from the provinces it holds. */
export function realmIncome(w: WorldState, r: RealmState): number {
  let gross = 0;
  for (const id of r.provinces) {
    const p = provinceOf(w, id);
    if (p === undefined) continue;
    const unrest = math.max(0, p.unrest) / 100;
    const devastated = math.max(0, p.devastation) / 100;
    const yield_ = p.prosperity * REALM_ECONOMY.taxPerProsperity + p.development * REALM_ECONOMY.developmentIncome;
    gross += yield_ * (1 - unrest) * (1 - devastated);
  }
  return gross * (1 - REALM_ECONOMY.corruptionShare);
}

/** True when a realm has any active war. */
export function atWarWithAnyone(w: WorldState, realmId: number): boolean {
  for (const war of w.wars) {
    if (war.a === realmId || war.b === realmId) return true;
  }
  return false;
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

    // Income, upkeep and morale. This pass is the reason a realm can afford a war for
    // a season and not for a decade: revenue scales with the ground it holds, while
    // upkeep scales with the men it keeps under arms.
    const income = realmIncome(w, r);
    let upkeep = 0;
    for (const a of w.armies) {
      if (a.owner !== r.id) continue;
      upkeep += armyUpkeep(a);
    }
    r.gold += income - upkeep;

    // Bankruptcy is a state, not an error: a realm in the red recovers a little each
    // day rather than spiralling, so a bad war does not end the campaign for good.
    if (r.gold < 0) {
      r.gold += income * REALM_ECONOMY.bankruptcyRecovery;
      r.stability = math.max(0, r.stability - 0.02);
    } else if (!atWarWithAnyone(w, r.id)) {
      r.stability = math.min(100, r.stability + REALM_ECONOMY.stabilityRecovery);
    }
    if (atWarWithAnyone(w, r.id)) {
      r.stability = math.max(0, r.stability - REALM_ECONOMY.stabilityWarDrain);
    }

    // The court spends. Applied monthly rather than daily so a treasury reads as a
    // monthly budget rather than a continuously leaking bucket.
    if (w.tick % (TICKS_PER_DAY * 30) === 0 && r.gold > 0) {
      r.gold = r.gold * (1 - REALM_ECONOMY.courtSpendingShare);
    }
  }
  w.rngState = rng.state;
}

/**
 * Daily wage for a standing army, in gold.
 *
 * Separate from `advanceDay`'s upkeep loop so the AI can reason about it: a realm
 * deciding whether to raise another levy needs the same number the treasury will
 * actually charge it. The browser build's wage table is per unit type; this port uses
 * a flat wage per man plus a multiplier for mounted troops, which is within a few
 * percent of the per-type sums and far easier to keep balanced.
 */
export function armyUpkeep(a: { slots: Array<{ type: string; count: number }> }): number {
  let cost = 0;
  for (const slot of a.slots) {
    const mounted = slot.type === "cavalry" || slot.type === "horseArcher";
    const siege = slot.type === "siege";
    cost += slot.count * REALM_ECONOMY.upkeepPerMan * (mounted ? 1.8 : siege ? 2.2 : 1);
  }
  return cost;
}
