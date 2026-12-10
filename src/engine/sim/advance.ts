/**
 * Canonical simulation step (engine, deterministic, worker-agnostic).
 *
 * The ordered system lists live in `registry/systemRegistry.ts`; this module owns the calendar and
 * is the only entry point used by the worker and headless harnesses. Reordering a system changes
 * balance, so the order is explicit and covered by determinism benchmarks.
 */
import { DAILY_SYSTEMS, MONTHLY_SYSTEMS, TICK_SYSTEMS, runSystems } from './registry/systemRegistry';
import { emit } from './WorldState';
import type { SimContext } from './WorldState';
import { updateRealmVision } from './VisionSystem';

/** Ticks per in-game day (10) and days per year (360). */
export const TICKS_PER_DAY = 10;
export const DAYS_PER_YEAR = 360;

/**
 * One in-game day: everything that runs at day granularity, plus monthly and quarterly work keyed
 * off the day index. `w.tick` must already point at the start of the new day.
 */
export function advanceDay(c: SimContext): void {
  const w = c.world;
  runSystems(c, DAILY_SYSTEMS);
  if (w.victory && !w.paused) w.paused = true;
  const day = Math.floor(w.tick / TICKS_PER_DAY);
  if (day % 30 === 0) runSystems(c, MONTHLY_SYSTEMS);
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
  runSystems(c, TICK_SYSTEMS);
  if (w.tick % TICKS_PER_DAY === 0) advanceDay(c);
  // Vision refreshes at half-day granularity; at the highest host speed this is still one update per
  // worker frame, while a stopped/loaded campaign gets an immediate refresh during boot.
  if (w.tick % 5 === 0) updateRealmVision(c);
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
