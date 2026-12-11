/**
 * Coastline: the one definition of "where the water ends".
 *
 * The sea mesh used to be a lattice with a vertex on every heightfield cell, so the visible shore was
 * whatever straight line the triangles happened to make — measured against the terrain's own zero
 * contour it sat 9.6 m off on average and up to 12.0 m at worst. The beach was painted from the same
 * coarse heights (`h < 2 m` → sand), so every land triangle inside those 12 m flipped to pale sand at
 * once: the "square land patches" and the hard triangle edge where sea met beach, along every coast.
 *
 * This module extracts the actual waterline once and publishes it twice:
 *
 *  - `buildWaterGeometry()` — the water surface, clipped exactly where the terrain crosses the water
 *    level (marching squares over the depth field), instead of on a cell lattice;
 *  - `buildWaterline()` — a texture carrying a distance-to-water field on land and depth in water,
 *    which the terrain shader uses to paint a beach of constant width that follows the coast.
 *
 * Water is what the simulation already owns: a node is wet when its stored `waterSurface` is above the
 * ground (sea level 0, a lake level, or a river surface). Nothing is invented here, so the mesh edge,
 * the beach and `Pathfinder.water` agree on where the water is.
 *
 * Render-only and deterministic: reads the heightfield, never writes it, no clock, no RNG.
 */
import * as THREE from 'three';
import { SEA_LEVEL, WORLD_SIZE } from '../../shared/types/world';
import type { TerrainHeightfield } from '../../engine/map/TerrainHeightfield';
import { makeDataTexture } from './TerrainShader';

/** A node is water when its surface is at least this far above the ground (2 cm, as the sim uses). */
const WET_EPS = 0.02;
/** Decimetres per metre in the coast texture (8-bit, so the useful range is 0…25.5 m). */
const DM = 10;
/** Chamfer weight for the diagonal step (√2). */
const DIAG = Math.SQRT2;

export interface Waterline {
  /** The contour itself: [x0,z0,x1,z1, …] — one segment every four floats. Consumed by the probe. */
  readonly segments: Float32Array;
  /** R = metres inland to the nearest water ×10 (0 in water), G = water depth in decimetres. */
  readonly texture: THREE.DataTexture;
  /** Nodes whose surface is above the ground (reported by the probe). */
  readonly wetNodes: number;
}

/** What the water field says at every node: level (or the ground, on dry land) and wetness. */
interface WaterField {
  level: Float32Array;
  wet: Uint8Array;
  wetNodes: number;
}

/**
 * Read the water field off the heightfield.
 *
 * Only **flat** water becomes a sheet: the sea (level 0) and lakes (one level each). A river channel
 * stores a descending *profile* on its nodes — `carveRiver` writes 5.02, 3.86, 2.65, … into the 17 m
 * mouth of the lowest river — and a sheet per cell turned that profile into a 5 m step of water
 * standing over a 0.7 m beach. River nodes are excluded here (the heightfield already marks them with
 * its flow vector, which is also how the game decides a river is a barrier) and drawn by the river
 * ribbon, which follows the profile. Lakes keep their sheet even where a lake shores against land.
 *
 * A dry node's level is its own ground height, so `level − ground` is exactly 0 there and the contour
 * can only ever appear between a wet cell and a dry one.
 */
function waterField(hf: TerrainHeightfield): WaterField {
  const d = hf.data;
  const len = d.heights.length;
  const level = new Float32Array(len);
  const wet = new Uint8Array(len);
  let wetNodes = 0;
  for (let k = 0; k < len; k++) {
    const ws = d.waterSurface[k]!;
    const h = d.heights[k]!;
    const river = Math.abs(d.flowX[k]!) > 0.02 || Math.abs(d.flowZ[k]!) > 0.02;
    if (!Number.isNaN(ws) && ws - h > WET_EPS && !river) {
      level[k] = ws;
      wet[k] = 1;
      wetNodes++;
    } else if (h <= SEA_LEVEL) {
      // sea floor without a stored surface: sea level is the level
      level[k] = SEA_LEVEL;
      wet[k] = 1;
      wetNodes++;
    } else {
      level[k] = h;
    }
  }
  return { level, wet, wetNodes };
}

