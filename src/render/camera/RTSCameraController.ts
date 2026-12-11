/** RTS camera with a 4-tier semantic zoom continuum (City Interior -> Tactical -> Operational -> Strategic), edge pan and cursor zoom. */
import * as THREE from 'three';
import { WORLD_SIZE } from '../../shared/types/world';
import { clamp, smoothstep, wrapAngle } from '../../shared/util/math';

export type ZoomTier = 'city' | 'tactical' | 'operational' | 'strategic';
export const TIER_LIMITS = { city: 46, tactical: 230, operational: 640 } as const;

export function tierForDist(d: number): ZoomTier {
  if (d < TIER_LIMITS.city) return 'city';
  if (d < TIER_LIMITS.tactical) return 'tactical';
  if (d < TIER_LIMITS.operational) return 'operational';
  return 'strategic';
}

interface CamState {
  x: number;
  z: number;
  dist: number;
  yaw: number;
}

export class RTSCameraController {
  readonly camera: THREE.PerspectiveCamera;
  readonly focus = new THREE.Vector3();
  goal: CamState = { x: WORLD_SIZE / 2, z: WORLD_SIZE / 2, dist: 900, yaw: 0.35 };
  cur: CamState = { x: WORLD_SIZE / 2, z: WORLD_SIZE / 2, dist: 900, yaw: 0.35 };
  sensitivity = 1;
  edgePan = true;
  blocked = false;
  enabled = true;
  tier: ZoomTier = 'strategic';
  onTierChange: ((t: ZoomTier) => void) | null = null;
  groundPick: ((nx: number, ny: number) => { x: number; z: number } | null) | null = null;
  private keys = new Set<string>();
  private mouse = { x: 0, y: 0, inside: false };
  private drag: { x: number; y: number; mode: 'pan' | 'rotate' } | null = null;
  private touchPoints = new Map<number, { x: number; y: number }>();
  private touchAnchor: { x: number; y: number; distance: number; angle: number; count: number } | null = null;
  private dom: HTMLElement;
  private heightFn: (x: number, z: number) => number = () => 0;
  private cleanup: (() => void)[] = [];

