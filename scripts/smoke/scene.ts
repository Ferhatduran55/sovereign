/**
 * Scene smoke: does the render layer actually build a world out of the repo assets?
 *
 * `boot.ts` proves the shell mounts, but it runs on the main menu — the settlement/unit/tree/bridge
 * meshes and the map lettering are only touched once a world exists. That gap is exactly where the
 * asset refactor could break silently (a missing kit throws inside the first `sync()`, and the user
 * gets a blank 3D view). This loads the scene module through Vite, decodes a few kits, builds a label
 * mesh, asserts the glyph atlas is sane, and builds the water surface from the world's own heightfield
 * (a broken Coastline module throws inside the first `loadGeometry()` and the player gets no sea).
 *
 * Run: npx tsx scripts/smoke/scene.ts
 */
import * as THREE from 'three';
import { installDom, rootEl } from './dom';

installDom({ mode: 'ok' });
const root = rootEl();

const { createServer } = await import('vite');
const server = await createServer({ configFile: false, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } });
const watchdog = setTimeout(() => {
  console.log('FAIL: scene smoke timed out');
  process.exit(1);
}, 45000);
watchdog.unref?.();

let failures = 0;
const check = (label: string, ok: boolean, detail = ''): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail && !ok ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

try {
  const assets = (await server.ssrLoadModule('/src/render/assets/AssetFactory.ts')) as typeof import('../../src/render/assets/AssetFactory');
  const font = (await server.ssrLoadModule('/src/render/assets/font.ts')) as typeof import('../../src/render/assets/font');
  const tmb = (await server.ssrLoadModule('/src/render/scene/TerrainMeshBuilder.ts')) as typeof import('../../src/render/scene/TerrainMeshBuilder');

  // 1. kits decode into real geometry
  const city = assets.kit('settlement.feudal.city');
  const pos = city.getAttribute('position');
  check('a settlement kit decodes to geometry', pos.count > 1000, `${pos.count} verts`);
  check('decoded geometry has normals and colours', !!city.getAttribute('normal') && !!city.getAttribute('color'));
  const stone = city.getAttribute('position').getY(0);
  check('coordinates are in world units (not raw int16)', Math.abs(stone) < 50, `y=${stone}`);
  const missing = (() => {
    try {
      assets.kit('settlement.does.not.exist');
      return false;
    } catch (e) {
      return String((e as Error).message).includes('missing asset');
    }
  })();
  check('a missing asset throws with a fixable message', missing);

  // 2. the factory is a loader: the same bone is shared, not rebuilt
  check('kits are cached (same geometry instance)', assets.kit('unit.feudal.spear.body') === assets.kit('unit.feudal.spear.body'));

  // 3. heraldry is markup, not a canvas
  const design = { primary: 0xc0392b, secondary: 0x2e6fd1, emblemColor: 0xf3e7c4, pattern: 'cross' as const, emblem: 4, border: 'plain' as const };
  const url = assets.crestDataUrl(design, 4, 64);
  check('crest is an svg data url', url.startsWith('data:image/svg+xml'));

  // 4. the map lettering comes from the committed glyph atlas
  const atlas = font.glyphAtlas();
  check('glyph atlas decodes', atlas.width > 0 && atlas.height > 0 && atlas.alpha.length === atlas.width * atlas.height);
  check('all printable ascii has a glyph', atlas.glyphs.length === 95);
  check('glyphs carry advances', atlas.glyphs.every((g) => g.adv > 0));
  const hfMod = (await server.ssrLoadModule('/src/engine/map/TerrainHeightfield.ts')) as typeof import('../../src/engine/map/TerrainHeightfield');
  const points = Array.from({ length: 40 }, (_, i) => ({ x: i * 8, z: Math.sin(i * 0.2) * 40 }));
  const hfLike = {
    getHeight: () => 10,
  } as unknown as Parameters<typeof tmb.buildLabelMesh>[3];
  const label = tmb.buildLabelMesh({ realm: 0, points, thickness: 24 } as unknown as Parameters<typeof tmb.buildLabelMesh>[0], 'Kingdom of Test', new THREE.Color(0xffffff), hfLike);
  check('label mesh is built from glyph quads', !!label && (label.mesh.geometry.getAttribute('position')?.count ?? 0) > 40);
  check('label mesh references the atlas texture', !!label && !!label.material.map && (label.material.map as unknown as { isDataTexture?: boolean }).isDataTexture === true);

  // 5. the coastal layer: the water mesh and the beach band come from one waterline extraction.
  //    Built on a real world (the coast is what the player sees), but a small one to keep the smoke fast.
  const gen = (await server.ssrLoadModule('/src/engine/map/WorldGenerator.ts')) as typeof import('../../src/engine/map/WorldGenerator');
  const coast = (await server.ssrLoadModule('/src/render/scene/Coastline.ts')) as typeof import('../../src/render/scene/Coastline');
  const geo = gen.generateWorld({ seed: 123456, provinceCount: 90, cityCount: 8, villagesPerCity: 2, realmCount: 4, light: true });
  hfMod.setActiveHeightfield(geo.hf);

  // 6. route overlays keep their pooled vertex buffers while the pointer/camera/UI updates. Sub-grid
  //    movement is visually stable; once the route moves enough to be seen, its geometry is refreshed.
  const arrowMod = (await server.ssrLoadModule('/src/render/scene/CampaignArrows.ts')) as typeof import('../../src/render/scene/CampaignArrows');
  const arrows = new arrowMod.CampaignArrows();
  const route = { key: 'probe-route', points: [{ x: 100, z: 100 }, { x: 160, z: 130 }], color: 0xffcc66, selected: true, dashed: false, width: 1 };
  arrows.begin();
  arrows.addArrow(route, 0, 240);
  arrows.end();
  const arrowMesh = arrows.group.children.find((child) => (child as THREE.Mesh).isMesh) as THREE.Mesh | undefined;
  const arrowPosition = arrowMesh?.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  const firstVersion = arrowPosition?.version ?? -1;
  arrows.begin();
  arrows.addArrow({ ...route, points: [{ x: 100.5, z: 100.5 }, { x: 160.5, z: 130.5 }] }, 1, 240);
  arrows.end();
  check('sub-grid route jitter does not rewrite arrow vertex buffers', arrowPosition?.version === firstVersion);
  arrows.begin();
  arrows.addArrow({ ...route, points: [{ x: 108, z: 100 }, { x: 168, z: 130 }] }, 2, 240);
  arrows.end();
  check('visibly moved route refreshes the pooled arrow geometry', (arrowPosition?.version ?? -1) > firstVersion);
  const ringEntry = { key: 'probe-ring', x: 220, z: 220, radius: 12, color: 0xffcc66, progress: 40 };
  arrows.begin();
  arrows.addRing(ringEntry, 0);
  arrows.end();
  const ringLine = arrows.group.children.find((child) => (child as THREE.LineLoop).isLineLoop) as THREE.LineLoop | undefined;
  const ringPosition = ringLine?.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  const firstRingVersion = ringPosition?.version ?? -1;
  arrows.begin();
  arrows.addRing(ringEntry, 1);
  arrows.end();
  check('ring animation does not rebuild terrain vertices every frame', ringPosition?.version === firstRingVersion);
  arrows.begin();
  arrows.addRing({ ...ringEntry, x: ringEntry.x + 6 }, 2);
  arrows.end();
  check('moving ring refreshes its terrain-draped vertex buffer', (ringPosition?.version ?? -1) > firstRingVersion);
  for (const child of arrows.group.children) {
    const object = child as THREE.Mesh | THREE.Line;
    object.geometry?.dispose();
    const material = object.material;
    if (Array.isArray(material)) material.forEach((m) => m.dispose());
    else material?.dispose();
  }

  const waterline = coast.buildWaterline(geo.hf);
  check('waterline texture is the heightfield grid', waterline.texture.image.width === geo.hf.n && waterline.texture.image.height === geo.hf.n);
  const water = coast.buildWaterGeometry(geo.hf);
  const wp = water.getAttribute('position');
  // A water vertex may only sit at (or below) a level that cell actually holds: sea level, a lake level,
  // or the shoreline crossing. "Above the ground" is the failure the player reported — a sheet of water
  // standing over the beach — so that is what is measured, not a sentinel lookup on dry nodes.
  const d = geo.hf.data;
  const nodeLevel = (k: number): number => {
    const ws = d.waterSurface[k]!;
    const h = d.heights[k]!;
    const river = Math.abs(d.flowX[k]!) > 0.02 || Math.abs(d.flowZ[k]!) > 0.02;
    if (!Number.isNaN(ws) && ws - h > 0.02 && !river) return ws;
    return h <= 0 ? 0 : Number.NEGATIVE_INFINITY;
  };
  let proud = 0;
  let overGround = 0;
  let deepest = 0;
  const n = geo.hf.n;
  for (let i = 0; i < wp.count; i++) {
    const x = wp.getX(i);
    const y = wp.getY(i);
    const z = wp.getZ(i);
    // The vertex is either a wet node (at that node's level) or a shoreline crossing between a wet node
    // and dry ground. Both are bounded by the highest wet level around it; nothing may sit above that.
    const gi = Math.round(x / geo.hf.cell);
    const gj = Math.round(z / geo.hf.cell);
    let top = Number.NEGATIVE_INFINITY;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const ii = gi + di;
        const jj = gj + dj;
        if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
        const level = nodeLevel(jj * n + ii);
        if (level > top) top = level;
      }
    }
    if (top > Number.NEGATIVE_INFINITY && y - top > 0.02) proud++;
    const gap = geo.hf.getHeight(x, z) - y;
    if (gap > 0.05) {
      overGround++;
      deepest = Math.max(deepest, gap);
    }
  }
  check('no water vertex rises above the water around it', proud === 0, `${proud}/${wp.count} too high`);
  check('no water floats above the ground it covers', overGround === 0, `${overGround}/${wp.count} over land, worst ${deepest.toFixed(2)} m`);
  const waterIndex = water.getIndex()!;
  const tri = waterIndex.count / 3;
  check('water mesh is clipped, not a full lattice', tri > 100 && tri < geo.hf.n * geo.hf.n * 2, `${tri} tris`);
  let downward = 0;
  let degenerate = 0;
  for (let i = 0; i + 2 < waterIndex.count; i += 3) {
    const a = waterIndex.getX(i); const b = waterIndex.getX(i + 1); const c = waterIndex.getX(i + 2);
    const ax = wp.getX(a); const az = wp.getZ(a);
    const bx = wp.getX(b); const bz = wp.getZ(b);
    const cx = wp.getX(c); const cz = wp.getZ(c);
    const normalY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    if (normalY < 0) downward++;
    else if (normalY === 0) degenerate++;
  }
  check('sea/lake triangles face upward so the water is visible from above', downward === 0, `${downward}/${tri} downward`);
  check('water mesh does not accumulate collapsed shoreline triangles', degenerate <= 8, `${degenerate} zero-area triangles`);
  // the distance channel: every dry node must read its distance to water, and never 0 (0 means "wet")
  const tex = waterline.texture.image.data as Uint8Array;
  let zeroDry = 0;
  let dry = 0;
  for (let k = 0; k < n * n; k++) {
    if (nodeLevel(k) > Number.NEGATIVE_INFINITY) continue;
    dry++;
    if (tex[k * 4] === 0) zeroDry++;
  }
  check('every dry node is marked wet-free in the coast texture', zeroDry === 0, `${zeroDry}/${dry} dry nodes read 0`);
} catch (e) {
  check('scene module loads', false, (e as Error).message);
}

void root;
clearTimeout(watchdog);
await server.close().catch(() => undefined);
console.log(failures === 0 ? 'PASS: scene smoke' : `FAIL: ${failures} check(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
