/** Animated sea/river water, regional rain/snow GPU particles and drifting altitude clouds. */
import * as THREE from 'three';
import { WEATHER_GRID, WORLD_SIZE } from '../../shared/types/world';
import type { WeatherKind } from '../../shared/types/world';
import { clamp, smoothstep } from '../../shared/util/math';
import { CLOUD_GLSL, NOISE_GLSL, makeDataTexture } from './TerrainShader';

const SEA_VERT = /* glsl */ `
attribute float aDepth; varying float vDepth; varying vec3 vWorld;
void main(){ vDepth = aDepth; vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`;

/**
 * The sea samples the same waterline texture the land does. The mesh edge lands on the contour, where
 * every vertex has depth 0 — the old per-vertex `discard` would make the whole apron vanish and leave
 * a one-triangle gap of bare ground around the island. Depth is therefore read from the texture
 * (smooth inside a cell), and the surface is pinned to its own height instead of the interpolated
 * vertex value that used to cut it. The last centimetres fade to the foam colour: transparent
 * geometry must reach zero opacity at the shore, or the sea stops on a hard polygon edge.
 */
const SEA_FRAG = /* glsl */ `
uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uSky; uniform float uFrost; uniform float uDim; uniform float uNight; uniform float uConstDepth; uniform sampler2D uCoastTex;
varying float vDepth; varying vec3 vWorld;
${NOISE_GLSL}
void main(){
  vec3 worldPos = vWorld;
  float d = uConstDepth > 0.0 ? uConstDepth : texture2D(uCoastTex, clamp(worldPos.xz / ${WORLD_SIZE.toFixed(1)}, 0.001, 0.999)).g * 10.0;
  if (uConstDepth <= 0.0) worldPos.y = 0.0;
  if (d <= 0.0) discard;
  vec2 p = worldPos.xz;
  vec2 q1 = p * 0.07 + vec2(uTime * 0.03, uTime * 0.02);
  vec2 q2 = p * 0.19 - vec2(uTime * 0.05, -uTime * 0.04);
  float e = 0.05;
  float h0 = vnoise(q1) * 0.6 + vnoise(q2) * 0.4;
  float hx = vnoise(q1 + vec2(e, 0.0)) * 0.6 + vnoise(q2 + vec2(e, 0.0)) * 0.4;
  float hz = vnoise(q1 + vec2(0.0, e)) * 0.6 + vnoise(q2 + vec2(0.0, e)) * 0.4;
  vec3 N = normalize(vec3((h0 - hx) / e * 0.12, 1.0, (h0 - hz) / e * 0.12));
  vec3 V = normalize(cameraPosition - worldPos);
  vec3 L = normalize(uSunDir);
  vec3 shallow = vec3(0.24, 0.58, 0.62);
  vec3 deep = vec3(0.03, 0.16, 0.30);
  float absorb = 1.0 - exp(-d * 0.18);
  vec3 col = mix(shallow, deep, absorb);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  col = mix(col, uSky, fres * 0.55);
  vec3 R = reflect(-L, N);
  col += uSunColor * pow(max(dot(R, V), 0.0), 80.0) * (0.9 - uNight * 0.45);
  float foam = (1.0 - smoothstep(0.0, 1.1, d)) * (0.45 + 0.55 * vnoise(p * 0.55 + uTime * 0.35));
  foam += (1.0 - smoothstep(0.0, 0.35, d)) * 0.5;
  foam = clamp(foam, 0.0, 1.0);
  col = mix(col, vec3(0.96, 0.98, 1.0), foam);
  col = mix(col, vec3(0.78, 0.86, 0.9), uFrost * 0.35);
  col *= mix(1.0, 0.24, uNight);
  col *= 1.0 - uDim * 0.25;
  float alpha = uConstDepth > 0.0 ? 1.0 : mix(0.62, 1.0, 1.0 - exp(-d * 0.55));
  gl_FragColor = vec4(col, max(alpha, foam * 0.9) * smoothstep(0.0, 0.3, d));
}`;

const RIVER_VERT = /* glsl */ `
attribute vec2 aUv; attribute float aEndFade; varying vec2 vUv; varying float vEndFade; varying vec3 vWorld;
void main(){ vUv = aUv; vEndFade = aEndFade; vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`;

