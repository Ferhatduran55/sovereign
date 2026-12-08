/**
 * Deterministic world generation: coherent mountain chains, erosion, watershed rivers carved into the
 * heightfield, lakes, Voronoi province graph (logic only), settlements, roads and bridges.
 */
import { Delaunay } from 'd3-delaunay';
import { MARCH_MAX_HEIGHT, MARCH_MAX_SLOPE, NAV_CELL, NAV_N, RASTER_N, SEA_LEVEL, WORLD_SIZE } from '../../shared/types/world';
import type {
  BridgeSite, Biome, CultureId, GeometryPacket, HeightfieldData, LakeInfo, ProvinceGeo, ProvinceScale, RiverPath, RiverPoint, RoadPath, SettlementKind, Vec2, WorldType,
} from '../../shared/types/world';
import { MinHeap, Rng, clamp, fbm, lerp, ridged, smoothstep } from '../../shared/util/math';
import { generateName } from '../../shared/util/names';
import { Pathfinder } from './Pathfinder';
import { TerrainHeightfield, allocateHeightfield } from './TerrainHeightfield';

export interface WorldGenParams {
  seed: number;
  provinceCount: number;
  cityCount: number;
  villagesPerCity: number;
  realmCount: number;
  worldType?: WorldType;
  waterRatio?: number;
  riverDensity?: number;
  lakeDensity?: number;
  provinceScale?: ProvinceScale;
  playerCulture?: CultureId;
  /** menu-background mode: skips roads */
  light?: boolean;
}

export interface GeoCore {
  seed: number;
  checksum: number;
  hf: TerrainHeightfield;
  provinces: ProvinceGeo[];
  sites: number[];
  delaunay: Delaunay<Delaunay.Point>;
  rivers: RiverPath[];
  lakes: LakeInfo[];
  roads: RoadPath[];
  bridges: BridgeSite[];
  raster: Uint16Array;
  realmStarts: number[];
  startOwners: number[];
  throneProvince: number;
}
export interface WorldGeometry extends GeoCore {
  pathfinder: Pathfinder;
}
export type Progress = (stage: string, pct: number) => void;

/* ------------------------------------------------------------------ terrain */
function distSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function genBase(d: HeightfieldData, seed: number, rng: Rng, worldType: WorldType, waterRatio: number): void {
  const n = d.n;
  const chains: number[][] = [];
  const widths: number[] = [];
  const strengths: number[] = [];
  const nc = (worldType === 'highlands' ? 7 : 5) + rng.int(0, 2);
  for (let c = 0; c < nc; c++) {
    let x = rng.range(0.24, 0.76);
    let z = rng.range(0.24, 0.76);
    let a = rng.range(0, Math.PI * 2);
    const pts = [x, z];
    const segs = rng.int(6, 9);
    for (let s = 0; s < segs; s++) {
      a += rng.range(-0.65, 0.65);
      const len = rng.range(0.06, 0.11);
      x += Math.cos(a) * len;
      z += Math.sin(a) * len;
      pts.push(x, z);
    }
    chains.push(pts);
    widths.push(rng.range(0.032, 0.058));
    strengths.push(rng.range(0.72, worldType === 'highlands' ? 1.15 : 1));
  }
  const rot = rng.range(0, Math.PI);
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const sx = rng.range(0.68, 1.32);
  const sz = rng.range(0.68, 1.32);
  const lobes: { x: number; z: number; r: number }[] = [];
  const nl = worldType === 'archipelago' ? 9 : worldType === 'twin' ? 2 : 4;
  for (let l = 0; l < nl; l++) {
    if (worldType === 'twin') {
      lobes.push({ x: l === 0 ? 0.31 : 0.69, z: l === 0 ? rng.range(0.36, 0.56) : rng.range(0.44, 0.64), r: rng.range(0.26, 0.34) });
    } else if (worldType === 'archipelago') {
      lobes.push({ x: rng.range(0.18, 0.82), z: rng.range(0.18, 0.82), r: rng.range(0.11, 0.2) });
    } else {
      lobes.push({ x: rng.range(0.28, 0.72), z: rng.range(0.28, 0.72), r: rng.range(0.24, 0.38) });
    }
  }
  const waterBias = (0.45 - clamp(waterRatio, 0.15, 0.78)) * 0.72;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const nx = i / (n - 1);
      const nz = j / (n - 1);
      const wx = nx + 0.08 * fbm(nx * 3.1, nz * 3.1, seed + 1, 3);
      const wz = nz + 0.08 * fbm(nx * 3.1 + 9.2, nz * 3.1 + 4.7, seed + 2, 3);
      const dx = wx - 0.5;
      const dz = wz - 0.5;
      const rx = (dx * cosR - dz * sinR) * sx;
      const rz = (dx * sinR + dz * cosR) * sz;
      const rAniso = Math.hypot(rx, rz) * 2;
      const rIso = Math.hypot(dx, dz) * 2;
      let lobeMax = -1;
      for (const lb of lobes) {
        const dL = Math.hypot(wx - lb.x, wz - lb.z) / lb.r;
        lobeMax = Math.max(lobeMax, 0.85 - dL * 0.82);
      }
      let L: number;
      switch (worldType) {
        case 'pangaea':
          L = 0.96 - rAniso * 0.76 + 0.36 * fbm(wx * 2.5, wz * 2.5, seed + 3, 5);
          break;
        case 'archipelago':
          L = Math.max(lobeMax, 0.52 - rIso * 0.48) + 0.48 * fbm(wx * 5.2, wz * 5.2, seed + 3, 5) - 0.18;
          break;
        case 'twin': {
          const strait = Math.exp(-Math.pow((wx - 0.5 + 0.06 * Math.sin(wz * 8)) / 0.075, 2)) * 0.55;
          L = lobeMax + 0.32 * fbm(wx * 3.0, wz * 3.0, seed + 3, 5) - strait;
          break;
        }
        case 'inland_sea': {
          const ring = 0.66 - Math.abs(rIso - 0.54) * 1.45;
          L = ring + 0.36 * fbm(wx * 2.9, wz * 2.9, seed + 3, 5);
          break;
        }
        case 'highlands':
          L = 0.88 - rAniso * 0.6 + 0.35 * fbm(wx * 2.8, wz * 2.8, seed + 3, 5);
          break;
        default: // 'continent' — multi-lobed irregular continent
          L = Math.max(0.76 - rAniso * 0.72, lobeMax) + 0.36 * fbm(wx * 2.9, wz * 2.9, seed + 3, 5);
      }
      L += waterBias;
      const edgeDist = Math.min(nx, 1 - nx, nz, 1 - nz);
      const edgeTaper = smoothstep(0.025, 0.14, edgeDist);
      L = lerp(-0.55, L, edgeTaper);

      let infl = 0;
      for (let c = 0; c < nc; c++) {
        const p = chains[c]!;
        let dmin = 9;
        for (let k = 0; k + 3 < p.length; k += 2) dmin = Math.min(dmin, distSeg(wx, wz, p[k]!, p[k + 1]!, p[k + 2]!, p[k + 3]!));
        infl = Math.max(infl, strengths[c]! * Math.exp(-((dmin / widths[c]!) ** 2)));
      }
      const crest = 0.3 + 0.7 * ridged(wx * 8, wz * 8, seed + 5, 4);
      const ridgeMask = smoothstep(0.25, 0.75, fbm(wx * 2, wz * 2, seed + 7, 2) * 0.5 + 0.5);
      const mBoost = worldType === 'highlands' ? 1.25 : 1;
      const M = (infl * crest + 0.3 * ridgeMask * ridged(wx * 5, wz * 5, seed + 6, 3) * smoothstep(0.25, 0.5, L)) * mBoost;
      const landW = smoothstep(0, 0.14, L);
      const hills = 8 * (fbm(wx * 10, wz * 10, seed + 4, 4) * 0.5 + 0.5) + 3 * (fbm(wx * 24, wz * 24, seed + 8, 2) * 0.5 + 0.5);
      let h: number;
      if (L > 0) h = 1.2 * smoothstep(0, 0.1, L) + 5 * smoothstep(0, 0.7, L) + hills * landW + 80 * M * smoothstep(0.03, 0.22, L);
      else h = -16 * (1 - Math.exp(L * 6));
      d.heights[j * n + i] = h;
      d.moisture[j * n + i] = clamp(0.5 + 0.55 * fbm(nx * 3.4, nz * 3.4, seed + 11, 4) + 0.1 * (1 - smoothstep(0, 10, h)) - 0.12 * smoothstep(30, 60, h), 0, 1);
    }
  }
}

