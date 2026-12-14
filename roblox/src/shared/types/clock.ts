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

/**
 * The year a campaign opens in when the server does not say otherwise.
 *
 * The lobby votes on this (see `server/lobby.ts`): a match can start in 0 AD or in 2020,
 * and the world carries its own `startYear` so nothing downstream has to know which.
 * This constant is only the fallback for a server that starts without a lobby, which is
 * what the gates and a bare `rbxlx` run.
 */
export const START_YEAR = 1200;

/** The earliest year a match may open in: the Iron Age, before Rome. */
export const MIN_START_YEAR = 0;
/** The latest. The game is about states, and 2026 is as far as the calendar goes. */
export const MAX_START_YEAR = 2026;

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

/**
 * In-game year for an absolute tick.
 *
 * `base` is the year the campaign opened in, carried on the world rather than assumed:
 * a match that starts in 1450 must show 1450 on the first frame, and a helper that
 * silently assumed 1200 would show 1450 only after the HUD had been corrected in three
 * places. The default is the standalone-server fallback.
 */
export function yearOf(tick: number, base: number = START_YEAR): number {
  return base + math.floor(tick / (TICKS_PER_DAY * DAYS_PER_YEAR));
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
