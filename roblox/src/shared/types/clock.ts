/**
 * Campaign clock and world scale.
 *
 * These numbers are load-bearing across the whole game: a tick is 100 ms of
 * simulated time at 1x speed, ten ticks make a day, thirty days a month, ninety
 * a season and 360 a year. Every duration in the balance tables is expressed in
 * days because of this file, so changing one constant here rewrites the pacing
 * of the entire game.
 *
 * The port keeps the browser build's values exactly: 1600 world units across the
 * heightfield, 10 ticks per day, 360 days per year, campaign start in 1200, eight
 * realms maximum.
 */

/** Side of the square world in simulation units (1 unit = 1 metre). */
export const WORLD_SIZE = 1600;

/** Simulation ticks per in-game day. */
export const TICKS_PER_DAY = 10;

/** In-game days per year. Twelve 30-day months, four 90-day seasons. */
export const DAYS_PER_YEAR = 360;

export const DAYS_PER_MONTH = 30;
export const DAYS_PER_SEASON = 90;
export const SEASONS_PER_YEAR = 4;

/** The campaign opens in this year, in the Anatolian highlands. */
export const START_YEAR = 1200;

/** Realms in a match, player included. */
export const MAX_REALMS = 8;

/** Simulation ticks per second at 1x speed. */
export const SIM_HZ = 10;

/** Nominal tick length in milliseconds. */
export const TICK_MS = 1000 / SIM_HZ;

/** Selectable game speeds. Animation and UI follow the tick; this only sets how
 * many ticks a second of real time delivers. */
export const SPEEDS: ReadonlyArray<number> = [1, 2, 4, 8, 32];

/** A day advances in this many real seconds at 1x. */
export function secondsPerDay(speed: number): number {
  return TICKS_PER_DAY / (SIM_HZ * speed);
}

/** In-game year for an absolute tick, counting from 1200. */
export function yearOf(tick: number): number {
  return START_YEAR + math.floor(tick / (TICKS_PER_DAY * DAYS_PER_YEAR));
}

/** Day index inside the year, 0..359. */
export function dayOfYear(tick: number): number {
  return math.floor(tick / TICKS_PER_DAY) % DAYS_PER_YEAR;
}

/** Day index inside the month, 0..29. */
export function dayOfMonth(tick: number): number {
  return dayOfYear(tick) % DAYS_PER_MONTH;
}

/** 0 spring, 1 summer, 2 autumn, 3 winter. */
export function seasonOf(tick: number): number {
  return math.floor(dayOfYear(tick) / DAYS_PER_SEASON);
}