function erode(h: Float32Array, n: number, iters: number): void {
  const tmp = new Float32Array(h.length);
  const talus = 3.3;
  const nb = [1, -1, n, -n];
  for (let it = 0; it < iters; it++) {
    tmp.set(h);
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const k = j * n + i;
        const hc = h[k]!;
        if (hc <= 0.2) continue;
        for (let q = 0; q < 4; q++) {
          const diff = hc - h[k + nb[q]!]!;
          if (diff > talus) {
            const m = (diff - talus) * 0.18;
            tmp[k] -= m;
            tmp[k + nb[q]!] += m;
          }
        }
      }
    }
    h.set(tmp);
  }
}

function chaikin(pts: RiverPoint[], iters: number): RiverPoint[] {
  let p = pts;
  for (let it = 0; it < iters; it++) {
    if (p.length < 3) return p;
    const out: RiverPoint[] = [p[0]!];
    for (let i = 0; i + 1 < p.length; i++) {
      const a = p[i]!;
      const b = p[i + 1]!;
      out.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25, w: a.w * 0.75 + b.w * 0.25, h: 0 });
      out.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75, w: a.w * 0.25 + b.w * 0.75, h: 0 });
    }
    out.push(p[p.length - 1]!);
    p = out;
  }
  return p;
}

interface Hydro {
  rivers: RiverPath[];
  lakes: LakeInfo[];
}

