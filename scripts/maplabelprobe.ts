/** Regression probe for readable, alpha-masked realm-name meshes. */
import * as THREE from 'three';
import type { TerrainHeightfield } from '../src/engine/map/TerrainHeightfield';
import type { RealmLabel } from '../src/engine/map/BorderDissolver';
import { glyph, glyphAtlas } from '../src/render/assets/font';
import { buildLabelMesh } from '../src/render/scene/TerrainMeshBuilder';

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

const heightfield = { getHeight: () => 0 } as unknown as TerrainHeightfield;
const label: RealmLabel = {
  realm: 0,
  pole: { x: 50, z: 50 },
  points: [{ x: 0, z: 50 }, { x: 50, z: 50 }, { x: 100, z: 50 }],
  length: 100,
  thickness: 100,
};
const result = buildLabelMesh(label, 'ALDERMARK', new THREE.Color(0x9a3e8d), heightfield);
check('test realm label produces a mesh', result !== null);
if (!result) throw new Error('Test label could not be built.');

const texture = result.material.map;
check('label coverage is an RGBA diffuse map, not a red-only colour map',
  texture instanceof THREE.DataTexture && texture.format === THREE.RGBAFormat && result.material.transparent);
if (!(texture instanceof THREE.DataTexture)) throw new Error('Realm label diffuse texture is not a DataTexture.');

const atlas = glyphAtlas();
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
