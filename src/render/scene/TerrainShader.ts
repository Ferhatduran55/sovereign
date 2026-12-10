/** Custom GLSL terrain: elevation/slope/moisture splatting, seasons, contours, bump relief, political map modes, borders, parchment fog of war. */
import * as THREE from 'three';
import { RASTER_N, WORLD_SIZE } from '../../shared/types/world';
import { clamp } from '../../shared/util/math';

export type MapMode = 'terrain' | 'political' | 'supply' | 'diplomacy';
export const MAP_MODES: readonly MapMode[] = ['terrain', 'political', 'supply', 'diplomacy'];

export const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
  float a = hash21(i); float b = hash21(i+vec2(1.0,0.0)); float c = hash21(i+vec2(0.0,1.0)); float d = hash21(i+vec2(1.0,1.0));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
}
float fbm4(vec2 p){
  float s = 0.0; float a = 0.5;
  for(int i=0;i<4;i++){ s += a*vnoise(p); p = p*2.03 + vec2(17.1, 9.7); a *= 0.5; }
  return s;
}
`;

/** Requires uniforms: sampler2D uWeatherTex, float uTime declared by the including shader. */
export const CLOUD_GLSL = /* glsl */ `
float cloudDensity(vec2 xz){
  vec2 uv = clamp(xz / ${WORLD_SIZE.toFixed(1)}, 0.001, 0.999);
  vec4 w = texture2D(uWeatherTex, uv);
  vec2 p = xz*0.0021 + vec2(uTime*0.012, uTime*0.005);
  float n = fbm4(p) * 0.75 + 0.25*fbm4(p*3.1 + 7.0);
  float thresh = 0.80 - w.r*0.58;
  return smoothstep(thresh, thresh + 0.24, n) * (0.2 + 0.8*w.r);
}
`;

const VERT = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec2 vUv;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uIdTex;
uniform sampler2D uPalette;
uniform sampler2D uBorderTex;
uniform sampler2D uDataTex;
uniform sampler2D uFogTex;
uniform sampler2D uWeatherTex;
uniform sampler2D uCoastTex;
uniform float uSeason;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform float uMapMode;
uniform float uFogOn;
uniform float uCloudOn;
uniform float uDim;
uniform float uWet;
uniform float uSelProv;
uniform float uHoverProv;
uniform float uBorderW;
uniform float uProvOpacity;
uniform float uContour;
uniform float uNight;
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec2 vUv;
${NOISE_GLSL}
${CLOUD_GLSL}
float cdist(float a, float b){ float d = abs(a-b); return min(d, 4.0-d); }
void main(){
  vec3 Ng = normalize(vNormalW);
  float h = vWorld.y;
  vec2 xz = vWorld.xz;
  vec4 data = texture2D(uDataTex, vUv);
  float moist = data.r;
  float forest = data.g;
  float wetBank = data.b;
  float riverMask = data.a;
  // distance to the waterline: R metres inland ×10 on land, G water depth ×10 in water (Coastline.ts)
  vec2 coast = texture2D(uCoastTex, vUv).rg * 10.0;
  float shoreDist = coast.r;
  float waterDepth = coast.g;
  float slope = (1.0 - Ng.y) * 2.2;

  // procedural bump relief
  vec2 bp = xz * 0.65;
  float e = 0.12;
  float n0 = fbm4(bp);
  float nx = fbm4(bp + vec2(e, 0.0));
  float nz = fbm4(bp + vec2(0.0, e));
  float rockiness = smoothstep(0.22, 0.5, slope) + smoothstep(38.0, 60.0, h) * 0.5;
  float bumpAmt = 0.55 + rockiness * 1.4;
  vec3 N = normalize(Ng + vec3((n0 - nx) / e, 0.0, (n0 - nz) / e) * 0.22 * bumpAmt);

  // season weights (triangular partition of unity over spring, summer, autumn, winter)
  vec4 sw = vec4(max(0.0, 1.0 - cdist(uSeason, 0.5)), max(0.0, 1.0 - cdist(uSeason, 1.5)), max(0.0, 1.0 - cdist(uSeason, 2.5)), max(0.0, 1.0 - cdist(uSeason, 3.5)));
  vec3 grassC = sw.x*vec3(0.34,0.62,0.22) + sw.y*vec3(0.58,0.60,0.26) + sw.z*vec3(0.60,0.42,0.18) + sw.w*vec3(0.66,0.70,0.68);
  vec3 forestC = sw.x*vec3(0.17,0.38,0.14) + sw.y*vec3(0.13,0.31,0.11) + sw.z*vec3(0.46,0.26,0.09) + sw.w*vec3(0.30,0.38,0.32);
  vec3 steppeC = sw.x*vec3(0.62,0.62,0.34) + sw.y*vec3(0.78,0.67,0.38) + sw.z*vec3(0.70,0.55,0.30) + sw.w*vec3(0.74,0.72,0.64);
  float strata = smoothstep(0.35, 0.65, sin(h * 1.3 + n0 * 5.0) * 0.5 + 0.5);
  vec3 rockC = mix(vec3(0.43,0.40,0.37), vec3(0.59,0.55,0.49), strata);
  vec3 sandC = vec3(0.80, 0.73, 0.54);

  float dry = 1.0 - smoothstep(0.30, 0.52, moist);
  vec3 base = mix(grassC, steppeC, dry);
  base *= 0.86 + 0.28 * fbm4(xz * 0.09);
  float fW = forest * (1.0 - smoothstep(0.35, 0.6, slope));
  base = mix(base, forestC * (0.8 + 0.4 * n0), fW * 0.9);
  float rockW = smoothstep(0.2, 0.46, slope + (n0 - 0.5) * 0.12);
  base = mix(base, rockC, rockW);
  // A beach is a distance to the waterline, not a height: the old "h < ~2 m" test flipped every land
  // triangle within 12 m of the shore to pale sand at once (the square patches). Width wobbles a
  // little with noise so the band is not a vector stripe, and steep rock keeps almost none.
  float beach = 1.0 - smoothstep(2.2, 3.4 + 1.2 * n0, shoreDist);
  float sandW = beach * (1.0 - rockW * 0.75);
  base = mix(base, sandC * (0.96 + 0.08 * n0), sandW);
  base *= 1.0 - wetBank * 0.22;
  // damp sand right at the water instead of a dark band: the old wetness multiply darkened the whole
  // low coastal strip, which read as a shadow line along every shore
  base *= 1.0 - (1.0 - smoothstep(0.0, 1.6, shoreDist)) * 0.14 * (1.0 - sandW * 0.4);
  float snowLine = 58.0*sw.x + 72.0*sw.y + 50.0*sw.z + 12.0*sw.w;
  float snowW = smoothstep(snowLine, snowLine + 8.0, h + (n0 - 0.5) * 7.0) * (1.0 - rockW * 0.55);
  base = mix(base, vec3(0.84, 0.89, 0.94), sw.w * 0.5 * (1.0 - fW * 0.5) * (1.0 - sandW));
  base = mix(base, vec3(0.95, 0.97, 1.0) * (0.9 + 0.1 * n0), snowW);
  base = mix(base, vec3(0.30, 0.36, 0.34), 1.0 - smoothstep(-4.0, 0.0, h));

  vec3 L = normalize(uSunDir);
  float diff = max(dot(N, L), 0.0);
  vec3 col = base * (uAmbient + uSunColor * diff * 0.95);

  // topographic contours
  float ch = h / 3.0;
  float cl = abs(fract(ch - 0.5) - 0.5) / max(fwidth(ch), 0.0001);
  float line = 1.0 - clamp(cl, 0.0, 1.0);
  float ch2 = h / 15.0;
  float major = 1.0 - clamp(abs(fract(ch2 - 0.5) - 0.5) / max(fwidth(ch2), 0.0001), 0.0, 1.0);
  float contourA = (line * 0.10 + major * 0.16) * uContour * step(0.4, h);

  // political / overlay modes
  vec2 idv = texture2D(uIdTex, vUv).rg * 255.0;
  float pid = idv.x + idv.y * 256.0;
  float valid = step(pid, 1022.5);
  float pidc = min(pid, 1023.0);
  vec3 mcol = texture2D(uPalette, vec2((pidc + 0.5) / 1024.0, 0.25)).rgb;
  vec3 ocol = texture2D(uPalette, vec2((pidc + 0.5) / 1024.0, 0.75)).rgb;
  float hs = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  vec3 pol = mcol * (0.60 + 0.72 * hs);
  pol = mix(pol, pol * (0.8 + 0.5 * lum), 0.12);
  float modeMix = step(0.5, uMapMode) * valid;
  col = mix(col, pol, modeMix);
  col = mix(col, col * 0.55, contourA * (1.0 - snowW * 0.5) * (0.6 + 0.4 * modeMix));

  // crisp realm border ribbons + inner glow, refined cartographic province lines (suppressed over rivers)
  vec4 bd = texture2D(uBorderTex, vUv);
  float dR = bd.r * 255.0 / 4.0;
  float dP = bd.g * 255.0 / 4.0;
  float wT = uBorderW;
  float noRiver = 1.0 - smoothstep(0.15, 0.55, riverMask);
  float ribbon = (1.0 - smoothstep(wT - 0.6, wT + 0.6, dR)) * valid * noRiver;
  float glow = exp(-dR / (wT * 3.5)) * 0.45 * (1.0 - ribbon) * valid * noRiver;
  vec3 ribCol = mix(ocol * 0.5, ocol * 1.2, smoothstep(0.0, wT, dR));
  col = mix(col, ocol, glow * (1.0 - modeMix * 0.6));
  col = mix(col, ribCol, ribbon);
  float dash = smoothstep(0.32, 0.45, fract((xz.x + xz.y) * 0.08));
  float pOuter = (1.0 - smoothstep(0.45, 1.05, dP)) * uProvOpacity * valid * (1.0 - ribbon) * noRiver;
  float pInner = (1.0 - smoothstep(0.12, 0.48, dP)) * uProvOpacity * valid * (1.0 - ribbon) * noRiver;
  col = mix(col, vec3(0.08, 0.07, 0.06), pOuter * 0.48);
  vec3 pCol = mix(vec3(0.95, 0.89, 0.72), ocol * 1.15, 0.35);
  col = mix(col, pCol, pInner * (0.45 + 0.45 * dash));
  float sel = step(abs(pid - uSelProv), 0.5) * valid;
  float selRing = (1.0 - smoothstep(1.0, 2.4, dP)) * sel * noRiver;
  col = mix(col, vec3(1.0, 0.86, 0.35), selRing * 0.9);
  col += sel * 0.05 + step(abs(pid - uHoverProv), 0.5) * valid * 0.05;

  // weather: wetness, dim, cloud shadows, night moonlight
  col *= 1.0 - uWet * 0.18;
  float cs = cloudDensity(xz - uSunDir.xz / max(uSunDir.y, 0.2) * 150.0);
  col *= 1.0 - cs * 0.30 * uCloudOn;
  col *= 1.0 - uDim * 0.28;
  col = mix(col, col * vec3(0.42, 0.50, 0.72) * 0.48, uNight);

  // parchment fog of war
  float fog = texture2D(uFogTex, vUv).r;
  float explored = smoothstep(0.12, 0.5, fog);
  float visible = smoothstep(0.6, 0.95, fog);
  vec3 parch = vec3(0.80, 0.72, 0.55) * (0.86 + 0.22 * fbm4(xz * 0.05)) * (1.0 - 0.10 * line);
  float gray = dot(col, vec3(0.299, 0.587, 0.114));
  vec3 dimmed = mix(vec3(gray), col, 0.62) * 0.74;
  vec3 fogCol = mix(parch, mix(dimmed, col, visible), explored);
  col = mix(col, fogCol, uFogOn);

  gl_FragColor = vec4(col, 1.0);
}
`;

