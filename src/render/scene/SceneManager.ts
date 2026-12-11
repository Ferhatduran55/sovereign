/**
 * SceneManager: WebGL2 renderer, ground-clamped interpolated entities, hybrid picking,
 * political map modes, borders/labels, weather, fog of war and the city interior view.
 */
import * as THREE from 'three';
import type { SettingsConfig } from '../../shared/types/config';
import type { Army, Courier, UnitType } from '../../shared/types/entities';
import { SEA_LEVEL, SEASONS, WORLD_SIZE } from '../../shared/types/world';
import type { BridgeSite, CultureId, RoadPath, Season, SettlementKind } from '../../shared/types/world';
import { BorderDissolver } from '../../engine/map/BorderDissolver';
import type { RealmLabel } from '../../engine/map/BorderDissolver';
import type { GeoCore } from '../../engine/map/WorldGenerator';
import { provinceAt } from '../../engine/map/WorldGenerator';
import { getTerrainHeight, getTerrainNormal, setActiveHeightfield } from '../../engine/map/TerrainHeightfield';
import { armyTotal } from '../../engine/combat/ArmyTemplate';
import { clamp, lerp, smoothstep, wrapAngle } from '../../shared/util/math';
import { AssetFactory } from '../assets/AssetFactory';
import { CampaignArrows } from './CampaignArrows';
import { CityInteriorView } from './CityInteriorView';
import type { CityBuildingId } from './CityInteriorView';
import { ClientWorld } from '../../engine/bridge/ClientWorld';
import { RTSCameraController } from '../camera/RTSCameraController';
import type { ZoomTier } from '../camera/RTSCameraController';
import { FogGrid, createTerrainMaterial, makeDataTexture } from './TerrainShader';
import { isEntityCurrentlyVisible, updateBattleSiegeVisibility, updateFogGrid } from './FogUpdater';
import type { MapMode, TerrainTextures } from './TerrainShader';
import { buildDataTexture, buildHullGeometry, buildLabelMesh, buildRiverGeometry, buildRoadGeometry, buildTerrainGeometry, createHullMaterial, createRoadMaterial, realmLabelOpacity, scatterTrees } from './TerrainMeshBuilder';
import { buildWaterGeometry, buildWaterline } from './Coastline';
import type { LabelMeshResult } from './TerrainMeshBuilder';
import { attempt } from '../../shared/util/resilience';
import { FrameLoop } from './FrameLoop';
import { RenderInitError } from './RenderInitError';
import { WaterAndWeather } from './WaterAndWeather';

export interface PickHit {
  type: 'battle' | 'siege' | 'army' | 'courier' | 'settlement' | 'building';
  id: number;
  building?: CityBuildingId;
  x: number;
  z: number;
  province: number;
  dist: number;
}
const PRIO: Record<PickHit['type'], number> = { building: -1, battle: 0, siege: 1, army: 2, courier: 3, settlement: 4 };

interface Fig {
  type: UnitType;
  lx: number;
  lz: number;
  scale: number;
}
interface ArmyVis {
  id: number;
  owner: number;
  px: number;
  pz: number;
  tx: number;
  tz: number;
  x: number;
  z: number;
  heading: number;
  th: number;
  t0: number;
  moving: boolean;
  banner: THREE.Group;
  bannerKey: string;
  pick: THREE.Mesh;
  figs: Fig[];
  sig: string;
  fire: THREE.Mesh | null;
  raft: THREE.Mesh | null;
  visible: boolean;
  culture: CultureId;
  color: number;
}
interface CourierVis {
  id: number;
  px: number;
  pz: number;
  tx: number;
  tz: number;
  x: number;
  z: number;
  heading: number;
  th: number;
  t0: number;
  pick: THREE.Mesh;
  visible: boolean;
}
interface Batch {
  body: THREE.InstancedMesh;
  team: THREE.InstancedMesh;
  n: number;
}
interface SettlementVis {
  mesh: THREE.Mesh;
  banner: THREE.Group;
  pick: THREE.Mesh;
  key: string;
}

const UP = new THREE.Vector3(0, 1, 0);
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpQ3 = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpN = { x: 0, y: 1, z: 0 };
const tmpC = new THREE.Color();
const CAP = 2200;

// re-exported so existing imports from this module keep working
export { RenderInitError } from './RenderInitError';

