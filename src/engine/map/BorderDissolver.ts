/**
 * Computes everything needed for clean political readability without ever drawing province facets:
 *  - per-texel signed border distance fields (realm borders dynamic, province borders static)
 *  - dissolved outer kingdom hull outlines (marching boundary of merged provinces)
 *  - label spine curves along each realm's principal axis (via PCA + pole of inaccessibility)
 */
import { RASTER_N, WORLD_SIZE } from '../../shared/types/world';
import type { Vec2 } from '../../shared/types/world';
import { clamp } from '../../shared/util/math';

export interface HullLoop {
  realm: number;
  points: Vec2[];
}
export interface RealmLabel {
  realm: number;
  pole: Vec2;
  points: Vec2[];
  length: number;
  thickness: number;
}

const G = 256;
const GC = WORLD_SIZE / G;
const INF = 65535;

export class BorderDissolver {
  readonly n = RASTER_N;
  readonly raster: Uint16Array;
  private provDist: Uint8Array | null = null;

  constructor(raster: Uint16Array) {
    this.raster = raster;
  }

  /** Per texel owner id (-1 = sea / none). */
  ownerTexels(owners: number[], out?: Int16Array): Int16Array {
    const o = out ?? new Int16Array(this.n * this.n);
    for (let k = 0; k < o.length; k++) {
      const p = this.raster[k]!;
      o[k] = p === 65535 ? -1 : (owners[p] ?? -1);
    }
    return o;
  }