export interface TerrainTextures {
  id: THREE.DataTexture;
  palette: THREE.DataTexture;
  border: THREE.DataTexture;
  data: THREE.DataTexture;
  fog: THREE.DataTexture;
  weather: THREE.DataTexture;
  /** R = distance to the waterline on land (dm), G = water depth (dm); see `Coastline.ts`. */
  coast: THREE.DataTexture;
}

export function createTerrainMaterial(tex: TerrainTextures): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uIdTex: { value: tex.id },
      uPalette: { value: tex.palette },
      uBorderTex: { value: tex.border },
      uDataTex: { value: tex.data },
      uFogTex: { value: tex.fog },
      uWeatherTex: { value: tex.weather },
      uCoastTex: { value: tex.coast },
      uSeason: { value: 0.5 },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.45, 0.8, 0.35).normalize() },
      uSunColor: { value: new THREE.Vector3(1.0, 0.95, 0.85) },
      uAmbient: { value: new THREE.Vector3(0.42, 0.46, 0.55) },
      uMapMode: { value: 0 },
      uFogOn: { value: 1 },
      uCloudOn: { value: 1 },
      uDim: { value: 0 },
      uWet: { value: 0 },
      uSelProv: { value: -1 },
      uHoverProv: { value: -1 },
      uBorderW: { value: 1.6 },
      uProvOpacity: { value: 1 },
      uContour: { value: 1 },
      uNight: { value: 0 },
    },
  });
}

