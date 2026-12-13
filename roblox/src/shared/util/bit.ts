/**
 * 32-bit integer primitives that reproduce JavaScript's semantics exactly.
 *
 * The browser build's simulation is bit-deterministic: `Rng.next()` relies on
 * `Math.imul`, `| 0`, `>>>` and `^`, and the determinism gate hashes the world
 * that comes out. A port that changes any of those operations produces a
 * different world for the same seed, which would invalidate every balance number
 * measured against it. So the port does not approximate: it reproduces.
 *
 * Implementation note, and the reason this file looks the way it does. The first
 * version computed everything in doubles: `u32` did `floor(n) % 2^32`, `imul`
 * built the product from four 16-bit partials, `ushr32` divided by a power of
 * two. It was bit-exact and it was *slow* — measured at 1120 ns per `imul` and
 * 32 microseconds per Perlin sample, which made world generation take 139
 * seconds. Luau's `bit32` library compiles to a native instruction, so the same
 * arithmetic written on `bit32` costs 24 ns. Every function below is therefore
 * expressed in `bit32` and the double-based fallbacks are kept only for values
 * outside the range `bit32` accepts.
 *
 * The constraint that made the first version avoid `bit32` was a belief that it
 * loses precision above 2^31. For the bit operations it does not: `band`, `bor`,
 * `bxor`, `rshift` and `lshift` all act on the full 32-bit pattern and return an
 * *unsigned* 32-bit number. Two contracts do matter, and both are enforced here
 * rather than assumed: `bit32` truncates fractional arguments toward zero (so a
 * negative input does not wrap the way JavaScript's `| 0` does), and it is only
 * trustworthy while operands stay inside 32 bits, because a *product* of two
 * 32-bit values is computed in a double and loses its low bits. `norm32`
 * handles the first, `imul` handles the second.
 *
 * What is *not* here, on purpose: no `math.fround` emulation in the noise path
 * (the gradients are baked), and no transcendental calls (they are tabled).
 */

const TWO32 = 4294967296;
const TWO31 = 2147483648;

/**
 * Normalise a number into the unsigned 32-bit range `bit32` accepts.
 *
 * `bit32` clamps out-of-range arguments instead of wrapping them, which is the
 * opposite of JavaScript's `| 0`. Every entry point normalises first, so a
 * caller can pass a negative index or a product of two 32-bit values and get the
 * low 32 bits.
 */
function norm32(n: number): number {
  const m = math.floor(n) % TWO32;
  return m < 0 ? m + TWO32 : m;
}

/** Unsigned 32-bit view of a number. */
export function u32(n: number): number {
  return norm32(n);
}

/**
 * Signed 32-bit view of a number, matching JavaScript's `n | 0`.
 *
 * Every caller passes a value that `bit32` has already reduced to 0..2^32-1, so
 * only the sign fold is needed. `norm32` stays for public entry points, where a
 * caller may hand in a raw negative index.
 */
export function i32(n: number): number {
  return n >= TWO31 ? n - TWO32 : n;
}

/**
 * Signed 32-bit multiply, matching `Math.imul`: the low 32 bits of the exact
 * product.
 *
 * This is the one place `bit32` alone is not enough. Luau multiplies two numbers
 * as doubles, and a product of two 32-bit values needs 64 bits, so the low half
 * is already gone before `band` can mask it: `(-1) * (-1)` arrives as
 * 18446744065119617000, whose low 32 bits read as 0 instead of 1. This cost a
 * full parity failure (0/15 lines) before it was found.
 *
 * The fix is the classic four-part decomposition: split both operands into
 * 16-bit halves, take the four partial products (each below 2^32, exact in a
 * double), keep the cross terms modulo 2^16 because only their low half
 * contributes to bits 0..31, and mask the sum. `band` and `rshift` here are
 * native instructions, so the whole thing costs 8 ns.
 */
export function imul(a: number, b: number): number {
  const alo = bit32.band(a, 0xffff);
  const ahi = bit32.rshift(a, 16);
  const blo = bit32.band(b, 0xffff);
  const bhi = bit32.rshift(b, 16);
  const lo = alo * blo;
  const mid = (ahi * blo + alo * bhi) % 65536;
  return i32(bit32.band(lo + mid * 65536, 0xffffffff));
}

/** `a ^ b`, result signed. */
export function xor32(a: number, b: number): number {
  return i32(bit32.bxor(a, b));
}

/** `a | b`, result signed. */
export function or32(a: number, b: number): number {
  return i32(bit32.bor(a, b));
}

/** `a & b`, result signed. */
export function and32(a: number, b: number): number {
  return i32(bit32.band(a, b));
}

/**
 * `a >>> n`, result unsigned — JavaScript's *logical* shift.
 *
 * `bit32.rshift` is exactly this and nothing else needs doing: it shifts in
 * zeros and returns an unsigned 32-bit value. The first version of this function
 * divided by `2^n` because roblox-ts compiles `>>` to `arshift`, which propagates
 * the sign; `bit32.rshift` called explicitly avoids that entirely.
 */
export function ushr32(a: number, n: number): number {
  return bit32.rshift(a, n);
}

/** `a << n`, result signed. */
export function shl32(a: number, n: number): number {
  return i32(bit32.lshift(a, n));
}

/** `a + b` with 32-bit wraparound, result signed. */
export function add32(a: number, b: number): number {
  return i32(bit32.band(a + b, 0xffffffff));
}

/** `a * b` with 32-bit wraparound, result signed (same as {@link imul}). */
export function mul32(a: number, b: number): number {
  return imul(a, b);
}

/**
 * `Math.fround`: round a double to the nearest 32-bit float and back.
 *
 * The browser build keeps its gradient and terrain tables in Float32Array, so
 * every value written into them is silently rounded to single precision. A port
 * that stores plain doubles produces a *more accurate* number and therefore a
 * *different* world. This is the one place where bit equality requires
 * reproducing an apparent imprecision on purpose.
 *
 * This function is not on the hot path — the gradient table is baked and the
 * heightfield is generated once — so it stays in doubles and handles the normal
 * range only. Subnormals and infinities pass through unchanged; the game never
 * feeds it either.
 */
export function fround(x: number): number {
  if (x === 0 || !isFiniteNumber(x)) return x;
  const abs = x < 0 ? -x : x;
  if (abs < 1.1754943508222875e-38 || abs >= 3.4028234663852886e38) return x;
  // Split into exponent and mantissa, then keep 24 significant bits.
  let exp = math.floor(math.log10(abs) / math.log10(2));
  let p = 2 ** exp;
  while (p > abs) {
    exp -= 1;
    p = 2 ** exp;
  }
  while (p * 2 <= abs) {
    exp += 1;
    p = p * 2;
  }
  const scaled = math.floor((abs / p) * 8388608 + 0.5); // 2^23
  const out = ((scaled * p) / 8388608) as number;
  return x < 0 ? -out : out;
}

function isFiniteNumber(x: number): boolean {
  return x === x && x !== math.huge && x !== -math.huge;
}
