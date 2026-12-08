/**
 * Repo assets for the render layer — loaded, never generated.
 *
 * This file used to *build* the world at runtime: every settlement, unit, bridge and tree was
 * assembled from three.js primitives and merged vertex by vertex, and banners/crests were painted
 * into a throwaway canvas on first use. That is generation, not assets, and it made the render layer
 * the author of the art: no model could be replaced without editing code, nothing could be reviewed
 * as an asset, and every run paid the cost of rebuilding the same geometry.
 *
 * Now the models are repo files. `kits.ts` holds them as quantised geometry (int16 positions, int8
 * normals, palette indices) — one entry per culture × kind — and this module does the only two things
 * a render layer should do with an asset: **decode** it and **cache the GPU buffers**.
 *
 * Heraldry lives in `heraldry.ts` as markup (no canvas); the banner cloth is the repo image
 * `banner.png`, tinted per owner by the material, so all heraldry shares one texture.
 */
import * as THREE from 'three';
import type { BannerDesign, CultureId, SettlementKind } from '../../shared/types/world';
import type { UnitType } from '../../shared/types/entities';
import { KITS, KIT_PALETTES, type BakedKit } from './kits';
export { CITY_PINS, CITY_TORCHES } from './kits';
export { crestSvg, crestDataUrl, bannerSvg, bannerKey, normBanner } from './heraldry';
import { bannerKey, normBanner } from './heraldry';
import bannerUrl from './banner.png';


/* ------------------------------------------------------------------ kit decoding */

const b64ToBytes = (b64: string): Uint8Array => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** signed LEB128 → ints, written straight into `out` */
function readVarints(b64: string, out: Int32Array): void {
  const bytes = b64ToBytes(b64);
  let o = 0;
  let shift = 0;
  let acc = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    acc |= (b & 0x7f) << shift;
    if (b & 0x80) {
      shift += 7;
      continue;
    }
    const sign = acc & 1;
    let v = acc >> 1;
    if (sign) v = ~v;
    out[o++] = v;
    acc = 0;
    shift = 0;
  }
}

const kitCache = new Map<string, THREE.BufferGeometry>();

