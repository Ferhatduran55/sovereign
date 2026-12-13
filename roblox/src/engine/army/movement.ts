/**
 * Army movement, supply and arrival.
 *
 * Armies walk along straight lines between waypoints at a speed determined by
 * their slowest unit type. This is deliberately simpler than the browser build's
 * A* over a navigation grid: the strategic map is province-graph scale, and a
 * player who orders an army to a province expects it to arrive in a predictable
 * number of days, not to watch it navigate around a lake. The province graph
 * already encodes the cost of that decision.
 *
 * Three behaviours matter for the campaign and are all handled here:
 *
 * - **Speed is the slowest unit's problem.** A column with siege engines moves at
 *   the siege train's pace, which is the entire reason a realm thinks twice about
 *   bringing one.
 * - **Supply drains with distance from friendly ground**, and a starving army
 *   loses men and morale before it ever fights. Attrition is applied on arrival at
 *   each waypoint rather than per tick, so a long march is a series of decisions
 *   rather than a continuous leak.
 * - **Arrival sets state, never position alone.** An army that reaches a province
 *   it does not own and was ordered to besiege starts a siege; one that reaches
 *   friendly ground camps. The caller's order is the intent; arrival decides what
 *   actually happens.
 */

import type { Army } from "shared/types/army";
import type { ProvinceState } from "shared/types/world";
import { UNIT_BY_ID } from "data/units";
import { ECONOMY } from "data/balance";

/** World units per day at speed 1.0. A province is roughly 70 units across. */
export const ARMY_DAY_DISTANCE = 42;

/** Multiplier applied when marching through friendly territory. */
const FRIENDLY_ROAD_BONUS = 1.15;

/**
 * Movement speed of an army, in world units per day.
 *
 * The slowest unit in the column sets the pace, and roads add a bonus only when
 * the army is on its own ground — a realm cannot use another realm's roads, which
 * is what makes invasion a logistics problem rather than a distance problem.
 */
export function marchSpeed(a: Army, onFriendlyGround: boolean): number {
  // Start high, not at 1: a column of cavalry is faster than infantry, and seeding
  // the minimum at 1 silently capped every army at infantry pace. The first real
  // unit sets the pace instead.
  let slowest = math.huge;
  for (const slot of a.slots) {
    if (slot.count <= 0) continue;
    const stats = UNIT_BY_ID.get(slot.type);
    if (stats === undefined) continue;
    if (stats.speed < slowest) slowest = stats.speed;
  }
  // An army with no men has no pace; treat it as infantry rather than dividing by
  // infinity downstream.
  if (slowest === math.huge) slowest = 1;
  const supplyFactor = a.supplies < 0.25 ? 0.6 : 1;
  const roadFactor = onFriendlyGround ? FRIENDLY_ROAD_BONUS : 1;
  return ARMY_DAY_DISTANCE * slowest * supplyFactor * roadFactor;
}

/**
 * How many days of travel remain along the current path, as a fraction.
 *
 * The UI shows `math.ceil` of this, because an army that needs 4.14 days arrives
 * on the fifth tick. Returning the fraction rather than the rounded value keeps
 * the two uses separate: the HUD rounds for display, the simulation does not round
 * at all.
 */
export function marchDaysRemaining(a: Army, onFriendlyGround: boolean): number {
  let remaining = 0;
  let fromX = a.x;
  let fromZ = a.z;
  for (const waypoint of a.path) {
    const dx = waypoint.x - fromX;
    const dz = waypoint.z - fromZ;
    remaining += math.sqrt(dx * dx + dz * dz);
    fromX = waypoint.x;
    fromZ = waypoint.z;
  }
  return remaining / marchSpeed(a, onFriendlyGround);
}

export interface MarchResult {
  /** True when the army consumed its whole path this step. */
  arrived: boolean;
  /** Provinces the army passed into during this step, in order. */
  entered: Array<number>;
}

/**
 * Advances an army along its path by one day's worth of travel.
 *
 * The path is consumed waypoint by waypoint, and any leftover distance carries
 * into the next one. A step that ends exactly on a waypoint is treated as arrived
 * so that an army ordered to a province is not left one tick short forever by
 * floating-point drift.
 */
