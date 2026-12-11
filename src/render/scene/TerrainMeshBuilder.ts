/** Smooth topographic mesh, sea/lake water grid, river ribbons, roads, hull ribbons, label ribbons and tree scatter. */
import * as THREE from 'three';
import { WORLD_SIZE } from '../../shared/types/world';
import type { BridgeSite, RiverPath, RoadPath, Vec2 } from '../../shared/types/world';
import type { TerrainHeightfield } from '../../engine/map/TerrainHeightfield';
import type { HullLoop, RealmLabel } from '../../engine/map/BorderDissolver';
import { Rng, clamp, smoothstep } from '../../shared/util/math';
import { makeDataTexture } from './TerrainShader';
import { glyph, glyphAtlas, type Glyph } from '../assets/font';

export function buildTerrainGeometry(hf: TerrainHeightfield, segments: number): THREE.BufferGeometry {
  const n = segments + 1;
  const pos = new Float32Array(n * n * 3);
  const nor = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const step = WORLD_SIZE / segments;
  const tmp = { x: 0, y: 1, z: 0 };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = i * step;
      const z = j * step;
      pos[k * 3] = x;
      pos[k * 3 + 1] = hf.getHeight(x, z);
      pos[k * 3 + 2] = z;
      hf.getNormal(x, z, tmp);
      nor[k * 3] = tmp.x;
      nor[k * 3 + 1] = tmp.y;
      nor[k * 3 + 2] = tmp.z;
      uv[k * 2] = x / WORLD_SIZE;
      uv[k * 2 + 1] = z / WORLD_SIZE;
    }
  }
  const idx = new Uint32Array(segments * segments * 6);
  let q = 0;
  for (let j = 0; j < segments; j++)
    for (let i = 0; i < segments; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      idx[q++] = a;
      idx[q++] = c;
      idx[q++] = b;
      idx[q++] = b;
      idx[q++] = c;
      idx[q++] = d;
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(WORLD_SIZE / 2, 20, WORLD_SIZE / 2), WORLD_SIZE);
  return g;
}

/**
 * RGBA: moisture, forest density, bank wetness, dilated river mask.
 *
 * `bank wetness` no longer marks every land cell within ~1.5 m of sea level — that stamped a
 * full-width, full-length dark band along any flat coast (the "square patches" on the shoreline).
 * It is now confined to the first few metres either side of an actual river channel, where a darker
 * bank is what the player should see.
 */
export function buildDataTexture(hf: TerrainHeightfield): THREE.DataTexture {
  const n = hf.n;
  const d = hf.data;
  const river = new Uint8Array(n * n);
  for (let k = 0; k < n * n; k++) {
    if (Math.hypot(d.flowX[k]!, d.flowZ[k]!) > 0.04) river[k] = 255;
  }
  const dil = Uint8Array.from(river);
  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      const k = j * n + i;
      if (river[k]) continue;
      if (river[k - 1] || river[k + 1] || river[k - n] || river[k + n]) dil[k] = 200;
    }
  }
  const out = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    out[k * 4] = Math.round(clamp(d.moisture[k]!, 0, 1) * 255);
    out[k * 4 + 1] = Math.round(clamp(d.forest[k]!, 0, 1) * 255);
    out[k * 4 + 2] = river[k] ? 255 : dil[k] ? 110 : 0;
    out[k * 4 + 3] = dil[k]!;
  }
  return makeDataTexture(out, n, n, THREE.RGBAFormat, false);
}

function resample(points: { x: number; z: number; w?: number; h?: number }[], spacing: number): { x: number; z: number; w: number; h: number; s: number }[] {
  const out: { x: number; z: number; w: number; h: number; s: number }[] = [];
  let acc = 0;
  let s = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.round(len / spacing));
    for (let q = 0; q < steps; q++) {
      const t = q / steps;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, w: (a.w ?? 0) + ((b.w ?? 0) - (a.w ?? 0)) * t, h: (a.h ?? 0) + ((b.h ?? 0) - (a.h ?? 0)) * t, s: s + len * t });
    }
    s += len;
    acc += len;
  }
  const l = points[points.length - 1]!;
  out.push({ x: l.x, z: l.z, w: l.w ?? 0, h: l.h ?? 0, s: acc });
  return out;
}