function decodeKit(key: string, kit: BakedKit): THREE.BufferGeometry {
  // exactly `n` pairs of (positionIndex, paletteIndex); varints are variable length, so the count
  // cannot be derived from the base64 length
  const verts = new Int32Array(kit.n * 2);
  readVarints(kit.vi, verts);
  const n = kit.n;
  const posB = b64ToBytes(kit.pos);
  const posI16 = new Int16Array(posB.buffer, posB.byteOffset, posB.byteLength / 2);
  const nrmB = b64ToBytes(kit.nrm);
  const nrmI8 = new Int8Array(nrmB.buffer, nrmB.byteOffset, nrmB.byteLength);
  const count = posI16.length / 3;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  const color = new Float32Array(n * 3);
  const s = kit.s;
  for (let i = 0; i < n; i++) {
    const pi = verts[i * 2]!;
    const ci = verts[i * 2 + 1]!;
    position[i * 3] = posI16[pi * 3]! / s;
    position[i * 3 + 1] = posI16[pi * 3 + 1]! / s;
    position[i * 3 + 2] = posI16[pi * 3 + 2]! / s;
    normal[i * 3] = nrmI8[pi]! / 127;
    normal[i * 3 + 1] = nrmI8[pi + count]! / 127;
    normal[i * 3 + 2] = nrmI8[pi + count * 2]! / 127;
    color[i * 3] = kit.pal[ci * 3]! / 255;
    color[i * 3 + 1] = kit.pal[ci * 3 + 1]! / 255;
    color[i * 3 + 2] = kit.pal[ci * 3 + 2]! / 255;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.computeBoundingSphere();
  g.name = key;
  return g;
}

/** Every asset the render layer draws comes from here — a lookup, never a build. */
export function kit(key: string): THREE.BufferGeometry {
  const hit = kitCache.get(key);
  if (hit) return hit;
  const baked = KITS[key];
  if (!baked) throw new Error(`missing asset "${key}" — add it to src/render/assets/kits.ts (AGENTS.md §6 / ADR-0006: assets are repo files)`);
  const g = decodeKit(key, baked);
  kitCache.set(key, g);
  return g;
}

/* ------------------------------------------------------------------ materials */

const flagVertex = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec3 p = position;
    float k = p.x / 1.7;
    p.z += sin(p.x * 3.2 - uTime * 4.0 + p.y * 1.5) * 0.16 * k;
    p.y += sin(p.x * 2.0 - uTime * 3.0) * 0.05 * k;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;
const flagFragment = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uTint;
  uniform vec3 uEmblem;
  uniform float uEmblemId;
  varying vec2 vUv;
  // the emblem is a simple vector shape, evaluated per pixel: a disc for the sun/tower families and a
  // diamond for the rest keeps every banner readable without a texture per design.
  void main() {
    vec4 c = texture2D(uMap, vUv);
    vec2 p = (vUv - vec2(0.5, 0.5)) * vec2(1.6, 1.0);
    float round = step(0.5, fract(uEmblemId / 3.0));
    float dia = abs(p.x) + abs(p.y);
    float disc = length(p);
    float mask = mix(step(dia, 0.3), step(disc, 0.34), round);
    vec3 field = mix(c.rgb * uTint, uEmblem, mask * c.a);
    gl_FragColor = vec4(field, 1.0);
  }`;

/** Everything the render layer needs, resolved from repo assets on first request. */
export class AssetFactory {
  /** vertex-coloured flat-shaded material for every baked kit (shared: one draw-material for all) */
  readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.02, flatShading: true });
  readonly teamMaterial = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.05, flatShading: true });
  readonly timeUniform = { value: 0 };
  /** bumped when an asset set is replaced (SceneManager uses it in its visual cache key) */
  version = 0;
  readonly flagMaterials = new Map<string, THREE.ShaderMaterial>();
  private flagGeo: THREE.BufferGeometry | null = null;
  private poleGeo: THREE.BufferGeometry | null = null;
  private flagTextureCache = new Map<string, THREE.Texture>();

  /** a settlement model (culture × kind) — decoded once, shared by every province of that pair */
  settlement(culture: CultureId, kind: SettlementKind): THREE.BufferGeometry {
    return kit(`settlement.${culture}.${kind}`);
  }

  /** a unit model; `body` uses the owner colour as vertex colour, `team` is tinted per instance */
  unit(culture: CultureId, type: UnitType): { body: THREE.BufferGeometry; team: THREE.BufferGeometry } {
    return { body: kit(`unit.${culture}.${type}.body`), team: kit(`unit.${culture}.${type}.team`) };
  }

  tree(kind: 'pine' | 'oak'): THREE.BufferGeometry {
    return kit(`tree.${kind}`);
  }

  /** bridges are authored at one span and stretched to the river width by the scene */
  bridge(kind: 'stone' | 'timber'): THREE.BufferGeometry {
    return kit(`bridge.${kind}`);
  }

  /** single-part props (pick targets, fire, rafts, battle markers) — also repo assets, not built here */
  prop(name: 'pick' | 'fire' | 'raft' | 'battleRing' | 'sword' | 'torch' | 'pole' | 'flag'): THREE.BufferGeometry {
    return kit(`prop.${name}`);
  }

  /** a city-interior part (courtyard, walls, keep, …) */
  interior(culture: CultureId, part: string): THREE.BufferGeometry {
    return kit(`interior.${culture}.${part}`);
  }

  /** waving heraldic banner: pole + flag, the flag texture comes from the banner SVG in this repo */
  banner(colorOrDesign: number | BannerDesign, emblem = 0): THREE.Group {
    if (!this.flagGeo) {
      // the cloth is a baked quad grid (so the shader can wave it); `flag` prop in kits.ts
      this.flagGeo = kit('prop.flag').clone();
      this.flagGeo.translate(0.85, 0, 0);
    }
    if (!this.poleGeo) this.poleGeo = kit('prop.pole').translate(0, 1.6, 0);
    const b = normBanner(colorOrDesign, emblem);
    const key = bannerKey(b);
    let mat = this.flagMaterials.get(key);
    if (!mat) {
      mat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: {
          uTime: this.timeUniform,
          uMap: { value: this.flagTexture(b) },
          uTint: { value: new THREE.Color(b.primary) },
          uEmblem: { value: new THREE.Color(b.emblemColor) },
          uEmblemId: { value: b.emblem },
        },
        vertexShader: flagVertex,
        fragmentShader: flagFragment,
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

  private flagTexture(b: BannerDesign): THREE.Texture {
    const key = bannerKey(b);
    const hit = this.flagTextureCache.get(key);
    if (hit) return hit;
    // the cloth is a repo image (`assets/banner.png`: white field + ivory border, alpha cut); the
    // owner colour and emblem are applied by the material, so every banner shares one texture.
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    const tex = loader.load(bannerUrl);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.tint = b.primary;
    tex.userData.emblem = b.emblem;
    this.flagTextureCache.set(key, tex);
    return tex;
  }

  dispose(): void {
    for (const m of this.flagMaterials.values()) m.dispose();
    this.flagMaterials.clear();
    for (const t of this.flagTextureCache.values()) t.dispose();
    this.flagTextureCache.clear();
    this.flagGeo?.dispose();
    this.poleGeo?.dispose();
    this.material.dispose();
    this.teamMaterial.dispose();
  }
}

export const PALETTE_OF = KIT_PALETTES;