/**
 * Build the waterline: contour segments plus the distance/depth texture the shader reads.
 *
 * The distance channel is a two-pass chamfer distance from every dry node to the nearest wet node,
 * minus half a cell so it measures to the shore rather than to the centre of the nearest water cell.
 * It is smooth inside a cell (that is all a `smoothstep` on a beach width needs) and cheap: two sweeps
 * of the grid, no search per node.
 */
export function buildWaterline(hf: TerrainHeightfield): Waterline {
  const n = hf.n;
  const cell = hf.cell;
  const d = hf.data;
  const len = n * n;
  const field = waterField(hf);

  // Chamfer distance to the nearest wet node, in metres: two sweeps, each reading only the previous
  // row (already updated this pass) and never the source grid, so the value at every node is the
  // distance from the water and nothing else. (Earlier versions mixed the raw grid into a sweep and
  // left a 5 m shelf of stale values on flat coastal rows.)
  const dist = new Float32Array(len);
  const big = 3000;
  for (let k = 0; k < len; k++) dist[k] = field.wet[k] ? 0 : big;
  const fwd = new Float32Array(len);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (dist[k] === 0) {
        fwd[k] = 0;
        continue;
      }
      let best = i > 0 ? fwd[k - 1]! + cell : big;
      if (j > 0) {
        best = Math.min(best, fwd[k - n]! + cell);
        if (i > 0) best = Math.min(best, fwd[k - n - 1]! + cell * DIAG);
        if (i < n - 1) best = Math.min(best, fwd[k - n + 1]! + cell * DIAG);
      }
      fwd[k] = best;
    }
  }
  dist.set(fwd);
  for (let j = n - 1; j >= 0; j--) {
    for (let i = n - 1; i >= 0; i--) {
      const k = j * n + i;
      if (dist[k] === 0) continue;
      let best = i < n - 1 ? dist[k + 1]! + cell : big;
      if (j < n - 1) {
        best = Math.min(best, dist[k + n]! + cell);
        if (i < n - 1) best = Math.min(best, dist[k + n + 1]! + cell * DIAG);
        if (i > 0) best = Math.min(best, dist[k + n - 1]! + cell * DIAG);
      }
      dist[k] = Math.min(dist[k]!, best);
    }
  }

  const out = new Uint8Array(len * 4);
  for (let k = 0; k < len; k++) {
    if (field.wet[k]) {
      out[k * 4] = 0;
      out[k * 4 + 1] = Math.min(255, Math.round((field.level[k]! - d.heights[k]!) * DM));
    } else {
      // Full chamfer distance to the nearest wet node, and NOT saturated at 25.5 m: the texture is
      // sampled bilinearly, so two neighbours clamped to 25.5 average to a "12 m inland" reading far
      // up a river valley, and the beach band followed the valley. Land beyond the useful range is one
      // flat value the shader never turns into sand.
      out[k * 4] = Math.min(255, Math.round(Math.min(dist[k]!, 25.5) * DM));
      out[k * 4 + 1] = 0;
    }
    out[k * 4 + 2] = 0;
    out[k * 4 + 3] = 255;
  }

  const segments = contourSegments(field, d.heights, n, cell);
  return { segments, texture: makeDataTexture(out, n, n, THREE.RGBAFormat, false), wetNodes: field.wetNodes };
}

/**
 * Where the contour crosses one edge of a cell, as a fraction from corner `a` to corner `b`.
 *
 * Interpolated on the **ground** against the water level, not on the depth ratio: the level is flat
 * (0 for the sea, one value per lake), so `level` against a linear terrain edge puts the crossing on
 * the actual shoreline. The depth-ratio version leaned toward the wet corner and made the sea sit a
 * few metres short of the beach at every gently shelving coast.
 */
