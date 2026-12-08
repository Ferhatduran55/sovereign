/** RoK-style semantic close-up: a 3D courtyard (keep, barracks, market, council hall, granary, gates) with ambient life and clickable buildings. */
import * as THREE from 'three';
import type { CultureId } from '../../shared/types/world';
import { AssetFactory, GeoBuilder, PALETTE_OF, house, keep, tower, wall } from '../assets/AssetFactory';

export type CityBuildingId = 'keep' | 'barracks' | 'market' | 'council' | 'granary' | 'gates';
export const CITY_BUILDINGS: readonly CityBuildingId[] = ['keep', 'barracks', 'market', 'council', 'granary', 'gates'];

export interface PinAnchor {
  id: CityBuildingId;
  world: THREE.Vector3;
}

const R = 13;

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

  private part(b: GeoBuilder, id: CityBuildingId | null, pin: THREE.Vector3 | null): THREE.Mesh {
    const mesh = new THREE.Mesh(b.build(), this.assets.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    if (id) {
      mesh.userData.building = id;
      this.pickables.push(mesh);
      if (pin) this.pins.set(id, pin);
    }
    return mesh;
  }

  private build(culture: CultureId, color: number, emblem: number): void {
    this.clear();
    const p = PALETTE_OF[culture];
    // courtyard
    const ground = new GeoBuilder();
    ground.cyl(R, R + 0.2, 0.4, 36, 0, -0.4, 0, 0x8b8272).cyl(5.2, 5.4, 0.05, 28, 0, 0, 0, 0xa59c88).cyl(R + 0.6, R + 1.2, 3.2, 36, 0, -3.4, 0, p.dirt);
    for (let i = 0; i < 5; i++) ground.box(0.3, 0.04, 6.5, 0, 0.01, 0, 0x7d7464, (i / 5) * Math.PI);
    const g = this.part(ground, null, null);
    g.castShadow = false;
    // walls & towers
    const walls = new GeoBuilder();
    const N = 22;
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2;
      const a1 = ((i + 1) / N) * Math.PI * 2;
      if (i === Math.floor(N * 0.25) || i === Math.floor(N * 0.25) + 1) continue;
      wall(walls, culture, Math.cos(a0) * (R - 0.4), Math.sin(a0) * (R - 0.4), Math.cos(a1) * (R - 0.4), Math.sin(a1) * (R - 0.4), 2.6);
    }
    for (let i = 0; i < N; i += 3) {
      const a = (i / N) * Math.PI * 2;
      if (i === 6) continue;
      tower(walls, culture, Math.cos(a) * (R - 0.4), Math.sin(a) * (R - 0.4), 3.6, 0.8);
      const tp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 4), this.torchMat);
      tp.position.set(Math.cos(a) * (R - 1.4), 2.2, Math.sin(a) * (R - 1.4));
      this.group.add(tp);
      this.torches.push(tp);
    }
    this.part(walls, null, null);
    // gates (south)
    const gates = new GeoBuilder();
    const gz = R - 0.4;
    tower(gates, culture, -1.9, gz, 4.4, 1.0);
    tower(gates, culture, 1.9, gz, 4.4, 1.0);
    gates.box(2.8, 3.6, 1.4, 0, 0, gz, p.stone).box(1.6, 2.4, 1.5, 0, 0, gz, 0x1e1812).box(3.2, 0.5, 1.7, 0, 3.6, gz, p.stone);
    this.part(gates, 'gates', new THREE.Vector3(0, 5.2, gz));
    // keep / palace
    const kp = new GeoBuilder();
    keep(kp, culture, 0, -8, 1.7);
    house(kp, culture, -3.6, -9, 0.4, 0.9);
    house(kp, culture, 3.8, -8.6, -0.3, 0.9);
    this.part(kp, 'keep', new THREE.Vector3(0, 7.4, -8));
    // barracks
    const bk = new GeoBuilder();
    bk.box(2.8, 2.0, 6.4, 8.2, 0, -0.5, p.wall, 0).roof(3.3, 1.4, 6.6, 8.2, 2.0, -0.5, p.roof, 0);
    for (let i = 0; i < 4; i++) bk.cyl(0.05, 0.05, 1.6, 4, 6.4, 0, -2.6 + i * 1.2, p.wood).box(0.8, 0.12, 0.12, 6.4, 1.3, -2.6 + i * 1.2, 0x9aa0a6);
    bk.cyl(0.25, 0.3, 1.2, 6, 5.2, 0, 3.4, p.wood).sph(0.3, 5.2, 1.2, 3.4, 0xc9a56a);
    this.part(bk, 'barracks', new THREE.Vector3(8.2, 4.2, -0.5));
    // market square
    const mk = new GeoBuilder();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      const x = Math.cos(a) * 3.6;
      const z = Math.sin(a) * 3.6 + 3.2;
      mk.box(1.5, 0.8, 0.9, x, 0, z, p.wood, -a + Math.PI / 2);
      mk.roof(1.9, 0.6, 1.3, x, 1.35, z, i % 2 ? p.accent : 0xe9e0cc, -a + Math.PI / 2);
      mk.cyl(0.05, 0.05, 1.35, 4, x - 0.7, 0, z, p.wood).cyl(0.05, 0.05, 1.35, 4, x + 0.7, 0, z, p.wood);
      mk.sph(0.22, x, 0.8, z, i % 3 === 0 ? 0xc0392b : i % 3 === 1 ? 0xe0b43a : 0x6aa84f);
    }
    mk.cyl(0.8, 0.95, 0.7, 10, 0, 0, 3.2, p.stone).cyl(0.14, 0.14, 1.2, 6, 0, 0.7, 3.2, p.stone);
    this.part(mk, 'market', new THREE.Vector3(0, 3.6, 3.2));
    // council hall
    const ch = new GeoBuilder();
    ch.box(4.4, 2.6, 3.6, -8.2, 0, -0.4, p.wall);
    for (let i = 0; i < 4; i++) ch.cyl(0.2, 0.22, 2.6, 8, -6.4, 0, -1.7 + i * 1.1, 0xe5ded0);
    if (culture === 'anatolian') ch.dome(1.5, -8.4, 2.6, -0.4, p.roof);
    else if (culture === 'steppe') ch.cone(2.6, 1.6, 12, -8.4, 2.6, -0.4, p.roof);
    else ch.roof(5, 1.5, 3.9, -8.2, 2.6, -0.4, p.roof, Math.PI / 2);
    this.part(ch, 'council', new THREE.Vector3(-8.2, 5.0, -0.4));
    // granary
    const gr = new GeoBuilder();
    gr.cyl(1.5, 1.6, 3.0, 12, 7.0, 0, 6.6, p.wall).cone(1.8, 1.4, 12, 7.0, 3.0, 6.6, p.roof);
    gr.box(2.6, 1.6, 2.2, 3.8, 0, 8.0, p.wood).roof(3.0, 1.0, 2.4, 3.8, 1.6, 8.0, p.roof, Math.PI / 2);
    for (let i = 0; i < 5; i++) gr.sph(0.28, 5.1 + i * 0.35, 0, 4.4 + (i % 2) * 0.4, 0xd8c9a0, 0.8);
    this.part(gr, 'granary', new THREE.Vector3(7, 4.6, 6.6));
    // banners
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
    if (this.culture !== culture || this.colorKey !== key || this.assets.version < 0) {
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
