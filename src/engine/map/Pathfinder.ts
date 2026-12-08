/**
 * Free-form continuous navigation: fine nav grid + Theta* (any-angle line-of-sight string pulling)
 * with Fastest / Safest routing modes and seasonal terrain costs.
 */
import { NAV_CELL, NAV_N, SEA_LEVEL } from '../../shared/types/world';
import type { Season, TerrainMod, Vec2 } from '../../shared/types/world';
import type { RouteMode } from '../../shared/types/entities';
import { MinHeap, clamp } from '../../shared/util/math';
import type { TerrainHeightfield } from './TerrainHeightfield';

export interface PathOptions {
  mode?: RouteMode;
  season?: Season;
  /** per-nav-node risk 0..1 (used in 'safest' mode) */
  risk?: Float32Array | null;
  /** road construction mode: rivers/cliffs become expensive instead of blocked */
  buildRoad?: boolean;
  anyAngle?: boolean;
}

export const BLOCK = 1e9;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

export class Pathfinder {
  readonly n = NAV_N;
  readonly height: Float32Array;
  readonly slope: Float32Array;
  readonly forest: Float32Array;
  readonly moist: Float32Array;
  /** 0 none, 1 ford (narrow stream), 2 deep river */
  readonly river: Uint8Array;
  readonly water: Uint8Array;
  readonly bridge: Uint8Array;
  readonly road: Uint8Array;
  navProvince: Int16Array;
  private version = 0;
  private cache = new Map<string, { v: number; costs: Float32Array }>();
  private g: Float32Array;
  private gStamp: Int32Array;
  private closed: Int32Array;
  private parent: Int32Array;
  private stamp = 0;
  private heap = new MinHeap();
  /** union-find over walkable nav nodes per traversal key — lets findPath reject unreachable goals in O(1) */
  private compCache = new Map<string, { v: number; comp: Int32Array }>();

