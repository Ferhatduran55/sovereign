# 0018 — Coastline: the sea ends at the true waterline, the beach is not a grid edge

Date: 2026-12-09 · Scope: `src/render/scene/Coastline.ts` (new),
`src/render/scene/{SceneManager,TerrainMeshBuilder,TerrainShader,WaterAndWeather}.ts`,
`scripts/smoke/scene.ts`

## Complaint

> "At river mouths and along the coast the water sits in squares; there are square patches of land on the
> beach."

There were two separate bugs and both came from the same root: **the coast was snapped to the heightfield
cell edge**, not to the true waterline.

## Root cause 1 — the sea mesh was a cell grid

The sea was drawn as a lattice with a vertex at every heightfield node (`buildSeaGeometry`). Every cell
with `h ≤ 0` was entirely water, every other cell entirely land, and nothing in between. Result: the
visible edge of the sea drifted from the true zero contour by an average of **9.6 m**, worst case **12.0 m**
— in 5 m cells that is up to two cells. That is the "squares" seen everywhere along the coast.

Fix: `Coastline.ts` actually extracts the waterline. Marching squares over the `surface − ground` field; the
intersection point is interpolated **between ground height and the water level** (not by depth ratio —
a depth ratio hugs the wet corner and pulls the sea several metres back from the beach). Vertices are
welded by corner/edge key, so the mesh is indexed and crack-free.

## Root cause 2 — the beach was painted from height

`TerrainShader` painted the beach with an `h < ~2 m` test. **Every** land triangle within 12 m of the coast
turned pale sand at the same time; because triangle edges are straight, square patches appeared.

Fix: the beach is now a **distance**: `Coastline` produces a texture from the same extraction
(R = distance to water in dm, G = depth in dm) and the shader paints a constant-width band that follows the
coast, using `smoothstep(2.2, 3.4 + 1.2·n0, shoreDist)`.

## Measurement

| Measurement | Before | After |
| --- | --- | --- |
| Coast edge error (average / worst) | 9.58 m / 11.98 m | **2.19 m / 3.54 m** (theoretical bound: half a cell) |
| Land vertices above the water plane | 43 % below | **0** (worst 0.00 m) |
| Fully wet cell coverage | — | **4,782 / 4,782**, uncovered 0 |
| Fully dry cell overflow | 38 | **0 / 6,455** |
| River ribbon coastal overflow | 85.6% | **8.3%** (the rest: the upper bank on a steep slope) |
| Sea mesh | 48,422 verts / 93,782 tris (lattice) | 48,469 verts / 93,766 tris (contour) |
| `buildWaterline` + `buildWaterGeometry` | — | 46 ms + 183 ms |
| `dist` | 2,766.54 kB / 857.04 kB gzip | 2,766.45 kB / 857.03 kB |

## Real bugs found

1. **Marching-squares case 11 cut the wrong edge.** With A, C, D wet and B dry, the intersection was put on
   B–C and C–D — but the dry corner is **B**, so the cut should be A–B and B–C. That bug used the **dry
   corner as the vertex** in every single-dry-corner cell: water climbed up the shore. Coverage counting
   could not catch it (the wet/dry counts stay correct); the check "no vertex may be higher than the water
   around it" caught it.
2. **The chamfer distance mixed two passes** (part of the row in the forward pass was read from the raw
   grid) → a stale 5 m shelf on straight coastal rows. The two passes now read only the previous row.
3. **The river profile was mistaken for a water surface.** `carveRiver` writes a *descending* level into
   river nodes (5.02 → 3.86 → 2.65 → …). A flat per-cell cover turned that profile into a 5 m water step
   above a 0.7 m beach. River nodes (already marked by the heightfield's `flow` vector) are now excluded
   from the cover, and the river ribbon follows them. This is consistent with the simulation too:
   `Pathfinder` treats a river as its own feature, not as "water".

## Verification

`npm run verify -- --fast` **PASS** · determinism `e9dc750842175f85` (123456/5 years, both runs the same;
the second seed `a8b8945c0c9433b9`) — **unchanged**, because this work is entirely in the render layer.
`scene smoke` 18 checks (5 of them coastal: texture grid, vertex level, no water above land, clipped mesh,
a dry node reads 0).
