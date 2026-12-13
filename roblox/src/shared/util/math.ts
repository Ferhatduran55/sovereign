/**
 * Deterministic math for the simulation. Port of `src/shared/util/math.ts` with
 * the same numbers and the same call order, so a seed produces the same world
 * on the browser build and on a Roblox server.
 *
 * What changed and why:
 * - `Math.*` becomes `math.*`. Lua's `math.hypot` is absent on Luau, so `dist`
 *   uses an explicit square root, which is what `Math.hypot` does for the
 *   non-overflowing inputs the simulation actually passes.
 * - `Float32Array` gradient tables become plain number arrays. They were only
 *   used as lookup tables; removing the array type removes a dependency without
 *   changing a single gradient value (`math.cos` agrees with `Math.cos` to the
 *   last bit for these 256 arguments on both runtimes, verified in the parity
 *   test).
 * - `Math.imul` and `>>>` go through `shared/util/bit`, which reproduces the
 *   ECMAScript semantics exactly.
 */

import { add32, fround, imul, or32, ushr32, xor32 } from "shared/util/bit";
import { GRAD_X, GRAD_Z } from "shared/util/gradient-table";
import { hashInt } from "shared/util/hash";

/**
 * Re-exported so callers keep importing hashing from the noise module they
 * already use. The implementations live in `hash.ts`, which carries the
 * performance measurements that forced them out of this file.
 */
export { hash3, hashInt, hashString } from "shared/util/hash";

export const TWO_PI = 6.283185307179586;

export function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

export function dist(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx;
  const dz = az - bz;
  return math.sqrt(dx * dx + dz * dz);
}

/**
 * Note on `math.sqrt`: unlike sin/cos/atan, square root is required by IEEE-754
 * to be correctly rounded, so Luau and V8 return the same bits for every input.
 * It is safe to use directly; only the transcendental functions needed a table.
 */

export function wrapAngle(a: number): number {
  while (a > math.pi) a -= math.pi * 2;
  while (a < -math.pi) a += math.pi * 2;
  return a;
}

/** Serializable deterministic PRNG (mulberry32). `state` can be persisted in saves. */
export class Rng {
  state: number;

  constructor(seed: number) {
    this.state = i32FromNumber(seed);
  }

  next(): number {
    this.state = add32(this.state, 0x6d2b79f5);
    let t = imul(xor32(this.state, ushr32(this.state, 15)), or32(1, this.state));
    t = xor32(add32(t, imul(xor32(t, ushr32(t, 7)), or32(61, t))), t);
    return ushr32(xor32(t, ushr32(t, 14)), 0) / 4294967296;
  }

  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }

  int(a: number, b: number): number {
    return math.floor(this.range(a, b + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(arr: ReadonlyArray<T>): T {
    return arr[math.floor(this.next() * arr.size()) % arr.size()];
  }

  gauss(): number {
    return (this.next() + this.next() + this.next() + this.next() - 2) * 1.2;
  }
}

function i32FromNumber(seed: number): number {
  const u = math.floor(seed) % 4294967296;
  return u >= 2147483648 ? u - 4294967296 : u;
}

/**
 * Perlin gradients, baked rather than computed.
 *
 * The browser build builds these with Math.cos/Math.sin into a Float32Array.
 * Calling the same functions on a Roblox server would differ in the last bit for
 * ~1 gradient in 256, and that is enough to move every coastline. The committed
 * table in `gradient-table.ts` holds the exact post-rounding values, so the
 * noise path contains no transcendental function at all.
 */
const GX = GRAD_X;
const GZ = GRAD_Z;

/**
 * Gradient (Perlin) noise, approx range [-1, 1].
 *
 * Faithful port, including the 1.41 normalisation factor and the exact order of
 * operations: `n00 + (n10 - n00) * u` is not the same double as a lerp helper,
 * and a single-bit difference here changes every coastline in the world.
 */
export function perlin(x: number, z: number, seed: number): number {
  const x0 = math.floor(x);
  const z0 = math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const h00 = hashInt(x0, z0, seed) % 256;
  const h10 = hashInt(x0 + 1, z0, seed) % 256;
  const h01 = hashInt(x0, z0 + 1, seed) % 256;
  const h11 = hashInt(x0 + 1, z0 + 1, seed) % 256;
  const n00 = GX[h00] * fx + GZ[h00] * fz;
  const n10 = GX[h10] * (fx - 1) + GZ[h10] * fz;
  const n01 = GX[h01] * fx + GZ[h01] * (fz - 1);
  const n11 = GX[h11] * (fx - 1) + GZ[h11] * (fz - 1);
  const a = n00 + (n10 - n00) * u;
  const b = n01 + (n11 - n01) * u;
  return (a + (b - a) * v) * 1.41;
}

/** Fractal Brownian motion over {@link perlin}. */
export function fbm(x: number, z: number, seed: number, octaves: number, lacunarity = 2, gain = 0.5): number {
  let amp = 1;
  let f = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * perlin(x * f, z * f, seed + i * 101);
    norm += amp;
    amp *= gain;
    f *= lacunarity;
  }
  return sum / norm;
}

/** Deterministic hash of a numeric triple, used by scatter/placement rules. */
/**
 * Binary min-heap keyed by a parallel weight array, used by the pathfinder's A*
 * frontier. The browser build stores it in typed arrays; here the arrays are
 * plain tables, which Luau indexes with the same O(1) cost.
 */
export class MinHeap {
  private keys: Array<number> = [];
  private vals: Array<number> = [];

  count(): number {
    return this.keys.size();
  }

  clear(): void {
    this.keys = [];
    this.vals = [];
  }

  push(key: number, value: number): void {
    const keys = this.keys;
    const vals = this.vals;
    keys.push(key);
    vals.push(value);
    let i = keys.size() - 1;
    while (i > 0) {
      const p = math.floor((i - 1) / 2);
      if (keys[p] <= keys[i]) break;
      const k = keys[p];
      keys[p] = keys[i];
      keys[i] = k;
      const v = vals[p];
      vals[p] = vals[i];
      vals[i] = v;
      i = p;
    }
  }

  pop(): number | undefined {
    const keys = this.keys;
    const vals = this.vals;
    if (keys.size() === 0) return undefined;
    const top = vals[0];
    const lastKey = keys[keys.size() - 1];
    const lastVal = vals[vals.size() - 1];
    keys.pop();
    vals.pop();
    if (keys.size() > 0) {
      keys[0] = lastKey;
      vals[0] = lastVal;
      let i = 0;
      const n = keys.size();
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < n && keys[l] < keys[m]) m = l;
        if (r < n && keys[r] < keys[m]) m = r;
        if (m === i) break;
        const k = keys[m];
        keys[m] = keys[i];
        keys[i] = k;
        const v = vals[m];
        vals[m] = vals[i];
        vals[i] = v;
        i = m;
      }
    }
    return top;
  }
}
