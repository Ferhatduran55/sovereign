/** Regression probe for readable, alpha-masked realm-name meshes. */
import * as THREE from 'three';
import type { TerrainHeightfield } from '../src/engine/map/TerrainHeightfield';
import type { RealmLabel } from '../src/engine/map/BorderDissolver';
import { glyph, glyphAtlas } from '../src/render/assets/font';
import { buildLabelMesh, realmLabelFillColor, realmLabelOpacity } from '../src/render/scene/TerrainMeshBuilder';

const checks: string[] = [];
function check(name: string, condition: boolean): void {
  if (!condition) throw new Error(`FAIL: ${name}`);
  checks.push(name);
}

function sameGlyph(a: ReturnType<typeof glyph>, b: ReturnType<typeof glyph>): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.adv === b.adv;
}

const fallback = glyph('?');
check('unsupported Unicode letters use the visible question-mark fallback', sameGlyph(glyph('ø'), fallback));
check('realm names become legible before strategic zoom is reached', realmLabelOpacity(440) === 0 && realmLabelOpacity(640) > 0.8 && realmLabelOpacity(700) === 1);

const heightfield = { getHeight: () => 0 } as unknown as TerrainHeightfield;
const atlas = glyphAtlas();
const sourceTint = new THREE.Color(0x9a3e8d);
const label: RealmLabel = {
  realm: 0,
  pole: { x: 50, z: 50 },
  points: [{ x: 0, z: 50 }, { x: 50, z: 50 }, { x: 100, z: 50 }],
  length: 100,
  thickness: 100,
};
const result = buildLabelMesh(label, 'ALDERMARK', sourceTint, heightfield);
check('test realm label produces a mesh', result !== null);
if (!result) throw new Error('Test label could not be built.');

const texture = result.material.map;
check('label coverage is an RGBA diffuse map, not a red-only colour map',
  texture instanceof THREE.DataTexture && texture.format === THREE.RGBAFormat && result.material.transparent);
check('the supersampled atlas contains antialiased glyph edges', atlas.width >= 700 && atlas.capHeight >= 60 && atlas.alpha.some((a) => a > 0 && a < 255));
const atlasA = glyph('A');
const labelUv = result.mesh.geometry.getAttribute('uv').array as Float32Array;
check('glyph UVs place the baseline below the cap instead of rendering letters upside down',
  texture instanceof THREE.DataTexture && texture.flipY &&
  Math.abs(labelUv[1]! - (1 - (atlasA.y + atlasA.h) / atlas.height)) < 1e-6 &&
  Math.abs(labelUv[3]! - (1 - atlasA.y / atlas.height)) < 1e-6 && labelUv[1]! < labelUv[3]!);
const reversed = buildLabelMesh({ ...label, points: [...label.points].reverse() }, 'ALDERMARK', sourceTint, heightfield, 0.35);
const reversedPositions = reversed?.mesh.geometry.getAttribute('position').array as Float32Array | undefined;
const quadCenter = (positions: Float32Array, glyphIndex: number): { x: number; z: number } => {
  const start = glyphIndex * 12;
  let x = 0;
  let z = 0;
  for (let i = 0; i < 4; i++) {
    x += positions[start + i * 3]! / 4;
    z += positions[start + i * 3 + 2]! / 4;
  }
  return { x, z };
};
const firstCenter = reversedPositions ? quadCenter(reversedPositions, 0) : { x: 0, z: 0 };
const lastCenter = reversedPositions ? quadCenter(reversedPositions, 'ALDERMARK'.length - 1) : { x: 0, z: 0 };
check('reversed realm spines are reordered to read from screen-left to screen-right',
  reversedPositions !== undefined && (lastCenter.x - firstCenter.x) * Math.cos(0.35) - (lastCenter.z - firstCenter.z) * Math.sin(0.35) > 0);