/** Priority-flood watershed: rivers start at high springs, wind naturally, avoid hugging shores, and join seamlessly. */
function hydrology(d: HeightfieldData, hf: TerrainHeightfield, seed: number, riverDensity: number, lakeDensity: number): Hydro {
  const R = NAV_N;
  const len = R * R;
  const hn = d.n;
  const H = new Float32Array(len);
  const M = new Float32Array(len);
  for (let j = 0; j < R; j++) {
    for (let i = 0; i < R; i++) {
      let s = 0;
      let m = 0;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const q = clamp(j * 2 + dj, 0, hn - 1) * hn + clamp(i * 2 + di, 0, hn - 1);
          s += d.heights[q]!;
          m += d.moisture[q]!;
        }
      H[j * R + i] = s / 9;
      M[j * R + i] = m / 9;
    }
  }
  const filled = Float32Array.from(H);
  const recv = new Int32Array(len).fill(-1);
  const closed = new Uint8Array(len);
  const heap = new MinHeap();
  for (let j = 0; j < R; j++)
    for (let i = 0; i < R; i++) {
      const k = j * R + i;
      if (H[k]! <= 0.05 || i === 0 || j === 0 || i === R - 1 || j === R - 1) {
        closed[k] = 1;
        heap.push(k, filled[k]!);
      }
    }
  const ox = [1, -1, 0, 0, 1, 1, -1, -1];
  const oy = [0, 0, 1, -1, 1, -1, 1, -1];
  while (heap.size > 0) {
    const c = heap.pop();
    const ci = c % R;
    const cj = (c / R) | 0;
    for (let q = 0; q < 8; q++) {
      const ni = ci + ox[q]!;
      const nj = cj + oy[q]!;
      if (ni < 0 || nj < 0 || ni >= R || nj >= R) continue;
      const nk = nj * R + ni;
      if (closed[nk]) continue;
      closed[nk] = 1;
      recv[nk] = c;
      const wind = 0.5 + 0.5 * fbm(ni * 0.14, nj * 0.14, seed + 41, 2);
      filled[nk] = Math.max(H[nk]!, filled[c]! + (q >= 4 ? 0.0028 : 0.002) + wind * 0.0022);
      heap.push(nk, filled[nk]!);
    }
  }
  // lakes
  const lakeCell = new Uint8Array(len);
  const lakeIdCell = new Int32Array(len).fill(-1);
  const lakes: LakeInfo[] = [];
  if (lakeDensity > 0.05) {
    const lakeThresh = clamp(1.1 / clamp(lakeDensity, 0.25, 2.2), 0.45, 2.6);
    const minLakeCells = lakeDensity > 1.25 ? 3 : 5;
    const seen = new Uint8Array(len);
    for (let k = 0; k < len; k++) {
      if (seen[k] || H[k]! <= 0.4 || filled[k]! - H[k]! <= lakeThresh) continue;
      const comp: number[] = [];
      const stack = [k];
      seen[k] = 1;
      while (stack.length) {
        const c = stack.pop()!;
        comp.push(c);
        const ci = c % R;
        const cj = (c / R) | 0;
        for (let q = 0; q < 4; q++) {
          const ni = ci + ox[q]!;
          const nj = cj + oy[q]!;
          if (ni < 0 || nj < 0 || ni >= R || nj >= R) continue;
          const nk = nj * R + ni;
          if (seen[nk] || H[nk]! <= 0.4 || filled[nk]! - H[nk]! <= lakeThresh) continue;
          seen[nk] = 1;
          stack.push(nk);
        }
      }
      if (comp.length < minLakeCells) continue;
      let level = 0;
      let cx = 0;
      let cz = 0;
      for (const c of comp) {
        level += filled[c]!;
        cx += (c % R) * NAV_CELL;
        cz += ((c / R) | 0) * NAV_CELL;
      }
      level /= comp.length;
      const lid = lakes.length;
      for (const c of comp) {
        lakeCell[c] = 1;
        lakeIdCell[c] = lid;
        const ci = (c % R) * 2;
        const cj = ((c / R) | 0) * 2;
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) {
            const q = clamp(cj + dj, 0, hn - 1) * hn + clamp(ci + di, 0, hn - 1);
            if (level > d.heights[q]!) d.waterSurface[q] = level;
          }
      }
      lakes.push({ id: lid, x: cx / comp.length, z: cz / comp.length, level, radius: Math.sqrt(comp.length) * NAV_CELL * 0.6 });
    }
  }
  // distance to nearest sea or lake cell (to prevent shore-hugging rivers)
  const coastDist = new Int16Array(len).fill(999);
  const cq: number[] = [];
  for (let k = 0; k < len; k++) {
    if (H[k]! <= 0.4 || lakeCell[k]) {
      coastDist[k] = 0;
      cq.push(k);
    }
  }
  for (let qi = 0; qi < cq.length; qi++) {
    const c = cq[qi]!;
    const ci = c % R;
    const cj = (c / R) | 0;
    const nd = coastDist[c]! + 1;
    for (let q = 0; q < 4; q++) {
      const ni = ci + ox[q]!;
      const nj = cj + oy[q]!;
      if (ni < 0 || nj < 0 || ni >= R || nj >= R) continue;
      const nk = nj * R + ni;
      if (nd < coastDist[nk]!) {
        coastDist[nk] = nd;
        cq.push(nk);
      }
    }
  }
  // accumulation
  const acc = new Float32Array(len);
  for (let k = 0; k < len; k++) acc[k] = H[k]! > 0.4 ? 0.6 + 0.9 * M[k]! : 0;
  const order = new Int32Array(len);
  for (let k = 0; k < len; k++) order[k] = k;
  order.sort((a, b) => filled[b]! - filled[a]!);
  for (let q = 0; q < len; q++) {
    const c = order[q]!;
    const r = recv[c]!;
    if (r >= 0) acc[r] += acc[c]!;
  }
  const T = Math.round(80 / clamp(riverDensity, 0.25, 2.2));
  const isRiver = (k: number): boolean => acc[k]! >= T && H[k]! > 0.4 && !lakeCell[k];
  const bestDonor = new Int32Array(len).fill(-1);
  const bestAcc = new Float32Array(len);
  const hasDonor = new Uint8Array(len);
  for (let k = 0; k < len; k++) {
    const r = recv[k]!;
    if (r < 0) continue;
    if (H[k]! > 0.4 && acc[k]! > bestAcc[r]!) {
      bestAcc[r] = acc[k]!;
      bestDonor[r] = k;
    }
    if (isRiver(k) && isRiver(r)) hasDonor[r] = 1;
  }
  const heads: number[] = [];
  for (let k = 0; k < len; k++) if (isRiver(k) && !hasDonor[k] && coastDist[k]! > 2) heads.push(k);
  heads.sort((a, b) => H[b]! - H[a]!);
  const visitedRiver = new Int32Array(len).fill(-1);
  const rivers: RiverPath[] = [];
  const orig = Float32Array.from(d.heights);
  for (const head of heads) {
    if (visitedRiver[head]! >= 0) continue;
    const up: number[] = [];
    let cur = head;
    for (let s = 0; s < 26; s++) {
      const dn = bestDonor[cur]!;
      if (dn < 0 || visitedRiver[dn]! >= 0 || H[dn]! <= 0.4 || lakeCell[dn] || coastDist[dn]! <= 1) break;
      up.push(dn);
      cur = dn;
    }
    const cells = up.reverse();
    cells.push(head);
    let mouth: RiverPath['mouth'] = 'edge';
    let targetRiverId = -1;
    let targetLakeId = -1;
    let shoreRun = 0;
    const inRun = new Set<number>(cells);
    cur = head;
    for (let s = 0; s < 800; s++) {
      let nx = recv[cur]!;
      if (coastDist[cur]! <= 2 && H[cur]! > 0.4) {
        shoreRun++;
        if (shoreRun >= 2) {
          // Turn straight into nearest sea/lake instead of hugging the shore
          const ci = cur % R;
          const cj = (cur / R) | 0;
          let bestShore = -1;
          let bd = coastDist[cur]!;
          for (let q = 0; q < 8; q++) {
            const ni = ci + ox[q]!;
            const nj = cj + oy[q]!;
            if (ni < 0 || nj < 0 || ni >= R || nj >= R) continue;
            const candK = nj * R + ni;
            if (!inRun.has(candK) && coastDist[candK]! < bd) {
              bd = coastDist[candK]!;
              bestShore = candK;
            }
          }
          if (bestShore >= 0) nx = bestShore;
        }
      } else {
        shoreRun = 0;
      }
      if (nx < 0 || inRun.has(nx)) break;
      inRun.add(nx);
      cells.push(nx);
      if (H[nx]! <= 0.4) {
        mouth = 'sea';
        break;
      }
      if (lakeCell[nx]) {
        mouth = 'lake';
        targetLakeId = lakeIdCell[nx]!;
        break;
      }
      if (visitedRiver[nx]! >= 0) {
        mouth = 'river';
        targetRiverId = visitedRiver[nx]!;
        break;
      }
      cur = nx;
    }
    const rid = rivers.length;
    for (const c of cells) visitedRiver[c] = rid;
    if (cells.length < 4) continue;
    let pts: RiverPoint[] = cells.map((c) => ({
      x: (c % R) * NAV_CELL,
      z: ((c / R) | 0) * NAV_CELL,
      w: clamp(3 + 0.42 * Math.sqrt(acc[c]!), 3, 20),
      h: 0,
    }));
    // Organic meandering on flat terrain (tapered to 0 at spring and mouth)
    const rawPts = pts.map((pt) => ({ ...pt }));
    for (let i = 1; i + 1 < rawPts.length; i++) {
      const a = rawPts[i - 1]!;
      const b = rawPts[i + 1]!;
      const p = rawPts[i]!;
      let tx = b.x - a.x;
      let tz = b.z - a.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const flat = 1 - smoothstep(0.14, 0.46, hf.getSlope(p.x, p.z));
      const endTaper = smoothstep(0, 3, i) * smoothstep(0, 3, rawPts.length - 1 - i);
      const disp = (fbm(p.x * 0.018, p.z * 0.018, seed + 77 + rid * 13, 2) * 14 + Math.sin(i * 0.6 + rid * 1.9) * 5) * flat * endTaper;
      const nx = clamp(p.x - tz * disp, 10, WORLD_SIZE - 10);
      const nz = clamp(p.z + tx * disp, 10, WORLD_SIZE - 10);
      if (hf.getHeight(nx, nz) > 0.6 && hf.waterDepth(nx, nz) <= 0.05) {
        pts[i]!.x = nx;
        pts[i]!.z = nz;
      }
    }
    pts = chaikin(pts, 2);
    let hPrev = 1e9;
    for (const p of pts) {
      hPrev = Math.min(hPrev, hf.getHeight(p.x, p.z) - 0.25);
      p.h = hPrev;
    }
    // Seamless confluence or sea/lake mouth stitching
    if (mouth === 'river' && targetRiverId >= 0 && rivers[targetRiverId]) {
      const parent = rivers[targetRiverId]!;
      const last = pts[pts.length - 1]!;
      let bestIdx = 0;
      let bd = 1e18;
      for (let k = 0; k < parent.points.length; k++) {
        const pp = parent.points[k]!;
        const dd = Math.hypot(pp.x - last.x, pp.z - last.z);
        if (dd < bd) {
          bd = dd;
          bestIdx = k;
        }
      }
      const join = parent.points[bestIdx]!;
      last.x = join.x;
      last.z = join.z;
      last.h = join.h;
      last.w = Math.min(join.w, Math.max(last.w, join.w * 0.8));
      // Blend heights smoothly over the last 3 points to match parent surface
      const nPts = pts.length;
      for (let k = Math.max(0, nPts - 4); k < nPts - 1; k++) {
        const t = (k - Math.max(0, nPts - 4) + 1) / 4;
        pts[k]!.h = lerp(pts[k]!.h, join.h, t * 0.7);
      }
      if (bestIdx + 1 < parent.points.length) {
        const nextP = parent.points[bestIdx + 1]!;
        pts.push({ x: lerp(join.x, nextP.x, 0.7), z: lerp(join.z, nextP.z, 0.7), w: last.w, h: nextP.h });
      }
    } else if (mouth === 'sea' || mouth === 'lake') {
      const mouthH = mouth === 'lake' && targetLakeId >= 0 ? lakes[targetLakeId]!.level : SEA_LEVEL;
      const nPts = pts.length;
      const p1 = pts[nPts - 2]!;
      const p2 = pts[nPts - 1]!;
      let tx = p2.x - p1.x;
      let tz = p2.z - p1.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      for (let k = Math.max(0, nPts - 4); k < nPts; k++) {
        const t = (k - Math.max(0, nPts - 4) + 1) / 4;
        pts[k]!.h = lerp(pts[k]!.h, mouthH, t);
      }
      p2.h = mouthH;
      pts.push(
        { x: clamp(p2.x + tx * 6.5, 0, WORLD_SIZE), z: clamp(p2.z + tz * 6.5, 0, WORLD_SIZE), w: p2.w * 1.2, h: mouthH },
        { x: clamp(p2.x + tx * 13.5, 0, WORLD_SIZE), z: clamp(p2.z + tz * 13.5, 0, WORLD_SIZE), w: p2.w * 1.38, h: mouthH },
      );
    }
    const maxW = Math.max(...pts.map((p) => p.w));
    const river: RiverPath = { id: rid, points: pts, flow: acc[cells[cells.length - 1]!]!, major: maxW > 9, mouth };
    rivers.push(river);
    carveRiver(d, orig, river);
  }
  return { rivers, lakes };
}

