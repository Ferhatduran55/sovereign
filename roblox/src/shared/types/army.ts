/**
 * Armies, orders and movement state.
 *
 * The browser build carries thirty-odd fields per army because the client
 * animates banners, routs and patrol phases from them. Roblox splits that across
 * the server (authoritative state) and the client (presentation), so this shape
 * keeps only what the simulation needs and what a client must draw: position,
 * roster, morale and what the army is doing. Everything else — banner colours,
 * march animation phase, sound cues — is derived on the client from those fields.
 *
 * All armies live in `WorldState.armies` and are addressed by id. Armies hold no
 * back-references: the routing from an army to its battle or siege is an id, so a
 * save is a flat table and a desynchronised id is a loud error rather than a
 * dangling pointer.
 */

import type { Line, UnitSlot } from "shared/types/battle";

/** What an army is currently doing. Exactly one value, never a combination. */
export type ArmyStance =
  | "idle"
  | "march"
  | "camp"
  | "siege"
  | "battle"
  | "rout"
  | "defend"
  | "raid";

/**
 * A standing order the army keeps executing after it arrives somewhere. `none`
 * means the army holds position until it is given a new target.
 */
export type OrderKind = "none" | "defend" | "patrol" | "raid" | "besiege";

export interface ArmyOrder {
  kind: OrderKind;
  /** Province the order refers to, -1 when it does not. */
  province: number;
  /** Army id for follow/support orders, -1 when unused. */
  army: number;
}

export interface Army {
  id: number;
  /** Realm that owns it; -1 for rebels and mercenaries between contracts. */
  owner: number;
  name: string;
  /** Commander skill, 0..10. */
  skill: number;
  /** World-space position, same units as provinces. */
  x: number;
  z: number;
  /** Current province, -1 while at sea or in transit outside any province. */
  province: number;
  /** Province the army is walking to; -1 when stationary. */
  destination: number;
  /** Remaining waypoints, consumed by the movement pass. */
  path: Array<{ x: number; z: number }>;
  slots: Array<UnitSlot>;
  /** 0..1. Below 0.3 the army is spent for attack purposes. */
  organisation: number;
  /** 0..1. Below 0.15 the army routs on contact rather than fighting. */
  morale: number;
  /** 0..1. Drives the supply penalty in battle and attrition on the march. */
  supplies: number;
  stance: ArmyStance;
  order: ArmyOrder;
  /** Battle this army is fighting in, -1 when none. */
  battle: number;
  /** Siege this army is prosecuting, -1 when none. */
  siege: number;
  /** Tick until which the army is routing and cannot be given orders. */
  routUntil: number;
  /** Province the army will retreat to when it routs. */
  retreatTarget: number;
  /** True for a realm's starting army, which is not visible on the map until war. */
  isRebel: boolean;
  /**
   * Tick the army last changed province. Used for the "arrived" event and for the
   * client's march animation, not for the simulation.
   */
  arrivedTick: number;
  /**
   * Tick the army was raised.
   *
   * Carried so the realm can enforce a levy cooldown without a side table. A realm
   * that has just raised a host is not raising another one next month, and the only
   * place that fact can live is on the army itself: armies are the record of what a
   * realm has already spent.
   */
  raisedTick: number;
}

/** Men still standing in an army. */
export function armyStrength(a: Army): number {
  let total = 0;
  for (const slot of a.slots) total += slot.count;
  return total;
}

/** Whether an army can still take orders. */
export function isCommandable(a: Army, tick: number): boolean {
  return a.stance !== "rout" || tick >= a.routUntil;
}

/** Whether an army is in a fight or a siege, and therefore pinned. */
export function isEngaged(a: Army): boolean {
  return a.battle >= 0 || a.siege >= 0;
}

/**
 * A fresh army for a realm, raised from a province it controls.
 *
 * The roster is the realm's culture's roster at a fixed size, not an arbitrary
 * stack: an army raised in the capital and one raised on the frontier should look
 * the same, because the difference between them is who leads them and where they
 * stand, which is what the game is about.
 */
export function makeArmy(
  id: number,
  owner: number,
  province: number,
  x: number,
  z: number,
  slots: Array<UnitSlot>,
  skill: number,
): Army {
  let total = 0;
  for (const slot of slots) total += slot.count;
  return {
    id,
    owner,
    name: `Army ${id}`,
    skill,
    x,
    z,
    province,
    destination: -1,
    path: [],
    slots,
    // A newly raised army is organised but has not been blooded.
    organisation: 0.85,
    morale: 0.8,
    supplies: 1,
    stance: "idle",
    order: { kind: "none", province: -1, army: -1 },
    battle: -1,
    siege: -1,
    routUntil: 0,
    retreatTarget: -1,
    isRebel: false,
    arrivedTick: 0,
    raisedTick: 0,
  };
}

/**
 * Default line assignment for a unit type, matching the browser build's presets.
 * Centralised because three places were assigning lines inline in the web build
 * and two of them disagreed about the archers.
 */
export function defaultLine(slot: UnitSlot): Line {
  return slot.line;
}