  private chamfer(isSource: (k: number) => boolean): Uint8Array {
    const N = this.n;
    const land = this.raster;
    const d = new Uint16Array(N * N).fill(INF);
    for (let k = 0; k < d.length; k++) if (land[k] !== 65535 && isSource(k)) d[k] = 0;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const k = j * N + i;
        if (land[k] === 65535) continue;
        let v = d[k]!;
        if (i > 0 && land[k - 1] !== 65535) v = Math.min(v, d[k - 1]! + 3);
        if (j > 0) {
          if (land[k - N] !== 65535) v = Math.min(v, d[k - N]! + 3);
          if (i > 0 && land[k - N - 1] !== 65535) v = Math.min(v, d[k - N - 1]! + 4);
          if (i < N - 1 && land[k - N + 1] !== 65535) v = Math.min(v, d[k - N + 1]! + 4);
        }
        d[k] = v;
      }
    }
    for (let j = N - 1; j >= 0; j--) {
      for (let i = N - 1; i >= 0; i--) {
        const k = j * N + i;
        if (land[k] === 65535) continue;
        let v = d[k]!;
        if (i < N - 1 && land[k + 1] !== 65535) v = Math.min(v, d[k + 1]! + 3);
        if (j < N - 1) {
          if (land[k + N] !== 65535) v = Math.min(v, d[k + N]! + 3);
          if (i < N - 1 && land[k + N + 1] !== 65535) v = Math.min(v, d[k + N + 1]! + 4);
          if (i > 0 && land[k + N - 1] !== 65535) v = Math.min(v, d[k + N - 1]! + 4);
        }
        d[k] = v;
      }
    }
    const out = new Uint8Array(N * N);
    for (let k = 0; k < out.length; k++) out[k] = d[k]! >= INF ? 255 : Math.min(255, Math.round((d[k]! * 4) / 3));
    return out;
  }

  /** Distance (1/4 texel units) to nearest different-owner land texel; sea excluded. */
  realmDistance(ownerTex: Int16Array): Uint8Array {
    const N = this.n;
    const land = this.raster;
    return this.chamfer((k) => {
      const o = ownerTex[k]!;
      const i = k % N;
      const j = (k / N) | 0;
      const nb = [i > 0 ? k - 1 : -1, i < N - 1 ? k + 1 : -1, j > 0 ? k - N : -1, j < N - 1 ? k + N : -1];
      for (const q of nb) if (q >= 0 && land[q] !== 65535 && ownerTex[q] !== o) return true;
      return false;
    });
  }

  provinceDistance(): Uint8Array {
    if (this.provDist) return this.provDist;
    const N = this.n;
    const r = this.raster;
    this.provDist = this.chamfer((k) => {
      const p = r[k]!;
      const i = k % N;
      const j = (k / N) | 0;
      const nb = [i > 0 ? k - 1 : -1, i < N - 1 ? k + 1 : -1, j > 0 ? k - N : -1, j < N - 1 ? k + N : -1];
      for (const q of nb) if (q >= 0 && r[q] !== 65535 && r[q] !== p) return true;
      return false;
    });
    return this.provDist;
  }

  /** RG8 province-id texture data (RGBA layout). */
  idTextureData(): Uint8Array {
    const out = new Uint8Array(this.n * this.n * 4);
    for (let k = 0; k < this.raster.length; k++) {
      const p = this.raster[k]!;
      out[k * 4] = p & 255;
      out[k * 4 + 1] = p >> 8;
      out[k * 4 + 2] = 0;
      out[k * 4 + 3] = 255;
    }
    return out;
  }

  /** RGBA: R = realm border distance, G = province border distance. */
  borderTextureData(ownerTex: Int16Array, out?: Uint8Array): Uint8Array {
    const res = out ?? new Uint8Array(this.n * this.n * 4);
    const rd = this.realmDistance(ownerTex);
    const pd = this.provinceDistance();
    for (let k = 0; k < rd.length; k++) {
      res[k * 4] = rd[k]!;
      res[k * 4 + 1] = pd[k]!;
      res[k * 4 + 2] = 0;
      res[k * 4 + 3] = 255;
    }
    return res;
  }

  private coarse(owners: number[]): Int16Array {
    const cg = new Int16Array(G * G).fill(-1);
    const step = this.n / G;
    for (let j = 0; j < G; j++)
      for (let i = 0; i < G; i++) {
        const p = this.raster[Math.floor((j + 0.5) * step) * this.n + Math.floor((i + 0.5) * step)]!;
        cg[j * G + i] = p === 65535 ? -1 : (owners[p] ?? -1);
      }
    return cg;
  }

  /** Dissolved outer realm outlines (province borders inside a realm vanish). */
  hulls(owners: number[]): HullLoop[] {
    const cg = this.coarse(owners);
    const realms = new Set<number>();
    for (const v of cg) if (v >= 0) realms.add(v);
    const loops: HullLoop[] = [];
    for (const r of realms) {
      const ex0: number[] = [];
      const ez0: number[] = [];
      const ex1: number[] = [];
      const ez1: number[] = [];
      const starts = new Map<number, number[]>();
      const add = (x0: number, z0: number, x1: number, z1: number): void => {
        const id = ex0.length;
        ex0.push(x0);
        ez0.push(z0);
        ex1.push(x1);
        ez1.push(z1);
        const key = z0 * (G + 1) + x0;
        const l = starts.get(key);
        if (l) l.push(id);
        else starts.set(key, [id]);
      };
      for (let j = 0; j < G; j++)
        for (let i = 0; i < G; i++) {
          if (cg[j * G + i] !== r) continue;
          if (j === 0 || cg[(j - 1) * G + i] !== r) add(i, j, i + 1, j);
          if (i === G - 1 || cg[j * G + i + 1] !== r) add(i + 1, j, i + 1, j + 1);
          if (j === G - 1 || cg[(j + 1) * G + i] !== r) add(i + 1, j + 1, i, j + 1);
          if (i === 0 || cg[j * G + i - 1] !== r) add(i, j + 1, i, j);
        }
      const used = new Uint8Array(ex0.length);
      for (let e0 = 0; e0 < ex0.length; e0++) {
        if (used[e0]) continue;
        const pts: Vec2[] = [];
        let e = e0;
        let guard = 0;
        while (e >= 0 && !used[e] && guard++ < 20000) {
          used[e] = 1;
          pts.push({ x: ex0[e]!, z: ez0[e]! });
          const list = starts.get(ez1[e]! * (G + 1) + ex1[e]!);
          e = -1;
          if (list) for (const c of list) if (!used[c]) {
            e = c;
            break;
          }
        }
        // keep corners only
        const corners: Vec2[] = [];
        for (let i = 0; i < pts.length; i++) {
          const a = pts[(i + pts.length - 1) % pts.length]!;
          const b = pts[i]!;
          const c = pts[(i + 1) % pts.length]!;
          if ((b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x) !== 0) corners.push(b);
        }
        if (corners.length < 6) continue;
        let sm = corners;
        for (let it = 0; it < 3; it++) {
          const nx: Vec2[] = [];
          for (let i = 0; i < sm.length; i++) {
            const a = sm[i]!;
            const b = sm[(i + 1) % sm.length]!;
            nx.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
          }
          sm = nx;
        }
        loops.push({ realm: r, points: sm.map((p) => ({ x: p.x * GC, z: p.z * GC })) });
      }
    }
    return loops;
  }

  /** Curved spanning label spines following each realm's main axis. */
  labels(owners: number[]): RealmLabel[] {
    const cg = this.coarse(owners);
    const realms = new Set<number>();
    for (const v of cg) if (v >= 0) realms.add(v);
    const out: RealmLabel[] = [];
    for (const r of realms) {
      const cells: number[] = [];
      for (let k = 0; k < cg.length; k++) if (cg[k] === r) cells.push(k);
      if (cells.length < 6) continue;
      let cx = 0;
      let cz = 0;
      for (const k of cells) {
        cx += (k % G) + 0.5;
        cz += Math.floor(k / G) + 0.5;
      }
      cx /= cells.length;
      cz /= cells.length;
      let sxx = 0;
      let szz = 0;
      let sxz = 0;
      for (const k of cells) {
        const dx = (k % G) + 0.5 - cx;
        const dz = Math.floor(k / G) + 0.5 - cz;
        sxx += dx * dx;
        szz += dz * dz;
        sxz += dx * dz;
      }
      const th = 0.5 * Math.atan2(2 * sxz, sxx - szz);
      let ux = Math.cos(th);
      let uz = Math.sin(th);
      if (ux < 0) {
        ux = -ux;
        uz = -uz;
      }
      const vx = -uz;
      const vz = ux;
      // pole of inaccessibility via chamfer distance on coarse mask
      const dd = new Float32Array(G * G);
      for (let k = 0; k < dd.length; k++) dd[k] = cg[k] === r ? 1e6 : 0;
      for (let j = 0; j < G; j++)
        for (let i = 0; i < G; i++) {
          const k = j * G + i;
          if (dd[k] === 0) continue;
          let v = dd[k]!;
          v = Math.min(v, i > 0 ? dd[k - 1]! + 1 : 1, j > 0 ? dd[k - G]! + 1 : 1);
          if (i > 0 && j > 0) v = Math.min(v, dd[k - G - 1]! + 1.414);
          if (i < G - 1 && j > 0) v = Math.min(v, dd[k - G + 1]! + 1.414);
          dd[k] = v;
        }
      let pole = cells[0]!;
      let pv = -1;
      for (let j = G - 1; j >= 0; j--)
        for (let i = G - 1; i >= 0; i--) {
          const k = j * G + i;
          if (dd[k] === 0) continue;
          let v = dd[k]!;
          v = Math.min(v, i < G - 1 ? dd[k + 1]! + 1 : 1, j < G - 1 ? dd[k + G]! + 1 : 1);
          if (i < G - 1 && j < G - 1) v = Math.min(v, dd[k + G + 1]! + 1.414);
          if (i > 0 && j < G - 1) v = Math.min(v, dd[k + G - 1]! + 1.414);
          dd[k] = v;
          if (v > pv) {
            pv = v;
            pole = k;
          }
        }
      const poleX = ((pole % G) + 0.5) * GC;
      const poleZ = (Math.floor(pole / G) + 0.5) * GC;
      // bin along principal axis
      let smin = 1e9;
      let smax = -1e9;
      const ss: number[] = [];
      const qs: number[] = [];
      for (const k of cells) {
        const dx = (k % G) + 0.5 - cx;
        const dz = Math.floor(k / G) + 0.5 - cz;
        const s = dx * ux + dz * uz;
        ss.push(s);
        qs.push(dx * vx + dz * vz);
        smin = Math.min(smin, s);
        smax = Math.max(smax, s);
      }
      const B = 28;
      const bw = Math.max(0.001, (smax - smin) / B);
      const cnt = new Float32Array(B);
      const sq = new Float32Array(B);
      for (let i = 0; i < ss.length; i++) {
        const b = clamp(Math.floor((ss[i]! - smin) / bw), 0, B - 1);
        cnt[b]! += 1;
        sq[b]! += qs[i]!;
      }
      let maxT = 0;
      for (let b = 0; b < B; b++) maxT = Math.max(maxT, cnt[b]!);
      const ok = (b: number): boolean => cnt[b]! >= maxT * 0.38;
      let bestA = 0;
      let bestB = 0;
      let bestLen = -1;
      for (let a = 0; a < B; a++) {
        if (!ok(a)) continue;
        let e = a;
        while (e + 1 < B && ok(e + 1)) e++;
        if (e - a > bestLen) {
          bestLen = e - a;
          bestA = a;
          bestB = e;
        }
        a = e;
      }
      // quadratic fit q(s)
      let w0 = 0;
      let w1 = 0;
      let w2 = 0;
      let w3 = 0;
      let w4 = 0;
      let r0 = 0;
      let r1 = 0;
      let r2 = 0;
      for (let b = bestA; b <= bestB; b++) {
        const s = smin + (b + 0.5) * bw;
        const q = sq[b]! / Math.max(1, cnt[b]!);
        const w = cnt[b]!;
        w0 += w;
        w1 += w * s;
        w2 += w * s * s;
        w3 += w * s ** 3;
        w4 += w * s ** 4;
        r0 += w * q;
        r1 += w * s * q;
        r2 += w * s * s * q;
      }
      // solve 3x3 normal equations
      const m = [[w0, w1, w2, r0], [w1, w2, w3, r1], [w2, w3, w4, r2]];
      let coef = [r0 / Math.max(1, w0), 0, 0];
      let singular = false;
      for (let c = 0; c < 3; c++) {
        let piv = c;
        for (let rr = c + 1; rr < 3; rr++) if (Math.abs(m[rr]![c]!) > Math.abs(m[piv]![c]!)) piv = rr;
        const tmp = m[c]!;
        m[c] = m[piv]!;
        m[piv] = tmp;
        if (Math.abs(m[c]![c]!) < 1e-9) {
          singular = true;
          break;
        }
        for (let rr = c + 1; rr < 3; rr++) {
          const f = m[rr]![c]! / m[c]![c]!;
          for (let cc = c; cc < 4; cc++) m[rr]![cc]! -= f * m[c]![cc]!;
        }
      }
      if (!singular) {
        const x2 = m[2]![3]! / m[2]![2]!;
        const x1 = (m[1]![3]! - m[1]![2]! * x2) / m[1]![1]!;
        const x0 = (m[0]![3]! - m[0]![1]! * x1 - m[0]![2]! * x2) / m[0]![0]!;
        coef = [x0, x1, x2];
      }
      const s0 = smin + bestA * bw + bw * 0.15;
      const s1 = smin + (bestB + 1) * bw - bw * 0.15;
      const pts: Vec2[] = [];
      const SEG = 24;
      for (let i = 0; i <= SEG; i++) {
        const s = s0 + ((s1 - s0) * i) / SEG;
        const q = coef[0]! + coef[1]! * s + coef[2]! * s * s;
        pts.push({ x: (cx + ux * s + vx * q) * GC, z: (cz + uz * s + vz * q) * GC });
      }
      let thick = 0;
      for (let b = bestA; b <= bestB; b++) thick += cnt[b]! * GC * GC / (bw * GC);
      thick /= bestB - bestA + 1;
      out.push({ realm: r, pole: { x: poleX, z: poleZ }, points: pts, length: Math.max(1, (s1 - s0) * GC), thickness: thick });
    }
    return out;
  }
}