function carveRiver(d: HeightfieldData, orig: Float32Array, r: RiverPath): void {
  const n = d.n;
  const cell = d.size / (n - 1);
  const pts = r.points;
  for (let s = 0; s + 1 < pts.length; s++) {
    const a = pts[s]!;
    const b = pts[s + 1]!;
    const segLen = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const tx = (b.x - a.x) / segLen;
    const tz = (b.z - a.z) / segLen;
    const steps = Math.max(1, Math.ceil(segLen / 2));
    for (let q = 0; q < steps; q++) {
      const t = q / steps;
      const x = lerp(a.x, b.x, t);
      const z = lerp(a.z, b.z, t);
      const w = lerp(a.w, b.w, t);
      const h = lerp(a.h, b.h, t);
      const bed = h - (0.9 + 0.04 * w);
      const rad = 1.8 * w + 6;
      const i0 = Math.max(0, Math.floor((x - rad) / cell));
      const i1 = Math.min(n - 1, Math.ceil((x + rad) / cell));
      const j0 = Math.max(0, Math.floor((z - rad) / cell));
      const j1 = Math.min(n - 1, Math.ceil((z + rad) / cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const dist = Math.hypot(i * cell - x, j * cell - z);
          if (dist > rad) continue;
          const k = j * n + i;
          if (orig[k]! > 0.1) {
            const tt = smoothstep(0.28 * w, 0.95 * w + 2.5, dist);
            const target = bed + (orig[k]! - bed) * tt;
            if (target < d.heights[k]!) d.heights[k] = target;
          }
          const mo = 0.55 + 0.4 * Math.exp(-dist / 16);
          if (mo > d.moisture[k]!) d.moisture[k] = Math.min(1, mo);
          if (dist < 0.5 * w + 0.6 && orig[k]! > 0.05) {
            const ws = d.waterSurface[k]!;
            if (Number.isNaN(ws) || h > ws) d.waterSurface[k] = h;
            d.flowX[k] = (tx * w) / 24;
            d.flowZ[k] = (tz * w) / 24;
          }
        }
      }
    }
  }
}

function computeForest(d: HeightfieldData, hf: TerrainHeightfield, seed: number): void {
  const n = d.n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = i * hf.cell;
      const z = j * hf.cell;
      const h = d.heights[k]!;
      if (h < 0.8) {
        d.forest[k] = 0;
        continue;
      }
      const s = hf.getSlope(x, z);
      const patch = 0.55 + 0.45 * fbm(x * 0.012, z * 0.012, seed + 21, 3);
      const f = smoothstep(0.38, 0.72, d.moisture[k]!) * (1 - smoothstep(22, 34, h)) * (1 - smoothstep(0.45, 0.85, s)) * patch;
      d.forest[k] = clamp(f * 1.25, 0, 1);
    }
  }
}

/* ------------------------------------------------------------------ provinces */
function flatten(d: HeightfieldData, x: number, z: number, r1: number, r2: number, h0: number): void {
  const n = d.n;
  const cell = d.size / (n - 1);
  const i0 = Math.max(0, Math.floor((x - r2) / cell));
  const i1 = Math.min(n - 1, Math.ceil((x + r2) / cell));
  const j0 = Math.max(0, Math.floor((z - r2) / cell));
  const j1 = Math.min(n - 1, Math.ceil((z + r2) / cell));
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const dist = Math.hypot(i * cell - x, j * cell - z);
      if (dist > r2) continue;
      const t = 1 - smoothstep(r1, r2, dist);
      const k = j * n + i;
      d.heights[k] = lerp(d.heights[k]!, h0, t);
      d.forest[k] = d.forest[k]! * (1 - clamp(t * 1.6, 0, 1));
    }
}

function riverNear(d: HeightfieldData, x: number, z: number): number {
  const n = d.n;
  const cell = d.size / (n - 1);
  const i = clamp(Math.floor(x / cell), 0, n - 2);
  const j = clamp(Math.floor(z / cell), 0, n - 2);
  let m = 0;
  for (let dj = 0; dj <= 1; dj++)
    for (let di = 0; di <= 1; di++) {
      const k = (j + dj) * n + i + di;
      m = Math.max(m, Math.hypot(d.flowX[k]!, d.flowZ[k]!));
    }
  return m;
}

const FG = 256;
const FG_CELL = WORLD_SIZE / FG;