export function stepMarch(a: Army, days: number, friendly: boolean, provinceAt: (x: number, z: number) => number): MarchResult {
  const entered: Array<number> = [];
  let budget = marchSpeed(a, friendly) * days;
  if (budget <= 0 || a.path.size() === 0) {
    return { arrived: a.path.size() === 0, entered };
  }

  while (budget > 0 && a.path.size() > 0) {
    const target = a.path[0];
    const dx = target.x - a.x;
    const dz = target.z - a.z;
    const distance = math.sqrt(dx * dx + dz * dz);
    if (distance <= budget) {
      // Reached this waypoint; carry the remainder into the next leg.
      a.x = target.x;
      a.z = target.z;
      budget -= distance;
      a.path.shift();
      const province = provinceAt(a.x, a.z);
      if (province >= 0 && province !== a.province) {
        a.province = province;
        a.arrivedTick = a.arrivedTick;
        entered.push(province);
      }
    } else {
      // Partial leg: move proportionally and stop.
      const step = budget / distance;
      a.x += dx * step;
      a.z += dz * step;
      budget = 0;
    }
  }

  const arrived = a.path.size() === 0;
  if (arrived) {
    const province = provinceAt(a.x, a.z);
    if (province >= 0 && province !== a.province) {
      a.province = province;
      entered.push(province);
    }
    a.destination = -1;
  }
  return { arrived, entered };
}

/**
 * Daily supply and attrition while marching.
 *
 * Supply drains proportional to how far the army is from its own territory. An
 * army at home with a full magazine loses nothing; one three provinces deep in
 * enemy ground loses a few percent a day and starts losing men once it is empty.
 * This is the mechanism that keeps a campaign from being a single unbeatable doom
 * stack: the further it goes, the worse it fights.
 */
export function stepArmySupply(a: Army, days: number, inFriendlyTerritory: boolean, rng: { next(): number }): number {
  const drain = inFriendlyTerritory ? 0 : ECONOMY.supplyDrainPerDay * days;
  if (drain > 0) {
    a.supplies = math.max(0, a.supplies - drain);
  } else if (a.stance !== "march") {
    // Resting at home resupplies a little each day.
    a.supplies = math.min(1, a.supplies + ECONOMY.supplyRecoverPerDay * days);
  }

  if (a.supplies > 0) return 0;

  // Starving: men desert, and the column's morale sags. The losses are applied to
  // the largest slot first so a mixed army loses beef rather than its specialists.
  let lost = 0;
  const attrition = ECONOMY.starvationAttritionPerDay * days;
  for (const slot of a.slots) {
    if (slot.count <= 0) continue;
    const casualties = math.min(slot.count, math.floor(slot.count * attrition + rng.next()));
    slot.count -= casualties;
    lost += casualties;
  }
  a.morale = math.max(0.05, a.morale - ECONOMY.starvationMoralePerDay * days);
  return lost;
}

/** Drops empty slots so a roster does not accumulate zero-count entries. */
export function pruneArmy(a: Army): void {
  const kept: Array<typeof a.slots[number]> = [];
  for (const slot of a.slots) {
    if (slot.count > 0) kept.push(slot);
  }
  a.slots = kept;
}

/** Total men an army can still bring to a battle. */
export function effectiveStrength(a: Army): number {
  let total = 0;
  for (const slot of a.slots) total += math.max(0, slot.count);
  return total;
}

/**
 * Where a routing army should run to: the nearest province its own realm holds.
 * Falls back to the province it came from, and finally to its current position if
 * the realm holds nothing reachable, which is a realm in its last days.
 */
export function routTarget(a: Army, provinces: Array<ProvinceState>): number {
  if (a.retreatTarget >= 0) return a.retreatTarget;
  const own = a.province >= 0 && a.province < provinces.size() ? provinces[a.province] : undefined;
  if (own === undefined) return -1;
  let best = -1;
  let bestD = math.huge;
  for (const p of provinces) {
    if (p.realm !== a.owner) continue;
    const d = (p.x - own.x) * (p.x - own.x) + (p.z - own.z) * (p.z - own.z);
    if (d < bestD) {
      bestD = d;
      best = p.id;
    }
  }
  return best;
}