function layoutFor(a: Army): Fig[] {
  const total = armyTotal(a);
  const F = clamp(Math.round(5 + Math.sqrt(total) * 0.38), 6, 30);
  const figs: Fig[] = [];
  const slots = a.slots.filter((s) => s.count > 0);
  if (slots.length === 0) return figs;
  const alloc = slots.map((s) => Math.max(1, Math.round((s.count / total) * F)));
  const rows: Record<string, number> = {};
  const anchor = { vanguard: [5.8, 0], left: [0, -3.4], center: [0.8, 0], right: [0, 3.4], rear: [-5.2, 0] } as const;
  slots.forEach((s, si) => {
    const n = alloc[si]!;
    const cols = Math.max(2, Math.ceil(Math.sqrt(n * 1.5)));
    const row = rows[s.line] ?? 0;
    rows[s.line] = row + 1;
    const [ax, az] = anchor[s.line];
    const big = s.type === 'siege' ? 1.5 : 1;
    for (let i = 0; i < n; i++) {
      const c = i % cols;
      const r = Math.floor(i / cols);
      figs.push({ type: s.type, lx: ax - r * 2.0 * big - row * 2.4, lz: az + (c - (cols - 1) / 2) * 1.9 * big, scale: 2.3 * big });
    }
  });
  return figs;
}

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controller: RTSCameraController;
  readonly assets = new AssetFactory();
  readonly fog = new FogGrid();
  readonly weather = new WaterAndWeather();
  readonly arrows = new CampaignArrows();
  readonly interior: CityInteriorView;
  geo: GeoCore | null = null;
  tier: ZoomTier = 'strategic';
  menuMode = false;
  onFrame: ((dt: number) => void) | null = null;
  onTier: ((t: ZoomTier) => void) | null = null;
  onInterior: ((provinceId: number) => void) | null = null;
  selectedArmies = new Set<number>();
  selectedProvince = -1;
  hoverProvince = -1;
  cw: ClientWorld = new ClientWorld();

  private container: HTMLElement;
  private settings: SettingsConfig;
  private loop: FrameLoop;
  private lastT = 0;
  private time = 0;
  private resizeObs: ResizeObserver;
  private sun = new THREE.DirectionalLight(0xfff2d8, 2.6);
  private hemi = new THREE.HemisphereLight(0xbcd4ff, 0x6b5a45, 0.95);
  private terrainMesh: THREE.Mesh | null = null;
  private terrainMat: THREE.ShaderMaterial | null = null;
  private textures: TerrainTextures | null = null;
  private dissolver: BorderDissolver | null = null;
  private ownerTex = new Int16Array(0);
  private borderData = new Uint8Array(0);
  private paletteData = new Uint8Array(1024 * 2 * 4);
  private roadMat: THREE.ShaderMaterial | null = null;
  private roadMesh: THREE.Mesh | null = null;
  private hullMesh: THREE.Mesh | null = null;
  private hullMat = createHullMaterial();
  private labels: LabelMeshResult[] = [];
  private labelData: RealmLabel[] = [];
  private treeMeshes: THREE.InstancedMesh[] = [];
  private treeMat: THREE.MeshStandardMaterial;
  private treeFogUniforms = { uFogTex: { value: null as THREE.DataTexture | null }, uFogOn: { value: 1 } };
  private bridgeSites: { mesh: THREE.Mesh; x: number; z: number }[] = [];
  private settlements = new Map<number, SettlementVis>();
  private armyVis = new Map<number, ArmyVis>();
  private courierVis = new Map<number, CourierVis>();
  private battleVis = new Map<number, { group: THREE.Group; pick: THREE.Mesh }>();
  private siegePicks = new Map<number, THREE.Mesh>();
  private batches = new Map<string, Batch>();
  private pickGroup = new THREE.Group();
  private pickGeo = this.assets.prop('pick');
  private pickMat = new THREE.MeshBasicMaterial({ visible: false });
  private raycaster = new THREE.Raycaster();
  private ownersApplied = -1;
  private lastOwnerRefresh = -10;
  private lastPalette = -10;
  private lastFog = -10;
  private lastInteriorCheck = 0;
  private mapMode: MapMode = 'terrain';
  private fogEnabled = true;
  private minFrame = 0;
  private lastRender = 0;
  private seasonSmooth = 0.5;
  private wetSmooth = 0;
  private dimSmooth = 0;
  private fireGeo = this.assets.prop('fire');
  private fireMat = new THREE.MeshBasicMaterial({ color: 0xff8a2a });
  private raftGeo = this.assets.prop('raft');
  private raftMat = new THREE.MeshStandardMaterial({ color: 0x6b4728, roughness: 0.9 });
  private battleGeo = this.assets.prop('battleRing');
  private battleMat = new THREE.MeshBasicMaterial({ color: 0xff4030, transparent: true, opacity: 0.8 });
  private swordGeo = this.assets.prop('sword');
  private swordMat = new THREE.MeshBasicMaterial({ color: 0xe8e8f0 });
  private torchMax = 4500;
  private torchPos = new Float32Array(4500 * 3);
  private torchMeta = new Float32Array(4500 * 2); // x = size, y = phase
  private torchGeo = new THREE.BufferGeometry();
  private torchMat: THREE.ShaderMaterial;
  private torchPoints: THREE.Points;
  private staticTorchCount = 0;
  private nightLight = new THREE.PointLight(0xffa44a, 0, 140, 1.4);
  private dynRoadCount = 0;
  private dynBridgeCount = 0;
  /** Invoked at most twice per failure (first error, then "loop stopped"). */
  onFrameError?: (e: unknown) => void;
  private disposed = false;
  dayTime = 0.32;
  nightAmount = 0;
  focusCity = -1;

  constructor(container: HTMLElement, settings: SettingsConfig) {
    this.container = container;
    this.settings = settings;
    // The renderer is the one place where this layer can fail for reasons the player cannot fix
    // in-game (no WebGL: disabled hardware acceleration, blocklisted driver, remote desktop, …).
    // Throw a typed error so the host can show a readable screen instead of a blank canvas.
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch (e) {
      throw new RenderInitError('webgl', e);
    }
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'game-canvas';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(45, 1, 1, 9000);
    this.controller = new RTSCameraController(this.camera, this.renderer.domElement);
    this.controller.setHeightFn((x, z) => getTerrainHeight(x, z));
    this.controller.groundPick = (nx, ny) => {
      const p = this.pickTerrainNdc(nx, ny);
      return p ? { x: p.x, z: p.z } : null;
    };
    this.controller.onTierChange = (t) => {
      this.tier = t;
      this.onTier?.(t);
    };
    this.interior = new CityInteriorView(this.assets);
    this.treeMat = this.assets.material.clone();
    this.treeFogUniforms.uFogTex.value = this.fog.texture;
    this.treeMat.onBeforeCompile = (shader) => {
      shader.uniforms.uFogTex = this.treeFogUniforms.uFogTex;
      shader.uniforms.uFogOn = this.treeFogUniforms.uFogOn;
      shader.vertexShader = `varying vec2 vTreeXZ;\n${shader.vertexShader}`.replace(
        '#include <project_vertex>',
        `#include <project_vertex>\n#ifdef USE_INSTANCING\n  vTreeXZ = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xz;\n#else\n  vTreeXZ = (modelMatrix * vec4(transformed, 1.0)).xz;\n#endif`,
      );
      shader.fragmentShader = `uniform sampler2D uFogTex;\nuniform float uFogOn;\nvarying vec2 vTreeXZ;\n${shader.fragmentShader}`.replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>\nif (uFogOn > 0.5 && texture2D(uFogTex, clamp(vTreeXZ / ${WORLD_SIZE.toFixed(1)}, 0.001, 0.999)).r < 0.18) discard;`,
      );
    };
    this.scene.background = new THREE.Color(0x9ec1d9);
    this.scene.add(this.sun, this.sun.target, this.hemi, this.nightLight);
    this.torchGeo.setAttribute('position', new THREE.BufferAttribute(this.torchPos, 3));
    this.torchGeo.setAttribute('aMeta', new THREE.BufferAttribute(this.torchMeta, 2));
    this.torchMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uNight: { value: 0 },
        uScale: { value: 600 },
        uFogTex: { value: this.fog.texture },
        uFogOn: { value: 1 },
      },
      vertexShader: /* glsl */ `
        attribute vec2 aMeta; uniform float uTime; uniform float uScale;
        varying float vFlicker; varying vec2 vXZ;
        void main(){
          vXZ = position.xz;
          float fl = 0.85 + 0.15 * sin(uTime * 8.0 + aMeta.y * 19.0) * cos(uTime * 5.3 + aMeta.y * 7.0);
          vFlicker = fl;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aMeta.x * fl * uScale / max(-mv.z, 1.0), 3.0, 56.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uNight; uniform sampler2D uFogTex; uniform float uFogOn;
        varying float vFlicker; varying vec2 vXZ;
        void main(){
          float d = length(gl_PointCoord - 0.5) * 2.0;
          if (d > 1.0) discard;
          float fog = texture2D(uFogTex, clamp(vXZ / ${WORLD_SIZE.toFixed(1)}, 0.001, 0.999)).r;
          if (uFogOn > 0.5 && fog < 0.18) discard;
          float core = exp(-d * d * 4.5);
          float halo = (1.0 - smoothstep(0.0, 1.0, d)) * 0.55;
          vec3 col = mix(vec3(1.0, 0.52, 0.14), vec3(1.0, 0.90, 0.55), core);
          float a = (core * 0.9 + halo) * uNight * vFlicker;
          if (a < 0.01) discard;
          gl_FragColor = vec4(col * a, a);
        }`,
    });
    this.torchPoints = new THREE.Points(this.torchGeo, this.torchMat);
    this.torchPoints.frustumCulled = false;
    this.torchPoints.renderOrder = 7;
    this.torchPoints.visible = false;
    this.scene.add(this.weather.group, this.arrows.group, this.pickGroup, this.interior.group, this.torchPoints);
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.applySettings(settings);
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
    this.loop = new FrameLoop({
      step: (nowMs) => this.step(nowMs),
      onError: (e) => {
        console.error('[render]', e);
        this.onFrameError?.(e);
      },
    });
    this.loop.start();
  }

  /* ------------------------------------------------------------ settings & sizing */
  applySettings(s: SettingsConfig): void {
    this.settings = s;
    this.renderer.setPixelRatio(clamp(s.pixelRatio * Math.min(window.devicePixelRatio, 2), 0.5, 2.5));
    this.renderer.shadowMap.enabled = s.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.sun.castShadow = s.shadows;
    this.minFrame = s.fpsCap > 0 ? 1000 / s.fpsCap - 1 : 0;
    this.controller.sensitivity = s.camSensitivity;
    this.controller.edgePan = s.edgePan;
    this.resize();
  }

  private resize(): void {
    const w = Math.max(2, this.container.clientWidth);
    const h = Math.max(2, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /* ------------------------------------------------------------ world load */
  loadGeometry(geo: GeoCore, menu: boolean): void {
    this.disposeWorld();
    this.geo = geo;
    this.menuMode = menu;
    setActiveHeightfield(geo.hf);
    const hf = geo.hf;
    this.dissolver = new BorderDissolver(geo.raster);
    const N = geo.raster.length;
    this.ownerTex = new Int16Array(N);
    this.borderData = new Uint8Array(N * 4);
    const segs = this.settings.terrainDetail === 1 ? 160 : this.settings.terrainDetail === 3 ? 320 : 240;
    const idTex = makeDataTexture(this.dissolver.idTextureData(), 1024, 1024, THREE.RGBAFormat, true);
    const borderTex = makeDataTexture(this.borderData, 1024, 1024, THREE.RGBAFormat, false);
    const palette = makeDataTexture(this.paletteData, 1024, 2, THREE.RGBAFormat, true);
    const coast = buildWaterline(hf).texture; // one waterline: sea edge + beach band
    this.textures = { id: idTex, palette, border: borderTex, data: buildDataTexture(hf), fog: this.fog.texture, weather: this.weather.weatherTex, coast };
    this.terrainMat = createTerrainMaterial(this.textures);
    this.terrainMesh = new THREE.Mesh(buildTerrainGeometry(hf, segs), this.terrainMat);
    this.terrainMesh.frustumCulled = false;
    this.scene.add(this.terrainMesh);
    this.weather.setGeometry(buildWaterGeometry(hf), buildRiverGeometry(geo.rivers), coast);
    this.weather.setFog(this.fog.texture, this.fogEnabled);
    this.roadMat = createRoadMaterial();
    this.roadMat.uniforms.uFogTex!.value = this.fog.texture;
    this.roadMat.uniforms.uFogOn!.value = this.fogEnabled ? 1 : 0;
    this.roadMesh = new THREE.Mesh(buildRoadGeometry(geo.roads, hf), this.roadMat);
    this.roadMesh.renderOrder = 1;
    this.roadMesh.frustumCulled = false;
    this.scene.add(this.roadMesh);
    // bridges
    for (const b of geo.bridges) {
      const m = new THREE.Mesh(this.assets.bridge(b.kind), this.assets.material);
      const ends = Math.min(getTerrainHeight(b.x - Math.cos(b.angle) * b.length * 0.5, b.z - Math.sin(b.angle) * b.length * 0.5), getTerrainHeight(b.x + Math.cos(b.angle) * b.length * 0.5, b.z + Math.sin(b.angle) * b.length * 0.5));
      const ws = hf.getWaterSurface(b.x, b.z);
      m.position.set(b.x, Math.max(Number.isNaN(ws) ? -9 : ws, ends) + 0.6, b.z);
      m.rotation.y = -b.angle;
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
      this.bridgeSites.push({ mesh: m, x: b.x, z: b.z });
    }
    // trees
    const trees = scatterTrees(hf, geo.seed, 16000);
    const treeCap = Math.max(1, Math.ceil(trees.length / 4));
    const pine = new THREE.InstancedMesh(this.assets.tree('pine'), this.treeMat, treeCap);
    const oak = new THREE.InstancedMesh(this.assets.tree('oak'), this.treeMat, treeCap);
    let np = 0;
    let no = 0;
    for (let i = 0; i < trees.length; i += 4) {
      const x = trees[i]!;
      const z = trees[i + 1]!;
      const s = trees[i + 2]!;
      const r = trees[i + 3]!;
      const h = getTerrainHeight(x, z);
      getTerrainNormal(x, z, tmpN);
      tmpV.set(tmpN.x, tmpN.y, tmpN.z);
      tmpQ.setFromUnitVectors(UP, tmpV).slerp(tmpQ2.identity(), 0.6);
      tmpQ3.setFromAxisAngle(UP, r * 6.28);
      tmpQ.multiply(tmpQ3);
      const usePine = h > 20 || r < 0.55;
      tmpM.compose(tmpV.set(x, h - 0.05, z), tmpQ, tmpS.setScalar(s));
      const mesh = usePine ? pine : oak;
      const idx = usePine ? np++ : no++;
      if (idx < mesh.instanceMatrix.count) {
        mesh.setMatrixAt(idx, tmpM);
        mesh.setColorAt(idx, tmpC.setHSL(0.27 + (r - 0.5) * 0.06, 0.45, 0.8 + r * 0.25));
      }
    }
    pine.count = np;
    oak.count = no;
    for (const m of [pine, oak]) {
      m.frustumCulled = false;
      m.castShadow = true;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      this.scene.add(m);
      this.treeMeshes.push(m);
    }
    this.controller.snap();
    this.ownersApplied = -1;
    this.dynRoadCount = 0;
    this.dynBridgeCount = 0;
    this.rebuildStaticLights();
  }

  private addStaticLight(x: number, y: number, z: number, size: number, phase: number): void {
    if (this.staticTorchCount >= this.torchMax - 900) return;
    const i = this.staticTorchCount++;
    this.torchPos[i * 3] = x;
    this.torchPos[i * 3 + 1] = y;
    this.torchPos[i * 3 + 2] = z;
    this.torchMeta[i * 2] = size;
    this.torchMeta[i * 2 + 1] = phase;
  }

  private rebuildStaticLights(): void {
    this.staticTorchCount = 0;
    if (!this.geo) return;
    for (const g of this.geo.provinces) {
      if (g.settlement === 'none') continue;
      const h = getTerrainHeight(g.x, g.z);
      if (g.settlement === 'city') {
        this.addStaticLight(g.x, h + 4.5, g.z, 7.5, g.id * 0.7);
        for (let q = 0; q < 5; q++) {
          const a = (q / 5) * Math.PI * 2;
          const lx = g.x + Math.cos(a) * 6.5;
          const lz = g.z + Math.sin(a) * 6.5;
          this.addStaticLight(lx, getTerrainHeight(lx, lz) + 2.8, lz, 5.2, g.id * 0.3 + q);
        }
      } else if (g.settlement === 'castle') {
        this.addStaticLight(g.x, h + 4.2, g.z, 6.2, g.id * 0.5);
        for (let q = 0; q < 3; q++) {
          const a = (q / 3) * Math.PI * 2;
          const lx = g.x + Math.cos(a) * 4.2;
          const lz = g.z + Math.sin(a) * 4.2;
          this.addStaticLight(lx, getTerrainHeight(lx, lz) + 2.5, lz, 4.4, g.id * 0.4 + q);
        }
      } else {
        this.addStaticLight(g.x + 1.5, h + 2.0, g.z + 1.0, 4.5, g.id * 0.9);
        this.addStaticLight(g.x - 1.8, h + 1.9, g.z - 1.2, 4.0, g.id * 1.1);
      }
    }
    for (const b of this.geo.bridges) {
      const ca = Math.cos(b.angle) * b.length * 0.48;
      const sa = Math.sin(b.angle) * b.length * 0.48;
      this.addStaticLight(b.x + ca, getTerrainHeight(b.x + ca, b.z + sa) + 2.2, b.z + sa, 4.4, b.id * 0.6);
      this.addStaticLight(b.x - ca, getTerrainHeight(b.x - ca, b.z - sa) + 2.2, b.z - sa, 4.4, b.id * 0.8);
    }
    for (const r of this.geo.roads) {
      if (!r.major) continue;
      let acc = 0;
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1]!;
        const b = r.points[i]!;
        acc += Math.hypot(b.x - a.x, b.z - a.z);
        if (acc >= 95) {
          acc = 0;
          this.addStaticLight(b.x, getTerrainHeight(b.x, b.z) + 1.8, b.z, 3.6, (b.x + b.z) * 0.1);
        }
      }
    }
  }

  syncDynamicGeometry(
    roads?: RoadPath[] | null,
    bridges?: BridgeSite[] | null,
    settlementChanges?: { id: number; settlement: SettlementKind; x: number; z: number; name?: string }[] | null,
  ): void {
    if (!this.geo) return;
    let dirtyLights = false;
    if (roads && roads.length > this.dynRoadCount) {
      for (let i = this.dynRoadCount; i < roads.length; i++) this.geo.roads.push(roads[i]!);
      this.dynRoadCount = roads.length;
      if (this.roadMesh) {
        this.roadMesh.geometry.dispose();
        this.roadMesh.geometry = buildRoadGeometry(this.geo.roads, this.geo.hf);
      }
      dirtyLights = true;
    }
    if (bridges && bridges.length > this.dynBridgeCount) {
      for (let i = this.dynBridgeCount; i < bridges.length; i++) {
        const b = bridges[i]!;
        this.geo.bridges.push(b);
        const m = new THREE.Mesh(this.assets.bridge(b.kind), this.assets.material);
        const ends = Math.min(getTerrainHeight(b.x - Math.cos(b.angle) * b.length * 0.5, b.z - Math.sin(b.angle) * b.length * 0.5), getTerrainHeight(b.x + Math.cos(b.angle) * b.length * 0.5, b.z + Math.sin(b.angle) * b.length * 0.5));
        const ws = this.geo.hf.getWaterSurface(b.x, b.z);
        m.position.set(b.x, Math.max(Number.isNaN(ws) ? -9 : ws, ends) + 0.6, b.z);
        m.rotation.y = -b.angle;
        m.castShadow = true;
        m.receiveShadow = true;
        m.visible = !this.fogEnabled || this.fog.isExplored(b.x, b.z);
        this.scene.add(m);
        this.bridgeSites.push({ mesh: m, x: b.x, z: b.z });
      }
      this.dynBridgeCount = bridges.length;
      dirtyLights = true;
    }
    if (settlementChanges && settlementChanges.length > 0) {
      for (const ch of settlementChanges) {
        const g = this.geo.provinces[ch.id];
        if (!g) continue;
        g.settlement = ch.settlement;
        g.x = ch.x;
        g.z = ch.z;
        if (ch.name) g.name = ch.name;
        const vis = this.settlements.get(ch.id);
        if (vis) {
          this.scene.remove(vis.mesh, vis.banner);
          this.pickGroup.remove(vis.pick);
          this.settlements.delete(ch.id);
        }
      }
      dirtyLights = true;
    }
    if (dirtyLights) this.rebuildStaticLights();
  }

  private disposeWorld(): void {
    // Every dispose() call here reaches the GPU driver. When the context is already dead — which is
    // exactly when teardown matters most (a lost device, a driver reset) — those calls throw and the
    // rest of the teardown is skipped, leaking the scene, the worker and the DOM. Swallow per item.
    const rm = (o: THREE.Object3D | null): void => {
      if (!o) return;
      this.scene.remove(o);
      const m = o as THREE.Mesh;
      if (m.geometry && !this.assetGeo(m.geometry)) attempt(() => m.geometry.dispose());
    };
    rm(this.terrainMesh);
    rm(this.roadMesh);
    rm(this.hullMesh);
    this.treeMeshes.forEach(rm);
    this.bridgeSites.forEach((b) => this.scene.remove(b.mesh));
    this.labels.forEach((l) => {
      this.scene.remove(l.mesh);
      l.dispose();
    });
    this.labels = [];
    this.treeMeshes = [];
    this.bridgeSites = [];
    this.staticTorchCount = 0;
    this.torchPoints.visible = false;
    this.terrainMesh = null;
    this.roadMesh = null;
    this.hullMesh = null;
    const tex = this.textures;
    if (tex) for (const t of Object.values(tex)) t.dispose();
    for (const s of this.settlements.values()) {
      this.scene.remove(s.mesh, s.banner);
      this.pickGroup.remove(s.pick);
    }
    this.settlements.clear();
    for (const v of this.armyVis.values()) this.removeArmyVis(v);
    this.armyVis.clear();
    for (const v of this.courierVis.values()) this.pickGroup.remove(v.pick);
    this.courierVis.clear();
    for (const v of this.battleVis.values()) {
      this.scene.remove(v.group);
      this.pickGroup.remove(v.pick);
    }
    this.battleVis.clear();
    for (const p of this.siegePicks.values()) this.pickGroup.remove(p);
    this.siegePicks.clear();
  }

  private assetGeo(g: THREE.BufferGeometry): boolean {
    return this.bridgeSites.some((b) => b.mesh.geometry === g);
  }

  /* ------------------------------------------------------------ map state */
  setMapMode(m: MapMode): void {
    this.mapMode = m;
    this.lastPalette = -10;
  }
  getMapMode(): MapMode {
    return this.mapMode;
  }

  private realmColor(cw: ClientWorld, id: number): number {
    if (this.menuMode) return [0xc0392b, 0x2e6fd1, 0x2f9e5b, 0xd4a017, 0x8e44ad, 0x16a0a0, 0xd9622b, 0xc2185b][((id % 8) + 8) % 8]!;
    return cw.realmColor(id);
  }

  private owners(cw: ClientWorld): number[] {
    if (this.menuMode || cw.provinces.length === 0) return this.geo ? this.geo.startOwners : [];
    return cw.owners();
  }

  private refreshOwnership(cw: ClientWorld): void {
    if (!this.dissolver || !this.geo || !this.textures) return;
    const owners = this.owners(cw);
    this.dissolver.ownerTexels(owners, this.ownerTex);
    this.dissolver.borderTextureData(this.ownerTex, this.borderData);
    this.textures.border.needsUpdate = true;
    // dissolved hulls
    if (this.hullMesh) {
      this.scene.remove(this.hullMesh);
      this.hullMesh.geometry.dispose();
    }
    const loops = this.dissolver.hulls(owners);
    this.hullMesh = new THREE.Mesh(
      buildHullGeometry(loops, this.geo.hf, (r) => tmpC.setHex(this.realmColor(cw, r)).clone()),
      this.hullMat,
    );
    this.hullMesh.renderOrder = 3;
    this.hullMesh.frustumCulled = false;
    this.scene.add(this.hullMesh);
    // curved kingdom names
    for (const l of this.labels) {
      this.scene.remove(l.mesh);
      l.dispose();
    }
    this.labels = [];
    this.labelData = this.dissolver.labels(owners);
    for (const lab of this.labelData) {
      const name = this.menuMode ? '' : cw.realms.get(lab.realm)?.name ?? '';
      if (!name) continue;
      const res = buildLabelMesh(lab, name, new THREE.Color(this.realmColor(cw, lab.realm)), this.geo.hf, this.controller.goal.yaw);
      if (res) {
        this.scene.add(res.mesh);
        this.labels.push(res);
      }
    }
  }

  private updatePalette(cw: ClientWorld): void {
    if (!this.geo || !this.textures) return;
    const d = this.paletteData;
    const player = cw.playerRealm;
    const put = (row: number, i: number, hex: number): void => {
      const o = (row * 1024 + i) * 4;
      d[o] = (hex >> 16) & 255;
      d[o + 1] = (hex >> 8) & 255;
      d[o + 2] = hex & 255;
      d[o + 3] = 255;
    };
    const mix = (a: number, b: number, t: number): number => {
      const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, t));
      const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
      const bl = Math.round(lerp(a & 255, b & 255, t));
      return (r << 16) | (g << 8) | bl;
    };
    const count = this.geo.provinces.length;
    const tr = cw.diplomacy?.treaties ?? [];
    const wars = cw.diplomacy?.wars ?? [];
    for (let i = 0; i < count; i++) {
      const p = cw.provinces[i];
      const owner = this.menuMode || !p ? (this.geo.startOwners[i] ?? 0) : p.owner;
      const ocol = this.realmColor(cw, owner);
      put(1, i, ocol);
      let col = ocol;
      if (!this.menuMode && p) {
        if (p.controller !== p.owner) col = p.controller < 0 ? mix(ocol, 0x222222, 0.55) : mix(ocol, this.realmColor(cw, p.controller), 0.55);
        if (this.mapMode === 'supply') {
          const t = clamp((p.prosperity / 100) * 0.6 + (p.supply / 100) * 0.4, 0, 1);
          col = t < 0.5 ? mix(0xb03a2e, 0xe0b43a, t * 2) : mix(0xe0b43a, 0x4aa04a, (t - 0.5) * 2);
        } else if (this.mapMode === 'diplomacy') {
          if (owner === player) col = 0xe0b43a;
          else {
            const war = wars.some((w) => (w.attackers.includes(player) && w.defenders.includes(owner)) || (w.defenders.includes(player) && w.attackers.includes(owner)));
            const ally = tr.some((t) => (t.kind === 'alliance' || t.kind === 'vassal') && ((t.a === player && t.b === owner) || (t.a === owner && t.b === player)));
            const trade = tr.some((t) => t.kind === 'trade' && ((t.a === player && t.b === owner) || (t.a === owner && t.b === player)));
            const truce = tr.some((t) => t.kind === 'truce' && ((t.a === player && t.b === owner) || (t.a === owner && t.b === player)));
            col = war ? 0xc0392b : ally ? 0x3aa85a : trade ? 0x3a9ec0 : truce ? 0x7a8caf : 0x8a8f95;
          }
        }
      }
      put(0, i, col);
    }
    this.textures.palette.needsUpdate = true;
  }

  /* ------------------------------------------------------------ entity sync */
  syncWorld(cw: ClientWorld): void {
    this.cw = cw;
    if (!this.geo || !cw.ready) return;
    const now = performance.now();
    this.fogEnabled = cw.sandbox.fogOfWar && !this.menuMode;
    // weather
    if (cw.weather.length) this.weather.setWeather(cw.weather.map((w) => w.kind));
    // settlements (cheap diff by key)
    for (const g of this.geo.provinces) {
      if (g.settlement === 'none') continue;
      const p = cw.provinces[g.id];
      if (!p) continue;
      const realm = cw.realms.get(p.controller >= 0 ? p.controller : p.owner);
      const culture: CultureId = realm ? realm.culture : 'feudal';
      const bKey = realm?.banner ? `${realm.banner.primary}|${realm.banner.secondary}|${realm.banner.pattern}|${realm.banner.emblem}|${realm.banner.border}` : `${realm?.color ?? 0}|${realm?.emblem ?? 0}`;
      const key = `${culture}|${g.settlement}|${bKey}|${this.assets.version}`;
      let v = this.settlements.get(g.id);
      if (v && v.key === key) continue;
      if (!v) {
        const mesh = new THREE.Mesh(this.assets.settlement(culture, g.settlement), this.assets.material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const sc = g.settlement === 'city' ? 1.25 : g.settlement === 'castle' ? 1.15 : 1.1;
        mesh.scale.setScalar(sc);
        mesh.position.set(g.x, getTerrainHeight(g.x, g.z) + 0.02, g.z);
        mesh.rotation.y = (g.id * 2.399) % 6.28;
        const pick = new THREE.Mesh(this.pickGeo, this.pickMat);
        pick.userData = { type: 'settlement', id: g.id, province: g.id, base: 8 };
        pick.position.set(g.x, getTerrainHeight(g.x, g.z) + 2, g.z);
        this.pickGroup.add(pick);
        const banner = new THREE.Group();
        this.scene.add(mesh, banner);
        v = { mesh, banner, pick, key: '' };
        this.settlements.set(g.id, v);
      }
      v.mesh.geometry = this.assets.settlement(culture, g.settlement);
      this.scene.remove(v.banner);
      v.banner = this.assets.banner(realm?.banner ?? realm?.color ?? 0x888888, realm?.emblem ?? 0);
      const bx = g.x + 3.4;
      const bz = g.z + 3.8;
      v.banner.position.set(bx, getTerrainHeight(bx, bz), bz);
      v.banner.scale.setScalar(g.settlement === 'city' ? 1.5 : 1.15);
      const exp = !this.fogEnabled || this.fog.isExplored(g.x, g.z);
      v.mesh.visible = exp && this.interior.provinceId !== g.id;
      v.banner.visible = exp;
      v.pick.visible = exp;
      this.scene.add(v.banner);
      v.key = key;
    }
    // armies
    const seen = new Set<number>();
    for (const a of cw.armies.values()) {
      seen.add(a.id);
      let v = this.armyVis.get(a.id);
      const realm = a.owner >= 0 ? cw.realms.get(a.owner) : undefined;
      const culture: CultureId = realm ? realm.culture : 'feudal';
      const color = a.isRebel || !realm ? 0x3a3a3a : realm.color;
      if (!v) {
        const pick = new THREE.Mesh(this.pickGeo, this.pickMat);
        pick.userData = { type: 'army', id: a.id, province: -1, base: 6.5 };
        this.pickGroup.add(pick);
        v = { id: a.id, owner: a.owner, px: a.x, pz: a.z, tx: a.x, tz: a.z, x: a.x, z: a.z, heading: a.heading, th: a.heading, t0: now, moving: false, banner: new THREE.Group(), bannerKey: '', pick, figs: [], sig: '', fire: null, raft: null, visible: true, culture, color };
        this.armyVis.set(a.id, v);
      }
      v.px = v.x;
      v.pz = v.z;
      v.tx = a.x;
      v.tz = a.z;
      v.th = a.heading;
      v.t0 = now;
      v.moving = a.path.length > 0 && a.stance !== 'camp' && a.stance !== 'battle' && a.stance !== 'siege';
      v.owner = a.owner;
      v.culture = culture;
      v.color = color;
      const sig = a.slots.map((s) => `${s.type}${s.line}${Math.round(Math.sqrt(s.count) / 2)}`).join('|');
      if (sig !== v.sig) {
        v.sig = sig;
        v.figs = layoutFor(a);
      }
      const bk = realm?.banner ? `${realm.banner.primary}|${realm.banner.secondary}|${realm.banner.pattern}|${realm.banner.emblem}|${realm.banner.border}` : `${color}|${realm?.emblem ?? 3}`;
      if (bk !== v.bannerKey) {
        this.scene.remove(v.banner);
        v.banner = this.assets.banner(a.isRebel || !realm ? color : realm.banner ?? color, a.isRebel ? 3 : realm?.emblem ?? 0);
        v.banner.scale.setScalar(a.isHero ? 1.55 : 1.25);
        this.scene.add(v.banner);
        v.bannerKey = bk;
      }
      const wantFire = a.stance === 'camp' || a.stance === 'siege';
      if (wantFire && !v.fire) {
        v.fire = new THREE.Mesh(this.fireGeo, this.fireMat);
        this.scene.add(v.fire);
      } else if (!wantFire && v.fire) {
        this.scene.remove(v.fire);
        v.fire = null;
      }
    }
    for (const [id, v] of this.armyVis) if (!seen.has(id)) {
      this.removeArmyVis(v);
      this.armyVis.delete(id);
    }
    // couriers
    const seenC = new Set<number>();
    for (const c of cw.couriers.values()) {
      seenC.add(c.id);
      let v = this.courierVis.get(c.id);
      if (!v) {
        const pick = new THREE.Mesh(this.pickGeo, this.pickMat);
        pick.userData = { type: 'courier', id: c.id, province: -1, base: 5 };
        this.pickGroup.add(pick);
        v = { id: c.id, px: c.x, pz: c.z, tx: c.x, tz: c.z, x: c.x, z: c.z, heading: c.heading, th: c.heading, t0: now, pick, visible: true };
        this.courierVis.set(c.id, v);
      }
      v.px = v.x;
      v.pz = v.z;
      v.tx = c.x;
      v.tz = c.z;
      v.th = c.heading;
      v.t0 = now;
    }
    for (const [id, v] of this.courierVis) if (!seenC.has(id)) {
      this.pickGroup.remove(v.pick);
      this.courierVis.delete(id);
    }
    // battles
    const seenB = new Set<number>();
    for (const b of cw.battles.values()) {
      seenB.add(b.id);
      if (this.battleVis.has(b.id)) continue;
      const group = new THREE.Group();
      const ring = new THREE.Mesh(this.battleGeo, this.battleMat);
      ring.rotation.x = Math.PI / 2;
      ring.scale.setScalar(11);
      const s1 = new THREE.Mesh(this.swordGeo, this.swordMat);
      const s2 = new THREE.Mesh(this.swordGeo, this.swordMat);
      s1.rotation.y = Math.PI / 4;
      s2.rotation.y = -Math.PI / 4;
      s1.position.y = s2.position.y = 3.5;
      group.add(ring, s1, s2);
      group.position.set(b.x, getTerrainHeight(b.x, b.z) + 0.8, b.z);
      this.scene.add(group);
      const pick = new THREE.Mesh(this.pickGeo, this.pickMat);
      pick.userData = { type: 'battle', id: b.id, province: b.province, base: 14 };
      pick.position.set(b.x, getTerrainHeight(b.x, b.z) + 2, b.z);
      const visible = isEntityCurrentlyVisible(this.fog, cw, this.fogEnabled, b.province, b.x, b.z);
      group.visible = visible;
      pick.visible = visible;
      this.pickGroup.add(pick);
      this.battleVis.set(b.id, { group, pick });
    }
    for (const [id, v] of this.battleVis) if (!seenB.has(id)) {
      this.scene.remove(v.group);
      this.pickGroup.remove(v.pick);
      this.battleVis.delete(id);
    }
    // sieges (picks)
    const seenS = new Set<number>();
    for (const s of cw.sieges.values()) {
      seenS.add(s.id);
      if (this.siegePicks.has(s.id)) continue;
      const g = this.geo.provinces[s.province]!;
      const pick = new THREE.Mesh(this.pickGeo, this.pickMat);
      pick.userData = { type: 'siege', id: s.id, province: s.province, base: 15 };
      pick.position.set(g.x, getTerrainHeight(g.x, g.z) + 2, g.z);
      pick.visible = isEntityCurrentlyVisible(this.fog, cw, this.fogEnabled, s.province, g.x, g.z);
      this.pickGroup.add(pick);
      this.siegePicks.set(s.id, pick);
    }
    for (const [id, p] of this.siegePicks) if (!seenS.has(id)) {
      this.pickGroup.remove(p);
      this.siegePicks.delete(id);
    }
    updateBattleSiegeVisibility(this.fog, this.cw, this.geo, this.fogEnabled, this.battleVis, this.siegePicks);
  }

  private removeArmyVis(v: ArmyVis): void {
    this.scene.remove(v.banner);
    if (v.fire) this.scene.remove(v.fire);
    if (v.raft) this.scene.remove(v.raft);
    this.pickGroup.remove(v.pick);
  }

  private batch(culture: CultureId, type: UnitType): Batch {
    const key = `${culture}|${type}`;
    let b = this.batches.get(key);
    if (!b) {
      const g = this.assets.unit(culture, type);
      const body = new THREE.InstancedMesh(g.body, this.assets.material, CAP);
      const team = new THREE.InstancedMesh(g.team, this.assets.teamMaterial, CAP);
      for (const m of [body, team]) {
        m.frustumCulled = false;
        m.castShadow = true;
        m.count = 0;
        this.scene.add(m);
      }
      team.setColorAt(0, tmpC.setHex(0xffffff));
      b = { body, team, n: 0 };
      this.batches.set(key, b);
    }
    return b;
  }

  /* ------------------------------------------------------------ picking */
  pickTerrainNdc(nx: number, ny: number): { x: number; y: number; z: number } | null {
    if (!this.geo) return null;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const o = this.raycaster.ray.origin;
    const d = this.raycaster.ray.direction;
    let t = 0;
    let prevT = 0;
    const maxT = 4200;
    const stepBase = 5;
    while (t < maxT) {
      const x = o.x + d.x * t;
      const y = o.y + d.y * t;
      const z = o.z + d.z * t;
      if (x > -50 && x < WORLD_SIZE + 50 && z > -50 && z < WORLD_SIZE + 50) {
        const h = Math.max(SEA_LEVEL, getTerrainHeight(x, z));
        if (y < h) {
          let lo = prevT;
          let hi = t;
          for (let i = 0; i < 10; i++) {
            const mid = (lo + hi) / 2;
            const mh = Math.max(SEA_LEVEL, getTerrainHeight(o.x + d.x * mid, o.z + d.z * mid));
            if (o.y + d.y * mid < mh) hi = mid;
            else lo = mid;
          }
          const px = o.x + d.x * hi;
          const pz = o.z + d.z * hi;
          return { x: px, y: Math.max(SEA_LEVEL, getTerrainHeight(px, pz)), z: pz };
        }
      }
      prevT = t;
      t += Math.max(stepBase, t * 0.012);
    }
    return null;
  }

  private ndc(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * 2 - 1, y: -(((clientY - r.top) / r.height) * 2 - 1) };
  }

  pickTerrain(clientX: number, clientY: number): { x: number; y: number; z: number } | null {
    const n = this.ndc(clientX, clientY);
    return this.pickTerrainNdc(n.x, n.y);
  }

  provinceAtPoint(x: number, z: number): number {
    return this.geo ? provinceAt(this.geo, x, z) : -1;
  }

  /** Hybrid picking: generous invisible bounding spheres, sorted Battle/Siege > Army > Courier > Settlement. */
  pick(clientX: number, clientY: number): PickHit[] {
    const n = this.ndc(clientX, clientY);
    this.raycaster.setFromCamera(new THREE.Vector2(n.x, n.y), this.camera);
    const hits: PickHit[] = [];
    const scale = Math.max(1, this.controller.dist * 0.026);
    for (const o of this.pickGroup.children) {
      const base = (o.userData.base as number | undefined) ?? 6;
      o.scale.setScalar(Math.max(base, scale * (base / 6) * 0.9));
      o.updateMatrixWorld();
    }
    const list = this.raycaster.intersectObjects(this.pickGroup.children, false);
    const dedupe = new Set<string>();
    for (const h of list) {
      if (!h.object.visible) continue;
      const u = h.object.userData as { type: PickHit['type']; id: number; province: number };
      const k = `${u.type}${u.id}`;
      if (dedupe.has(k)) continue;
      dedupe.add(k);
      hits.push({ type: u.type, id: u.id, x: h.object.position.x, z: h.object.position.z, province: u.province, dist: h.distance });
    }
    if (this.interior.isOpen) {
      const bl = this.raycaster.intersectObjects(this.interior.pickables, false);
      for (const h of bl) hits.push({ type: 'building', id: this.interior.provinceId, building: h.object.userData.building as CityBuildingId, x: h.point.x, z: h.point.z, province: this.interior.provinceId, dist: h.distance - 1000 });
    }
    hits.sort((a, b) => PRIO[a.type] - PRIO[b.type] || a.dist - b.dist);
    return hits;
  }

  project(x: number, y: number, z: number): { x: number; y: number; visible: boolean } {
    tmpV.set(x, y, z).project(this.camera);
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    return { x: (tmpV.x * 0.5 + 0.5) * w, y: (-tmpV.y * 0.5 + 0.5) * h, visible: tmpV.z > -1 && tmpV.z < 1 };
  }

  armyRenderPos(id: number): { x: number; z: number; visible: boolean } | null {
    const v = this.armyVis.get(id);
    return v ? { x: v.x, z: v.z, visible: v.visible } : null;
  }
  courierRenderPos(id: number): { x: number; z: number; visible: boolean } | null {
    const v = this.courierVis.get(id);
    return v ? { x: v.x, z: v.z, visible: v.visible } : null;
  }
  isFriendlyRealm(owner: number): boolean {
    const cw = this.cw;
    if (owner === cw.playerRealm) return true;
    return (cw.diplomacy?.treaties ?? []).some((t) => (t.kind === 'alliance' || t.kind === 'vassal') && ((t.a === owner && t.b === cw.playerRealm) || (t.b === owner && t.a === cw.playerRealm)));
  }

  /* ------------------------------------------------------------ frame */
  /** One animation step, driven by `FrameLoop` (which contains exceptions and rate limiting). */
  private step(nowMs: number): void {
    if (this.disposed) return;
    if (this.minFrame > 0 && nowMs - this.lastRender < this.minFrame) return;
    this.lastRender = nowMs;
    const dt = Math.min(0.1, (nowMs - this.lastT) / 1000 || 0.016);
    this.lastT = nowMs;
    this.time += dt;
    this.controller.update(dt);
    if (this.menuMode) {
      this.controller.enabled = false;
      this.controller.goal.yaw += dt * 0.035;
      this.controller.goal.x = WORLD_SIZE / 2 + Math.sin(this.time * 0.03) * 220;
      this.controller.goal.z = WORLD_SIZE / 2 + Math.cos(this.time * 0.025) * 180;
      this.controller.goal.dist = 560 + Math.sin(this.time * 0.05) * 140;
    } else this.controller.enabled = true;
    if (this.geo) this.updateWorld(dt, nowMs);
    this.renderer.render(this.scene, this.camera);
    this.onFrame?.(dt);
  }

  private updateWorld(dt: number, nowMs: number): void {
    const cw = this.cw;
    const cam = this.controller;
    const dist = cam.dist;
    const focus = cam.focus;
    // ownership / palette refresh (throttled)
    const sec = this.time;
    if ((this.ownersApplied !== cw.ownersVersion || (this.menuMode && this.ownersApplied < 0)) && sec - this.lastOwnerRefresh > 1.5) {
      this.refreshOwnership(cw);
      this.ownersApplied = cw.ownersVersion;
      this.lastOwnerRefresh = sec;
      this.lastPalette = -10;
    }
    if (sec - this.lastPalette > 1) {
      this.updatePalette(cw);
      this.lastPalette = sec;
    }
    // season / day-night / light
    if (!this.menuMode && cw.ready && !cw.paused) {
      this.dayTime = (this.dayTime + dt * 0.008 * clamp(cw.speed, 1, 5) * 0.5) % 1;
    } else if (this.menuMode) {
      this.dayTime = 0.28;
    }
    const sunAngle = this.dayTime * Math.PI * 2;
    const sunElev = Math.sin(sunAngle);
    const night = smoothstep(0.12, -0.22, sunElev);
    const dusk = smoothstep(0.32, 0.0, Math.abs(sunElev)) * (1 - night * 0.55);
    this.nightAmount = night;

    const sf = this.menuMode ? (this.time * 0.05) % 4 : cw.seasonFloat;
    let d = sf - this.seasonSmooth;
    if (d < -2) d += 4;
    if (d > 2) d -= 4;
    this.seasonSmooth = (this.seasonSmooth + d * Math.min(1, dt * 2) + 4) % 4;
    const season: Season = SEASONS[Math.floor(this.seasonSmooth) % 4]!;
    const wsum = this.weather.sampleAt(focus.x, focus.z);
    this.wetSmooth += (wsum.rain - this.wetSmooth) * Math.min(1, dt * 0.8);
    this.dimSmooth += (wsum.dark - this.dimSmooth) * Math.min(1, dt * 0.8);
    const sw = {
      spring: [1.0, 0.96, 0.88, 0.8],
      summer: [1.0, 0.95, 0.82, 0.9],
      autumn: [1.0, 0.86, 0.7, 0.62],
      winter: [0.88, 0.93, 1.0, 0.5],
    }[season];
    const elev = Math.max(0.24, sunElev * (season === 'summer' ? 0.98 : season === 'winter' ? 0.7 : 0.86));
    const sunDir = night > 0.7
      ? new THREE.Vector3(0.35, 0.68, -0.42).normalize()
      : new THREE.Vector3(Math.cos(sunAngle) * 0.72, elev, 0.36).normalize();
    const sr = lerp(lerp(sw[0]!, 1.0, dusk), 0.48, night);
    const sg = lerp(lerp(sw[1]!, 0.58, dusk), 0.58, night);
    const sb = lerp(lerp(sw[2]!, 0.30, dusk), 0.88, night);
    this.sun.color.setRGB(sr, sg, sb);
    this.sun.intensity = lerp(2.6, 0.6, night) * (1 - this.dimSmooth * 0.55);
    this.hemi.intensity = lerp(0.95, 0.25, night) * (1 - this.dimSmooth * 0.3);
    this.sun.position.copy(focus).addScaledVector(sunDir, 260);
    this.sun.target.position.copy(focus);
    const sh = clamp(dist * 0.9, 50, 280);
    const sc = this.sun.shadow.camera;
    sc.left = -sh;
    sc.right = sh;
    sc.top = sh;
    sc.bottom = -sh;
    sc.near = 20;
    sc.far = 700;
    sc.updateProjectionMatrix();
    const skyR = lerp(lerp(0.62 - this.dimSmooth * 0.25, 0.84, dusk), 0.05, night);
    const skyG = lerp(lerp(0.76 - this.dimSmooth * 0.25, 0.48, dusk), 0.08, night);
    const skyB = lerp(lerp(0.86 - this.dimSmooth * 0.2, 0.36, dusk), 0.16, night);
    const bgSky = new THREE.Color().setRGB(skyR, skyG, skyB);
    (this.scene.background as THREE.Color).copy(bgSky);
    const u = this.terrainMat?.uniforms;
    if (u && this.terrainMesh) {
      u.uSeason!.value = this.seasonSmooth;
      u.uTime!.value = this.time;
      (u.uSunDir!.value as THREE.Vector3).copy(sunDir);
      (u.uSunColor!.value as THREE.Vector3).set(sr, sg, sb);
      (u.uAmbient!.value as THREE.Vector3).set(
        lerp(0.42 * sw[3]! + 0.1, 0.14, night),
        lerp(0.46 * sw[3]! + 0.1, 0.17, night),
        lerp(0.55 * sw[3]! + 0.08, 0.28, night),
      );
      u.uMapMode!.value = this.mapMode === 'terrain' ? 0 : this.mapMode === 'political' ? 1 : this.mapMode === 'supply' ? 2 : 3;
      u.uFogOn!.value = this.fogEnabled ? 1 : 0;
      u.uCloudOn!.value = this.settings.clouds ? smoothstep(60, 300, dist) : 0;
      u.uDim!.value = this.dimSmooth;
      u.uWet!.value = this.wetSmooth;
      u.uSelProv!.value = this.selectedProvince;
      u.uHoverProv!.value = this.hoverProvince;
      u.uBorderW!.value = clamp(0.9 + dist * 0.0032, 1.0, 4.2);
      u.uProvOpacity!.value = (1 - smoothstep(380, 640, dist)) * (this.mapMode === 'terrain' ? 0.75 : 1);
      u.uContour!.value = 1 - smoothstep(500, 1000, dist) * 0.6;
      u.uNight!.value = night;
    }
    if (this.roadMat) {
      this.roadMat.uniforms.uSeason!.value = this.seasonSmooth;
      this.roadMat.uniforms.uFade!.value = 1 - smoothstep(600, 1000, dist) * 0.7;
      this.roadMat.uniforms.uDim!.value = Math.min(0.85, this.dimSmooth + night * 0.55);
      this.roadMat.uniforms.uFogOn!.value = this.fogEnabled ? 1 : 0;
    }
    this.treeFogUniforms.uFogOn.value = this.fogEnabled ? 1 : 0;
    this.weather.setFog(this.fog.texture, this.fogEnabled);
    const hullShow = smoothstep(430, 700, dist);
    this.hullMat.uniforms.uOpacity!.value = hullShow * 0.95;
    this.hullMat.uniforms.uWidth!.value = clamp(dist * 0.0075, 3, 13);
    if (this.hullMesh) this.hullMesh.visible = hullShow > 0.01;
    const labelShow = realmLabelOpacity(dist);
    for (const l of this.labels) {
      l.material.opacity = labelShow;
      l.outlineMaterial.opacity = labelShow * 0.95;
      l.mesh.visible = labelShow > 0.01;
    }
    const sunColorVec = new THREE.Vector3(sr, sg, sb);
    this.weather.update(dt, this.time, this.camera, focus, dist, this.seasonSmooth, sunDir, this.renderer.domElement.height, { density: this.settings.weatherDensity, clouds: this.settings.clouds }, sunColorVec, bgSky, night);
    // night torches & local warm point light
    this.torchPoints.visible = night > 0.04 && dist < 1200;
    this.torchMat.uniforms.uTime!.value = this.time;
    this.torchMat.uniforms.uNight!.value = night;
    this.torchMat.uniforms.uFogOn!.value = this.fogEnabled ? 1 : 0;
    this.torchMat.uniforms.uScale!.value = this.renderer.domElement.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    if (night > 0.05 && this.geo) {
      let lx = focus.x;
      let lz = focus.z;
      let bd = 1e18;
      for (const g of this.geo.provinces) {
        if (g.settlement === 'none') continue;
        if (this.fogEnabled && !this.fog.isExplored(g.x, g.z)) continue;
        const dd = Math.hypot(g.x - focus.x, g.z - focus.z);
        if (dd < bd) {
          bd = dd;
          lx = g.x;
          lz = g.z;
        }
      }
      for (const v of this.armyVis.values()) {
        if (!v.visible) continue;
        const dd = Math.hypot(v.x - focus.x, v.z - focus.z);
        if (dd < bd) {
          bd = dd;
          lx = v.x;
          lz = v.z;
        }
      }
      this.nightLight.position.set(lx, getTerrainHeight(lx, lz) + 12, lz);
      this.nightLight.intensity = night * 5.0;
    } else {
      this.nightLight.intensity = 0;
    }
    // tree tint & visibility
    const treeTint = [new THREE.Color(1, 1, 1), new THREE.Color(1.05, 1.02, 0.85), new THREE.Color(1.35, 0.85, 0.5), new THREE.Color(1.25, 1.3, 1.35)];
    const sIdx = Math.floor(this.seasonSmooth) % 4;
    const nIdx = (sIdx + 1) % 4;
    const frac = this.seasonSmooth - Math.floor(this.seasonSmooth);
    for (const m of this.treeMeshes) {
      m.visible = dist < 560;
      (m.material as THREE.MeshStandardMaterial).color.copy(treeTint[sIdx]!).lerp(treeTint[nIdx]!, smoothstep(0.55, 1, frac));
    }
    this.assets.timeUniform.value = this.time;
    this.updateEntities(nowMs, dist);
    this.updateArrows(dist);
    // interior
    if (this.time - this.lastInteriorCheck > 0.25) {
      this.lastInteriorCheck = this.time;
      this.checkInterior(dist);
    }
    this.interior.update(dt, this.time);
    // fog
    if (this.time - this.lastFog > 0.5) {
      this.lastFog = this.time;
      this.updateFog();
    }
  }

  private checkInterior(dist: number): void {
    const cw = this.cw;
    if (!this.geo || this.menuMode) return;
    const f = this.controller.focus;
    if (dist < 42) {
      let best = -1;
      let bd = 26;
      for (const g of this.geo.provinces) {
        if (g.settlement === 'none') continue;
        const p = cw.provinces[g.id];
        if (!p || p.owner !== cw.playerRealm || p.controller !== cw.playerRealm || g.settlement === 'village') continue;
        const dd = Math.hypot(g.x - f.x, g.z - f.z);
        if (dd < bd) {
          bd = dd;
          best = g.id;
        }
      }
      if (best >= 0 && this.interior.provinceId !== best) {
        const g = this.geo.provinces[best]!;
        const realm = cw.realms.get(cw.playerRealm);
        this.interior.show(g.x, getTerrainHeight(g.x, g.z), g.z, realm?.culture ?? 'feudal', realm?.color ?? 0x888888, realm?.emblem ?? 0, best);
        this.setSettlementHidden(best, true);
        this.onInterior?.(best);
      } else if (best < 0 && this.interior.isOpen) this.closeInterior();
    } else if (dist > 56 && this.interior.isOpen) this.closeInterior();
  }

  private setSettlementHidden(id: number, hidden: boolean): void {
    const v = this.settlements.get(id);
    if (v) v.mesh.visible = !hidden;
  }

  closeInterior(): void {
    const id = this.interior.provinceId;
    this.interior.hide();
    this.setSettlementHidden(id, false);
    this.onInterior?.(-1);
  }

  private updateFog(): void {
    updateFogGrid(this.fog, this.geo, this.cw, this.fogEnabled, (realmId) => this.isFriendlyRealm(realmId));
    if (this.geo) {
      for (const b of this.bridgeSites) b.mesh.visible = !this.fogEnabled || this.fog.isExplored(b.x, b.z);
      for (const [id, s] of this.settlements) {
        const g = this.geo.provinces[id]!;
        const exp = !this.fogEnabled || this.fog.isExplored(g.x, g.z);
        s.mesh.visible = exp && this.interior.provinceId !== id;
        s.banner.visible = exp;
        s.pick.visible = exp;
      }
    }
    updateBattleSiegeVisibility(this.fog, this.cw, this.geo, this.fogEnabled, this.battleVis, this.siegePicks);
  }

  private updateEntities(nowMs: number, dist: number): void {
    const cw = this.cw;
    for (const b of this.batches.values()) b.n = 0;
    const showFig = dist < 480;
    const fogOn = this.fogEnabled;
    let torchIdx = this.staticTorchCount;
    const pushTorch = (x: number, y: number, z: number, size: number, phase: number): void => {
      if (torchIdx >= this.torchMax) return;
      this.torchPos[torchIdx * 3] = x;
      this.torchPos[torchIdx * 3 + 1] = y;
      this.torchPos[torchIdx * 3 + 2] = z;
      this.torchMeta[torchIdx * 2] = size;
      this.torchMeta[torchIdx * 2 + 1] = phase;
      torchIdx++;
    };
    for (const v of this.armyVis.values()) {
      const a = cw.armies.get(v.id);
      if (!a) continue;
      const alpha = clamp((nowMs - v.t0) / 105, 0, 1);
      v.x = lerp(v.px, v.tx, alpha);
      v.z = lerp(v.pz, v.tz, alpha);
      v.heading += wrapAngle(v.th - v.heading) * 0.2;
      v.visible = !(fogOn && !this.isFriendlyRealm(v.owner) && !this.fog.isVisible(v.x, v.z));
      const gy = getTerrainHeight(v.x, v.z);
      v.banner.visible = v.visible && dist < 900;
      v.banner.position.set(v.x - Math.cos(v.heading) * 3.8, getTerrainHeight(v.x - Math.cos(v.heading) * 3.8, v.z - Math.sin(v.heading) * 3.8), v.z - Math.sin(v.heading) * 3.8);
      v.pick.visible = v.visible;
      v.pick.position.set(v.x, gy + 2.5, v.z);
      v.pick.userData.province = a.lastProvince;
      if (v.fire) {
        v.fire.visible = v.visible;
        v.fire.position.set(v.x + 3.4, getTerrainHeight(v.x + 3.4, v.z + 3.4) + 0.8, v.z + 3.4);
        v.fire.scale.set(1, 0.8 + Math.sin(this.time * 14 + v.id) * 0.25, 1);
      }
      if (v.visible && this.nightAmount > 0.04) {
        pushTorch(v.x, gy + 2.6, v.z, 5.8, v.id * 1.3);
        const rx = -Math.sin(v.heading) * 2.8;
        const rz = Math.cos(v.heading) * 2.8;
        pushTorch(v.x + rx, getTerrainHeight(v.x + rx, v.z + rz) + 2.2, v.z + rz, 4.2, v.id * 1.3 + 2.1);
      }
      const nearBridge = this.geo ? this.geo.bridges.some((b) => Math.hypot(b.x - v.x, b.z - v.z) < 18) : false;
      const onRiverRaft = !!(this.geo && this.geo.hf.riverStrength(v.x, v.z) > 0.14 && !nearBridge);
      if (onRiverRaft && v.visible) {
        if (!v.raft) {
          v.raft = new THREE.Mesh(this.raftGeo, this.raftMat);
          this.scene.add(v.raft);
        }
        const ws = this.geo!.hf.getWaterSurface(v.x, v.z);
        const ry = Math.max(gy, Number.isNaN(ws) ? gy : ws) + 0.15;
        v.raft.visible = true;
        v.raft.position.set(v.x, ry, v.z);
        v.raft.rotation.y = -v.heading;
      } else if (v.raft) {
        v.raft.visible = false;
      }
      if (!v.visible || !showFig) continue;
      const fx = Math.cos(v.heading);
      const fz = Math.sin(v.heading);
      const rx = -fz;
      const rz = fx;
      const yaw = Math.PI / 2 - v.heading;
      tmpQ3.setFromAxisAngle(UP, yaw);
      const col = tmpC.setHex(v.color);
      for (let i = 0; i < v.figs.length; i++) {
        const f = v.figs[i]!;
        const b = this.batch(v.culture, f.type);
        if (b.n >= CAP) continue;
        const x = v.x + fx * f.lx + rx * f.lz;
        const z = v.z + fz * f.lx + rz * f.lz;
        const bob = v.moving ? Math.abs(Math.sin(this.time * 7 + i * 1.3)) * 0.14 : 0;
        const h = getTerrainHeight(x, z) + (onRiverRaft ? 0.45 : 0);
        getTerrainNormal(x, z, tmpN);
        tmpV.set(tmpN.x, tmpN.y, tmpN.z);
        tmpQ.setFromUnitVectors(UP, tmpV).slerp(tmpQ2.identity(), 0.25).multiply(tmpQ3);
        tmpM.compose(tmpS.set(x, h + bob, z), tmpQ, tmpV.set(f.scale, f.scale, f.scale));
        b.body.setMatrixAt(b.n, tmpM);
        b.team.setMatrixAt(b.n, tmpM);
        b.team.setColorAt(b.n, col);
        b.n++;
      }
    }
    for (const v of this.courierVis.values()) {
      const c: Courier | undefined = cw.couriers.get(v.id);
      if (!c) continue;
      const alpha = clamp((nowMs - v.t0) / 105, 0, 1);
      v.x = lerp(v.px, v.tx, alpha);
      v.z = lerp(v.pz, v.tz, alpha);
      v.heading += wrapAngle(v.th - v.heading) * 0.25;
      v.visible = !(fogOn && c.owner !== cw.playerRealm && !this.fog.isVisible(v.x, v.z));
      const gy = getTerrainHeight(v.x, v.z);
      v.pick.visible = v.visible;
      v.pick.position.set(v.x, gy + 1.5, v.z);
      if (v.visible && this.nightAmount > 0.04) {
        pushTorch(v.x, gy + 2.2, v.z, c.type === 'caravan' ? 4.8 : 4.0, v.id * 0.7);
      }
      if (!v.visible || !showFig) continue;
      const realm = cw.realms.get(c.owner);
      const b = this.batch(realm?.culture ?? 'feudal', c.type === 'caravan' ? 'siege' : 'cavalry');
      if (b.n >= CAP) continue;
      getTerrainNormal(v.x, v.z, tmpN);
      tmpV.set(tmpN.x, tmpN.y, tmpN.z);
      tmpQ.setFromUnitVectors(UP, tmpV).slerp(tmpQ2.identity(), 0.3).multiply(tmpQ3.setFromAxisAngle(UP, Math.PI / 2 - v.heading));
      const s = c.type === 'caravan' ? 2.3 : 2.5;
      tmpM.compose(tmpS.set(v.x, gy, v.z), tmpQ, tmpV.set(s, s, s));
      b.body.setMatrixAt(b.n, tmpM);
      b.team.setMatrixAt(b.n, tmpM);
      b.team.setColorAt(b.n, tmpC.setHex(realm?.color ?? 0x888888));
      b.n++;
    }
    for (const b of this.batches.values()) {
      b.body.count = b.n;
      b.team.count = b.n;
      b.body.visible = b.n > 0;
      b.team.visible = b.n > 0;
      b.body.instanceMatrix.needsUpdate = true;
      b.team.instanceMatrix.needsUpdate = true;
      if (b.team.instanceColor) b.team.instanceColor.needsUpdate = true;
    }
    for (const [id, v] of this.battleVis) {
      const b = cw.battles.get(id);
      if (!b) continue;
      v.group.rotation.y = this.time * 0.8;
      v.group.scale.setScalar(1 + Math.sin(this.time * 6) * 0.05);
      const visible = isEntityCurrentlyVisible(this.fog, cw, fogOn, b.province, b.x, b.z);
      v.group.visible = visible;
      v.pick.visible = visible;
    }
    if (this.torchPoints.visible) {
      this.torchGeo.setDrawRange(0, torchIdx);
      (this.torchGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.torchGeo.getAttribute('aMeta') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  private updateArrows(dist: number): void {
    const cw = this.cw;
    this.arrows.begin();
    if (this.geo && !this.menuMode) {
      const showAll = dist < 1100;
      for (const a of cw.armies.values()) {
        const sel = this.selectedArmies.has(a.id);
        const mine = a.owner === cw.playerRealm;
        if (a.path.length === 0 && !sel) continue;
        if (!sel && !(showAll && (mine || this.isFriendlyRealm(a.owner)))) continue;
        const v = this.armyVis.get(a.id);
        const pts = [{ x: v ? v.x : a.x, z: v ? v.z : a.z }, ...a.path];
        const col = a.stance === 'rout' ? 0xe0b43a : cw.realmColor(a.owner);
        this.arrows.addArrow({ key: `a${a.id}`, points: pts, color: col, selected: sel, dashed: false, width: sel ? 1.2 : 0.8 }, this.time, dist);
      }
      for (const c of cw.couriers.values()) {
        if (c.owner !== cw.playerRealm || dist > 900) continue;
        const v = this.courierVis.get(c.id);
        this.arrows.addArrow({ key: `c${c.id}`, points: [{ x: v ? v.x : c.x, z: v ? v.z : c.z }, ...c.path], color: c.mode === 'safest' ? 0x6ad0a0 : 0xe0c070, selected: false, dashed: true, width: 0.5 }, this.time, dist);
      }
      for (const id of this.selectedArmies) {
        const v = this.armyVis.get(id);
        if (v) this.arrows.addRing({ key: `s${id}`, x: v.x, z: v.z, radius: 8, color: 0xffffff, progress: 0 }, this.time);
      }
      for (const s of cw.sieges.values()) {
        const g = this.geo.provinces[s.province]!;
        this.arrows.addRing({ key: `g${s.id}`, x: g.x, z: g.z, radius: 20, color: cw.realmColor(s.attacker), progress: s.progress }, this.time);
      }
    }
    this.arrows.end();
  }

  /* ------------------------------------------------------------ cleanup */
  /** Idempotent and safe to call after a GPU failure: no step may prevent the next one. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    attempt(() => this.loop?.stop());
    attempt(() => this.resizeObs.disconnect());
    attempt(() => this.controller.dispose());
    attempt(() => this.disposeWorld());
    attempt(() => this.treeMat.dispose());
    attempt(() => this.raftGeo.dispose());
    attempt(() => this.raftMat.dispose());
    attempt(() => this.torchGeo.dispose());
    attempt(() => this.torchMat.dispose());
    attempt(() => this.weather.dispose());
    attempt(() => this.renderer.dispose());
    attempt(() => this.renderer.domElement.remove());
  }
}

