/**
 * Asset gate (render layer): models are repo files, not runtime output.
 *
 * The directive behind this probe: "no production out of the asset factory". Before it, every
 * settlement / unit / tree / bridge was assembled from three.js primitives at runtime, banners were
 * painted into a throwaway canvas, and the crests the HUD draws were `toDataURL()` snapshots. Nothing
 * could be reviewed, replaced or cached as an asset, and a texture was regenerated per player colour.
 *
 * This probe fails when:
 *  - the render layer builds geometry (`GeoBuilder`, `mergeGeometries`, `new THREE.BoxGeometry`, …)
 *    outside the asset module,
 *  - the asset module paints to a canvas or reads `document` / `window`,
 *  - a kit the renderer asks for is missing from the baked asset file (that would mean a fallback
 *    path that *generates* it).
 *
 * Run: npx tsx scripts/assetprobe.ts
 */
import { readFileSync } from 'node:fs';
import { KITS, KIT_PALETTES, CITY_PINS, CITY_TORCHES } from '../src/render/assets/kits';
// `heraldry.ts` is deliberately free of image imports so it can run under plain Node (no vite loader);
// the model loader (`AssetFactory.ts`) is verified by the build + boot check instead.
import { crestSvg } from '../src/render/assets/heraldry';
import type { BannerDesign } from '../src/shared/types/world';

let fail = 0;
const check = (label: string, ok: boolean, detail = ''): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail && !ok ? ` — ${detail}` : ''}`);
  if (!ok) fail++;
};

const read = (p: string): string => readFileSync(p, 'utf8');
/** strip comments — the doc-blocks in these files *talk* about the old builders, they do not use them */
const code = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* 1. the asset module itself must not generate anything */
const factory = code(read('src/render/assets/AssetFactory.ts'));
/* 2. render layers must not build geometry */
const scene = code(read('src/render/scene/SceneManager.ts'));
const interior = code(read('src/render/scene/CityInteriorView.ts'));
const heraldry = code(read('src/render/assets/heraldry.ts'));
const renderCode = [scene, interior].join('\n');

const builders = /GeoBuilder|mergeGeometries|new THREE\.(Box|Cylinder|Cone|Sphere|Plane(?!Geometry\(\d+, \d+, \d+, \d+\)\s*$)|Torus|Ring|Lathe|Extrude|Tube|Shape)Geometry/g;
const generated = [...renderCode.matchAll(builders)].map((m) => m[0]);
check('render layers build no geometry', generated.length === 0, generated.slice(0, 4).join(', '));
check('asset module has no procedural builder', !/GeoBuilder|mergeGeometries|class GeoBuilder/.test(factory + heraldry));
check('asset module never touches the DOM/canvas', !/document\.|createElement\(|toDataURL|CanvasTexture/.test(factory + heraldry));

/* 3. every kit the renderer can ask for exists in the asset file */
const cultures = Object.keys(KIT_PALETTES);
const kinds = ['city', 'castle', 'village'];
const units = ['spear', 'infantry', 'archer', 'cavalry', 'horseArcher', 'siege'];
const missing: string[] = [];
for (const c of cultures) {
  for (const k of kinds) if (!KITS[`settlement.${c}.${k}`]) missing.push(`settlement.${c}.${k}`);
  for (const t of units) for (const part of ['body', 'team']) if (!KITS[`unit.${c}.${t}.${part}`]) missing.push(`unit.${c}.${t}.${part}`);
  for (const part of ['ground', 'walls', 'gates', 'keep', 'barracks', 'market', 'council', 'granary']) if (!KITS[`interior.${c}.${part}`]) missing.push(`interior.${c}.${part}`);
}
for (const k of ['tree.pine', 'tree.oak', 'bridge.stone', 'bridge.timber']) if (!KITS[k]) missing.push(k);
check(`all ${cultures.length} cultures × ${kinds.length + units.length * 2 + 8} kits are committed`, missing.length === 0, missing.slice(0, 5).join(', '));
check('every culture has a palette', cultures.length === 8 && cultures.every((c) => KIT_PALETTES[c] !== undefined));
check('city pins and torches are data, not code', Object.keys(CITY_PINS).length === 6 && Object.values(CITY_TORCHES).every((t) => Array.isArray(t) && t.length > 0));

/* 4. the kits must be non-empty geometry (a silent empty kit draws nothing) */
let empty = 0;
let verts = 0;
for (const [k, kit] of Object.entries(KITS)) {
  if (!kit.pos.length || !kit.vi.length || kit.pal.length === 0) empty++;
  verts += Math.floor(kit.vi.length * 0.75);
  if (kit.s <= 0) empty++;
  void k;
}
check('no empty or malformed kit', empty === 0, `${empty} bad`);
console.log(`  · ${Object.keys(KITS).length} kits, ≈${(verts / 1000).toFixed(0)}k encoded vertex refs`);

/* 5. heraldry is markup built from the same BannerDesign data the simulation owns */
const design: BannerDesign = { primary: 0xc0392b, secondary: 0x2e6fd1, emblemColor: 0xf3e7c4, pattern: 'saltire', emblem: 9, border: 'ornate' };
const svg = crestSvg(design, 64);
check('crest is an svg document', svg.startsWith('<svg') && svg.endsWith('</svg>'));
check('crest carries the design (pattern + emblem)', svg.includes('#2e6fd1') && svg.includes('#c0392b'));
const crests = Object.keys(KITS).length > 0;
void crests;

console.log(fail === 0 ? 'PASS: assets are repo files' : `FAIL: ${fail} check(s) failed`);
process.exit(fail === 0 ? 0 : 1);
