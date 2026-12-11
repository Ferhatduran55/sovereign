/** Dynamic curved topographic march arrows, courier route lines and siege rings draped over the terrain. */
import * as THREE from 'three';
import type { Vec2 } from '../../shared/types/world';
import { getTerrainHeight } from '../../engine/map/TerrainHeightfield';
import { clamp } from '../../shared/util/math';

export interface ArrowEntry {
  key: string;
  points: Vec2[];
  color: number;
  selected: boolean;
  dashed: boolean;
  width: number;
}
export interface RingEntry {
  key: string;
  x: number;
  z: number;
  radius: number;
  color: number;
  progress: number;
}

interface PooledRing {
  key: string;
  signature: string;
  line: THREE.LineLoop;
  arc: THREE.Line;
  mat: THREE.LineBasicMaterial;
  arcMat: THREE.LineBasicMaterial;
}

const MAX_PTS = 96;
const ROUTE_SNAP = 4;
const RING_SNAP = 2;

/** Stable route fingerprint; sub-grid movement jitter is ignored until it becomes visibly meaningful. */
function routeSignature(points: readonly Vec2[], width: number, camDist: number): string {
  let hash = 2166136261;
  const mix = (value: number): void => {
    hash ^= value | 0;
    hash = Math.imul(hash, 16777619);
  };
  mix(points.length);
  for (const p of points) {
    mix(Math.round(p.x / ROUTE_SNAP));
    mix(Math.round(p.z / ROUTE_SNAP));
  }
  mix(Math.round(width * 4));
  mix(Math.round(clamp(camDist * 0.011 + 1.1, 1.4, 8) * width * 2));
  return `${points.length}:${hash >>> 0}`;
}

class Arrow {
  key = '';
  signature = '';
  readonly mesh: THREE.Mesh;
  readonly geo: THREE.BufferGeometry;
  readonly mat: THREE.ShaderMaterial;
  constructor() {
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PTS * 6), 3));
    this.geo.setAttribute('aUv', new THREE.BufferAttribute(new Float32Array(MAX_PTS * 4), 2));
    const idx: number[] = [];
    for (let i = 1; i < MAX_PTS; i++) {
      const v = i * 2;
      idx.push(v - 2, v, v - 1, v - 1, v, v + 1);
    }
    this.geo.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      uniforms: { uColor: { value: new THREE.Color(1, 1, 1) }, uTime: { value: 0 }, uBright: { value: 0.7 }, uDash: { value: 0 }, uPeriod: { value: 6 } },
      vertexShader: /* glsl */ `attribute vec2 aUv; varying vec2 vUv; void main(){ vUv = aUv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uTime; uniform float uBright; uniform float uDash; uniform float uPeriod; varying vec2 vUv;
        void main(){
          float across = abs(vUv.x - 0.5) * 2.0;
          float body = 1.0 - smoothstep(0.7, 1.0, across);
          float ph = fract(vUv.y / uPeriod - uTime * 0.6);
          float chev = smoothstep(0.0, 0.25, ph) * (1.0 - smoothstep(0.55, 0.9, ph));
          float a = body * (0.45 + 0.45 * chev);
          if (uDash > 0.5) a = body * step(0.5, fract(vUv.y / uPeriod * 0.7 - uTime * 0.4)) * 0.9;
          float rim = smoothstep(0.55, 0.9, across);
          vec3 c = mix(uColor * (0.8 + uBright * 0.5), vec3(1.0), rim * 0.35);
          gl_FragColor = vec4(c, a * (0.55 + uBright * 0.45));
        }`,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
}

export class CampaignArrows {
  readonly group = new THREE.Group();
  private pool: Arrow[] = [];
  private keyed = new Map<string, Arrow>();
  private active = new Set<string>();
  private ringPool: PooledRing[] = [];
  private ringByKey = new Map<string, PooledRing>();
  private activeRings = new Set<string>();

  private getArrow(key: string): Arrow {
    let a = this.keyed.get(key);
    if (!a) {
      a = this.pool.find((candidate) => candidate.key === '');
      if (!a) {
        a = new Arrow();
        this.pool.push(a);
        this.group.add(a.mesh);
      }
      a.key = key;
      this.keyed.set(key, a);
    }
    a.mesh.visible = true;
    this.active.add(key);
    return a;
  }