function edgeT(level: number, ha: number, hb: number): number {
  const den = ha - hb;
  if (Math.abs(den) < 1e-6) return 0.5;
  const t = (ha - level) / den;
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Marching-squares segments of the water contour (the probe measures against these). */
function contourSegments(field: WaterField, heights: Float32Array, n: number, cell: number): Float32Array {
  const seg: number[] = [];
  const P = (i: number, j: number, ax: number, az: number, bx: number, bz: number, level: number): [number, number] => {
    const t = edgeT(level, heights[j * n + i]!, heights[(j + (az === bz ? 0 : 1)) * n + i + (ax === bx ? 0 : 1)]!);
    return [(i * cell) + (bx - ax) * t * cell, (j * cell) + (bz - az) * t * cell];
  };
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = field.wet[j * n + i]!;
      const b = field.wet[j * n + i + 1]!;
      const c = field.wet[(j + 1) * n + i + 1]!;
      const e = field.wet[(j + 1) * n + i]!;
      const code = (a ? 8 : 0) | (b ? 4 : 0) | (c ? 2 : 0) | (e ? 1 : 0);
      if (code === 0 || code === 15) continue;
      // the level used for the crossing: the wet corner's (a lake and the sea never share an edge)
      const ks = [j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i];
      const wets = [a, b, c, e];
      const level = field.level[ks[wets.indexOf(1)] ?? ks[0]!]!;
      const pairs = crossingPairs(a, b, c, e);
      for (const [p, q] of pairs) {
        const pa = p === 0 ? P(i, j, 0, 0, 1, 0, level) : p === 1 ? P(i, j, 1, 0, 1, 1, level) : p === 2 ? P(i, j, 1, 1, 0, 1, level) : P(i, j, 0, 1, 0, 0, level);
        const pb = q === 0 ? P(i, j, 0, 0, 1, 0, level) : q === 1 ? P(i, j, 1, 0, 1, 1, level) : q === 2 ? P(i, j, 1, 1, 0, 1, level) : P(i, j, 0, 1, 0, 0, level);
        seg.push(pa[0], pa[1], pb[0], pb[1]);
      }
    }
  }
  return new Float32Array(seg);
}

/**
 * Marching-squares case table for a square A=(i,j) B=(i+1,j) C=(i+1,j+1) D=(i,j+1), corners marked by
 * a 1 when wet. Edges: 0 = A-B, 1 = B-C, 2 = C-D, 3 = D-A.
 */
function crossingPairs(a: number, b: number, c: number, e: number): [number, number][] {
  const code = (a ? 8 : 0) | (b ? 4 : 0) | (c ? 2 : 0) | (e ? 1 : 0);
  switch (code) {
    case 0:
    case 15:
      return [];
    case 1:
    case 14:
      return [[2, 3]];
    case 2:
    case 13:
      return [[1, 2]];
    case 3:
    case 12:
      return [[1, 3]];
    case 4:
    case 11:
      // code 11 is the mirror of 13: A, C and D are wet and B alone is dry, so B is the corner the
      // contour cuts off — the crossing sits on A-B and B-C, never on B-C and C-D
      return [[0, 1]];
    case 6:
    case 9:
      return [[0, 2]];
    case 7:
    case 8:
      return [[0, 3]];
    default:
      return [
        [0, 1],
        [2, 3],
      ];
  }
}

/**
 * The water surface, clipped to the true contour.
 *
 * One triangle fan per marching-squares case, vertices welded by corner/edge key so the mesh is
 * indexed. `y` is the water level: 0 for the sea, the lake level for lakes, and the surface height for
 * rivers. The edge is the terrain's own waterline, so the sea meets the beach instead of stopping on a
 * lattice line.
 */