reversed?.dispose();
check('a dark expanded glyph layer outlines realm names for contrast at far zoom',
  result.mesh.children.length === 1 && result.mesh.children[0]!.renderOrder < result.mesh.renderOrder && result.outlineMaterial.map === texture && result.outlineMaterial.transparent && result.outlineMaterial.color.getHex() === 0x21130e);
const luminance = (c: THREE.Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
check('label fill is brighter than its base realm tint while retaining the hue',
  luminance(result.material.color) > luminance(sourceTint) && result.material.color.getHex() === realmLabelFillColor(sourceTint).getHex());
const accented = buildLabelMesh(label, 'Kökhanlık', sourceTint, heightfield);
check('accented Latin realm names are normalized for the ASCII atlas', accented?.mesh.userData.labelText === 'KOKHANLIK');
accented?.dispose();
if (!(texture instanceof THREE.DataTexture)) throw new Error('Realm label diffuse texture is not a DataTexture.');

const geometryPositions = result.mesh.geometry.getAttribute('position').array as Float32Array;
let minX = Infinity;
let maxX = -Infinity;
let minZ = Infinity;
let maxZ = -Infinity;
for (let i = 0; i < geometryPositions.length; i += 3) {
  minX = Math.min(minX, geometryPositions[i]!);
  maxX = Math.max(maxX, geometryPositions[i]!);
  minZ = Math.min(minZ, geometryPositions[i + 2]!);
  maxZ = Math.max(maxZ, geometryPositions[i + 2]!);
}
const spacing = Math.max(1, atlas.capHeight * 0.12);
const textAdvance = [...'ALDERMARK'].reduce((sum, ch) => sum + glyph(ch).adv + spacing, 0) - spacing;
const fillWidth = maxX - minX;
const fillHeight = maxZ - minZ;
check('long realm names keep natural proportions and a clear margin inside the realm spine',
  fillWidth <= 80.1 && fillWidth >= 79 && fillHeight > 0 && Math.abs(fillWidth / fillHeight - textAdvance / atlas.capHeight) < 0.02);
const outlineMesh = result.mesh.children[0] as THREE.Mesh;
const outlinePositions = outlineMesh.geometry.getAttribute('position').array as Float32Array;
let outlineMinX = Infinity;
let outlineMaxX = -Infinity;
let outlineMinZ = Infinity;
let outlineMaxZ = -Infinity;
for (let i = 0; i < outlinePositions.length; i += 3) {
  outlineMinX = Math.min(outlineMinX, outlinePositions[i]!);
  outlineMaxX = Math.max(outlineMaxX, outlinePositions[i]!);
  outlineMinZ = Math.min(outlineMinZ, outlinePositions[i + 2]!);
  outlineMaxZ = Math.max(outlineMaxZ, outlinePositions[i + 2]!);
}
check('dark outline expands beyond the fill on both axes', outlineMaxX - outlineMinX > fillWidth && outlineMaxZ - outlineMinZ > fillHeight);

const pixels = texture.image.data as Uint8Array;
let channelsMatch = pixels.length === atlas.width * atlas.height * 4;
let hasTransparentPixel = false;
let hasCoveredPixel = false;
for (let i = 0; i < atlas.alpha.length; i++) {
  const offset = i * 4;
  const coverage = atlas.alpha[i]!;
  if (pixels[offset] !== 255 || pixels[offset + 1] !== 255 || pixels[offset + 2] !== 255 || pixels[offset + 3] !== coverage) {
    channelsMatch = false;
    break;
  }
  if (coverage === 0) hasTransparentPixel = true;
  if (coverage === 255) hasCoveredPixel = true;
}
check('atlas RGB stays white while the original glyph coverage is stored in alpha', channelsMatch);
check('the texture contains both transparent background and covered glyph pixels', hasTransparentPixel && hasCoveredPixel);

result.dispose();
console.log(`MAP LABEL PROBE: PASS (${checks.length} checks)`);