  private getRing(key: string): PooledRing {
    let ring = this.ringByKey.get(key);
    if (!ring) {
      ring = this.ringPool.find((candidate) => candidate.key === '');
      if (!ring) {
        const N = 48;
        const mk = (closed: boolean): { obj: THREE.LineLoop | THREE.Line; mat: THREE.LineBasicMaterial } => {
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((N + 1) * 3), 3));
          const material = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false });
          const obj = closed ? new THREE.LineLoop(geometry, material) : new THREE.Line(geometry, material);
          obj.frustumCulled = false;
          obj.renderOrder = 5;
          return { obj, mat: material };
        };
        const outer = mk(true);
        const arc = mk(false);
        this.group.add(outer.obj, arc.obj);
        ring = { key: '', signature: '', line: outer.obj as THREE.LineLoop, arc: arc.obj as THREE.Line, mat: outer.mat, arcMat: arc.mat };
        this.ringPool.push(ring);
      }
      ring.key = key;
      this.ringByKey.set(key, ring);
    }
    ring.line.visible = true;
    ring.arc.visible = true;
    this.activeRings.add(key);
    return ring;
  }

  begin(): void {
    this.active.clear();
    this.activeRings.clear();
  }

  addArrow(e: ArrowEntry, time: number, camDist: number): void {
    if (e.points.length < 2) return;
    const a = this.getArrow(e.key);
    const signature = routeSignature(e.points, e.width, camDist);
    if (a.signature === signature) {
      this.applyArrowStyle(a, e, time, camDist);
      return;
    }
    a.signature = signature;
    // resample to <= MAX_PTS
    let total = 0;
    for (let i = 0; i + 1 < e.points.length; i++) total += Math.hypot(e.points[i + 1]!.x - e.points[i]!.x, e.points[i + 1]!.z - e.points[i]!.z);
    const spacing = Math.max(3, total / (MAX_PTS - 2));
    const samples: Vec2[] = [e.points[0]!];
    let carry = 0;
    for (let i = 0; i + 1 < e.points.length; i++) {
      const p0 = e.points[i]!;
      const p1 = e.points[i + 1]!;
      const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
      let d = spacing - carry;
      while (d < len && samples.length < MAX_PTS - 1) {
        samples.push({ x: p0.x + ((p1.x - p0.x) * d) / len, z: p0.z + ((p1.z - p0.z) * d) / len });
        d += spacing;
      }
      carry = len - (d - spacing);
    }
    samples.push(e.points[e.points.length - 1]!);
    const n = Math.min(samples.length, MAX_PTS);
    const pos = a.geo.getAttribute('position') as THREE.BufferAttribute;
    const uv = a.geo.getAttribute('aUv') as THREE.BufferAttribute;
    const base = clamp(camDist * 0.011 + 1.1, 1.4, 8) * e.width;
    let s = 0;
    for (let i = 0; i < n; i++) {
      const p = samples[i]!;
      const pa = samples[Math.max(0, i - 1)]!;
      const pb = samples[Math.min(n - 1, i + 1)]!;
      let tx = pb.x - pa.x;
      let tz = pb.z - pa.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      if (i > 0) s += Math.hypot(p.x - samples[i - 1]!.x, p.z - samples[i - 1]!.z);
      const fromEnd = n - 1 - i;
      const head = fromEnd < 3 && !e.dashed ? 2.4 * (fromEnd / 3) + 0.0 : 1;
      const hw = base * 0.5 * (fromEnd < 3 && !e.dashed ? Math.max(0.05, head) : 1);
      const y = getTerrainHeight(p.x, p.z) + 0.9;
      pos.setXYZ(i * 2, p.x - tz * hw, getTerrainHeight(p.x - tz * hw, p.z + tx * hw) + 0.9, p.z + tx * hw);
      pos.setXYZ(i * 2 + 1, p.x + tz * hw, getTerrainHeight(p.x + tz * hw, p.z - tx * hw) + 0.9, p.z - tx * hw);
      uv.setXY(i * 2, 0, s);
      uv.setXY(i * 2 + 1, 1, s);
      void y;
    }
    pos.needsUpdate = true;
    uv.needsUpdate = true;
    a.geo.setDrawRange(0, (n - 1) * 6);
    this.applyArrowStyle(a, e, time, camDist);
  }

  private applyArrowStyle(a: Arrow, e: ArrowEntry, time: number, camDist: number): void {
    const u = a.mat.uniforms;
    (u.uColor!.value as THREE.Color).setHex(e.color);
    u.uTime!.value = time;
    u.uBright!.value = e.selected ? 1 : 0.35;
    u.uDash!.value = e.dashed ? 1 : 0;
    const base = clamp(camDist * 0.011 + 1.1, 1.4, 8) * e.width;
    u.uPeriod!.value = Math.max(4, base * 2.4);
  }

  addRing(e: RingEntry, time: number): void {
    const r = this.getRing(e.key);
    const progress = Math.round(clamp(e.progress, 0, 100));
    const signature = `${Math.round(e.x / RING_SNAP)}|${Math.round(e.z / RING_SNAP)}|${Math.round(e.radius * 2)}|${e.color}|${progress}`;
    // The pulse is a material-only animation. Terrain-draped vertices are rewritten only when the
    // ring moves visibly or its siege progress changes, not once per rendered frame.
    const pulse = 0.82 + Math.sin(time * 3) * 0.08;
    r.mat.opacity = pulse;
    r.arcMat.opacity = pulse;
    if (r.signature === signature) return;
    r.signature = signature;

    const N = 48;
    const p1 = r.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < N; i++) {
      const angle = (i / N) * Math.PI * 2;
      const x = e.x + Math.cos(angle) * e.radius;
      const z = e.z + Math.sin(angle) * e.radius;
      p1.setXYZ(i, x, getTerrainHeight(x, z) + 1.2, z);
    }
    p1.needsUpdate = true;
    r.line.geometry.setDrawRange(0, N);
    r.mat.color.setHex(e.color);
    const arcN = Math.max(2, Math.round((progress / 100) * N));
    const p2 = r.arc.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < arcN; i++) {
      const angle = -Math.PI / 2 + (i / N) * Math.PI * 2;
      const x = e.x + Math.cos(angle) * e.radius * 0.8;
      const z = e.z + Math.sin(angle) * e.radius * 0.8;
      p2.setXYZ(i, x, getTerrainHeight(x, z) + 1.3, z);
    }
    p2.needsUpdate = true;
    r.arc.geometry.setDrawRange(0, arcN);
    r.arcMat.color.setHex(0xffe08a);
  }

  end(): void {
    for (const [key, arrow] of this.keyed) {
      if (this.active.has(key)) continue;
      arrow.mesh.visible = false;
      arrow.key = '';
      arrow.signature = '';
      this.keyed.delete(key);
    }
    for (const ring of this.ringPool) {
      if (this.activeRings.has(ring.key)) continue;
      ring.line.visible = false;
      ring.arc.visible = false;
      ring.signature = '';
      this.ringByKey.delete(ring.key);
      ring.key = '';
    }
  }
}