export function makeDataTexture(data: Uint8Array, w: number, h: number, format: THREE.PixelFormat, nearest: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, format, THREE.UnsignedByteType);
  t.magFilter = nearest ? THREE.NearestFilter : THREE.LinearFilter;
  t.minFilter = nearest ? THREE.NearestFilter : THREE.LinearFilter;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

export const FOG_N = 128;

/** Exploration / vision grid driving the parchment fog texture. */
export class FogGrid {
  readonly explored = new Uint8Array(FOG_N * FOG_N);
  readonly pixels = new Uint8Array(FOG_N * FOG_N);
  readonly visible = new Uint8Array(FOG_N * FOG_N);
  readonly texture: THREE.DataTexture;
  constructor() {
    this.texture = makeDataTexture(this.pixels, FOG_N, FOG_N, THREE.RedFormat, false);
  }
  updateFromProvinces(raster: Uint16Array, visibleIds: readonly number[], exploredIds: readonly number[], revealAll: boolean): void {
    if (raster.length !== RASTER_N * RASTER_N) throw new Error('fog-raster-mismatch');
    const visibleSet = new Set(visibleIds);
    const exploredSet = new Set(exploredIds);
    const scale = WORLD_SIZE / FOG_N;
    for (let j = 0; j < FOG_N; j++) {
      const z = (j + 0.5) * scale;
      const rj = clamp(Math.floor(z / WORLD_SIZE * RASTER_N), 0, RASTER_N - 1);
      for (let i = 0; i < FOG_N; i++) {
        const x = (i + 0.5) * scale;
        const ri = clamp(Math.floor(x / WORLD_SIZE * RASTER_N), 0, RASTER_N - 1);
        const province = raster[rj * RASTER_N + ri] ?? 0xffff;
        const k = j * FOG_N + i;
        const visible = visibleSet.has(province);
        const explored = visible || exploredSet.has(province);
        this.visible[k] = visible ? 1 : 0;
        this.explored[k] = explored ? 1 : 0;
        this.pixels[k] = revealAll || visible ? 255 : explored ? 128 : 0;
      }
    }
    this.texture.needsUpdate = true;
  }
  update(sources: { x: number; z: number; r: number }[], revealAll: boolean): void {
    this.visible.fill(0);
    const cell = WORLD_SIZE / FOG_N;
    for (const s of sources) {
      const r = Math.ceil(s.r / cell);
      const ci = Math.floor(s.x / cell);
      const cj = Math.floor(s.z / cell);
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          const i = ci + di;
          const j = cj + dj;
          if (i < 0 || j < 0 || i >= FOG_N || j >= FOG_N) continue;
          if (Math.hypot(di, dj) * cell <= s.r) this.visible[j * FOG_N + i] = 1;
        }
    }
    for (let k = 0; k < this.pixels.length; k++) {
      if (this.visible[k]) this.explored[k] = 1;
      this.pixels[k] = revealAll || this.visible[k] ? 255 : this.explored[k] ? 128 : 0;
    }
    this.texture.needsUpdate = true;
  }
  isVisible(x: number, z: number): boolean {
    const cell = WORLD_SIZE / FOG_N;
    const i = clamp(Math.floor(x / cell), 0, FOG_N - 1);
    const j = clamp(Math.floor(z / cell), 0, FOG_N - 1);
    return this.visible[j * FOG_N + i] === 1;
  }
  isExplored(x: number, z: number): boolean {
    const cell = WORLD_SIZE / FOG_N;
    const i = clamp(Math.floor(x / cell), 0, FOG_N - 1);
    const j = clamp(Math.floor(z / cell), 0, FOG_N - 1);
    return this.explored[j * FOG_N + i] === 1;
  }
  serialize(): string {
    let s = '';
    for (let k = 0; k < this.explored.length; k += 6) {
      let v = 0;
      for (let q = 0; q < 6; q++) v = (v << 1) | (this.explored[k + q] ?? 0);
      s += String.fromCharCode(48 + v);
    }
    return s;
  }
  deserialize(s: string): void {
    for (let k = 0; k < s.length; k++) {
      const v = s.charCodeAt(k) - 48;
      for (let q = 0; q < 6; q++) {
        const idx = k * 6 + q;
        if (idx < this.explored.length) this.explored[idx] = (v >> (5 - q)) & 1;
      }
    }
  }
}
