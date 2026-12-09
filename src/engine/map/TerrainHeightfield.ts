/**
 * Shared deterministic continuous heightfield sampler.
 * Used by BOTH the simulation worker (movement, pathing, settlement placement) and SceneManager (ground clamping).
 */
import { HF_N, SEA_LEVEL, WORLD_SIZE } from '../../shared/types/world';
import type { Biome, HeightfieldData } from '../../shared/types/world';
import { clamp } from '../../shared/util/math';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export function allocateHeightfield(): HeightfieldData {
  const len = HF_N * HF_N;
  return {
    n: HF_N,
    size: WORLD_SIZE,
    heights: new Float32Array(len),
    moisture: new Float32Array(len),
    forest: new Float32Array(len),
    waterSurface: new Float32Array(len).fill(NaN),
    flowX: new Float32Array(len),
    flowZ: new Float32Array(len),
  };
}

export class TerrainHeightfield {
  readonly data: HeightfieldData;
  readonly n: number;
  readonly size: number;
  readonly cell: number;

  constructor(data: HeightfieldData) {
    this.data = data;
    this.n = data.n;
    this.size = data.size;
    this.cell = data.size / (data.n - 1);
  }

  private bilinear(arr: Float32Array, x: number, z: number): number {
    const f = this.n - 1;
    const gx = clamp((x / this.size) * f, 0, f - 0.0001);
    const gz = clamp((z / this.size) * f, 0, f - 0.0001);
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const n = this.n;
    const a = arr[j * n + i]!;
    const b = arr[j * n + i + 1]!;
    const c = arr[(j + 1) * n + i]!;
    const d = arr[(j + 1) * n + i + 1]!;
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  }

  private nearestIndex(x: number, z: number): number {
    const f = this.n - 1;
    const i = clamp(Math.round((x / this.size) * f), 0, f);
    const j = clamp(Math.round((z / this.size) * f), 0, f);
    return j * this.n + i;
  }

  getHeight(x: number, z: number): number {
    return this.bilinear(this.data.heights, x, z);
  }
  getMoisture(x: number, z: number): number {
    return this.bilinear(this.data.moisture, x, z);
  }
  getForest(x: number, z: number): number {
    return this.bilinear(this.data.forest, x, z);
  }
  getWaterSurface(x: number, z: number): number {
    return this.data.waterSurface[this.nearestIndex(x, z)]!;
  }
  /** Magnitude 0..1 of river presence (encodes river width), 0 when not a river vertex. */
  riverStrength(x: number, z: number): number {
    const i = this.nearestIndex(x, z);
    return Math.hypot(this.data.flowX[i]!, this.data.flowZ[i]!);
  }
  waterDepth(x: number, z: number): number {
    const s = this.getWaterSurface(x, z);
    if (Number.isNaN(s)) return Math.max(0, SEA_LEVEL - this.getHeight(x, z));
    return Math.max(0, s - this.getHeight(x, z));
  }
  isWater(x: number, z: number): boolean {
    return this.getHeight(x, z) <= SEA_LEVEL + 0.02 || this.waterDepth(x, z) > 0.35;
  }

  getNormal(x: number, z: number, out: Vec3Like): Vec3Like {
    const e = this.cell * 0.75;
    const hl = this.getHeight(x - e, z);
    const hr = this.getHeight(x + e, z);
    const hd = this.getHeight(x, z - e);
    const hu = this.getHeight(x, z + e);
    const nx = hl - hr;
    const nz = hd - hu;
    const ny = 2 * e;
    const l = Math.hypot(nx, ny, nz) || 1;
    out.x = nx / l;
    out.y = ny / l;
    out.z = nz / l;
    return out;
  }

  /** rise / run */
  getSlope(x: number, z: number): number {
    const e = this.cell * 0.75;
    const dx = (this.getHeight(x + e, z) - this.getHeight(x - e, z)) / (2 * e);
    const dz = (this.getHeight(x, z + e) - this.getHeight(x, z - e)) / (2 * e);
    return Math.hypot(dx, dz);
  }

  biomeAt(x: number, z: number): Biome {
    const h = this.getHeight(x, z);
    const m = this.getMoisture(x, z);
    const f = this.getForest(x, z);
    const s = this.getSlope(x, z);
    if (h > 40 || s > 0.8) return 'mountain';
    if (h > 20 || s > 0.45) return 'hills';
    if (h < 3 && m > 0.78) return 'marsh';
    if (m < 0.34) return 'steppe';
    if (f > 0.45) return 'forest';
    if (h < 2.5) return 'coast';
    return 'plains';
  }
}

let active: TerrainHeightfield | null = null;

export function setActiveHeightfield(hf: TerrainHeightfield): void {
  active = hf;
}
export function getActiveHeightfield(): TerrainHeightfield {
  if (!active) throw new Error('Heightfield not initialised');
  return active;
}

/** THE shared ground sampler. Every entity must snap to this. */
export function getTerrainHeight(x: number, z: number): number {
  return active ? active.getHeight(x, z) : 0;
}
export function getTerrainNormal(x: number, z: number, out: Vec3Like): Vec3Like {
  if (!active) {
    out.x = 0;
    out.y = 1;
    out.z = 0;
    return out;
  }
  return active.getNormal(x, z, out);
}