const RIVER_FRAG = /* glsl */ `
uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uSky; uniform float uFrost; uniform float uDim; uniform float uNight;
uniform sampler2D uFogTex; uniform float uFogOn;
varying vec2 vUv; varying float vEndFade; varying vec3 vWorld;
${NOISE_GLSL}
void main(){
  float across = abs(vUv.x - 0.5) * 2.0;
  float depth = 1.0 - across * across;
  vec2 flow = vec2(vUv.x * 4.0, vUv.y * 1.6 - uTime * 0.9);
  float rip = vnoise(flow * vec2(1.3, 2.2));
  float rip2 = vnoise(flow * vec2(2.7, 4.1) + 5.0);
  vec3 col = mix(vec3(0.24, 0.58, 0.62), vec3(0.05, 0.24, 0.38), depth * 0.85);
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(V.y, 0.0), 3.0);
  col = mix(col, uSky, fres * 0.45);
  col += uSunColor * 0.16 * smoothstep(0.62, 0.9, rip * 0.6 + rip2 * 0.4);
  float foam = smoothstep(0.66, 0.95, across) * (0.45 + 0.55 * rip) * vEndFade;
  col = mix(col, vec3(0.96, 0.98, 1.0), clamp(foam, 0.0, 1.0));
  col = mix(col, vec3(0.80, 0.88, 0.92), uFrost * 0.4);
  col *= mix(1.0, 0.24, uNight);
  col *= 1.0 - uDim * 0.25;
  float a = (1.0 - smoothstep(0.78, 1.0, across)) * 0.94 * vEndFade;
  float fog = texture2D(uFogTex, clamp(vWorld.xz / ${WORLD_SIZE.toFixed(1)}, 0.001, 0.999)).r;
  a *= mix(1.0, smoothstep(0.12, 0.5, fog), uFogOn);
  if (a < 0.02) discard;
  gl_FragColor = vec4(col, a);
}`;

const PARTICLE_VERT = /* glsl */ `
attribute float aRand;
uniform vec3 uCenter; uniform float uBox; uniform float uHeight; uniform float uTime; uniform float uFall; uniform float uIntensity;
uniform float uSize; uniform float uScale; uniform vec2 uWind; uniform float uDrift;
varying float vA;
void main(){
  float speed = uFall * (0.7 + 0.6 * aRand);
  vec3 q = position;
  q.x = fract(position.x - uCenter.x / uBox + uTime * uWind.x / uBox + sin(uTime * 0.7 + aRand * 30.0) * uDrift);
  q.z = fract(position.z - uCenter.z / uBox + uTime * uWind.y / uBox + cos(uTime * 0.6 + aRand * 20.0) * uDrift);
  q.y = fract(position.y - uTime * speed / uHeight);
  vec3 wp = vec3(uCenter.x + (q.x - 0.5) * uBox, uCenter.y + q.y * uHeight - 4.0, uCenter.z + (q.z - 0.5) * uBox);
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mv;
  if (aRand > uIntensity) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = clamp(uSize * uScale / max(-mv.z, 1.0), 1.5, 30.0);
  vA = 0.55 + 0.45 * aRand;
}`;

const RAIN_FRAG = /* glsl */ `
varying float vA; uniform float uOpacity;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float streak = smoothstep(0.09, 0.0, abs(c.x + c.y * 0.35)) * smoothstep(0.5, 0.15, abs(c.y));
  float a = streak * 0.6 * vA * uOpacity;
  if (a < 0.02) discard;
  gl_FragColor = vec4(0.78, 0.84, 0.96, a);
}`;

const SNOW_FRAG = /* glsl */ `
varying float vA; uniform float uOpacity;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.12, d) * 0.9 * vA * uOpacity;
  if (a < 0.02) discard;
  gl_FragColor = vec4(1.0, 1.0, 1.0, a);
}`;

