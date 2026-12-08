/** Culture-themed procedural low-poly kits (merged vertex-coloured geometry) + Draco GLB override API. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { BannerDesign, CultureId, SettlementKind } from '../../shared/types/world';
import type { UnitType } from '../../shared/types/entities';
import { Rng } from '../../shared/util/math';

export class GeoBuilder {
  private parts: THREE.BufferGeometry[] = [];
  private add(g: THREE.BufferGeometry, color: number, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1): this {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.deleteAttribute('uv');
    ng.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
    const c = new THREE.Color(color);
    const n = ng.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    this.parts.push(ng);
    return this;
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: number, ry = 0, rx = 0, rz = 0): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, x, y + h / 2, z, ry, rx, rz);
  }
  cyl(rt: number, rb: number, h: number, seg: number, x: number, y: number, z: number, color: number, rx = 0, rz = 0): this {
    return this.add(new THREE.CylinderGeometry(rt, rb, h, seg), color, x, y + h / 2, z, 0, rx, rz);
  }
  cone(r: number, h: number, seg: number, x: number, y: number, z: number, color: number): this {
    return this.add(new THREE.ConeGeometry(r, h, seg), color, x, y + h / 2, z);
  }
  sph(r: number, x: number, y: number, z: number, color: number, sy = 1): this {
    return this.add(new THREE.SphereGeometry(r, 8, 6), color, x, y + r * sy, z, 0, 0, 0, 1, sy, 1);
  }
  dome(r: number, x: number, y: number, z: number, color: number): this {
    return this.add(new THREE.SphereGeometry(r, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), color, x, y, z);
  }
  roof(w: number, h: number, len: number, x: number, y: number, z: number, color: number, ry = 0): this {
    const g = new THREE.CylinderGeometry(1, 1, len, 3);
    g.rotateX(-Math.PI / 2);
    g.scale(w / 1.732, h / 1.5, 1);
    return this.add(g, color, x, y + h / 3, z, ry);
  }
  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.parts, false);
    this.parts.forEach((p) => p.dispose());
    return g ?? new THREE.BufferGeometry();
  }
}

interface Palette {
  stone: number;
  wall: number;
  roof: number;
  accent: number;
  wood: number;
  dirt: number;
}
const PALETTE: Record<CultureId, Palette> = {
  feudal: { stone: 0x8d8d88, wall: 0xd8c9a8, roof: 0x7a3b2a, accent: 0xb02a2a, wood: 0x6b4a2b, dirt: 0x6a5b45 },
  anatolian: { stone: 0xcdb98a, wall: 0xdccaa0, roof: 0x2d7f8f, accent: 0xd4a017, wood: 0x7a5a38, dirt: 0x8a7455 },
  steppe: { stone: 0x7b6a52, wall: 0xece4d0, roof: 0x9a4a30, accent: 0x2a6f9a, wood: 0x6b4a2b, dirt: 0x7a6a48 },
  maritime: { stone: 0xd9d4c8, wall: 0xf1ebe0, roof: 0xb4532a, accent: 0x1f5f9f, wood: 0x6f5030, dirt: 0x8a7a5c },
  nordic: { stone: 0x6f7479, wall: 0x8a6d4b, roof: 0x3b4856, accent: 0xc0392b, wood: 0x563d25, dirt: 0x5c5342 },
  desert: { stone: 0xd6ba86, wall: 0xe8d5ab, roof: 0x256d7b, accent: 0xe2a829, wood: 0x7a5c3a, dirt: 0xa28860 },
  imperial: { stone: 0xc2b8a8, wall: 0xe7dfd0, roof: 0x8c2f39, accent: 0xd4a017, wood: 0x684a32, dirt: 0x766650 },
  eastern: { stone: 0x8e8c88, wall: 0xe6e0d0, roof: 0x264852, accent: 0xc8372d, wood: 0x613e26, dirt: 0x6b5c46 },
};

export function house(b: GeoBuilder, c: CultureId, x: number, z: number, ry: number, s: number): void {
  const p = PALETTE[c];
  switch (c) {
    case 'feudal':
    case 'nordic':
      b.box(1.4 * s, 0.9 * s, 1.1 * s, x, 0, z, p.wall, ry).roof(1.8 * s, 0.85 * s, 1.35 * s, x, 0.9 * s, z, p.roof, ry);
      break;
    case 'anatolian':
    case 'desert':
      b.box(1.3 * s, 0.95 * s, 1.3 * s, x, 0, z, p.wall, ry).box(1.45 * s, 0.1 * s, 1.45 * s, x, 0.95 * s, z, 0xb89b6a, ry);
      if ((x * 7 + z * 3) % 2 > 1) b.dome(0.38 * s, x, 1.05 * s, z, p.roof);
      break;
    case 'steppe':
      b.cyl(0.8 * s, 0.8 * s, 0.65 * s, 10, x, 0, z, p.wall).cone(0.95 * s, 0.65 * s, 10, x, 0.65 * s, z, p.roof).cyl(0.07, 0.07, 0.2, 5, x, 1.25 * s, z, p.wood);
      break;
    case 'eastern':
      b.box(1.4 * s, 0.8 * s, 1.2 * s, x, 0, z, p.wall, ry).roof(1.95 * s, 0.5 * s, 1.55 * s, x, 0.8 * s, z, p.roof, ry);
      break;
    default:
      b.box(1.4 * s, 1.05 * s, 1.2 * s, x, 0, z, p.wall, ry).roof(1.7 * s, 0.6 * s, 1.3 * s, x, 1.05 * s, z, p.roof, ry).box(0.5 * s, 0.06 * s, 0.35 * s, x + 0.2 * s, 0.7 * s, z + 0.7 * s, p.accent, ry);
  }
}

export function tower(b: GeoBuilder, c: CultureId, x: number, z: number, h: number, r: number): void {
  const p = PALETTE[c];
  switch (c) {
    case 'steppe':
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.cyl(0.1, 0.12, h, 5, x + dx * r * 0.7, 0, z + dz * r * 0.7, p.wood);
      b.box(r * 2, 0.15, r * 2, x, h * 0.8, z, p.wood).cone(r * 1.6, 0.9, 6, x, h * 0.8 + 0.15 + 0.5, z, p.roof);
      break;
    case 'anatolian':
    case 'desert':
      b.cyl(r, r * 1.1, h, 10, x, 0, z, p.stone).cyl(r * 1.15, r * 1.15, 0.18, 10, x, h, z, p.stone).cone(r * 0.95, h * 0.45, 10, x, h + 0.18, z, p.roof);
      break;
    case 'maritime':
    case 'imperial':
      b.cyl(r, r * 1.1, h, 10, x, 0, z, p.wall).cyl(r * 1.1, r * 1.1, 0.15, 10, x, h, z, p.stone).cone(r * 1.15, h * 0.4, 10, x, h + 0.15, z, p.roof);
      break;
    case 'eastern':
      b.box(r * 1.7, h, r * 1.7, x, 0, z, p.stone).roof(r * 2.4, h * 0.35, r * 2.4, x, h, z, p.roof);
      break;
    default:
      b.cyl(r, r * 1.08, h, 9, x, 0, z, p.stone).cyl(r * 1.2, r * 1.2, 0.25, 9, x, h, z, p.stone).cone(r * 1.2, h * 0.5, 9, x, h + 0.25, z, p.roof);
  }
}

export function wall(b: GeoBuilder, c: CultureId, x1: number, z1: number, x2: number, z2: number, h: number): void {
  const p = PALETTE[c];
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  const mx = (x1 + x2) / 2;
  const mz = (z1 + z2) / 2;
  const ry = -Math.atan2(dz, dx);
  if (c === 'steppe') {
    const n = Math.max(2, Math.round(len / 0.5));
    for (let i = 0; i <= n; i++) b.cyl(0.11, 0.13, h * 0.85, 5, x1 + (dx * i) / n, 0, z1 + (dz * i) / n, p.wood);
    return;
  }
  b.box(len, h, 0.7, mx, 0, mz, c === 'maritime' ? p.wall : p.stone, ry);
  b.box(len, 0.22, 0.95, mx, h, mz, p.stone, ry);
}

export function keep(b: GeoBuilder, c: CultureId, x: number, z: number, s: number): void {
  const p = PALETTE[c];
  switch (c) {
    case 'feudal':
    case 'nordic':
      b.box(2.6 * s, 3.2 * s, 2.6 * s, x, 0, z, p.stone).box(3 * s, 0.3 * s, 3 * s, x, 3.2 * s, z, p.stone);
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.cyl(0.4 * s, 0.4 * s, 0.9 * s, 7, x + dx * 1.3 * s, 3.4 * s, z + dz * 1.3 * s, p.stone).cone(0.5 * s, 0.7 * s, 7, x + dx * 1.3 * s, 4.3 * s, z + dz * 1.3 * s, p.roof);
      b.cyl(0.05, 0.05, 1.2 * s, 4, x, 3.5 * s, z, p.wood);
      break;
    case 'anatolian':
    case 'desert':
      b.box(3 * s, 1.8 * s, 3 * s, x, 0, z, p.wall).dome(1.2 * s, x, 1.8 * s, z, p.roof).cyl(0.06, 0.06, 0.5 * s, 4, x, 2.9 * s, z, p.accent);
      for (const dx of [-1, 1]) b.cyl(0.18 * s, 0.22 * s, 3.6 * s, 8, x + dx * 1.7 * s, 0, z - 1.4 * s, p.wall).cone(0.28 * s, 0.9 * s, 8, x + dx * 1.7 * s, 3.6 * s, z - 1.4 * s, p.roof);
      break;
    case 'steppe':
      b.cyl(1.6 * s, 1.7 * s, 1.3 * s, 14, x, 0, z, p.wall).cone(1.9 * s, 1.5 * s, 14, x, 1.3 * s, z, p.roof).cyl(0.06, 0.06, 0.8 * s, 4, x, 2.8 * s, z, p.accent).sph(0.14 * s, x, 3.5 * s, z, 0xd4a017);
      break;
    case 'eastern':
      b.box(3.1 * s, 1.6 * s, 3.1 * s, x, 0, z, p.wall).roof(3.8 * s, 0.9 * s, 3.8 * s, x, 1.6 * s, z, p.roof).box(2.0 * s, 1.2 * s, 2.0 * s, x, 2.5 * s, z, p.wall).roof(2.6 * s, 0.9 * s, 2.6 * s, x, 3.7 * s, z, p.roof);
      break;
    default:
      b.box(3 * s, 2.0 * s, 2.4 * s, x, 0, z, p.wall).roof(3.4 * s, 1.2 * s, 2.7 * s, x, 2.0 * s, z, p.roof);
      b.cyl(0.38 * s, 0.4 * s, 4.2 * s, 8, x + 1.9 * s, 0, z - 0.8 * s, p.wall).cone(0.5 * s, 0.9 * s, 8, x + 1.9 * s, 4.2 * s, z - 0.8 * s, p.roof);
  }
}

function foundation(b: GeoBuilder, c: CultureId, r: number): void {
  b.cyl(r, r + 0.5, 0.9, 20, 0, -0.7, 0, PALETTE[c].dirt);
}

function buildSettlement(c: CultureId, kind: SettlementKind): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const rng = new Rng(c.length * 977 + kind.length * 31);
  const p = PALETTE[c];
  if (kind === 'city') {
    const R = 6.6;
    foundation(b, c, R + 0.8);
    const N = 12;
    const pts: [number, number][] = [];
    for (let i = 0; i < N; i++) pts.push([Math.cos((i / N) * Math.PI * 2) * R, Math.sin((i / N) * Math.PI * 2) * R]);
    for (let i = 0; i < N; i++) {
      if (i === 0) {
        b.box(1.2, 1.0, 0.7, (pts[0]![0] + pts[1]![0]) / 2, 0, (pts[0]![1] + pts[1]![1]) / 2, 0x2a2018, -Math.atan2(pts[1]![1] - pts[0]![1], pts[1]![0] - pts[0]![0]));
        continue;
      }
      wall(b, c, pts[i]![0], pts[i]![1], pts[(i + 1) % N]![0], pts[(i + 1) % N]![1], 1.8);
    }
    for (let i = 0; i < N; i += 1) tower(b, c, pts[i]![0], pts[i]![1], i < 2 ? 3.2 : 2.5, i < 2 ? 0.55 : 0.45);
    let placed = 0;
    let tries = 0;
    while (placed < 15 && tries++ < 200) {
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(2.4, 5.4);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      house(b, c, x, z, -a + Math.PI / 2, 0.78);
      placed++;
    }
    keep(b, c, 0, 0, 1);
    if (c === 'feudal') b.box(0.9, 2.2, 0.9, 2.6, 0, -1.8, p.stone).cone(0.75, 2.6, 4, 2.6, 2.2, -1.8, 0x4d4d52);
    if (c === 'maritime') b.cyl(0.35, 0.4, 3.8, 8, -4.2, 0, 2.4, p.wall).box(0.5, 0.45, 0.5, -4.2, 3.8, 2.4, 0xffd36a).cone(0.5, 0.6, 8, -4.2, 4.25, 2.4, p.roof);
    if (c === 'steppe') b.cyl(0.08, 0.08, 3.2, 5, 3.2, 0, 2.2, p.wood).sph(0.3, 3.2, 3.2, 2.2, p.accent);
  } else if (kind === 'castle') {
    const H = 3.4;
    foundation(b, c, 5.4);
    const corners: [number, number][] = [[-H, -H], [H, -H], [H, H], [-H, H]];
    for (let i = 0; i < 4; i++) {
      const a = corners[i]!;
      const d = corners[(i + 1) % 4]!;
      if (i === 2) {
        wall(b, c, a[0], a[1], -0.7, d[1], 2.0);
        wall(b, c, 0.7, a[1], d[0], d[1], 2.0);
        b.box(1.4, 1.2, 0.6, 0, 0, a[1], 0x2a2018);
      } else wall(b, c, a[0], a[1], d[0], d[1], 2.0);
    }
    for (const [x, z] of corners) tower(b, c, x, z, 3.0, 0.65);
    keep(b, c, 0, -0.4, 0.8);
  } else if (kind === 'village') {
    foundation(b, c, 3.9);
    const n = 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rng.range(-0.2, 0.2);
      const d = rng.range(2.0, 3.0);
      house(b, c, Math.cos(a) * d, Math.sin(a) * d, -a + Math.PI / 2, 0.8 + rng.next() * 0.15);
    }
    if (c === 'feudal') b.box(0.9, 1.5, 0.9, 0, 0, 0, p.stone).cone(0.8, 1.3, 4, 0, 1.5, 0, p.roof);
    else if (c === 'anatolian') b.cyl(0.18, 0.22, 2.4, 8, 0, 0, 0, p.wall).cone(0.28, 0.8, 8, 0, 2.4, 0, p.roof);
    else if (c === 'steppe') house(b, c, 0, 0, 0, 1.25);
    else b.cyl(0.3, 0.35, 2.2, 8, 0, 0, 0, p.wall).cone(0.42, 0.7, 8, 0, 2.2, 0, p.roof);
  } else {
    b.cyl(0.5, 0.6, 0.5, 6, 0, 0, 0, p.dirt).cyl(0.06, 0.06, 1.4, 4, 0, 0.4, 0, p.wood);
  }
  return b.build();
}

function buildBridge(kind: 'stone' | 'timber', length: number): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const w = 2.5;
  if (kind === 'stone') {
    const segs = 5;
    for (let i = 0; i < segs; i++) {
      const t = (i + 0.5) / segs;
      const x = (t - 0.5) * length;
      const hump = Math.sin(t * Math.PI) * 0.7;
      b.box(length / segs + 0.05, 0.5, w, x, 0.35 + hump, 0, 0xb8b2a4);
      b.box(length / segs + 0.05, 0.5, 0.25, x, 0.85 + hump, w / 2 - 0.12, 0x9a948a);
      b.box(length / segs + 0.05, 0.5, 0.25, x, 0.85 + hump, -w / 2 + 0.12, 0x9a948a);
    }
    for (const t of [0.3, 0.7]) b.cyl(0.55, 0.65, 5.5, 8, (t - 0.5) * length, -5, 0, 0x9a948a);
    for (const s of [-1, 1]) b.box(2.4, 1.6, w + 0.6, s * (length / 2 + 0.6), -1.2, 0, 0x9a948a);
  } else {
    b.box(length, 0.25, w, 0, 0.5, 0, 0x8a6a42);
    for (let i = 0; i <= 6; i++) {
      const x = (i / 6 - 0.5) * length;
      b.cyl(0.14, 0.16, 4.8, 5, x, -4.2, w / 2 - 0.1, 0x5e4228);
      b.cyl(0.14, 0.16, 4.8, 5, x, -4.2, -w / 2 + 0.1, 0x5e4228);
      b.box(0.15, 0.7, 0.15, x, 0.7, w / 2, 0x6b4a2b);
      b.box(0.15, 0.7, 0.15, x, 0.7, -w / 2, 0x6b4a2b);
    }
    b.box(length, 0.1, 0.12, 0, 1.25, w / 2, 0x6b4a2b);
    b.box(length, 0.1, 0.12, 0, 1.25, -w / 2, 0x6b4a2b);
    for (const s of [-1, 1]) b.box(2, 1.4, w + 0.4, s * (length / 2 + 0.5), -0.9, 0, 0x7a6a52);
  }
  return b.build();
}

function buildTree(kind: 'pine' | 'oak'): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.cyl(0.14, 0.2, 1.0, 5, 0, 0, 0, 0x5a3e24);
  if (kind === 'pine') {
    b.cone(1.05, 1.5, 7, 0, 0.7, 0, 0x2f5a35).cone(0.8, 1.3, 7, 0, 1.6, 0, 0x376a3d).cone(0.5, 1.1, 7, 0, 2.5, 0, 0x417a46);
  } else {
    b.sph(0.95, 0, 0.9, 0, 0x4a7f3a, 0.9).sph(0.65, 0.4, 1.6, 0.2, 0x5a8f44).sph(0.6, -0.4, 1.5, -0.2, 0x3f7335);
  }
  return b.build();
}

export interface UnitGeo {
  body: THREE.BufferGeometry;
  team: THREE.BufferGeometry;
}

function helmet(b: GeoBuilder, c: CultureId, y: number): void {
  switch (c) {
    case 'feudal':
      b.cone(0.17, 0.14, 7, 0, y + 0.1, 0, 0x9aa0a6);
      break;
    case 'nordic':
      b.sph(0.16, 0, y + 0.04, 0, 0x8a9199, 0.75).box(0.06, 0.16, 0.05, 0, y + 0.02, 0.14, 0x70777e);
      break;
    case 'anatolian':
    case 'desert':
      b.sph(0.16, 0, y + 0.02, 0, 0xf1ede2, 0.8).cone(0.04, 0.12, 5, 0, y + 0.3, 0, 0xd4a017);
      break;
    case 'steppe':
      b.cyl(0.14, 0.17, 0.13, 7, 0, y + 0.08, 0, 0x5a3b22);
      break;
    case 'eastern':
      b.cone(0.22, 0.12, 8, 0, y + 0.1, 0, 0x3b444b);
      break;
    default:
      b.cone(0.19, 0.12, 7, 0, y + 0.1, 0, 0xaab0b8).box(0.04, 0.12, 0.24, 0, y + 0.18, 0, 0xb02a2a);
  }
}

function buildUnit(c: CultureId, type: UnitType): UnitGeo {
  const b = new GeoBuilder();
  const t = new GeoBuilder();
  const p = PALETTE[c];
  const skin = 0xd9b08c;
  const shield = (x: number, y: number, z: number, big: number): void => {
    if (c === 'feudal' || c === 'imperial') t.box(0.28 * big, 0.36 * big, 0.04, x, y, z, 0xffffff);
    else if (c === 'anatolian' || c === 'nordic' || c === 'desert') t.cyl(0.19 * big, 0.19 * big, 0.04, 10, x, y, z, 0xffffff, Math.PI / 2);
    else if (c === 'steppe') t.cyl(0.14 * big, 0.14 * big, 0.04, 8, x, y, z, 0xffffff, Math.PI / 2);
    else t.box(0.26 * big, 0.4 * big, 0.05, x, y, z, 0xffffff);
  };
  const horse = (col: number): void => {
    b.box(0.3, 0.3, 0.85, 0, 0.42, 0, col);
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.cyl(0.04, 0.05, 0.42, 5, dx * 0.1, 0, dz * 0.3, 0x2c2218);
    b.box(0.14, 0.4, 0.14, 0, 0.55, 0.5, col, 0, 0.5).box(0.13, 0.15, 0.3, 0, 0.9, 0.7, col);
    t.box(0.34, 0.06, 0.5, 0, 0.72, 0, 0xffffff);
  };
  const torso = (y: number): void => {
    b.cyl(0.07, 0.08, 0.38, 5, -0.07, y - 0.4, 0, 0x4a3a2a).cyl(0.07, 0.08, 0.38, 5, 0.07, y - 0.4, 0, 0x4a3a2a);
    t.box(0.32, 0.4, 0.2, 0, y, 0, 0xffffff);
    b.sph(0.12, 0, y + 0.4, 0, skin);
    helmet(b, c, y + 0.5);
  };
  switch (type) {
    case 'spear':
      torso(0.4);
      b.cyl(0.015, 0.015, 1.7, 4, 0.22, 0, 0, p.wood);
      b.cone(0.04, 0.14, 4, 0.22, 1.7, 0, 0xc9ccd0);
      shield(-0.22, 0.5, 0.05, 1);
      break;
    case 'infantry':
      torso(0.4);
      b.box(0.04, 0.6, 0.02, 0.22, 0.35, 0.05, 0xc9ccd0, 0, 0.3);
      shield(-0.22, 0.45, 0.06, 1.25);
      break;
    case 'archer':
      torso(0.4);
      b.box(0.03, 0.55, 0.03, 0.2, 0.45, 0.08, p.wood, 0, 0.1).box(0.18, 0.3, 0.07, 0, 0.5, -0.14, 0x5a3b22);
      break;
    case 'cavalry':
      horse(c === 'steppe' ? 0xa57a4a : 0x4a3526);
      b.cyl(0.07, 0.08, 0.3, 5, 0, 0.75, 0, 0x4a3a2a);
      t.box(0.3, 0.34, 0.2, 0, 0.8, -0.02, 0xffffff);
      b.sph(0.12, 0, 1.2, -0.02, skin);
      helmet(b, c, 1.3);
      b.cyl(0.015, 0.015, 1.9, 4, 0.22, 0.6, 0.1, p.wood, Math.PI / 2.5).cone(0.04, 0.14, 4, 0.22, 2.0, 0.55, 0xc9ccd0);
      break;
    case 'horseArcher':
      horse(0xc2a070);
      b.cyl(0.07, 0.08, 0.3, 5, 0, 0.75, 0, 0x4a3a2a);
      t.box(0.28, 0.32, 0.18, 0, 0.8, -0.02, 0xffffff);
      b.sph(0.12, 0, 1.2, -0.02, skin);
      helmet(b, c === 'steppe' ? 'steppe' : c, 1.3);
      b.box(0.03, 0.5, 0.03, 0.22, 0.95, 0.1, p.wood, 0, 0.2);
      break;
    case 'siege':
      b.box(0.8, 0.12, 1.3, 0, 0.18, 0, p.wood);
      for (const s of [-1, 1]) b.cyl(0.2, 0.2, 0.08, 8, s * 0.46, 0, 0.4, 0x4a3524, 0, Math.PI / 2).cyl(0.2, 0.2, 0.08, 8, s * 0.46, 0, -0.4, 0x4a3524, 0, Math.PI / 2).box(0.08, 0.8, 0.08, s * 0.28, 0.2, 0, p.wood);
      b.box(0.08, 0.08, 1.4, 0, 0.9, 0.2, 0x6b4a2b, 0, -0.4).sph(0.13, 0, 1.3, -0.4, 0x777777);
      t.box(0.5, 0.3, 0.05, 0, 1.0, 0.4, 0xffffff);
      break;
  }
  return { body: b.build(), team: t.build() };
}

const bannerCache = new Map<string, THREE.CanvasTexture>();
const crestCache = new Map<string, string>();

export function drawEmblem(ctx: CanvasRenderingContext2D, emblem: number, cx: number, cy: number, r: number, color: string): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, r * 0.14);
  ctx.translate(cx, cy);
  switch (((emblem % 12) + 12) % 12) {
    case 0:
      ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.75, Math.sin(a) * r * 0.75, r * 0.2, 0, Math.PI * 2); ctx.fill(); }
      break;
    case 1:
      ctx.beginPath(); ctx.moveTo(0, r * 0.7); ctx.lineTo(-r, -r * 0.2); ctx.lineTo(-r * 0.4, -r * 0.1); ctx.lineTo(0, -r * 0.8); ctx.lineTo(r * 0.4, -r * 0.1); ctx.lineTo(r, -r * 0.2); ctx.closePath(); ctx.fill();
      break;
    case 2:
      ctx.beginPath(); ctx.arc(0, 0, r * 0.8, 0.5, Math.PI * 2 - 0.5); ctx.arc(r * 0.3, 0, r * 0.62, Math.PI * 2 - 0.7, 0.7, true); ctx.fill();
      break;
    case 3:
      ctx.beginPath(); ctx.moveTo(-r * 0.8, -r * 0.8); ctx.lineTo(-r * 0.3, -r * 0.2); ctx.lineTo(r * 0.3, -r * 0.2); ctx.lineTo(r * 0.8, -r * 0.8); ctx.lineTo(r * 0.7, r * 0.2); ctx.lineTo(0, r * 0.9); ctx.lineTo(-r * 0.7, r * 0.2); ctx.closePath(); ctx.fill();
      break;
    case 4:
      ctx.fillRect(-r * 0.6, -r * 0.2, r * 1.2, r * 1.0);
      for (let i = 0; i < 3; i++) ctx.fillRect(-r * 0.6 + i * r * 0.5, -r * 0.7, r * 0.2, r * 0.5);
      break;
    case 5:
      ctx.beginPath(); for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2 - Math.PI / 2; const rr = i % 2 ? r * 0.4 : r; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } ctx.closePath(); ctx.fill();
      break;
    case 6:
      for (let k = -1; k <= 1; k++) { ctx.beginPath(); for (let x = -r; x <= r; x += r / 8) ctx.lineTo(x, k * r * 0.5 + Math.sin((x / r) * Math.PI * 2) * r * 0.2); ctx.stroke(); }
      break;
    case 7:
      ctx.beginPath(); ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * 0.65, Math.sin(a) * r * 0.65); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); ctx.stroke(); }
      break;
    case 8: // crown
      ctx.beginPath(); ctx.moveTo(-r * 0.8, r * 0.5); ctx.lineTo(-r * 0.85, -r * 0.35); ctx.lineTo(-r * 0.35, r * 0.05); ctx.lineTo(0, -r * 0.65); ctx.lineTo(r * 0.35, r * 0.05); ctx.lineTo(r * 0.85, -r * 0.35); ctx.lineTo(r * 0.8, r * 0.5); ctx.closePath(); ctx.fill();
      break;
    case 9: // crossed swords
      for (const s of [-1, 1]) {
        ctx.save(); ctx.rotate(s * 0.72);
        ctx.fillRect(-r * 0.09, -r * 0.85, r * 0.18, r * 1.45);
        ctx.fillRect(-r * 0.36, r * 0.28, r * 0.72, r * 0.14);
        ctx.restore();
      }
      break;
    case 10: // dragon / serpent coil
      ctx.beginPath(); ctx.arc(0, 0, r * 0.65, 0.4, Math.PI * 1.75); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(r * 0.45, -r * 0.55); ctx.lineTo(r * 0.9, -r * 0.75); ctx.lineTo(r * 0.7, -r * 0.2); ctx.closePath(); ctx.fill();
      break;
    default: // sacred tree
      ctx.fillRect(-r * 0.12, r * 0.1, r * 0.24, r * 0.75);
      ctx.beginPath(); ctx.arc(0, -r * 0.25, r * 0.48, 0, Math.PI * 2); ctx.arc(-r * 0.38, 0, r * 0.32, 0, Math.PI * 2); ctx.arc(r * 0.38, 0, r * 0.32, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

function normBanner(colorOrDesign: number | BannerDesign, emblem = 0): BannerDesign {
  if (typeof colorOrDesign === 'number') {
    return { primary: colorOrDesign, secondary: colorOrDesign, emblemColor: 0xf3e7c4, pattern: 'solid', emblem, border: 'plain' };
  }
  return colorOrDesign;
}

function paintBannerField(c: CanvasRenderingContext2D, w: number, h: number, b: BannerDesign): void {
  c.fillStyle = hex(b.primary);
  c.fillRect(0, 0, w, h);
  c.fillStyle = hex(b.secondary);
  switch (b.pattern) {
    case 'vertical':
      c.fillRect(w / 2, 0, w / 2, h);
      break;
    case 'horizontal':
      c.fillRect(0, h / 2, w, h / 2);
      break;
    case 'quarterly':
      c.fillRect(w / 2, 0, w / 2, h / 2);
      c.fillRect(0, h / 2, w / 2, h / 2);
      break;
    case 'diagonal':
      c.beginPath(); c.moveTo(0, 0); c.lineTo(w, 0); c.lineTo(w, h); c.closePath(); c.fill();
      break;
    case 'cross':
      c.fillRect(w * 0.4, 0, w * 0.2, h);
      c.fillRect(0, h * 0.38, w, h * 0.24);
      break;
    case 'saltire':
      c.strokeStyle = hex(b.secondary);
      c.lineWidth = Math.max(4, Math.min(w, h) * 0.16);
      c.beginPath(); c.moveTo(0, 0); c.lineTo(w, h); c.moveTo(w, 0); c.lineTo(0, h); c.stroke();
      break;
    case 'chevron':
      c.beginPath(); c.moveTo(0, h); c.lineTo(w * 0.5, h * 0.38); c.lineTo(w, h); c.closePath(); c.fill();
      break;
    case 'fimbriated': {
      const m = Math.min(w, h) * 0.18;
      c.fillRect(m, m, w - m * 2, h - m * 2);
      break;
    }
    default:
      break;
  }
}

/** data URL of a kingdom crest (used by HTML counters / HUD). */
export function crestDataUrl(colorOrDesign: number | BannerDesign, emblem = 0, size = 64): string {
  const b = normBanner(colorOrDesign, emblem);
  const key = `${b.primary}|${b.secondary}|${b.emblemColor}|${b.pattern}|${b.emblem}|${b.border}|${size}`;
  const hit = crestCache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const c = cv.getContext('2d')!;
  const clipShield = (): void => {
    c.beginPath();
    c.moveTo(size * 0.08, size * 0.06);
    c.lineTo(size * 0.92, size * 0.06);
    c.lineTo(size * 0.92, size * 0.55);
    c.quadraticCurveTo(size * 0.92, size * 0.88, size * 0.5, size * 0.96);
    c.quadraticCurveTo(size * 0.08, size * 0.88, size * 0.08, size * 0.55);
    c.closePath();
  };
  c.save();
  clipShield();
  c.clip();
  paintBannerField(c, size, size, b);
  c.restore();
  if (b.border !== 'none') {
    clipShield();
    c.lineWidth = size * (b.border === 'ornate' ? 0.08 : 0.055);
    c.strokeStyle = b.border === 'checkered' ? hex(b.secondary) : '#f3e7c4';
    if (b.border === 'checkered') c.setLineDash([size * 0.08, size * 0.08]);
    c.stroke();
    c.setLineDash([]);
    if (b.border === 'ornate') {
      c.lineWidth = size * 0.025;
      c.strokeStyle = '#3a2810';
      c.stroke();
    }
  }
  drawEmblem(c, b.emblem, size / 2, size * 0.48, size * 0.27, hex(b.emblemColor));
  const url = cv.toDataURL();
  crestCache.set(key, url);
  return url;
}