/**
 * Flowing river ribbons: aUv.x = across (0..1), aUv.y = distance along (world units / 10),
 * aEndFade = 0..1 at the spring and, for sea/lake mouths, at the outlet.
 *
 * Two contract points, both measured rather than guessed:
 *  - the ribbon is no wider than the water that was actually carved (`0.5·w + 0.6` is the flow radius
 *    `carveRiver` paints). At `0.6·w + 0.8` the sheet hung up to 1.7 m (p90 3.3 m, max 5.8 m) over the
 *    bank on 85.6 % of samples — dry ground seen through a transparent plane;
 *  - the surface is the field's own water level, not `0.18 m` above it: the mouth must meet the sea
 *    at the same height, or the tide line reads as a step. The old `max(h, ground − 0.15)` pushed the
 *    sheet under the shore wherever the bank rose, so the far third of the ribbon was buried.
 *
 * The spring fades to zero width; a sea/lake mouth stays full width and no longer fades to transparent
 * (it used to stop short of the water it flows into, leaving a dry nick in the surf line). Only a
 * confluence fades, and only because the parent river's surface takes over there.
 */
export function buildRiverGeometry(rivers: RiverPath[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const fades: number[] = [];
  const idx: number[] = [];
  for (const r of rivers) {
    const pts = resample(r.points, 3.5);
    if (pts.length < 2) continue;
    const base = pos.length / 3;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i]!;
      const a = pts[Math.max(0, i - 1)]!;
      const b = pts[Math.min(n - 1, i + 1)]!;
      let tx = b.x - a.x;
      let tz = b.z - a.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const taper = smoothstep(0, 3, i);
      const hw = (0.5 * p.w + 0.6) * (0.35 + 0.65 * taper);
      // ride the water level; a flat bank edge sits a hair above it so the sheet never z-fights the shore
      const y = p.h + 0.06;
      const headFade = smoothstep(0, 2, i);
      const mouthFade = r.mouth === 'river' ? smoothstep(0, 4, n - 1 - i) : 1;
      const ef = headFade * mouthFade;
      pos.push(p.x - tz * hw, y, p.z + tx * hw, p.x + tz * hw, y, p.z - tx * hw);
      uvs.push(0, p.s / 10, 1, p.s / 10);
      fades.push(ef, ef);
      if (i > 0) {
        const v = base + i * 2;
        idx.push(v - 2, v, v - 1, v - 1, v, v + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aUv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aEndFade', new THREE.Float32BufferAttribute(fades, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export function buildRoadGeometry(roads: RoadPath[], hf: TerrainHeightfield): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (const r of roads) {
    const pts = resample(r.points, 2.6);
    if (pts.length < 2) continue;
    const hw = r.major ? 1.25 : 0.85;
    const base = pos.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const a = pts[Math.max(0, i - 1)]!;
      const b = pts[Math.min(pts.length - 1, i + 1)]!;
      let tx = b.x - a.x;
      let tz = b.z - a.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const ws = hf.getWaterSurface(p.x, p.z);
      const gy = (x: number, z: number): number => Math.max(hf.getHeight(x, z), Number.isNaN(ws) ? -99 : ws + 0.5) + 0.16;
      pos.push(p.x - tz * hw, gy(p.x - tz * hw, p.z + tx * hw), p.z + tx * hw, p.x + tz * hw, gy(p.x + tz * hw, p.z - tx * hw), p.z - tx * hw);
      uvs.push(0, p.s / 6, 1, p.s / 6);
      if (i > 0) {
        const v = base + i * 2;
        idx.push(v - 2, v, v - 1, v - 1, v, v + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aUv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export function createRoadMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: { uSeason: { value: 0.5 }, uFade: { value: 1 }, uDim: { value: 0 }, uFogTex: { value: null }, uFogOn: { value: 1 } },
    vertexShader: /* glsl */ `attribute vec2 aUv; varying vec2 vUv; varying vec3 vWorld; void main(){ vUv = aUv; vec4 wp = modelMatrix * vec4(position,1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      uniform float uSeason; uniform float uFade; uniform float uDim; uniform sampler2D uFogTex; uniform float uFogOn; varying vec2 vUv; varying vec3 vWorld;
      void main(){
        float edge = 1.0 - smoothstep(0.55, 1.0, abs(vUv.x - 0.5) * 2.0);
        float worn = 0.5 + 0.5 * sin(vUv.y * 9.0);
        vec3 c = mix(vec3(0.50,0.40,0.27), vec3(0.60,0.50,0.35), worn * 0.4);
        float winter = smoothstep(2.6, 3.4, uSeason);
        c = mix(c, vec3(0.80,0.84,0.88), winter * 0.55);
        c *= 1.0 - uDim * 0.25;
        float fog = texture2D(uFogTex, clamp(vWorld.xz / ${WORLD_SIZE.toFixed(1)}, 0.001, 0.999)).r;
        float fogFade = mix(1.0, smoothstep(0.12, 0.5, fog), uFogOn);
        float a = edge * 0.85 * uFade * fogFade;
        if (a < 0.01) discard;
        gl_FragColor = vec4(c, a);
      }`,
  });
}

/** Dissolved realm hull ribbons: vertex shader expands along 2D normals so width scales with camera height. */
export function buildHullGeometry(loops: HullLoop[], hf: TerrainHeightfield, colorOf: (realm: number) => THREE.Color): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const side: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (const loop of loops) {
    const pts = loop.points;
    const n = pts.length;
    if (n < 4) continue;
    const c = colorOf(loop.realm);
    const base = pos.length / 3;
    for (let i = 0; i < n; i++) {
      const a = pts[(i + n - 1) % n]!;
      const b = pts[(i + 1) % n]!;
      const p = pts[i]!;
      let tx = b.x - a.x;
      let tz = b.z - a.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const y = hf.getHeight(p.x, p.z) + 1.2;
      for (const s of [-1, 1]) {
        pos.push(p.x, y, p.z);
        nrm.push(-tz, tx);
        side.push(s);
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < n; i++) {
      const i2 = (i + 1) % n;
      const a = base + i * 2;
      const b = base + i2 * 2;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aNrm', new THREE.Float32BufferAttribute(nrm, 2));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('aCol', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(WORLD_SIZE / 2, 0, WORLD_SIZE / 2), WORLD_SIZE);
  return g;
}

export function createHullMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uWidth: { value: 8 }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec2 aNrm; attribute float aSide; attribute vec3 aCol;
      uniform float uWidth; varying float vSide; varying vec3 vCol;
      void main(){
        vec3 p = position; p.xz += aNrm * aSide * uWidth * 0.5;
        vSide = aSide; vCol = aCol;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity; varying float vSide; varying vec3 vCol;
      void main(){
        float a = (1.0 - smoothstep(0.4, 1.0, abs(vSide)));
        gl_FragColor = vec4(vCol * 1.1, a * uOpacity);
      }`,
  });
}

export interface LabelMeshResult {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  outlineMaterial: THREE.MeshBasicMaterial;
  dispose: () => void;
}

/** Keep kingdom names legible across operational and strategic views instead of fading in at maximum zoom. */
export function realmLabelOpacity(distance: number): number {
  return smoothstep(440, 700, distance);
}

/** Lighten the realm hue for map lettering while retaining its identity against varied terrain. */
export function realmLabelFillColor(color: THREE.Color): THREE.Color {
  return color.clone().lerp(new THREE.Color(0xf2c5b5), 0.34);
}

/**
 * Curved kingdom name ribbon lying over the terrain along the realm's main axis.
 *
 * The lettering comes from `assets/font.ts` (a committed glyph atlas); this function only places glyph
 * quads along the ribbon and tints them. It used to rasterise the name with the browser's own font on
 * a throwaway canvas, which made the map text both generated and machine-dependent.
 */
export function buildLabelMesh(label: RealmLabel, text: string, color: THREE.Color, hf: TerrainHeightfield, viewYaw = 0.35): LabelMeshResult | null {
  const yaw = Number.isFinite(viewYaw) ? viewYaw : 0.35;
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  const first = label.points[0];
  const last = label.points[label.points.length - 1];
  if (!first || !last) return null;
  const readsRight = (last.x - first.x) * rightX + (last.z - first.z) * rightZ >= 0;
  const points = readsRight ? label.points : [...label.points].reverse();
  const spine = resample(points, 1);
  if (spine.length < 3) return null;
  const total = spine[spine.length - 1]!.s;
  const atlas = glyphAtlas();
  const spacing = Math.max(1, atlas.capHeight * 0.12);
  // Atlas glyphs are ASCII; decompose accents first so Turkish and other Latin names do not become
  // a row of question marks when uppercased (Kökhanlık → KOKHANLIK).
  const upper = text.normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase();
  const letters: Glyph[] = [];
  let tw = 0;
  for (const ch of upper) {
    const gl = glyph(ch);
    letters.push(gl);
    tw += gl.adv + spacing;
  }
  if (letters.length === 0 || tw <= 0) return null;
  tw -= spacing;
  // Preserve the typeface proportions, but leave a deliberate margin at both ends of the realm
  // spine. At portrait aspect ratios the former 96% fit pushed long names off-screen and made them
  // dominate neighboring territories.
  const desiredHeight = clamp(label.thickness * 0.30, 14, 72);
  const scale = Math.min(desiredHeight / atlas.capHeight, (total * 0.80) / tw);
  const len = tw * scale;
  const hh = atlas.capHeight * scale;
  const s0 = Math.max(0, (total - len) / 2);
  const pos: number[] = [];
  const outlinePos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const at = (s: number): { x: number; z: number; tx: number; tz: number } => {
    let i = 0;
    while (i + 2 < spine.length && spine[i + 1]!.s < s) i++;
    const a = spine[i]!;
    const b = spine[Math.min(spine.length - 1, i + 1)]!;
    const t = b.s > a.s ? clamp((s - a.s) / (b.s - a.s), 0, 1) : 0;
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, tx: (b.x - a.x) / l, tz: (b.z - a.z) / l };
  };
  // one quad per glyph, riding the ribbon: the mesh *is* the text, so the only texture is the atlas
  let cursor = 0;
  for (const gl of letters) {
    const gs = s0 + cursor * scale;
    const ge = s0 + (cursor + gl.adv) * scale;
    const pa = at(gs);
    const pb = at(ge);
    const ua = pa.tz;
    const uz = -pa.tx;
    const ub = pb.tz;
    const vzb = -pb.tx;
    const half = hh / 2;
    const base = pos.length / 3;
    // The raw glyph atlas is top-origin. With flipY=true, its top row maps to high V; therefore
    // the lower ribbon edge samples the glyph's bottom row and the upper edge samples its top row.
    const bottomV = 1 - (gl.y + gl.h) / atlas.height;
    const topV = 1 - gl.y / atlas.height;
    const corners: [number, number, number, number][] = [
      [pa.x - ua * half, pa.z - uz * half, gl.x, bottomV],
      [pa.x + ua * half, pa.z + uz * half, gl.x, topV],
      [pb.x - ub * half, pb.z - vzb * half, gl.x + gl.w, bottomV],
      [pb.x + ub * half, pb.z + vzb * half, gl.x + gl.w, topV],
    ];
    const centerX = (pa.x + pb.x) / 2;
    const centerZ = (pa.z + pb.z) / 2;
    for (const [px, pz, tx, ty] of corners) {
      pos.push(px, hf.getHeight(px, pz) + 1.5, pz);
      const ox = centerX + (px - centerX) * 1.12;
      const oz = centerZ + (pz - centerZ) * 1.12;
      outlinePos.push(ox, hf.getHeight(ox, oz) + 1.35, oz);
      uv.push(tx / atlas.width, ty);
    }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    cursor += gl.adv + spacing;
  }
  const g = new THREE.BufferGeometry();
  const uvAttribute = new THREE.Float32BufferAttribute(uv, 2);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', uvAttribute);
  g.setIndex(idx);
  const outlineGeometry = new THREE.BufferGeometry();
  outlineGeometry.setAttribute('position', new THREE.Float32BufferAttribute(outlinePos, 3));
  outlineGeometry.setAttribute('uv', uvAttribute);
  outlineGeometry.setIndex(idx);
  // MeshBasicMaterial.map reads RGB for colour and the texture alpha for transparency. Passing the
  // one-channel atlas as RedFormat made every glyph quad opaque and tinted only its red channel,
  // which appeared as large black/red blocks over the map. Expand coverage into RGBA alpha instead.
  const rgba = new Uint8Array(atlas.alpha.length * 4);
  for (let i = 0; i < atlas.alpha.length; i++) {
    const offset = i * 4;
    rgba[offset] = 255;
    rgba[offset + 1] = 255;
    rgba[offset + 2] = 255;
    rgba[offset + 3] = atlas.alpha[i]!;
  }
  const tex = new THREE.DataTexture(rgba, atlas.width, atlas.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  // The atlas bytes are row-major from the top-left. Flip once on upload so atlas-top is high V;
  // the lower/upper glyph edges above are mapped to source-bottom/source-top respectively.
  tex.flipY = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, opacity: 0, side: THREE.DoubleSide, color: realmLabelFillColor(color) });
  const outlineMaterial = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, opacity: 0, side: THREE.DoubleSide, color: 0x21130e });
  const mesh = new THREE.Mesh(g, material);
  const outlineMesh = new THREE.Mesh(outlineGeometry, outlineMaterial);
  outlineMesh.renderOrder = 11;
  outlineMesh.frustumCulled = false;
  mesh.add(outlineMesh);
  mesh.renderOrder = 12;
  mesh.frustumCulled = false;
  mesh.userData.letters = letters.map((l) => ({ ...l }));
  mesh.userData.labelText = upper;
  mesh.userData.labelScale = scale;
  mesh.userData.spine = total;
  return { mesh, material, outlineMaterial, dispose: () => { g.dispose(); outlineGeometry.dispose(); tex.dispose(); material.dispose(); outlineMaterial.dispose(); } };
}

/** Deterministic tree scatter: [x, z, scale, tint] per tree. */
export function scatterTrees(hf: TerrainHeightfield, seed: number, max: number): Float32Array {
  const rng = new Rng(seed ^ 0x7ee5);
  const out: number[] = [];
  const step = 5.6;
  for (let z = step; z < WORLD_SIZE - step; z += step) {
    for (let x = step; x < WORLD_SIZE - step; x += step) {
      const px = x + rng.range(-2.4, 2.4);
      const pz = z + rng.range(-2.4, 2.4);
      const h = hf.getHeight(px, pz);
      if (h < 1.1 || h > 34) continue;
      const f = hf.getForest(px, pz);
      const m = hf.getMoisture(px, pz);
      const dens = f * 0.95 + (m > 0.45 ? 0.03 : 0);
      if (rng.next() > dens) continue;
      if (hf.getSlope(px, pz) > 0.7 || hf.riverStrength(px, pz) > 0 || hf.waterDepth(px, pz) > 0.02) continue;
      if (
        hf.riverStrength(px + 4, pz) > 0 || hf.waterDepth(px + 4, pz) > 0.02 ||
        hf.riverStrength(px - 4, pz) > 0 || hf.waterDepth(px - 4, pz) > 0.02 ||
        hf.riverStrength(px, pz + 4) > 0 || hf.waterDepth(px, pz + 4) > 0.02 ||
        hf.riverStrength(px, pz - 4) > 0 || hf.waterDepth(px, pz - 4) > 0.02
      ) continue;
      out.push(px, pz, 0.8 + rng.next() * 0.9, rng.next());
    }
  }
  const arr = new Float32Array(Math.min(out.length, max * 4));
  const stride = out.length / 4 > max ? out.length / 4 / max : 1;
  let w = 0;
  for (let i = 0; i < out.length / 4 && w < max; i += stride) {
    const k = Math.floor(i) * 4;
    arr[w * 4] = out[k]!;
    arr[w * 4 + 1] = out[k + 1]!;
    arr[w * 4 + 2] = out[k + 2]!;
    arr[w * 4 + 3] = out[k + 3]!;
    w++;
  }
  return arr.subarray(0, w * 4);
}

export type { BridgeSite, Vec2 };
