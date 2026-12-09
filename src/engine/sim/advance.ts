/**
 * Canonical simulation step (engine, deterministic, worker-agnostic).
 *
 * This is the *only* place that defines the order systems run in. It used to live inside
 * `SimWorker.ts`, which meant every harness (`determinism.ts`, `simcheck.ts`, `siegeprobe.ts`,
 * `victoryprobe.ts`, `reloadprobe.ts`, `armyprobe.ts`) had to re-implement the same sequence by
 * hand — and they had already drifted (monthly counters, victory checks, snapshot cadence).
 *
 * Importing `advanceDay()`/`advanceTick()` here keeps the harnesses and the game bit-identical.
 * ADR-0004: isolated mechanic modules register here, nowhere else.
 */
import { tickCouriers } from './CourierSystem';
import { dailyDiplomacy, monthlyDiplomacy, checkRealmDeath } from './DiplomacySystem';
import { monthlyDynasty, seasonTransition, updateWeather } from './DynastySystem';
import { dailyEconomy, monthlyEconomy, governorInvestments, recalcRealms } from './EconomySystem';
import { monthlyTax } from './TaxSystem';
import { dailySupply, monthlySupply } from './SupplySystem';
import { dailyGovernance, monthlyGovernance, monthlyDivan } from './VassalGovernance';
import { tickAI } from './AISystem';
import { checkVictory, emit } from './WorldState';
import type { SimContext } from './WorldState';
import { dailyArmies, monthlyArmies, tickArmies } from '../combat/ArmyManager';
import { tickCombat } from '../combat/CombatResolver';

/** Ticks per in-game day (10) and days per year (360). */
export const TICKS_PER_DAY = 10;
export const DAYS_PER_YEAR = 360;

/**
 * One in-game day: everything that runs at day granularity, plus the monthly and quarterly work
 * keyed off the day index. `w.tick` must already point at the start of the new day.
 */
export function advanceDay(c: SimContext): void {
  const w = c.world;
  updateWeather(c);
  seasonTransition(c);
  dailyEconomy(c);
  dailySupply(c);
  dailyGovernance(c);
  dailyDiplomacy(c);
  dailyArmies(c);
  tickAI(c);
  checkVictory(c);
  if (w.victory && !w.paused) w.paused = true;
  const day = Math.floor(w.tick / TICKS_PER_DAY);
  if (day % 30 === 0) {
    monthlyEconomy(c);
    monthlyTax(c);
    governorInvestments(c);
    monthlySupply(c);
    monthlyGovernance(c);
    monthlyDivan(c);
    monthlyDynasty(c);
    monthlyDiplomacy(c);
    monthlyArmies(c);
    recalcRealms(c);
    checkRealmDeath(c);
  }
  if (day % 90 === 0 && day > 0) {
    w.snapshots.push({ tick: w.tick, owners: w.snapshots.length ? encodeOwnersFromWorld(w) : '' });
  }
}

/** Ownership string used by the timeline snapshots (kept local: no dependency on the worker). */
function encodeOwnersFromWorld(w: SimContext['world']): string {
  let s = '';
  for (const p of w.provinces) s += String.fromCharCode(65 + p.owner + 1);
  return s;
}

/** One simulation tick: movement, combat, couriers, then the day boundary. */
export function advanceTick(c: SimContext): void {
  const w = c.world;
  w.tick++;
  tickArmies(c);
  tickCombat(c);
  tickCouriers(c);
  if (w.tick % TICKS_PER_DAY === 0) advanceDay(c);
}

/** Advance whole in-game days (used by harnesses). */
export function advanceDays(c: SimContext, days: number): void {
  for (let i = 0; i < days * TICKS_PER_DAY; i++) advanceTick(c);
}

/**
 * Advance `years` of simulated time or until victory, whichever comes first.
 * Returns the ticks actually simulated so callers can report progress.
 */
export function advanceYears(c: SimContext, years: number): number {
  const limit = c.world.tick + years * DAYS_PER_YEAR * TICKS_PER_DAY;
  const start = c.world.tick;
  while (c.world.tick < limit && !c.world.victory) advanceTick(c);
  return c.world.tick - start;
}

export { emit };
