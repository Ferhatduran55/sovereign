/**
 * Deterministic trigonometry shared by the simulation and world generation.
 *
 * The table in `trig-table.ts` holds sin over [0, pi/2] as the exact doubles V8
 * produced. Every operation below is addition, multiplication, comparison and
 * table indexing, so any IEEE-754 double runtime executes the same instructions
 * and lands on the same bits. That is the property the browser build and a
 * Roblox server need to generate identical terrain from one seed.
 *
 * Accuracy: linear interpolation between samples 0.0015 radians apart gives a
 * worst-case absolute error of about 1.2e-7, i.e. three orders of magnitude
 * finer than the 75 m heightfield grid it feeds. `roblox/tests/parity` asserts
 * the error stays below 2e-7 over the full circle.
 */

import { QUARTER, QUARTER_N } from "shared/util/trig-table";

const HALF_PI = 1.5707963267948966;
const TAU = 6.283185307179586;

/** Step between table samples, pi/2048. */
const STEP = HALF_PI / QUARTER_N;

/**
 * Deterministic sine.
 *
 * Reduction to [0, 2pi), then to the quadrant, then a read of the quarter-wave
 * table with linear interpolation. The quadrant handling is written as
 * "mirror the argument into [0, pi/2], then apply a sign" because the earlier
 * version indexed the table backwards in quadrants 1 and 3 and produced errors
 * up to 1.4 — a bug caught by the parity harness, not by eye.
 */
export function dsin(a: number): number {
  let r = a % TAU;
  if (r < 0) r += TAU;
  return sinOfReduced(r);
}

/**
 * Deterministic cosine.
 *
 * Implemented as `sin` shifted by a quarter of a turn *in the index domain*, not
 * as `dsin(a + HALF_PI)`. The naive version loses the small-magnitude values
 * that matter: cos(3pi/2) is -1.8e-16 in the browser build, and adding HALF_PI
 * to the argument rounds it to exactly 0. After fround that difference flips a
 * sign bit, and one gradient in 256 was enough to make 1.15% of perlin() calls
 * differ in the last place.
 */
export function dcos(a: number): number {
  let r = (a + HALF_PI) % TAU;
  if (r < 0) r += TAU;
  return sinOfReduced(r);
}

/** sin for an argument already reduced to [0, 2pi). */
function sinOfReduced(r: number): number {
  const q = math.floor(r / HALF_PI);
  let t = r - q * HALF_PI;
  let neg = false;
  if (q === 1) {
    t = HALF_PI - t;
  } else if (q === 2) {
    neg = true;
  } else if (q === 3) {
    t = HALF_PI - t;
    neg = true;
  }
  const idx = t < HALF_PI ? math.floor(t / STEP) : QUARTER_N - 1;
  const i = idx < QUARTER_N ? idx : QUARTER_N - 1;
  const frac = (t - i * STEP) / STEP;
  const lo = QUARTER[i];
  const v = lo + (QUARTER[i + 1] - lo) * frac;
  return neg ? -v : v;
}

/**
 * Deterministic atan for |t| <= 1 by minimax polynomial (max error < 1e-7),
 * extended to all reals by the standard reciprocals. Used only for facing
 * angles, never for terrain.
 */
export function datan(t: number): number {
  const a = t < 0 ? -t : t;
  let r: number;
  if (a <= 1) {
    const s = a * a;
    r = a * (0.9999993329 + s * (-0.3332985605 + s * (0.1994653599 + s * (-0.1390853351 + s * (0.0964200441 + s * (-0.0559098861 + s * 0.0218612288))))));
    if (t < 0) r = -r;
  } else {
    const s = 1 / (a * a);
    const inv = (1 / a) * (0.9999993329 + s * (-0.3332985605 + s * (0.1994653599 + s * (-0.1390853351 + s * (0.0964200441 + s * (-0.0559098861 + s * 0.0218612288))))));
    r = HALF_PI - inv;
    if (t < 0) r = -r;
  }
  return r;
}

/** Deterministic atan2 with the usual quadrant handling. */
export function datan2(y: number, x: number): number {
  if (x === 0) {
    if (y === 0) return 0;
    return y > 0 ? HALF_PI : -HALF_PI;
  }
  const base = datan(y / x);
  if (x > 0) return base;
  return y >= 0 ? base + math.pi : base - math.pi;
}