export function buildWaterGeometry(hf: TerrainHeightfield): THREE.BufferGeometry {
  const n = hf.n;
  const cell = hf.cell;
  const field = waterField(hf);
  const h = hf.data.heights;

  const pos: number[] = [];
  const idx: number[] = [];
  const cornerId = new Map<number, number>();
  const edgeId = new Map<number, number>();
  /** edge ids live in their own key space: a shared key welded an edge crossing onto a cell corner */
  const EDGE = 0x8000_0000;

  const corner = (k: number): number => {
    const got = cornerId.get(k);
    if (got !== undefined) return got;
    const id = pos.length / 3;
    pos.push((k % n) * cell, field.level[k]!, Math.floor(k / n) * cell);
    cornerId.set(k, id);
    return id;
  };
  /** kind 0 = A-B (horizontal), 1 = A-D (vertical); the crossing is placed on the ground contour */
  const edge = (kind: number, i: number, j: number, level: number): number => {
    const key = EDGE + kind * n * n + j * n + i;
    const got = edgeId.get(key);
    if (got !== undefined) return got;
    const ka = j * n + i;
    const kb = kind === 0 ? ka + 1 : ka + n;
    const t = edgeT(level, h[ka]!, h[kb]!);
    const id = pos.length / 3;
    if (kind === 0) pos.push((i + t) * cell, level, j * cell);
    else pos.push(i * cell, level, (j + t) * cell);
    edgeId.set(key, id);
    return id;
  };
  const tri = (a: number, b: number, c: number): void => {
    if (a === b || b === c || a === c) return;
    const ax = pos[a * 3]!;
    const az = pos[a * 3 + 2]!;
    const bx = pos[b * 3]!;
    const bz = pos[b * 3 + 2]!;
    const cx = pos[c * 3]!;
    const cz = pos[c * 3 + 2]!;
    // The marching-squares cases do not all share a vertex order. Normalize every non-degenerate
    // triangle to an upward normal so FrontSide culling shows all of the sea/lake from above.
    const normalY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    if (normalY > 1e-8) idx.push(a, b, c);
    else if (normalY < -1e-8) idx.push(a, c, b);
  };
  const quad = (a: number, b: number, c: number, e: number): void => {
    tri(a, b, c);
    tri(a, c, e);
  };

  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const ka = j * n + i;
      const kb = ka + 1;
      const kc = ka + n + 1;
      const kd = ka + n;
      const wa = field.wet[ka]!;
      const wb = field.wet[kb]!;
      const wc = field.wet[kc]!;
      const wd = field.wet[kd]!;
      const code = (wa ? 8 : 0) | (wb ? 4 : 0) | (wc ? 2 : 0) | (wd ? 1 : 0);
      if (code === 0) continue;
      const level = wa ? field.level[ka]! : wb ? field.level[kb]! : wc ? field.level[kc]! : field.level[kd]!;
      const A = () => corner(ka);
      const B = () => corner(kb);
      const C = () => corner(kc);
      const E = () => corner(kd);
      const e0 = () => edge(0, i, j, level);
      const e1 = () => edge(1, i + 1, j, level);
      const e2 = () => edge(0, i, j + 1, level);
      const e3 = () => edge(1, i, j, level);
      switch (code) {
        case 15:
          quad(A(), B(), C(), E());
          break;
        case 1:
          tri(E(), e2(), e3());
          break;
        case 2:
          tri(C(), e1(), e2());
          break;
        case 3:
          quad(e1(), C(), E(), e3());
          break;
        case 4:
          tri(B(), e0(), e1());
          break;
        case 6:
          quad(e0(), B(), C(), e2());
          break;
        case 7:
          // B, C, D wet: pentagon e0, B, C, D, e3 (a slice from A leaves a triangle over dry land)
          tri(e0(), B(), C());
          tri(e0(), C(), E());
          tri(e0(), E(), e3());
          break;
        case 8:
          tri(A(), e0(), e3());
          break;
        case 9:
          quad(A(), e0(), e2(), E());
          break;
        case 11:
          // A, C, D wet with B dry: the pentagon is A, e0, e1, C, D (a fan from A). The mirror image,
          // case 13, is the one that cuts B-C and C-D — they were sharing a branch, so every cell with a
          // single dry corner at B used that dry corner as a vertex and the water climbed the bank.
          tri(A(), e0(), e1());
          tri(A(), e1(), C());
          tri(A(), C(), E());
          break;
        case 12:
          quad(A(), B(), e1(), e3());
          break;
        case 13:
          tri(A(), B(), e1());
          tri(A(), e1(), e2());
          tri(A(), e2(), E());
          break;
        case 14:
          tri(A(), B(), C());
          tri(A(), C(), e2());
          tri(A(), e2(), e3());
          break;
        case 5:
          // saddle: the two wet corners keep their own triangle
          tri(B(), e0(), e1());
          tri(E(), e2(), e3());
          break;
        default:
          // code 10, the mirrored saddle
          tri(A(), e0(), e3());
          tri(C(), e1(), e2());
          break;
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(WORLD_SIZE / 2, 0, WORLD_SIZE / 2), WORLD_SIZE);
  return g;
}