  constructor(camera: THREE.PerspectiveCamera, dom: HTMLElement) {
    this.camera = camera;
    this.dom = dom;
    const add = (el: HTMLElement | Window | Document, t: string, fn: (e: Event) => void): void => {
      el.addEventListener(t, fn, { passive: false });
      this.cleanup.push(() => el.removeEventListener(t, fn));
    };
    add(window, 'keydown', (e) => {
      const ke = e as KeyboardEvent;
      const tag = (ke.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      this.keys.add(ke.key.toLowerCase());
    });
    add(window, 'keyup', (e) => this.keys.delete((e as KeyboardEvent).key.toLowerCase()));
    add(window, 'blur', () => this.keys.clear());
    add(dom, 'wheel', (e) => {
      if (!this.enabled) return;
      const we = e as WheelEvent;
      we.preventDefault();
      const factor = Math.exp(clamp(we.deltaY, -240, 240) * 0.0012);
      this.zoomByFactor(factor, we.clientX, we.clientY);
    });
    add(dom, 'pointerdown', (e) => {
      const pe = e as PointerEvent;
      if (pe.pointerType === 'touch') {
        if (!this.enabled) return;
        pe.preventDefault();
        this.touchPoints.set(pe.pointerId, { x: pe.clientX, y: pe.clientY });
        this.resetTouchAnchor();
        try { dom.setPointerCapture(pe.pointerId); } catch { /* Some test DOMs do not implement pointer capture. */ }
        return;
      }
      if (pe.button === 1) {
        pe.preventDefault();
        this.drag = { x: pe.clientX, y: pe.clientY, mode: pe.shiftKey ? 'rotate' : 'pan' };
        dom.setPointerCapture(pe.pointerId);
      }
    });
    add(window, 'pointermove', (e) => {
      const pe = e as PointerEvent;
      if (this.touchPoints.has(pe.pointerId)) {
        this.moveTouchPoint(pe);
        return;
      }
      const rect = dom.getBoundingClientRect();
      this.mouse.x = pe.clientX - rect.left;
      this.mouse.y = pe.clientY - rect.top;
      this.mouse.inside = pe.clientX >= rect.left && pe.clientX <= rect.right && pe.clientY >= rect.top && pe.clientY <= rect.bottom;
      if (this.drag) {
        const dx = pe.clientX - this.drag.x;
        const dy = pe.clientY - this.drag.y;
        this.drag.x = pe.clientX;
        this.drag.y = pe.clientY;
        if (this.drag.mode === 'rotate') this.goal.yaw -= dx * 0.006 * this.sensitivity;
        else this.panScreen(dx, dy);
      }
    });
    add(window, 'pointerup', (e) => {
      this.endTouchPoint((e as PointerEvent).pointerId);
      this.drag = null;
    });
    add(window, 'pointercancel', (e) => {
      this.endTouchPoint((e as PointerEvent).pointerId);
      this.drag = null;
    });
    add(dom, 'pointerleave', () => {
      this.mouse.inside = false;
    });
  }

  private panScreen(dx: number, dy: number): void {
    const k = this.goal.dist * 0.0016;
    const s = Math.sin(this.goal.yaw);
    const c = Math.cos(this.goal.yaw);
    this.goal.x += (-dx * c - dy * s) * k;
    this.goal.z += (dx * s - dy * c) * k;
  }

  private resetTouchAnchor(): void {
    const points = [...this.touchPoints.values()].slice(0, 2);
    if (points.length === 0) {
      this.touchAnchor = null;
      return;
    }
    if (points.length === 1) {
      this.touchAnchor = { ...points[0]!, distance: 0, angle: 0, count: 1 };
      return;
    }
    const [a, b] = points as [{ x: number; y: number }, { x: number; y: number }];
    this.touchAnchor = {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      count: 2,
    };
  }

  private moveTouchPoint(e: PointerEvent): void {
    if (!this.enabled || !this.touchPoints.has(e.pointerId)) return;
    this.touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const points = [...this.touchPoints.values()].slice(0, 2);
    const previous = this.touchAnchor;
    if (!previous) {
      this.resetTouchAnchor();
      return;
    }
    if (previous.count !== points.length) {
      this.resetTouchAnchor();
      return;
    }
    if (points.length < 2) {
      // A single finger belongs to map interaction and marquee selection, never camera movement.
      this.touchAnchor = { ...points[0]!, distance: 0, angle: 0, count: 1 };
      return;
    }
    const [a, b] = points as [{ x: number; y: number }, { x: number; y: number }];
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y) / 2;
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    this.panScreen(x - previous.x, y - previous.y);
    if (previous.distance > 1 && distance > 1) this.zoomByFactor(previous.distance / distance, x, y);
    this.goal.yaw += wrapAngle(angle - previous.angle) * this.sensitivity;
    this.touchAnchor = { x, y, distance, angle, count: 2 };
  }

  private endTouchPoint(pointerId: number): void {
    if (!this.touchPoints.delete(pointerId)) return;
    this.resetTouchAnchor();
  }

  private zoomByFactor(factor: number, clientX?: number, clientY?: number): void {
    if (!this.enabled || !Number.isFinite(factor) || factor <= 0) return;
    const before = this.goal.dist;
    const adjusted = Math.pow(clamp(factor, 0.65, 1.55), this.sensitivity);
    this.goal.dist = clamp(before * adjusted, 14, 1500);
    if (adjusted >= 1 || !this.groundPick || clientX === undefined || clientY === undefined) return;
    const rect = this.dom.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -(((clientY - rect.top) / rect.height) * 2 - 1);
    const point = this.groundPick(nx, ny);
    if (!point) return;
    const k = 1 - this.goal.dist / before;
    this.goal.x += (point.x - this.goal.x) * k * 0.9;
    this.goal.z += (point.z - this.goal.z) * k * 0.9;
  }

