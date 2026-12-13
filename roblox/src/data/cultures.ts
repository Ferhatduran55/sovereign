/**
 * Culture profiles: per-culture combat modifiers, economy multipliers and the
 * recruitment roster. Values are the browser build's, re-typed for Luau.
 *
 * Eight cultures cover the 1200 map: feudal west, Anatolian marches, steppe
 * riders, maritime traders, northern infantry, desert cavalry, imperial core and
 * the highland clans. A culture changes what your army is *made of* (roster) and
 * how it fights (atk/def multipliers), which is the main reason two realms with
 * the same treasury field different armies.
 */

import { register, Registry } from "data/registry";
import type { UnitType } from "data/units";
import type { CultureId } from "shared/types/culture";

export { CULTURE_IDS } from "shared/types/culture";
export type { CultureId } from "shared/types/culture";

export interface CultureDef {
  readonly id: CultureId;
  /** attack multiplier per unit type */
  readonly atk: Partial<Record<UnitType, number>>;
  /** defense multiplier per unit type */
  readonly def: Partial<Record<UnitType, number>>;
  readonly incomeMul: number;
  readonly manpowerMul: number;
  readonly speedMul: number;
  /** men of each type available when raising a full-strength army */
  readonly roster: Record<UnitType, number>;
}

function atkMul(c: CultureDef, t: UnitType): number {
  const v = c.atk[t];
  return v === undefined ? 1 : v;
}

function defMul(c: CultureDef, t: UnitType): number {
  const v = c.def[t];
  return v === undefined ? 1 : v;
}

const DEFS: ReadonlyArray<CultureDef> = [
  {
    id: "feudal",
    atk: { cavalry: 1.15, infantry: 1.08 },
    def: { infantry: 1.1, spear: 1.05 },
    incomeMul: 1,
    manpowerMul: 1.1,
    speedMul: 1,
    roster: { spear: 300, infantry: 320, archer: 140, cavalry: 160, horseArcher: 0, siege: 0 },
  },
  {
    id: "anatolian",
    atk: { archer: 1.15, siege: 1.2 },
    def: { spear: 1.08 },
    incomeMul: 1.05,
    manpowerMul: 1,
    speedMul: 1.02,
    roster: { spear: 260, infantry: 240, archer: 230, cavalry: 150, horseArcher: 60, siege: 0 },
  },
  {
    id: "steppe",
    atk: { horseArcher: 1.25, cavalry: 1.12, siege: 0.7 },
    def: { cavalry: 1.05 },
    incomeMul: 0.9,
    manpowerMul: 1.15,
    speedMul: 1.1,
    roster: { spear: 120, infantry: 160, archer: 100, cavalry: 260, horseArcher: 300, siege: 0 },
  },
  {
    id: "maritime",
    atk: { archer: 1.12, siege: 1.15 },
    def: { spear: 1.1, archer: 1.05 },
    incomeMul: 1.15,
    manpowerMul: 0.9,
    speedMul: 1,
    roster: { spear: 280, infantry: 260, archer: 260, cavalry: 90, horseArcher: 0, siege: 40 },
  },
  {
    id: "nordic",
    atk: { infantry: 1.2, spear: 1.1 },
    def: { infantry: 1.15, spear: 1.08 },
    incomeMul: 0.95,
    manpowerMul: 1.12,
    speedMul: 1.05,
    roster: { spear: 280, infantry: 380, archer: 140, cavalry: 80, horseArcher: 0, siege: 0 },
  },
  {
    id: "desert",
    atk: { cavalry: 1.16, horseArcher: 1.15, archer: 1.08 },
    def: { cavalry: 1.08 },
    incomeMul: 1.08,
    manpowerMul: 0.98,
    speedMul: 1.08,
    roster: { spear: 200, infantry: 180, archer: 180, cavalry: 240, horseArcher: 140, siege: 0 },
  },
  {
    id: "imperial",
    atk: { infantry: 1.12, cavalry: 1.1, siege: 1.12 },
    def: { spear: 1.15, infantry: 1.12 },
    incomeMul: 1.12,
    manpowerMul: 1.02,
    speedMul: 0.98,
    roster: { spear: 320, infantry: 300, archer: 160, cavalry: 160, horseArcher: 0, siege: 40 },
  },
  {
    id: "highland",
    atk: { infantry: 1.18, archer: 1.1 },
    def: { infantry: 1.2, spear: 1.12 },
    incomeMul: 0.88,
    manpowerMul: 1.18,
    speedMul: 0.95,
    roster: { spear: 240, infantry: 400, archer: 200, cavalry: 60, horseArcher: 0, siege: 0 },
  },
];

export const cultures = register(new Registry<CultureDef>(DEFS, "cultures"));

export function cultureOf(id: CultureId): CultureDef {
  return cultures.get(id);
}

/** Attack multiplier with a default of 1, so callers never branch on undefined. */
export function cultureAtk(c: CultureDef, t: UnitType): number {
  return atkMul(c, t);
}

/** Defense multiplier with a default of 1. */
export function cultureDef(c: CultureDef, t: UnitType): number {
  return defMul(c, t);
}

/** Total men a culture's roster holds, used to normalise partial raises. */
export function rosterSize(c: CultureDef): number {
  let total = 0;
  for (const t of UNIT_TYPES_ORDER) total += c.roster[t];
  return total;
}

const UNIT_TYPES_ORDER: ReadonlyArray<UnitType> = ["spear", "infantry", "archer", "cavalry", "horseArcher", "siege"];