export function bannerTexture(colorOrDesign: number | BannerDesign, emblem = 0): THREE.CanvasTexture {
  const b = normBanner(colorOrDesign, emblem);
  const key = `${b.primary}|${b.secondary}|${b.emblemColor}|${b.pattern}|${b.emblem}|${b.border}`;
  const hit = bannerCache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 80;
  const c = cv.getContext('2d')!;
  paintBannerField(c, 128, 80, b);
  if (b.border !== 'none') {
    c.strokeStyle = b.border === 'checkered' ? hex(b.secondary) : '#f3e7c4';
    c.lineWidth = b.border === 'ornate' ? 8 : 5;
    if (b.border === 'checkered') c.setLineDash([10, 8]);
    c.strokeRect(3, 3, 122, 74);
    c.setLineDash([]);
  }
  drawEmblem(c, b.emblem, 64, 40, 23, hex(b.emblemColor));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  bannerCache.set(key, tex);
  return tex;
}

export class AssetFactory {
  private settlementCache = new Map<string, THREE.BufferGeometry>();
  private unitCache = new Map<string, UnitGeo>();
  private bridgeCache = new Map<string, THREE.BufferGeometry>();
  private treeCache = new Map<string, THREE.BufferGeometry>();
  private overrides = new Map<string, THREE.BufferGeometry>();
  private flagGeo: THREE.BufferGeometry | null = null;
  private poleGeo: THREE.BufferGeometry | null = null;
  readonly flagMaterials = new Map<string, THREE.ShaderMaterial>();
  version = 0;
  readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.02, flatShading: true });
  readonly teamMaterial = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.05, flatShading: true });
  readonly timeUniform = { value: 0 };

  settlement(culture: CultureId, kind: SettlementKind): THREE.BufferGeometry {
    const key = `settlement.${culture}.${kind}`;
    const o = this.overrides.get(key);
    if (o) return o;
    let g = this.settlementCache.get(key);
    if (!g) {
      g = buildSettlement(culture, kind);
      this.settlementCache.set(key, g);
    }
    return g;
  }

  unit(culture: CultureId, type: UnitType): UnitGeo {
    const key = `unit.${culture}.${type}`;
    let u = this.unitCache.get(key);
    if (!u) {
      u = buildUnit(culture, type);
      this.unitCache.set(key, u);
    }
    return u;
  }

  bridge(kind: 'stone' | 'timber', length: number): THREE.BufferGeometry {
    const key = `${kind}|${Math.round(length)}`;
    let g = this.bridgeCache.get(key);
    if (!g) {
      g = buildBridge(kind, Math.round(length));
      this.bridgeCache.set(key, g);
    }
    return g;
  }

  tree(kind: 'pine' | 'oak'): THREE.BufferGeometry {
    let g = this.treeCache.get(kind);
    if (!g) {
      g = buildTree(kind);
      this.treeCache.set(kind, g);
    }
    return g;
  }

  /** Waving heraldic banner (pole + flag). Flag origin at pole top. */
  banner(colorOrDesign: number | BannerDesign, emblem = 0): THREE.Group {
    if (!this.flagGeo) {
      this.flagGeo = new THREE.PlaneGeometry(1.7, 1.05, 8, 4);
      this.flagGeo.translate(0.85, 0, 0);
    }
    if (!this.poleGeo) this.poleGeo = new THREE.CylinderGeometry(0.05, 0.06, 3.2, 5).translate(0, 1.6, 0);
    const b = normBanner(colorOrDesign, emblem);
    const key = `${b.primary}|${b.secondary}|${b.emblemColor}|${b.pattern}|${b.emblem}|${b.border}`;
    let mat = this.flagMaterials.get(key);
    if (!mat) {
      mat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { uTime: this.timeUniform, uMap: { value: bannerTexture(b) } },
        vertexShader: /* glsl */ `
          uniform float uTime; varying vec2 vUv;
          void main(){
            vUv = uv; vec3 p = position;
            float k = p.x / 1.7;
            p.z += sin(p.x * 3.2 - uTime * 4.0 + p.y * 1.5) * 0.16 * k;
            p.y += sin(p.x * 2.0 - uTime * 3.0) * 0.05 * k;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: /* glsl */ `uniform sampler2D uMap; varying vec2 vUv; void main(){ vec4 c = texture2D(uMap, vUv); gl_FragColor = vec4(c.rgb, 1.0); }`,
      });
      this.flagMaterials.set(key, mat);
    }
    const g = new THREE.Group();
    const pole = new THREE.Mesh(this.poleGeo, new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.8 }));
    const flag = new THREE.Mesh(this.flagGeo, mat);
    flag.position.set(0.05, 2.6, 0);
    g.add(pole, flag);
    return g;
  }

  /** Register an external Draco-compressed GLB to replace a procedural kit (key e.g. "settlement.feudal.city"). */
  async registerOverride(key: string, url: string): Promise<boolean> {
    const draco = new DRACOLoader();
    draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    try {
      const gltf = await loader.loadAsync(url);
      const geos: THREE.BufferGeometry[] = [];
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          const g = m.geometry.clone();
          g.applyMatrix4(m.matrixWorld);
          if (!g.getAttribute('color')) {
            const n = g.getAttribute('position').count;
            g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
          }
          g.deleteAttribute('uv');
          geos.push(g.index ? g.toNonIndexed() : g);
        }
      });
      const merged = geos.length ? mergeGeometries(geos, false) : null;
      if (!merged) return false;
      this.overrides.set(key, merged);
      this.version++;
      return true;
    } catch {
      return false;
    } finally {
      draco.dispose();
    }
  }
}

export const PALETTE_OF = PALETTE;