function buildProvinces(p: WorldGenParams, d: HeightfieldData, hf: TerrainHeightfield, rivers: RiverPath[], rng: Rng) {
  const R = NAV_N;
  const fgLen = FG * FG;
  // 1. Rasterize river centerlines as watertight 4-connected barriers on FG x FG
  const riverWall = new Uint8Array(fgLen);
  const markWall = (fi: number, fj: number): void => {
    if (fi < 0 || fj < 0 || fi >= FG || fj >= FG) return;
    const x = (fi + 0.5) * FG_CELL;
    const z = (fj + 0.5) * FG_CELL;
    if (hf.getHeight(x, z) > 0.35 && hf.waterDepth(x, z) <= 0.15) riverWall[fj * FG + fi] = 1;
  };
  for (const r of rivers) {
    for (let s = 0; s + 1 < r.points.length; s++) {
      const a = r.points[s]!;
      const b = r.points[s + 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (FG_CELL * 0.45)));
      let prevI = -1;
      let prevJ = -1;
      for (let q = 0; q <= steps; q++) {
        const x = lerp(a.x, b.x, q / steps);
        const z = lerp(a.z, b.z, q / steps);
        const fi = clamp(Math.floor(x / FG_CELL), 0, FG - 1);
        const fj = clamp(Math.floor(z / FG_CELL), 0, FG - 1);
        markWall(fi, fj);
        if (prevI >= 0 && prevI !== fi && prevJ !== fj) markWall(prevI, fj);
        prevI = fi;
        prevJ = fj;
      }
    }
  }

  // 2. Dry land cells & river-separated connected components
  const fgDry = new Uint8Array(fgLen);
  for (let fj = 0; fj < FG; fj++) {
    for (let fi = 0; fi < FG; fi++) {
      const k = fj * FG + fi;
      if (riverWall[k]) continue;
      const x = (fi + 0.5) * FG_CELL;
      const z = (fj + 0.5) * FG_CELL;
      if (hf.getHeight(x, z) > 0.65 && hf.waterDepth(x, z) <= 0.05) fgDry[k] = 1;
    }
  }
  const fgComp = new Int32Array(fgLen).fill(-1);
  const comps: number[][] = [];
  for (let k = 0; k < fgLen; k++) {
    if (!fgDry[k] || fgComp[k]! >= 0) continue;
    const cid = comps.length;
    const cells: number[] = [];
    const stack = [k];
    fgComp[k] = cid;
    while (stack.length) {
      const c = stack.pop()!;
      cells.push(c);
      const ci = c % FG;
      const cj = (c / FG) | 0;
      const nbs = [ci > 0 ? c - 1 : -1, ci < FG - 1 ? c + 1 : -1, cj > 0 ? c - FG : -1, cj < FG - 1 ? c + FG : -1];
      for (const nk of nbs) if (nk >= 0 && fgDry[nk] && fgComp[nk]! < 0) {
        fgComp[nk] = cid;
        stack.push(nk);
      }
    }
    comps.push(cells);
  }
  const validComps = comps.map((c, id) => ({ id, cells: c })).filter((x) => x.cells.length >= 6);
  const dryTotal = validComps.reduce((s, x) => s + x.cells.length, 0);
  const scaleBase = p.provinceScale === 'small' ? 180 : p.provinceScale === 'large' ? 520 : p.provinceScale === 'grand' ? 700 : 340;
  const landFrac = dryTotal / fgLen;
  const targetCount = p.light ? p.provinceCount : clamp(Math.round(scaleBase * clamp(landFrac / 0.55, 0.45, 1.35)), 60, 750);

  // 3. Distribute blue-noise province seeds proportionally across river-bounded landmasses
  const sites: number[] = [];
  const siteComp: number[] = [];
  const seedCells: number[] = [];
  for (const vc of validComps) {
    const quota = clamp(Math.round((vc.cells.length / Math.max(1, dryTotal)) * targetCount), 1, Math.max(1, Math.floor(vc.cells.length / 5)));
    const pool = vc.cells.filter((k) => hf.getHeight(((k % FG) + 0.5) * FG_CELL, (Math.floor(k / FG) + 0.5) * FG_CELL) < 64);
    const src = pool.length >= quota ? pool : vc.cells;
    for (let s = 0; s < quota; s++) {
      let bx = 0;
      let bz = 0;
      let bk = src[0]!;
      let bd = -1;
      for (let c = 0; c < 12; c++) {
        const k = src[Math.floor(rng.next() * src.length)]!;
        const x = ((k % FG) + 0.5) * FG_CELL;
        const z = (Math.floor(k / FG) + 0.5) * FG_CELL;
        let md = 1e9;
        for (let q = 0; q < sites.length; q += 2) md = Math.min(md, Math.hypot(sites[q]! - x, sites[q + 1]! - z));
        if (md > bd) {
          bd = md;
          bx = x;
          bz = z;
          bk = k;
        }
      }
      sites.push(bx, bz);
      siteComp.push(vc.id);
      seedCells.push(bk);
    }
  }
  const count = siteComp.length;
  const delaunay = new Delaunay(Float64Array.from(sites));

  // 4. Multi-source BFS on FG x FG that NEVER crosses riverWall or water
  const fgProv = new Int16Array(fgLen).fill(-1);
  const runBfs = (): void => {
    fgProv.fill(-1);
    const fgDist = new Float32Array(fgLen).fill(1e9);
    const closed = new Uint8Array(fgLen);
    const pq = new MinHeap();
    for (let i = 0; i < count; i++) {
      const k = seedCells[i]!;
      fgProv[k] = i;
      fgDist[k] = 0;
      pq.push(k, 0);
    }
    const dx = [1, -1, 0, 0, 1, 1, -1, -1];
    const dz = [0, 0, 1, -1, 1, -1, 1, -1];
    while (pq.size > 0) {
      const c = pq.pop();
      if (closed[c]) continue;
      closed[c] = 1;
      const pid = fgProv[c]!;
      const cid = fgComp[c]!;
      const ci = c % FG;
      const cz = (c / FG) | 0;
      const sx = sites[pid * 2]!;
      const sz = sites[pid * 2 + 1]!;
      for (let q = 0; q < 8; q++) {
        const ni = ci + dx[q]!;
        const nj = cz + dz[q]!;
        if (ni < 0 || nj < 0 || ni >= FG || nj >= FG) continue;
        const nk = nj * FG + ni;
        if (closed[nk] || !fgDry[nk] || fgComp[nk] !== cid) continue;
        // prevent diagonal jump across a riverWall corner
        if (q >= 4 && (riverWall[cz * FG + ni] || riverWall[nj * FG + ci])) continue;
        const wx = (ni + 0.5) * FG_CELL;
        const wz = (nj + 0.5) * FG_CELL;
        const nd = Math.hypot(wx - sx, wz - sz);
        if (nd < fgDist[nk]!) {
          fgDist[nk] = nd;
          fgProv[nk] = pid;
          pq.push(nk, nd);
        }
      }
    }
  };
  runBfs();
  // One constrained Lloyd relaxation pass inside each river-bounded component
  const sx = new Float64Array(count);
  const sz = new Float64Array(count);
  const sc = new Float64Array(count);
  for (let k = 0; k < fgLen; k++) {
    const pid = fgProv[k]!;
    if (pid < 0) continue;
    sx[pid] += ((k % FG) + 0.5) * FG_CELL;
    sz[pid] += (Math.floor(k / FG) + 0.5) * FG_CELL;
    sc[pid] += 1;
  }
  for (let i = 0; i < count; i++) {
    if (sc[i]! <= 0) continue;
    const nx = sx[i]! / sc[i]!;
    const nz = sz[i]! / sc[i]!;
    const fi = clamp(Math.floor(nx / FG_CELL), 0, FG - 1);
    const fj = clamp(Math.floor(nz / FG_CELL), 0, FG - 1);
    const nk = fj * FG + fi;
    if (fgDry[nk] && fgComp[nk] === siteComp[i]) {
      sites[i * 2] = nx;
      sites[i * 2 + 1] = nz;
      seedCells[i] = nk;
    }
  }
  runBfs();
  // Assign riverWall cells to nearest adjacent land province so border sits on the river centerline
  const riverWallProv = new Int16Array(fgLen).fill(-1);
  for (let fj = 0; fj < FG; fj++) {
    for (let fi = 0; fi < FG; fi++) {
      const k = fj * FG + fi;
      if (!riverWall[k]) continue;
      const x = (fi + 0.5) * FG_CELL;
      const z = (fj + 0.5) * FG_CELL;
      let best = -1;
      let bd = 1e18;
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          const ni = fi + di;
          const nj = fj + dj;
          if (ni < 0 || nj < 0 || ni >= FG || nj >= FG) continue;
          const pid = fgProv[nj * FG + ni]!;
          if (pid < 0) continue;
          const dd = Math.hypot(sites[pid * 2]! - x, sites[pid * 2 + 1]! - z);
          if (dd < bd) {
            bd = dd;
            best = pid;
          }
        }
      }
      riverWallProv[k] = best;
    }
  }

  // 5. Build navProv, stats, and neighbor graph (including across rivers!)
  const navProv = new Int16Array(R * R).fill(-1);
  const landNav = new Uint8Array(R * R);
  const stats = Array.from({ length: count }, () => ({ n: 0, h: 0, hmax: 0, m: 0, f: 0, slope: 0, coast: 0, river: 0 }));
  for (let k = 0; k < R * R; k++) {
    const x = (k % R) * NAV_CELL;
    const z = ((k / R) | 0) * NAV_CELL;
    if (hf.getHeight(x, z) <= 0.65 || hf.waterDepth(x, z) > 0.05) continue;
    landNav[k] = 1;
    const fi = clamp(Math.floor(x / FG_CELL), 0, FG - 1);
    const fj = clamp(Math.floor(z / FG_CELL), 0, FG - 1);
    const fk = fj * FG + fi;
    let pid = fgProv[fk]!;
    if (pid < 0) pid = riverWallProv[fk]!;
    if (pid < 0) continue;
    navProv[k] = pid;
    const s = stats[pid]!;
    const h = hf.getHeight(x, z);
    s.n++;
    s.h += h;
    s.hmax = Math.max(s.hmax, h);
    s.m += hf.getMoisture(x, z);
    s.f += hf.getForest(x, z);
    s.slope += hf.getSlope(x, z);
    if (riverNear(d, x, z) > 0) s.river++;
  }
  const neighborSets: Set<number>[] = Array.from({ length: count }, () => new Set<number>());
  for (let fj = 0; fj < FG; fj++) {
    for (let fi = 0; fi < FG; fi++) {
      const k = fj * FG + fi;
      const a = fgProv[k]!;
      if (a < 0) continue;
      for (const [di, dj] of [[1, 0], [0, 1], [2, 0], [0, 2], [1, 1]] as const) {
        const ni = fi + di;
        const nj = fj + dj;
        if (ni >= FG || nj >= FG) continue;
        const b = fgProv[nj * FG + ni]!;
        if (b >= 0 && b !== a) {
          neighborSets[a]!.add(b);
          neighborSets[b]!.add(a);
        }
      }
      for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const ni = fi + di;
        const nj = fj + dj;
        if (ni >= 0 && nj >= 0 && ni < FG && nj < FG && !fgDry[nj * FG + ni] && !riverWall[nj * FG + ni]) stats[a]!.coast++;
      }
    }
  }
  for (let i = 0; i < count; i++) {
    if (neighborSets[i]!.size === 0) {
      let best = -1;
      let bd = 1e18;
      for (let j = 0; j < count; j++) {
        if (j === i) continue;
        const dd = Math.hypot(sites[i * 2]! - sites[j * 2]!, sites[i * 2 + 1]! - sites[j * 2 + 1]!);
        if (dd < bd) {
          bd = dd;
          best = j;
        }
      }
      if (best >= 0) {
        neighborSets[i]!.add(best);
        neighborSets[best]!.add(i);
      }
    }
  }
  const voronoi = delaunay.voronoi([0, 0, WORLD_SIZE, WORLD_SIZE]);
  const provinces: ProvinceGeo[] = [];
  const usedNames = new Set<string>();
  const nameCulture = p.playerCulture ?? 'feudal';
  for (let i = 0; i < count; i++) {
    const s = stats[i]!;
    const nn = Math.max(1, s.n);
    const avgH = s.h / nn;
    const m = s.m / nn;
    const f = s.f / nn;
    const sl = s.slope / nn;
    const coastal = s.coast > 0;
    let biome: Biome = 'plains';
    if (avgH > 36 || s.hmax > 62) biome = 'mountain';
    else if (avgH > 18 || sl > 0.4) biome = 'hills';
    else if (avgH < 3 && m > 0.74) biome = 'marsh';
    else if (m < 0.38) biome = 'steppe';
    else if (f > 0.4) biome = 'forest';
    else if (coastal && avgH < 6) biome = 'coast';
    let name = generateName(nameCulture, 'province', rng);
    let tries = 0;
    while (usedNames.has(name) && tries++ < 15) name = generateName(nameCulture, 'province', rng);
    if (usedNames.has(name)) name = `${name} ${i}`;
    usedNames.add(name);
    const poly = voronoi.cellPolygon(i);
    const flat: number[] = [];
    if (poly) for (const pt of poly) flat.push(Math.round(pt[0]! * 10) / 10, Math.round(pt[1]! * 10) / 10);
    provinces.push({
      id: i,
      name,
      x: sites[i * 2]!,
      z: sites[i * 2 + 1]!,
      polygon: flat,
      neighbors: [...neighborSets[i]!].sort((a, b) => a - b),
      area: s.n * NAV_CELL * NAV_CELL,
      biome,
      avgHeight: avgH,
      maxHeight: s.hmax,
      fertility: clamp(0.25 + m * 0.45 + (1 - Math.min(1, Math.abs(avgH - 9) / 40)) * 0.25 + (s.river > 0 ? 0.12 : 0) - (biome === 'mountain' ? 0.3 : 0), 0.1, 1),
      forest: f,
      coastal,
      riverAdj: s.river > 0,
      settlement: 'none',
      hubCity: -1,
      seatHeight: avgH,
    });
  }
  return { provinces, sites, delaunay, navProv, fgProv, fgComp, riverWall, riverWallProv, siteComp };
}