  /** Zoom by a bounded scale factor, for touch-friendly on-screen controls. */
  zoomBy(factor: number): void {
    this.zoomByFactor(factor);
  }

  setHeightFn(fn: (x: number, z: number) => number): void {
    this.heightFn = fn;
  }

  moveTo(x: number, z: number, dist?: number): void {
    this.goal.x = clamp(x, 0, WORLD_SIZE);
    this.goal.z = clamp(z, 0, WORLD_SIZE);
    if (dist !== undefined) this.goal.dist = clamp(dist, 14, 1500);
  }

  snap(): void {
    this.cur = { ...this.goal };
  }

  update(dt: number): void {
    if (this.enabled) {
      const speed = this.goal.dist * 0.9 * dt * this.sensitivity;
      let mx = 0;
      let mz = 0;
      const k = this.keys;
      if (k.has('w') || k.has('arrowup')) mz -= 1;
      if (k.has('s') || k.has('arrowdown')) mz += 1;
      if (k.has('a') || k.has('arrowleft')) mx -= 1;
      if (k.has('d') || k.has('arrowright')) mx += 1;
      if (this.edgePan && this.mouse.inside && !this.blocked && !this.drag) {
        const m = 10;
        const w = this.dom.clientWidth;
        const h = this.dom.clientHeight;
        if (this.mouse.x < m) mx -= 1;
        if (this.mouse.x > w - m) mx += 1;
        if (this.mouse.y < m) mz -= 1;
        if (this.mouse.y > h - m) mz += 1;
      }
      if (mx || mz) {
        const s = Math.sin(this.goal.yaw);
        const c = Math.cos(this.goal.yaw);
        const len = Math.hypot(mx, mz);
        this.goal.x += ((mx * c + mz * s) / len) * speed;
        this.goal.z += ((-mx * s + mz * c) / len) * speed;
      }
      if (k.has('q')) this.goal.yaw += dt * 1.4 * this.sensitivity;
      if (k.has('e')) this.goal.yaw -= dt * 1.4 * this.sensitivity;
      if (k.has('pageup') || k.has('r')) this.goal.dist = clamp(this.goal.dist * (1 - dt * 1.6), 14, 1500);
      if (k.has('pagedown') || k.has('f')) this.goal.dist = clamp(this.goal.dist * (1 + dt * 1.6), 14, 1500);
    }
    this.goal.x = clamp(this.goal.x, 0, WORLD_SIZE);
    this.goal.z = clamp(this.goal.z, 0, WORLD_SIZE);
    const a = 1 - Math.exp(-dt * 9);
    this.cur.x += (this.goal.x - this.cur.x) * a;
    this.cur.z += (this.goal.z - this.cur.z) * a;
    this.cur.dist += (this.goal.dist - this.cur.dist) * (1 - Math.exp(-dt * 8));
    this.cur.yaw += (this.goal.yaw - this.cur.yaw) * a;
    const y = Math.max(0, this.heightFn(this.cur.x, this.cur.z));
    this.focus.set(this.cur.x, y, this.cur.z);
    const pitch = ((48 + 40 * smoothstep(30, 950, this.cur.dist)) * Math.PI) / 180;
    const cp = Math.cos(pitch);
    const pos = new THREE.Vector3(this.cur.x + Math.sin(this.cur.yaw) * cp * this.cur.dist, y + Math.sin(pitch) * this.cur.dist, this.cur.z + Math.cos(this.cur.yaw) * cp * this.cur.dist);
    const minH = this.heightFn(pos.x, pos.z) + 6;
    if (pos.y < minH) pos.y = minH;
    this.camera.position.copy(pos);
    this.camera.lookAt(this.focus);
    this.camera.near = clamp(this.cur.dist * 0.04, 0.6, 30);
    this.camera.far = 9000;
    this.camera.updateProjectionMatrix();
    const t = tierForDist(this.cur.dist);
    if (t !== this.tier) {
      this.tier = t;
      this.onTierChange?.(t);
    }
  }

  get dist(): number {
    return this.cur.dist;
  }

  dispose(): void {
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
  }
}