  constructor(hf: TerrainHeightfield) {
    const N = this.n;
    const len = N * N;
    this.height = new Float32Array(len);
    this.slope = new Float32Array(len);
    this.forest = new Float32Array(len);
    this.moist = new Float32Array(len);
    this.river = new Uint8Array(len);
    this.water = new Uint8Array(len);
    this.bridge = new Uint8Array(len);
    this.road = new Uint8Array(len);
    this.navProvince = new Int16Array(len).fill(-1);
    this.g = new Float32Array(len);
    this.gStamp = new Int32Array(len);
    this.closed = new Int32Array(len);
    this.parent = new Int32Array(len);
    const d = hf.data;
    const hn = hf.n;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = i * NAV_CELL;
        const z = j * NAV_CELL;
        const k = j * N + i;
        const h = hf.getHeight(x, z);
        this.height[k] = h;
        this.forest[k] = hf.getForest(x, z);
        this.moist[k] = hf.getMoisture(x, z);
        const e = NAV_CELL * 0.5;
        this.slope[k] = Math.hypot(
          (hf.getHeight(x + e, z) - hf.getHeight(x - e, z)) / NAV_CELL,
          (hf.getHeight(x, z + e) - hf.getHeight(x, z - e)) / NAV_CELL,
        );
        let maxFlow = 0;
        let wetCount = 0;
        const ci = i * 2;
        const cj = j * 2;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const ii = clamp(ci + di, 0, hn - 1);
            const jj = clamp(cj + dj, 0, hn - 1);
            const q = jj * hn + ii;
            const fm = Math.hypot(d.flowX[q]!, d.flowZ[q]!);
            if (fm > maxFlow) maxFlow = fm;
            const ws = d.waterSurface[q]!;
            if (fm === 0 && (d.heights[q]! <= SEA_LEVEL + 0.02 || (!Number.isNaN(ws) && ws - d.heights[q]! > 0.4))) wetCount++;
          }
        }
        if (maxFlow > 0.14) this.river[k] = 2;
        else if (maxFlow > 0) this.river[k] = 1;
        if (h <= SEA_LEVEL + 0.05 || wetCount >= 4) this.water[k] = 1;
      }
    }
  }

  setNavProvince(arr: Int16Array): void {
    this.navProvince = arr;
  }

  private costs(season: Season, buildRoad: boolean): Float32Array {
    const key = `${season}|${buildRoad ? 1 : 0}`;
    const hit = this.cache.get(key);
    if (hit && hit.v === this.version) return hit.costs;
    const len = this.n * this.n;
    const out = hit ? hit.costs : new Float32Array(len);
    for (let k = 0; k < len; k++) {
      if (this.water[k]) {
        out[k] = BLOCK;
        continue;
      }
      const sl = this.slope[k]!;
      const onRoad = this.road[k]! > 0;
      const bridged = this.bridge[k]! > 0;
      if (this.river[k] === 2 && !bridged) {
        out[k] = buildRoad ? 140 : 22;
        continue;
      }
      if ((sl > 1.05 || this.height[k]! > 70) && !onRoad && !bridged) {
        out[k] = buildRoad ? (sl > 1.8 ? BLOCK : 40) : BLOCK;
        continue;
      }
      let c = 1 + Math.min(sl, 1.2) * 2.6 + this.forest[k]! * 0.55;
      if (this.height[k]! < 2.5 && this.moist[k]! > 0.78) c += 0.5;
      if (this.river[k] === 1) c += buildRoad ? 10 : 0.6;
      if (buildRoad) {
        if (bridged) c = 0.4;
        else if (onRoad) c = Math.max(0.25, c * 0.25);
      } else {
        if (season === 'winter') c += 0.35 + 0.5 * (this.height[k]! / 60);
        else if (season === 'spring') c += 0.25 * this.moist[k]!;
        else if (season === 'autumn') c += 0.1 * this.moist[k]!;
        if (onRoad) c = Math.max(0.38, c * (this.road[k]! > 1 ? 0.38 : 0.5));
        if (bridged) c = Math.max(0.5, Math.min(c, 0.7));
      }
      out[k] = c;
    }
    this.cache.set(key, { v: this.version, costs: out });
    return out;
  }

  idxOf(x: number, z: number): number {
    const i = clamp(Math.round(x / NAV_CELL), 0, this.n - 1);
    const j = clamp(Math.round(z / NAV_CELL), 0, this.n - 1);
    return j * this.n + i;
  }

  /** Movement time multiplier at a position (1 = open ground; lower = faster). */
  costAt(x: number, z: number, season: Season): number {
    const c = this.costs(season, false)[this.idxOf(x, z)]!;
    return c >= BLOCK ? 6 : c;
  }

  isWalkable(x: number, z: number, season: Season = 'summer'): boolean {
    return this.costs(season, false)[this.idxOf(x, z)]! < BLOCK;
  }

  isRiverAt(x: number, z: number): boolean {
    return this.river[this.idxOf(x, z)]! === 2;
  }

  isUnbridgedRiver(x: number, z: number): boolean {
    const k = this.idxOf(x, z);
    return this.river[k]! === 2 && !this.bridge[k];
  }

  nearestWalkable(x: number, z: number, costs: Float32Array): number {
    const k0 = this.idxOf(x, z);
    if (costs[k0]! < BLOCK) return k0;
    const ci = k0 % this.n;
    const cj = (k0 / this.n) | 0;
    for (let r = 1; r < 12; r++) {
      let best = -1;
      let bd = 1e18;
      for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const i = ci + di;
          const j = cj + dj;
          if (i < 0 || j < 0 || i >= this.n || j >= this.n) continue;
          const k = j * this.n + i;
          if (costs[k]! >= BLOCK) continue;
          const dd = Math.hypot(i * NAV_CELL - x, j * NAV_CELL - z);
          if (dd < bd) {
            bd = dd;
            best = k;
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  nearestWalkablePoint(x: number, z: number, season: Season = 'summer'): Vec2 | null {
    const k = this.nearestWalkable(x, z, this.costs(season, false));
    if (k < 0) return null;
    if (k === this.idxOf(x, z)) return { x, z };
    return { x: (k % this.n) * NAV_CELL, z: ((k / this.n) | 0) * NAV_CELL };
  }

  private lineCost(a: number, b: number, costs: Float32Array, risk: Float32Array | null): number {
    const N = this.n;
    const ax = a % N;
    const ay = (a / N) | 0;
    const bx = b % N;
    const by = (b / N) | 0;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(len * 2));
    let sum = 0;
    let lastK = -1;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const i = Math.round(ax + dx * t);
      const j = Math.round(ay + dy * t);
      const k = j * N + i;
      const c = costs[k]!;
      if (c >= BLOCK) return BLOCK;
      if (lastK >= 0 && k !== lastK) {
        const li = lastK % N;
        const lj = (lastK / N) | 0;
        if (li !== i && lj !== j && (costs[lj * N + i]! >= BLOCK || costs[j * N + li]! >= BLOCK)) return BLOCK;
      }
      lastK = k;
      sum += c * (risk ? 1 + risk[k]! * 3 : 1);
    }
    return (sum / (steps + 1)) * len * NAV_CELL;
  }

  /**
   * Connected components of walkable nodes for a cost grid.
   * The terrain blocks whole valleys off in practice, so an A* that explores a continent and then
   * gives up costs ~18 ms; a component check rejects those goals in O(1) without changing results.
   */
  private components(key: string, costs: Float32Array): Int32Array {
    const hit = this.compCache.get(key);
    if (hit && hit.v === this.version) return hit.comp;
    const N = this.n;
    const len = N * N;
    const comp = hit ? hit.comp : new Int32Array(len);
    comp.fill(-1);
    const stack = new Int32Array(len);
    let next = 0;
    for (let start = 0; start < len; start++) {
      if (comp[start] !== -1 || costs[start]! >= BLOCK) continue;
      const id = next++;
      let sp = 0;
      stack[sp++] = start;
      comp[start] = id;
      while (sp > 0) {
        const cur = stack[--sp]!;
        const ci = cur % N;
        const cj = (cur / N) | 0;
        for (let k = 0; k < 8; k++) {
          const ni = ci + DX[k]!;
          const nj = cj + DY[k]!;
          if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
          const nk = nj * N + ni;
          if (comp[nk] !== -1 || costs[nk]! >= BLOCK) continue;
          // diagonal moves need both orthogonal neighbours open, exactly like findPath
          if (DX[k] !== 0 && DY[k] !== 0 && (costs[cj * N + ni]! >= BLOCK || costs[nj * N + ci]! >= BLOCK)) continue;
          comp[nk] = id;
          stack[sp++] = nk;
        }
      }
    }
    this.compCache.set(key, { v: this.version, comp });
    return comp;
  }

  findPath(from: Vec2, to: Vec2, o: PathOptions = {}): Vec2[] | null {
    const season = o.season ?? 'summer';
    const costs = this.costs(season, !!o.buildRoad);
    const risk = o.mode === 'safest' && o.risk ? o.risk : null;
    const s = this.nearestWalkable(from.x, from.z, costs);
    const e = this.nearestWalkable(to.x, to.z, costs);
    if (s < 0 || e < 0) return null;
    const comp = this.components(`${season}|${o.buildRoad ? 1 : 0}`, costs);
    if (comp[s] !== comp[e]) return null;
    const N = this.n;
    const anyAngle = o.anyAngle !== false;
    this.stamp++;
    const st = this.stamp;
    const g = this.g;
    const gStamp = this.gStamp;
    const closed = this.closed;
    const parent = this.parent;
    const heap = this.heap;
    heap.clear();
    g[s] = 0;
    gStamp[s] = st;
    parent[s] = s;
    heap.push(s, 0);
    const ex = e % N;
    const ey = (e / N) | 0;
    let found = false;
    let iterations = 0;
    while (heap.size > 0 && iterations++ < 60000) {
      const cur = heap.pop();
      if (closed[cur] === st) continue;
      closed[cur] = st;
      if (cur === e) {
        found = true;
        break;
      }
      const ci = cur % N;
      const cj = (cur / N) | 0;
      const par = parent[cur]!;
      for (let k = 0; k < 8; k++) {
        const ni = ci + DX[k]!;
        const nj = cj + DY[k]!;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const nk = nj * N + ni;
        if (closed[nk] === st) continue;
        const cn = costs[nk]!;
        if (cn >= BLOCK) continue;
        const diag = DX[k] !== 0 && DY[k] !== 0;
        if (diag && (costs[cj * N + ni]! >= BLOCK || costs[nj * N + ci]! >= BLOCK)) continue;
        const rk = risk ? 1 + risk[nk]! * 3 : 1;
        let ng = g[cur]! + (diag ? 1.4142 : 1) * NAV_CELL * 0.5 * (costs[cur]! + cn) * rk;
        let np = cur;
        if (anyAngle && par !== cur) {
          const px = par % N;
          const py = (par / N) | 0;
          if (Math.abs(px - ni) <= 22 && Math.abs(py - nj) <= 22) {
            const lc = this.lineCost(par, nk, costs, risk);
            if (lc < BLOCK) {
              const tg = g[par]! + lc;
              if (tg < ng) {
                ng = tg;
                np = par;
              }
            }
          }
        }
        if (gStamp[nk] !== st || ng < g[nk]!) {
          g[nk] = ng;
          gStamp[nk] = st;
          parent[nk] = np;
          const ddx = Math.abs(ni - ex);
          const ddy = Math.abs(nj - ey);
          const h = (Math.max(ddx, ddy) + 0.4142 * Math.min(ddx, ddy)) * NAV_CELL * 0.4;
          heap.push(nk, ng + h);
        }
      }
    }
    if (!found) return null;
    const rev: number[] = [];
    let c = e;
    let guard = 0;
    while (c !== s && guard++ < 5000) {
      rev.push(c);
      c = parent[c]!;
    }
    const path: Vec2[] = [];
    for (let i = rev.length - 1; i >= 0; i--) {
      const k = rev[i]!;
      path.push({ x: (k % N) * NAV_CELL, z: ((k / N) | 0) * NAV_CELL });
    }
    const last = path[path.length - 1];
    if (e === this.idxOf(to.x, to.z) && costs[e]! < BLOCK) {
      if (last) {
        last.x = to.x;
        last.z = to.z;
      } else path.push({ x: to.x, z: to.z });
    }
    if (path.length === 0) path.push({ x: (e % N) * NAV_CELL, z: ((e / N) | 0) * NAV_CELL });
    return path;
  }

  /** Estimated travel days along a path at a given base speed (units/day). */
  estimateDays(from: Vec2, path: Vec2[], speed: number, season: Season): number {
    let px = from.x;
    let pz = from.z;
    let t = 0;
    for (const p of path) {
      const d = Math.hypot(p.x - px, p.z - pz);
      const mx = (p.x + px) / 2;
      const mz = (p.z + pz) / 2;
      t += (d * this.costAt(mx, mz, season)) / speed;
      px = p.x;
      pz = p.z;
    }
    return t;
  }

  /** stamp a road polyline into the nav grid */
  markRoad(points: Vec2[], major: boolean): void {
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (NAV_CELL * 0.5)));
      for (let s = 0; s <= steps; s++) {
        const k = this.idxOf(a.x + ((b.x - a.x) * s) / steps, a.z + ((b.z - a.z) * s) / steps);
        const v = major ? 2 : 1;
        if (this.road[k]! < v) this.road[k] = v;
      }
    }
    this.version++;
  }

  markBridge(x: number, z: number, radius: number): void {
    const r = Math.ceil(radius / NAV_CELL);
    const ci = Math.round(x / NAV_CELL);
    const cj = Math.round(z / NAV_CELL);
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= this.n || j >= this.n) continue;
        if (Math.hypot(di, dj) > r + 0.2) continue;
        const k = j * this.n + i;
        if (this.river[k]! > 0) this.bridge[k] = 1;
      }
    }
    this.version++;
  }

  applyMod(m: TerrainMod): void {
    if (m.kind === 'road') {
      const r = Math.ceil(26 / NAV_CELL);
      const ci = Math.round(m.x / NAV_CELL);
      const cj = Math.round(m.z / NAV_CELL);
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          const i = ci + di;
          const j = cj + dj;
          if (i < 0 || j < 0 || i >= this.n || j >= this.n || this.water[j * this.n + i]) continue;
          if (this.road[j * this.n + i]! < 1) this.road[j * this.n + i] = 1;
        }
      this.version++;
    } else this.markBridge(m.x, m.z, 14);
  }

  /** Build a per-node risk grid from province-level danger values (0..1). */
  buildRiskGrid(provinceRisk: Float32Array, out?: Float32Array): Float32Array {
    const r = out ?? new Float32Array(this.n * this.n);
    for (let k = 0; k < r.length; k++) {
      const p = this.navProvince[k]!;
      r[k] = p >= 0 ? provinceRisk[p]! : 0;
    }
    return r;
  }
}