function chooseSeat(
  pr: ProvinceGeo,
  kind: SettlementKind,
  hf: TerrainHeightfield,
  d: HeightfieldData,
  fgProv: Int16Array,
): Vec2 | null {
  const clearR = kind === 'city' ? 17 : kind === 'castle' ? 12 : 9;
  let best: Vec2 | null = null;
  let bestScore = 1e18;
  const rings = [0, 7, 14, 21, 28, 36, 48, 60];
  for (const r of rings) {
    const pts = r === 0 ? 1 : 10;
    for (let a = 0; a < pts; a++) {
      const ang = (a / pts) * Math.PI * 2 + r * 0.7;
      const x = pr.x + Math.cos(ang) * r;
      const z = pr.z + Math.sin(ang) * r;
      if (x < 20 || z < 20 || x > WORLD_SIZE - 20 || z > WORLD_SIZE - 20) continue;
      const fi = clamp(Math.floor(x / FG_CELL), 0, FG - 1);
      const fj = clamp(Math.floor(z / FG_CELL), 0, FG - 1);
      if (fgProv[fj * FG + fi] !== pr.id) continue;
      const h = hf.getHeight(x, z);
      if (h < 1.3 || hf.waterDepth(x, z) > 0.05) continue;
      // a seat must be a place an army can stand: same slope/height law the pathfinder enforces
      if (h > MARCH_MAX_HEIGHT || hf.getSlope(x, z) > MARCH_MAX_SLOPE) continue;
      let ok = true;
      for (let q = 0; q < 8 && ok; q++) {
        const px = x + Math.cos((q / 8) * 6.283) * clearR;
        const pz = z + Math.sin((q / 8) * 6.283) * clearR;
        if (riverNear(d, px, pz) > 0 || hf.waterDepth(px, pz) > 0.1 || hf.getHeight(px, pz) < 0.9) ok = false;
      }
      if (!ok || riverNear(d, x, z) > 0) continue;
      const score = hf.getSlope(x, z) * 70 + r * 0.05 - (kind === 'castle' ? h * 0.15 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
    if (bestScore < 20 && r >= 14) break;
  }
  return best;
}

/* ------------------------------------------------------------------ main */
export function generateWorld(p: WorldGenParams, progress: Progress = () => undefined): WorldGeometry {
  const seed = p.seed | 0;
  const rng = new Rng(seed ^ 0x9e3779b9);
  const d = allocateHeightfield();
  const hf = new TerrainHeightfield(d);
  progress('terrain', 0.05);
  genBase(d, seed, rng, p.worldType ?? 'continent', p.waterRatio ?? 0.45);
  erode(d.heights, d.n, 3);
  progress('rivers', 0.2);
  const { rivers, lakes } = hydrology(d, hf, seed, p.riverDensity ?? 1, p.lakeDensity ?? 1);
  for (let k = 0; k < d.heights.length; k++) if (d.heights[k]! <= SEA_LEVEL && Number.isNaN(d.waterSurface[k]!)) d.waterSurface[k] = SEA_LEVEL;
  computeForest(d, hf, seed);
  progress('provinces', 0.4);
  const { provinces, sites, delaunay, navProv, fgProv, fgComp, riverWall, riverWallProv, siteComp } = buildProvinces(p, d, hf, rivers, rng);
  const count = provinces.length;

  // ---- settlements
  const cityTarget = Math.max(p.realmCount, Math.min(p.cityCount, Math.floor(count * 0.25)));
  const chosen: number[] = [];
  const order = provinces.map((pr) => pr.id).filter((id) => provinces[id]!.biome !== 'mountain');
  let first = order[0] ?? 0;
  let bestFert = -1;
  for (const id of order) if (provinces[id]!.fertility > bestFert && Math.hypot(provinces[id]!.x - WORLD_SIZE / 2, provinces[id]!.z - WORLD_SIZE / 2) < 500) {
    bestFert = provinces[id]!.fertility;
    first = id;
  }
  chosen.push(first);
  while (chosen.length < cityTarget && chosen.length < order.length) {
    let bi = -1;
    let bs = -1;
    for (const id of order) {
      if (chosen.includes(id)) continue;
      let md = 1e9;
      for (const c of chosen) md = Math.min(md, Math.hypot(provinces[id]!.x - provinces[c]!.x, provinces[id]!.z - provinces[c]!.z));
      const sc = md * (0.55 + provinces[id]!.fertility);
      if (sc > bs) {
        bs = sc;
        bi = id;
      }
    }
    if (bi < 0) break;
    chosen.push(bi);
  }
  for (const c of chosen) {
    provinces[c]!.settlement = 'city';
    provinces[c]!.hubCity = c;
  }
  // lesser settlements by graph distance
  for (const c of chosen) {
    const q = [c];
    const seenL = new Set<number>([c]);
    let placed = 0;
    for (let qi = 0; qi < q.length && placed < p.villagesPerCity; qi++) {
      for (const nb of provinces[q[qi]!]!.neighbors) {
        if (seenL.has(nb)) continue;
        seenL.add(nb);
        q.push(nb);
        const pr = provinces[nb]!;
        if (pr.settlement === 'none' && placed < p.villagesPerCity) {
          const rocky = pr.biome === 'hills' || pr.biome === 'mountain' || pr.avgHeight > 16;
          pr.settlement = rocky || placed % 3 === 2 ? 'castle' : 'village';
          pr.hubCity = c;
          placed++;
        }
      }
    }
  }
  // wilderness hub assignment
  for (const pr of provinces) {
    if (pr.hubCity >= 0) continue;
    let bd = 1e9;
    for (const c of chosen) {
      const dd = Math.hypot(pr.x - provinces[c]!.x, pr.z - provinces[c]!.z);
      if (dd < bd) {
        bd = dd;
        pr.hubCity = c;
      }
    }
  }
  progress('settlements', 0.55);
  for (const pr of provinces) {
    let seat = chooseSeat(pr, pr.settlement, hf, d, fgProv);
    if (!seat) {
      const wet = hf.getHeight(pr.x, pr.z) <= 0.7 || hf.waterDepth(pr.x, pr.z) > 0.05;
      if (wet && pr.settlement !== 'none') {
        let best: Vec2 | null = null;
        let bd = 1e9;
        for (let r = 12; r <= 120; r += 12) {
          for (let a = 0; a < 16; a++) {
            const ang = (a / 16) * Math.PI * 2;
            const x = pr.x + Math.cos(ang) * r;
            const z = pr.z + Math.sin(ang) * r;
            if (x < 20 || z < 20 || x > WORLD_SIZE - 20 || z > WORLD_SIZE - 20) continue;
            const fi = clamp(Math.floor(x / FG_CELL), 0, FG - 1);
            const fj = clamp(Math.floor(z / FG_CELL), 0, FG - 1);
            if (fgProv[fj * FG + fi] !== pr.id) continue;
            if (
              hf.getHeight(x, z) > 1.1 &&
              hf.getHeight(x, z) <= MARCH_MAX_HEIGHT &&
              hf.getSlope(x, z) <= MARCH_MAX_SLOPE &&
              hf.waterDepth(x, z) <= 0.05 &&
              riverNear(d, x, z) === 0
            ) {
              const dd = Math.hypot(x - pr.x, z - pr.z);
              if (dd < bd) {
                bd = dd;
                best = { x, z };
              }
            }
          }
          if (best) break;
        }
        if (best) seat = best;
        else {
          pr.settlement = 'none';
          seat = { x: pr.x, z: pr.z };
        }
      } else {
        seat = { x: pr.x, z: pr.z };
      }
    }
    pr.x = seat.x;
    pr.z = seat.z;
    let h0 = 0;
    for (let q = 0; q < 9; q++) h0 += hf.getHeight(seat.x + ((q % 3) - 1) * 3, seat.z + (Math.floor(q / 3) - 1) * 3);
    h0 = Math.max(1.4, h0 / 9);
    pr.seatHeight = h0;
    if (pr.settlement === 'city') flatten(d, seat.x, seat.z, 9, 19, h0);
    else if (pr.settlement === 'castle') flatten(d, seat.x, seat.z, 6, 14, h0);
    else if (pr.settlement === 'village') flatten(d, seat.x, seat.z, 4.5, 11, h0);
    else flatten(d, seat.x, seat.z, 2, 6, h0);
  }

  // ---- realm starts & ownership
  const realmStarts: number[] = [];
  const startCity = chosen[Math.floor(rng.next() * chosen.length)] ?? chosen[0]!;
  realmStarts.push(startCity);
  while (realmStarts.length < p.realmCount) {
    let bi = -1;
    let bs = -1;
    for (const c of chosen) {
      if (realmStarts.includes(c)) continue;
      let md = 1e9;
      for (const r of realmStarts) md = Math.min(md, Math.hypot(provinces[c]!.x - provinces[r]!.x, provinces[c]!.z - provinces[r]!.z));
      if (md > bs) {
        bs = md;
        bi = c;
      }
    }
    if (bi < 0) break;
    realmStarts.push(bi);
  }
  const startOwners = new Array<number>(count).fill(-1);
  const dist = new Float64Array(count).fill(1e18);
  const pq = new MinHeap();
  realmStarts.forEach((c, ri) => {
    startOwners[c] = ri;
    dist[c] = 0;
    pq.push(c, 0);
  });
  while (pq.size > 0) {
    const c = pq.pop();
    for (const nb of provinces[c]!.neighbors) {
      const a = provinces[c]!;
      const b = provinces[nb]!;
      const cost = dist[c]! + Math.hypot(a.x - b.x, a.z - b.z) * (1 + (b.biome === 'mountain' ? 0.8 : 0) + (b.riverAdj ? 0.1 : 0));
      if (cost < dist[nb]!) {
        dist[nb] = cost;
        startOwners[nb] = startOwners[c]!;
        pq.push(nb, cost);
      }
    }
  }
  for (let i = 0; i < count; i++) if (startOwners[i]! < 0) startOwners[i] = 0;
  // throne: the most central city that is NOT a realm start — an independent "free city".
  // Phase 3.4: spawning the throne on a capital made the 'throne' victory a free 5-year win.
  // It is a city without an owner at start, so taking and holding it requires an actual conquest.
  let throne = -1;
  let td = 1e9;
  for (const c of chosen) {
    if (realmStarts.includes(c)) continue;
    const dd = Math.hypot(provinces[c]!.x - WORLD_SIZE / 2, provinces[c]!.z - WORLD_SIZE / 2);
    if (dd < td) {
      td = dd;
      throne = c;
    }
  }
  if (throne < 0) throne = chosen[0]!;
  // the free city belongs to no realm: hand it to a neutral owner by unlinking it from startOwners
  startOwners[throne] = -1;

  // ---- navigation, roads, bridges
  progress('roads', 0.7);
  const pathfinder = new Pathfinder(hf);
  pathfinder.setNavProvince(navProv);
  const roads: RoadPath[] = [];
  const bridges: BridgeSite[] = [];
  if (!p.light) {
    const settled = provinces.filter((pr) => pr.settlement !== 'none');
    const cities = settled.filter((s) => s.settlement === 'city');
    const edges: [number, number, boolean][] = [];
    // 1. Major highways between cities first
    if (cities.length > 0) {
      const inTree = new Set<number>([cities[0]!.id]);
      while (inTree.size < cities.length) {
        let ba = -1;
        let bb = -1;
        let bd = 1e18;
        for (const a of inTree) for (const s of cities) {
          if (inTree.has(s.id)) continue;
          const dd = Math.hypot(provinces[a]!.x - s.x, provinces[a]!.z - s.z);
          if (dd < bd) {
            bd = dd;
            ba = a;
            bb = s.id;
          }
        }
        if (bb < 0) break;
        inTree.add(bb);
        edges.push([ba, bb, true]);
      }
      for (const c of cities) {
        const near = cities.filter((o) => o.id !== c.id).sort((a, b) => Math.hypot(a.x - c.x, a.z - c.z) - Math.hypot(b.x - c.x, b.z - c.z)).slice(0, 2);
        for (const o of near) if (!edges.some((e) => (e[0] === c.id && e[1] === o.id) || (e[0] === o.id && e[1] === c.id))) edges.push([c.id, o.id, true]);
      }
    }
    // 2. Minor village / castle roads (branch into nearest highway or hub city)
    for (const s of settled) {
      if (s.settlement === 'city') continue;
      let target = s.hubCity;
      if (target < 0 || !provinces[target] || provinces[target]!.settlement === 'none') {
        let bd = 1e18;
        for (const c of settled) {
          if (c.id === s.id) continue;
          const dd = Math.hypot(c.x - s.x, c.z - s.z);
          if (dd < bd) {
            bd = dd;
            target = c.id;
          }
        }
      }
      if (target >= 0 && target !== s.id) edges.push([s.id, target, false]);
    }
    const flowAngleAt = (x: number, z: number): number | null => {
      const n = d.n;
      const cell = d.size / (n - 1);
      const i = clamp(Math.round(x / cell), 0, n - 1);
      const j = clamp(Math.round(z / cell), 0, n - 1);
      const k = j * n + i;
      const fx = d.flowX[k]!;
      const fz = d.flowZ[k]!;
      if (Math.hypot(fx, fz) < 0.02) return null;
      return Math.atan2(fz, fx) + Math.PI / 2;
    };
    for (const [a, b, major] of edges) {
      const A = provinces[a]!;
      const B = provinces[b]!;
      const path = pathfinder.findPath({ x: A.x, z: A.z }, { x: B.x, z: B.z }, { buildRoad: true, anyAngle: false });
      if (!path) continue;
      let pts: RiverPoint[] = [{ x: A.x, z: A.z, w: 0, h: 0 }, ...path.map((q) => ({ x: q.x, z: q.z, w: 0, h: 0 })), { x: B.x, z: B.z, w: 0, h: 0 }];
      pts = chaikin(pts, 2);
      let line: Vec2[] = pts.map((q) => ({ x: q.x, z: q.z }));
      // Branch minor roads cleanly at first intersection with an existing major/minor road
      if (!major && line.length > 4) {
        let cut = line.length;
        for (let i = 3; i < line.length; i++) {
          const pt = line[i]!;
          if (pathfinder.road[pathfinder.idxOf(pt.x, pt.z)]! > 0) {
            cut = i + 1;
            break;
          }
        }
        if (cut < line.length) line = line.slice(0, cut);
      }
      const road: RoadPath = { id: roads.length, a, b, points: line, major };
      // Bridges where road crosses rivers (snap to existing bridge if nearby, orient perpendicular to river flow)
      let runIdx: number[] = [];
      let strength = 0;
      const flush = (): void => {
        if (runIdx.length === 0) return;
        const f = line[runIdx[0]!]!;
        const l = line[runIdx[runIdx.length - 1]!]!;
        const mx = (f.x + l.x) / 2;
        const mz = (f.z + l.z) / 2;
        const existing = bridges.find((br) => Math.hypot(br.x - mx, br.z - mz) < 32);
        if (existing) {
          for (const idx of runIdx) {
            line[idx] = { x: existing.x, z: existing.z };
          }
          pathfinder.markBridge(existing.x, existing.z, existing.length * 0.5 + 10);
        } else {
          const len = clamp(Math.hypot(l.x - f.x, l.z - f.z) + 10, 12, 34);
          const ang = flowAngleAt(mx, mz) ?? Math.atan2(l.z - f.z, l.x - f.x);
          bridges.push({ id: bridges.length, x: mx, z: mz, angle: ang, length: len, kind: major || strength > 0.45 ? 'stone' : 'timber', roadId: road.id });
          pathfinder.markBridge(mx, mz, len * 0.5 + 10);
        }
        runIdx = [];
        strength = 0;
      };
      for (let i = 0; i < line.length; i++) {
        const pt = line[i]!;
        const rs = riverNear(d, pt.x, pt.z);
        if (rs > 0.08) {
          runIdx.push(i);
          strength = Math.max(strength, rs);
        } else if (runIdx.length) flush();
      }
      flush();
      roads.push(road);
      pathfinder.markRoad(line, major);
    }
  }
  // era boundary: the road/bridge phase is the last thing that reshapes the walkable graph, so the
  // crossing repair runs once here against the final network. Province seats must all be reachable
  // before any AI order is issued; `Pathfinder.findPath` also repairs lazily for later runtime edits.
  if (!p.light) pathfinder.repairIfNeeded();
  progress('raster', 0.85);
  const raster = new Uint16Array(RASTER_N * RASTER_N);
  let rh = 0;
  for (let j = 0; j < RASTER_N; j++) {
    for (let i = 0; i < RASTER_N; i++) {
      const x = ((i + 0.5) / RASTER_N) * WORLD_SIZE;
      const z = ((j + 0.5) / RASTER_N) * WORLD_SIZE;
      if (hf.getHeight(x, z) <= SEA_LEVEL + 0.02) {
        raster[j * RASTER_N + i] = 65535;
        continue;
      }
      const fi = clamp(Math.floor(x / FG_CELL), 0, FG - 1);
      const fj = clamp(Math.floor(z / FG_CELL), 0, FG - 1);
      const fk = fj * FG + fi;
      const compHere = fgComp[fk]!;
      const onWall = riverWall[fk] === 1;
      let best = -1;
      let bd = 1e18;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ni = fi + di;
          const nj = fj + dj;
          if (ni < 0 || nj < 0 || ni >= FG || nj >= FG) continue;
          const nk = nj * FG + ni;
          const pid = fgProv[nk]! >= 0 ? fgProv[nk]! : riverWallProv[nk]!;
          if (pid < 0) continue;
          if (!onWall && compHere >= 0 && siteComp[pid] !== compHere) continue;
          const dd = Math.hypot(sites[pid * 2]! - x, sites[pid * 2 + 1]! - z);
          if (dd < bd) {
            bd = dd;
            best = pid;
          }
        }
      }
      if (best < 0) {
        const fallback = fgProv[fk]! >= 0 ? fgProv[fk]! : riverWallProv[fk]!;
        if (fallback >= 0) best = fallback;
        else {
          rh = delaunay.find(x, z, rh);
          best = rh;
        }
      }
      raster[j * RASTER_N + i] = best;
    }
  }
  let checksum = count * 7919 + rivers.length * 104729 + roads.length * 1299709;
  for (let k = 0; k < d.heights.length; k += 97) checksum = (checksum + Math.round(d.heights[k]! * 100)) | 0;
  progress('done', 1);
  return { seed, checksum, hf, provinces, sites, delaunay, rivers, lakes, roads, bridges, raster, realmStarts, startOwners, throneProvince: throne, pathfinder };
}