const CLOUD_VERT = /* glsl */ `varying vec2 vXZ; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vXZ = wp.xz; gl_Position = projectionMatrix * viewMatrix * wp; }`;
const CLOUD_FRAG = /* glsl */ `
uniform sampler2D uWeatherTex; uniform float uTime; uniform float uFade;
varying vec2 vXZ;
${NOISE_GLSL}
${CLOUD_GLSL}
void main(){
  float d = cloudDensity(vXZ);
  float dk = texture2D(uWeatherTex, clamp(vXZ / ${WORLD_SIZE.toFixed(1)}, 0.001, 0.999)).g;
  vec3 c = mix(vec3(1.0), vec3(0.64, 0.68, 0.74), d * 0.45);
  c = mix(c, vec3(0.40, 0.43, 0.50), dk * 0.8);
  float a = d * 0.88 * uFade;
  if (a < 0.01) discard;
  gl_FragColor = vec4(c, a);
}`;

const WEATHER_VALUES: Record<WeatherKind, [number, number, number, number]> = {
  clear: [0.12, 0, 0, 0],
  overcast: [0.62, 0.35, 0, 0],
  rain: [0.86, 0.6, 0.55, 0],
  storm: [1, 0.95, 1, 0],
  snow: [0.85, 0.5, 0, 1],
};

export interface WeatherSettings {
  density: number;
  clouds: boolean;
}

export class WaterAndWeather {
  readonly group = new THREE.Group();
  readonly weatherTex: THREE.DataTexture;
  private target = new Float32Array(WEATHER_GRID * WEATHER_GRID * 4);
  private current = new Float32Array(WEATHER_GRID * WEATHER_GRID * 4);
  private texData = new Uint8Array(WEATHER_GRID * WEATHER_GRID * 4);
  private seaMat: THREE.ShaderMaterial;
  private riverMat: THREE.ShaderMaterial;
  private rainMat: THREE.ShaderMaterial;
  private snowMat: THREE.ShaderMaterial;
  private cloudMat: THREE.ShaderMaterial;
  private rain: THREE.Points;
  private snow: THREE.Points;
  private cloud: THREE.Mesh;
  private sea: THREE.Mesh | null = null;
  private rivers: THREE.Mesh | null = null;
  private apron: THREE.Mesh;
  private apronMat: THREE.ShaderMaterial;
  private maxParticles = 14000;
  rainAtFocus = 0;
  snowAtFocus = 0;
  dimAtFocus = 0;

