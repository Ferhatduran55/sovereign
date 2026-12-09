/** RoK-style semantic close-up: a 3D courtyard (keep, barracks, market, council hall, granary, gates) with ambient life and clickable buildings. */
import * as THREE from 'three';
import type { CultureId } from '../../shared/types/world';
import { AssetFactory, CITY_PINS, CITY_TORCHES } from '../assets/AssetFactory';

export type CityBuildingId = 'keep' | 'barracks' | 'market' | 'council' | 'granary' | 'gates';
export const CITY_BUILDINGS: readonly CityBuildingId[] = ['keep', 'barracks', 'market', 'council', 'granary', 'gates'];

export interface PinAnchor {
  id: CityBuildingId;
  world: THREE.Vector3;
}

/** draw order of the interior kits (ground first, buildings after) */
const CITY_PINS_ORDER = ['ground', 'walls', 'gates', 'keep', 'barracks', 'market', 'council', 'granary'] as const;

export class CityInteriorView {
  readonly group = new THREE.Group();
  readonly pickables: THREE.Mesh[] = [];
  private culture: CultureId | null = null;
  private colorKey = '';
  private anim = 0;
  private want = false;
  private pins = new Map<CityBuildingId, THREE.Vector3>();
  private walkers: THREE.InstancedMesh | null = null;
  private walkerTeam: THREE.InstancedMesh | null = null;
  private torches: THREE.Mesh[] = [];
  private dynamic: THREE.Object3D[] = [];
  private readonly torchMat = new THREE.MeshBasicMaterial({ color: 0xffa640 });
  provinceId = -1;

  constructor(private assets: AssetFactory) {
    this.group.visible = false;
  }

  get isOpen(): boolean {
    return this.want;
  }

  private clear(): void {
    for (const o of [...this.group.children]) {
      this.group.remove(o);
      const m = o as THREE.Mesh;
      if (m.geometry && !(o instanceof THREE.InstancedMesh)) m.geometry.dispose();
    }
    this.pickables.length = 0;
    this.torches = [];
    this.pins.clear();
    this.walkers = null;
    this.walkerTeam = null;
    this.dynamic = [];
  }

  /**
   * Assemble the courtyard from repo assets. Every piece (courtyard, walls, gates, keep, barracks,
   * market, council hall, granary) is a baked kit in `assets/kits.ts` — this method only places them,
   * so the layout is data and the art is an asset (docs/benchmarks/0016).
   */
  private build(culture: CultureId, color: number, emblem: number): void {
    this.clear();
    for (const id of CITY_PINS_ORDER) {
      const pin = CITY_PINS[id];
      // the torch flames sit on the wall towers, not on a clickable part
      const mesh = new THREE.Mesh(this.assets.interior(culture, id), this.assets.material);
      mesh.castShadow = id !== 'ground';
      mesh.receiveShadow = true;
      this.group.add(mesh);
      if (id === 'ground') continue;
      const building = id as CityBuildingId;
      mesh.userData.building = building;
      this.pickables.push(mesh);
      if (pin) this.pins.set(building, new THREE.Vector3(...pin));
    }
    for (const [x, y, z] of CITY_TORCHES[culture] ?? []) {
      const tp = new THREE.Mesh(this.assets.prop('torch'), this.torchMat);
      tp.position.set(x, y, z);
      this.group.add(tp);
      this.torches.push(tp);
    }
    // banners
    const gz = CITY_PINS.gates![2];
    for (const [x, z] of [[0, -5.8], [-2.6, gz - 0.2], [2.6, gz - 0.2]] as const) {
      const bn = this.assets.banner(color, emblem);
      bn.position.set(x, 0, z);
      bn.scale.setScalar(1.3);
      this.group.add(bn);
      this.dynamic.push(bn);
    }
    // ambient life: villagers & guards
    const unit = this.assets.unit(culture, 'infantry');
    this.walkers = new THREE.InstancedMesh(unit.body, this.assets.material, 18);
    this.walkerTeam = new THREE.InstancedMesh(unit.team, this.assets.teamMaterial, 18);
    for (let i = 0; i < 18; i++) this.walkerTeam.setColorAt(i, new THREE.Color(i % 3 === 0 ? color : i % 3 === 1 ? 0xb89b6a : 0x7a8f6a));
    this.walkers.frustumCulled = false;
    this.walkerTeam.frustumCulled = false;
    this.group.add(this.walkers, this.walkerTeam);
  }

  show(x: number, y: number, z: number, culture: CultureId, color: number, emblem: number, provinceId: number): void {
    const key = `${culture}|${color}|${emblem}`;
    if (this.culture !== culture || this.colorKey !== key) {
      this.build(culture, color, emblem);
      this.culture = culture;
      this.colorKey = key;
    }
    this.provinceId = provinceId;
    this.group.position.set(x, y + 0.45, z);
    this.want = true;
  }

  hide(): void {
    this.want = false;
    this.provinceId = -1;
  }

  update(dt: number, time: number): void {
    this.anim += ((this.want ? 1 : 0) - this.anim) * Math.min(1, dt * 6);
    if (!this.want && this.anim < 0.01) this.anim = 0;
    this.group.visible = this.anim > 0.01;
    if (!this.group.visible) return;
    const e = this.anim;
    this.group.scale.set(1, Math.max(0.02, e * e * (3 - 2 * e)), 1);
    this.torches.forEach((t, i) => t.scale.setScalar(0.8 + 0.35 * Math.sin(time * 9 + i * 1.7)));
    if (this.walkers && this.walkerTeam) {
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const pos = new THREE.Vector3();
      const sc = new THREE.Vector3(1.5, 1.5, 1.5);
      for (let i = 0; i < 18; i++) {
        const rad = 3 + (i % 6) * 1.5;
        const dir = i % 2 ? 1 : -1;
        const a = time * 0.18 * dir + i * 0.9;
        pos.set(Math.cos(a) * rad, 0.05 + Math.abs(Math.sin(time * 5 + i)) * 0.06, Math.sin(a) * rad + (i % 3 === 0 ? 3 : 0));
        q.setFromEuler(new THREE.Euler(0, -a + (dir > 0 ? Math.PI : 0), 0));
        m.compose(pos, q, sc);
        this.walkers.setMatrixAt(i, m);
        this.walkerTeam.setMatrixAt(i, m);
      }
      this.walkers.instanceMatrix.needsUpdate = true;
      this.walkerTeam.instanceMatrix.needsUpdate = true;
    }
  }

  pinAnchors(): PinAnchor[] {
    const out: PinAnchor[] = [];
    for (const [id, local] of this.pins) out.push({ id, world: local.clone().multiply(this.group.scale).add(this.group.position) });
    return out;
  }
}