/** Province containing a world position, or -1 over open water. */
export function provinceAt(g: Pick<GeoCore, 'hf' | 'delaunay' | 'raster'>, x: number, z: number, hint = 0): number {
  if (x < 0 || z < 0 || x > WORLD_SIZE || z > WORLD_SIZE) return -1;
  if (g.hf.getHeight(x, z) <= SEA_LEVEL + 0.02) return -1;
  if (g.raster && g.raster.length === RASTER_N * RASTER_N) {
    const ri = clamp(Math.floor((x / WORLD_SIZE) * RASTER_N), 0, RASTER_N - 1);
    const rj = clamp(Math.floor((z / WORLD_SIZE) * RASTER_N), 0, RASTER_N - 1);
    const pid = g.raster[rj * RASTER_N + ri]!;
    if (pid !== 65535) return pid;
  }
  return g.delaunay.find(x, z, hint);
}

export function toPacket(g: WorldGeometry): GeometryPacket {
  return {
    seed: g.seed,
    checksum: g.checksum,
    hf: g.hf.data,
    provinces: g.provinces,
    sites: g.sites,
    rivers: g.rivers,
    lakes: g.lakes,
    roads: g.roads,
    bridges: g.bridges,
    raster: g.raster,
    realmStarts: g.realmStarts,
    startOwners: g.startOwners,
    throneProvince: g.throneProvince,
  };
}

export function fromPacket(pk: GeometryPacket): GeoCore {
  return {
    seed: pk.seed,
    checksum: pk.checksum,
    hf: new TerrainHeightfield(pk.hf),
    provinces: pk.provinces,
    sites: pk.sites,
    delaunay: new Delaunay(Float64Array.from(pk.sites)),
    rivers: pk.rivers,
    lakes: pk.lakes,
    roads: pk.roads,
    bridges: pk.bridges,
    raster: pk.raster,
    realmStarts: pk.realmStarts,
    startOwners: pk.startOwners,
    throneProvince: pk.throneProvince,
  };
}

