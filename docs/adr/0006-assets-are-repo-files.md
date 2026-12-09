# 0006 — Assets are repository files, not generated at runtime

- **Status:** Accepted
- **Date:** 2026-12-08
- **Context:** `src/render/assets/AssetFactory.ts` did not *draw* the world, it *built* it: every
  settlement, unit, bridge and tree was assembled at runtime from three.js primitives with
  `GeoBuilder` + `mergeGeometries`, and flags and coats of arms were painted pixel by pixel onto a
  `document.createElement('canvas')` and turned into a texture with `toDataURL()`/`CanvasTexture`. Map
  labels were drawn with the browser's own font onto a throwaway canvas. Result: no model could be
  changed without writing code, no asset could be reviewed, every machine produced different glyph
  shapes, and every session rebuilt the same geometry. The user's directive: **"there will be no
  generation from inside the Asset Factory"** — all models/graphics/files live in the repo as assets and
  the relevant layer's code uses them by **import**.
- **Decision:**
  1. Models live in the repo **as data**: `src/render/assets/kits.ts` — quantised geometry per
     culture × kind (int16 positions, int8 normals, palette index, LEB128 vertex stream).
     `AssetFactory` only **decodes** them and caches the GPU buffers; a missing key does not produce a
     silent fallback, it throws an error saying which file to add it to.
  2. Single-piece objects (selection sphere, fire, raft, battle ring, flag pole/cloth) also live in the
     same file as `prop.*`; scene code builds no primitives.
  3. Map labels come from a glyph atlas in the repo: `src/render/assets/font.ts` (DejaVu Serif Bold,
     ASCII 32–126, rasterised once, LEB128-packed). `buildLabelMesh` only lays glyph quads along a
     ribbon; it does not measure fonts and does not use a canvas.
  4. Flags/coats of arms are **markup**: `heraldry.ts` generates SVG from the `BannerDesign` data the
     simulation already owns (closed `pattern`/`emblem`/`border` sets). The flag cloth is a single image
     in the repo (`banner.png`); the owner colour and emblem are applied by the material/shader. No
     canvas, no `toDataURL`, no `CanvasTexture`.
  5. The generator script (`_genkits.ts`) is one-off and not committed: a generator left behind is
     runtime generation under another name.
- **Consequences:**
  - ✅ Changing a model is an asset change, not a code change; everything shows up in the diff and can
    be reviewed.
  - ✅ Deterministic appearance: glyph shapes and geometry do not vary by machine.
  - ✅ Smaller bundle and less startup work: `dist` 3.20 MB → 2.76 MB (−14%), no mesh building on the
    hot path.
  - ⚠️ `kits.ts` is ~1.4 MB of source (quantised, compressible); adding a new model grows the file.
  - ⚠️ Adding a new culture/kind needs work in two places: the kit key + the `assetprobe` check.
  - Reversal cost is high (the asset file is now the single source of truth), so the rule is wired into
    the gate: `scripts/architecture-check.sh` (`assets-not-generated`, `assets-no-canvas`) plus
    `scripts/assetprobe.ts` + `scripts/smoke/scene.ts`.
- **Related:** `docs/benchmarks/0016-repo-assets.md`, `.agents/skills/data-driven-assets/skill.json` §6.