  constructor() {
    this.weatherTex = makeDataTexture(this.texData, WEATHER_GRID, WEATHER_GRID, THREE.RGBAFormat, false);
    const shared = (): Record<string, THREE.IUniform> => ({
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.45, 0.8, 0.35).normalize() },
      uSunColor: { value: new THREE.Vector3(1.0, 0.95, 0.85) },
      uSky: { value: new THREE.Vector3(0.62, 0.78, 0.92) },
      uFrost: { value: 0 },
      uDim: { value: 0 },
      uNight: { value: 0 },
      // the sea mesh sits exactly on the surface; the apron keeps its constant open-ocean depth
      uCoastTex: { value: null },
    });
    this.seaMat = new THREE.ShaderMaterial({ vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, transparent: true, depthWrite: false, side: THREE.FrontSide, uniforms: { ...shared(), uConstDepth: { value: 0 } } });
    this.apronMat = new THREE.ShaderMaterial({ vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, transparent: false, uniforms: { ...shared(), uConstDepth: { value: 16 } } });
    this.riverMat = new THREE.ShaderMaterial({
      vertexShader: RIVER_VERT, fragmentShader: RIVER_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      uniforms: { ...shared(), uFogTex: { value: null }, uFogOn: { value: 1 } },
    });
    // 4-panel outer ocean skirt framing [0..WORLD_SIZE] at exact y = 0 so there is zero square overlap seam
    const skirtPad = 4200;
    const panels: [number, number, number, number][] = [
      [-skirtPad, WORLD_SIZE + skirtPad, -skirtPad, 0],
      [-skirtPad, WORLD_SIZE + skirtPad, WORLD_SIZE, WORLD_SIZE + skirtPad],
      [-skirtPad, 0, 0, WORLD_SIZE],
      [WORLD_SIZE, WORLD_SIZE + skirtPad, 0, WORLD_SIZE],
    ];
    const sPos: number[] = [];
    const sDep: number[] = [];
    const sIdx: number[] = [];
    panels.forEach(([x0, x1, z0, z1], pi) => {
      const b = pi * 4;
      sPos.push(x0, 0, z0, x1, 0, z0, x0, 0, z1, x1, 0, z1);
      sDep.push(16, 16, 16, 16);
      sIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    });
    const apronGeo = new THREE.BufferGeometry();
    apronGeo.setAttribute('position', new THREE.Float32BufferAttribute(sPos, 3));
    apronGeo.setAttribute('aDepth', new THREE.Float32BufferAttribute(sDep, 1));
    apronGeo.setIndex(sIdx);
    this.apron = new THREE.Mesh(apronGeo, this.apronMat);
    this.apron.frustumCulled = false;
    this.apron.renderOrder = 2;
    this.group.add(this.apron);

    const pGeo = (n: number): THREE.BufferGeometry => {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array(n * 3);
      const rnd = new Float32Array(n);
      let s = 1234567;
      const r = (): number => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
      };
      for (let i = 0; i < n; i++) {
        pos[i * 3] = r();
        pos[i * 3 + 1] = r();
        pos[i * 3 + 2] = r();
        rnd[i] = r();
      }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
      return g;
    };
    const pUniforms = (fall: number, size: number, drift: number): Record<string, THREE.IUniform> => ({
      uCenter: { value: new THREE.Vector3() }, uBox: { value: 200 }, uHeight: { value: 80 }, uTime: { value: 0 }, uFall: { value: fall }, uIntensity: { value: 0 },
      uSize: { value: size }, uScale: { value: 800 }, uWind: { value: new THREE.Vector2(-5, 2) }, uDrift: { value: drift }, uOpacity: { value: 1 },
    });
    this.rainMat = new THREE.ShaderMaterial({ vertexShader: PARTICLE_VERT, fragmentShader: RAIN_FRAG, transparent: true, depthWrite: false, uniforms: pUniforms(90, 7, 0) });
    this.snowMat = new THREE.ShaderMaterial({ vertexShader: PARTICLE_VERT, fragmentShader: SNOW_FRAG, transparent: true, depthWrite: false, uniforms: pUniforms(9, 0.9, 0.012) });
    this.rain = new THREE.Points(pGeo(this.maxParticles), this.rainMat);
    this.snow = new THREE.Points(pGeo(this.maxParticles), this.snowMat);
    for (const p of [this.rain, this.snow]) {
      p.frustumCulled = false;
      p.renderOrder = 6;
      p.visible = false;
      this.group.add(p);
    }
    const cg = new THREE.PlaneGeometry(3800, 3800, 1, 1);
    cg.rotateX(-Math.PI / 2);
    this.cloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uWeatherTex: { value: this.weatherTex }, uTime: { value: 0 }, uFade: { value: 0 } },
    });
    this.cloud = new THREE.Mesh(cg, this.cloudMat);
    this.cloud.position.set(WORLD_SIZE / 2, 150, WORLD_SIZE / 2);
    this.cloud.renderOrder = 8;
    this.cloud.frustumCulled = false;
    this.group.add(this.cloud);
    this.setWeather(Array.from({ length: WEATHER_GRID * WEATHER_GRID }, () => 'clear' as WeatherKind), true);
  }

  setGeometry(sea: THREE.BufferGeometry, rivers: THREE.BufferGeometry, coast: THREE.DataTexture): void {
    this.seaMat.uniforms.uCoastTex!.value = coast;
    if (this.sea) this.group.remove(this.sea);
    if (this.rivers) this.group.remove(this.rivers);
    // transparent by construction: the shader feathers the last 30 cm to the foam colour, and the
    // renderer has to sort and blend it or the fade would be drawn as an opaque edge
    this.seaMat.transparent = true;
    this.seaMat.depthWrite = false;
    this.sea = new THREE.Mesh(sea, this.seaMat);
    this.sea.renderOrder = 2;
    this.sea.frustumCulled = false;
    this.rivers = new THREE.Mesh(rivers, this.riverMat);
    this.rivers.renderOrder = 3;
    this.rivers.frustumCulled = false;
    this.group.add(this.sea, this.rivers);
  }

  get weatherTexture(): THREE.DataTexture {
    return this.weatherTex;
  }

  setFog(tex: THREE.DataTexture, enabled: boolean): void {
    this.riverMat.uniforms.uFogTex!.value = tex;
    this.riverMat.uniforms.uFogOn!.value = enabled ? 1 : 0;
  }

  setWeather(kinds: WeatherKind[], instant = false): void {
    kinds.forEach((k, i) => {
      const v = WEATHER_VALUES[k];
      for (let c = 0; c < 4; c++) {
        this.target[i * 4 + c] = v[c]!;
        if (instant) this.current[i * 4 + c] = v[c]!;
      }
    });
  }

  sampleAt(x: number, z: number): { cover: number; dark: number; rain: number; snow: number } {
    const G = WEATHER_GRID;
    const gx = clamp((x / WORLD_SIZE) * G - 0.5, 0, G - 1.001);
    const gz = clamp((z / WORLD_SIZE) * G - 0.5, 0, G - 1.001);
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const out = [0, 0, 0, 0];
    for (let c = 0; c < 4; c++) {
      const a = this.current[(j * G + i) * 4 + c]!;
      const b = this.current[(j * G + i + 1) * 4 + c]!;
      const d = this.current[((j + 1) * G + i) * 4 + c]!;
      const e = this.current[((j + 1) * G + i + 1) * 4 + c]!;
      out[c] = (a + (b - a) * fx) * (1 - fz) + (d + (e - d) * fx) * fz;
    }
    return { cover: out[0]!, dark: out[1]!, rain: out[2]!, snow: out[3]! };
  }

  update(dt: number, time: number, camera: THREE.PerspectiveCamera, focus: THREE.Vector3, camDist: number, seasonF: number, sunDir: THREE.Vector3, viewportH: number, settings: WeatherSettings, sunColor?: THREE.Vector3, skyColor?: THREE.Color, night = 0): void {
    const k = 1 - Math.exp(-dt * 0.5);
    for (let i = 0; i < this.current.length; i++) {
      this.current[i] = this.current[i]! + (this.target[i]! - this.current[i]!) * k;
      this.texData[i] = Math.round(clamp(this.current[i]!, 0, 1) * 255);
    }
    this.weatherTex.needsUpdate = true;
    const frost = smoothstep(2.6, 3.4, seasonF > 3.9 ? 3.9 : seasonF);
    const s = this.sampleAt(focus.x, focus.z);
    this.rainAtFocus = s.rain;
    this.snowAtFocus = s.snow;
    this.dimAtFocus = s.dark;
    for (const m of [this.seaMat, this.riverMat, this.apronMat]) {
      m.uniforms.uTime!.value = time;
      (m.uniforms.uSunDir!.value as THREE.Vector3).copy(sunDir);
      if (sunColor) (m.uniforms.uSunColor!.value as THREE.Vector3).copy(sunColor);
      if (skyColor) (m.uniforms.uSky!.value as THREE.Vector3).set(skyColor.r, skyColor.g, skyColor.b);
      m.uniforms.uFrost!.value = frost;
      m.uniforms.uDim!.value = s.dark * 0.6;
      m.uniforms.uNight!.value = night;
    }
    // particles
    const box = clamp(camDist * 1.2 + 50, 90, 520);
    const height = clamp(camDist * 0.55 + 36, 50, 200);
    const fade = 1 - smoothstep(420, 760, camDist);
    const scale = viewportH / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const count = Math.floor(this.maxParticles * clamp(settings.density, 0.05, 1));
    const setP = (p: THREE.Points, mat: THREE.ShaderMaterial, intensity: number): void => {
      p.visible = intensity * fade > 0.02;
      if (!p.visible) return;
      p.geometry.setDrawRange(0, count);
      const u = mat.uniforms;
      (u.uCenter!.value as THREE.Vector3).set(focus.x, focus.y, focus.z);
      u.uBox!.value = box;
      u.uHeight!.value = height;
      u.uTime!.value = time;
      u.uIntensity!.value = intensity * fade;
      u.uScale!.value = scale * (camDist > 200 ? 1.6 : 1);
      u.uOpacity!.value = 1;
    };
    setP(this.rain, this.rainMat, s.rain);
    setP(this.snow, this.snowMat, s.snow);
    // clouds
    this.cloudMat.uniforms.uTime!.value = time;
    const cf = settings.clouds ? smoothstep(90, 420, camDist) : 0;
    this.cloudMat.uniforms.uFade!.value = cf;
    this.cloud.visible = cf > 0.01;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    [this.seaMat, this.riverMat, this.rainMat, this.snowMat, this.cloudMat, this.apronMat].forEach((m) => m.dispose());
  }
}
