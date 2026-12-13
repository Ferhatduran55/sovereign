# PROJECT SOVEREIGN — MASTER BUILD PROMPT (v1)

> **How to use this file.** Paste it whole into a fresh agent session that has the repository checked
> out. Every requirement below is a measurable gate, a named artefact, or a stop condition: read the
> directives once, build against the acceptance gates continuously, and do not declare the build
> complete until every gate in §16 passes on a real browser.
>
> **Who executes it.** The owner wrote this for **GPT Astra 6.3** as the intended executor. Nothing in
> the text names a vendor or a model: the contract is written against the repository, so it still holds
> on any competent agent with a shell, a browser and the patience to run the probes.
>
> This prompt **supersedes** the earlier art rules (ADR-0006 "no runtime generation") and the old
> phase plan's rendering assumptions. Where this document and any older doc disagree, this document
> wins — but the older doc must be **updated, not ignored** (§0.4).
>
> Product owner's decisions for this build:
> - **Scope:** a full rebuild of the game (renderer, presentation, and the systems this prompt names).
> - **Graphics:** three.js + **WebGPU** renderer with a WebGL2 fallback that still ships a playable game.
> - **Art target:** photoreal-leaning.
> - **Content production:** **procedural asset pipeline** (models are authored by code we own and run
>   *offline at build time*, then shipped as baked, committed files).
>
> The engine part that already exists is not thrown away because it is "old". It is thrown away where
> and only where this prompt replaces it, and everything that survives must keep its gates green.
>
> **One-page brief (if you read nothing else).** Rebuild Project Sovereign as a photoreal-leaning,
> browser-native 3D grand-strategy simulation on three.js + WebGPU (WebGL2 fallback), with a
> deterministic worker simulation behind it and an offline procedural asset pipeline that bakes all
> models, textures, audio and heraldry into committed packs. Ship it in vertical slices (strata → life →
> systems → expression → hardening), keep every existing gate green (determinism, save migrations,
> system registry, layer rules, TR/EN, design tokens), close the war/economy/court loops the previous
> analysis already proved broken, and accept nothing as done without a probe output, a screenshot, and
> a before/after benchmark. The full contract follows; §16 is the exit door.
>
> **What "done" means in one sentence:** a stranger opens the page in a current desktop Chrome/Edge,
> reads a legible photoreal-leaning 3D continent, takes a throne by siege in real time with real
> logistics, watches an institutional/dynastic simulation that reacts to them, and can close the
> browser and resume — with no blank screen, no silent divergence, and every claim in the final
> report backed by a command output copied into `docs/benchmarks/`.

---

## 0. Ground rules (read before anything else)

### 0.1 The product in one paragraph

Project Sovereign is a **browser-native 3D grand-strategy simulation with a real-time campaign clock**:
a deterministic institutional world (dynasties, legitimacy, factions, armies, sieges, supply, a
treasury that arrives by caravan, a divan that governs provinces, at most eight cultures) rendered as
a continuous, camera-driven 3D world from a near-map view down to a besieged gatehouse. It plays at
10 ticks per in-game day, pauses the simulation but not the camera, and never shows a spinner where a
readable screen belongs.

### 0.2 Prime directives (numbered so the report can cite them)

1. **One authority.** The simulation runs in a Web Worker and owns all game state. The main thread
   mirrors it, interpolates it, and draws it. No frame may mutate authoritative state.
2. **Determinism is non-negotiable.** Same seed + same version = bit-identical world hash at any tick.
   All randomness in the simulation flows through the seeded `Rng`. No wall clock, no `Math.random`,
   no locale-dependent ordering inside `engine/`.
3. **Simulation and art are decoupled.** Adding a model, texture, biome rule or dress never changes a
   game number; changing a game number never requires re-baking an asset.
4. **Assets are owned bytes, not vendor lock-in.** Models, textures, glyphs and sounds are produced by
   *our* pipeline, committed to the repository, versioned, and loaded by the runtime — never fetched
   from a third-party CDN at runtime, never generated on the player's device during play (§6).
5. **Sixty frames or a stated reason.** The frame budget is a product feature. Every visual system
   declares its cost tier and degrades on a named schedule (Ultra → High → Medium → Low) instead of
   dropping frames silently.
6. **A blank screen is a defect worse than any crash.** Every boot path has a readable failure state
   (already true today; keep it true).
7. **Text is data.** Every player-visible string goes through `t('key')`; every number that appears in
   text is a parameter supplied by `data/` or `engine/content/balance/`. Turkish and English land in
   the same commit.
8. **A claim without a command output is fiction.** Balance, performance, visual and network claims
   are recorded as before/after tables in `docs/benchmarks/` with the command that produced them.
9. **Subtract before you add.** A new system must either replace a weaker one or prove it closes a
   loop that exists in the design doc. No parallel systems doing the same work.
10. **The interface is institutional.** Menus, panels and tone ("our house", not "I") are part of the
    design (§10). No emoji, no scaffold prose.

### 0.3 What this build supersedes (and what it must not break)

| Area | Status in this build |
|---|---|
| ADR-0006 ("assets are repo files, no runtime generation") | **Superseded** by ADR-0008 (§6). The new rule is *offline procedural production, baked to repo files*; runtime generation stays banned **except** for the enumerated exceptions in §6.1. |
| Old phase plan's renderer (single-file bundle, all-in-one Vite output) | Replaced by the streaming world + tiered asset packs (§5, §7). |
| Determinism contract (ADR-0005), save migration discipline, system registry admissibility (ADR-0004), data/balance split (ADR-0003), UI store model (ADR-0001), Firebase control plane (ADR-0007) | **Kept.** They are gates, not history. |
| `docs/oyun-iyilestirme-analizi.md` backlog (P0-1…P3) | **Kept as requirements.** §9 turns them into acceptance criteria. |
| Multiplayer (host-authoritative WebRTC, ≤5 guests) | Kept; must not regress while the renderer is rebuilt. See §12 for the wire-protocol rules and §14 for the re-verification gates. |

### 0.4 Documentation duty

Anything this build changes in a contract gets its own ADR in `docs/adr/` (use the template) and its
own before/after benchmark in `docs/benchmarks/`. Anything this build changes in behaviour gets a line
in `docs/status/current-phase.md`. A contract that is no longer true is a bug; delete or supersede it
in the same commit that makes it false.

### 0.5 Working method

- **No giant-bang rewrite.** Land vertical slices (§4). After every slice, `npm run verify` must pass
  and the phase status must be updated. Ten green slices beat one heroic red merge.
- When you are uncertain about a product question, write down the two options, pick the one that
  keeps §0.2's directives, implement it, and record it as an ADR — do not stall.
- Record your own measurements. The values quoted in this prompt (bundle sizes, hashes, KPI bands) are
  the *state of the tree at the time this prompt was written*; they are context, not targets. Re-measure
  before you argue.
- **Your first 30 minutes, in order:** (0) `npm install` at the root **and** `npm --prefix functions install`,
  or two verify stages will fail for a reason that has nothing to do with your change; (1) run
  `npm run verify -- --fast` and record the result; (2) read
  `AGENTS.md` §2–§5 and the system registry; (3) run `npm run determinism -- 5 123456` and write the
  hash down; (4) read `docs/status/current-phase.md`; (5) open `src/render/scene/SceneManager.ts` and
  `src/app/Game.ts` and trace how a world gets drawn; (6) create the ADRs you will supersede
  (0008/0009/0010 as *Proposed*), then start A1. Do not touch balance before A-series gates pass.

---

## 1. Current state — what exists at the moment this prompt starts

This section exists so the agent does not re-derive the repository from scratch. Verify it, then
build on it. If something below is no longer true when you start, say so in the report.

| Fact | Value at prompt time |
|---|---|
| Stack | TypeScript 5.9 strict, Vite 7 (single-file plugin), React 19 only as a mount shell, three.js r187, Tailwind only through the design system, no test runner |
| Source size | ≈33k lines across `src/{shared,data,engine,render,ui,app}` |
| Simulation | Web Worker, 10 TPS, ordered system registry (tick / daily / monthly), seeded `Rng`, save format **v12** with migration steps from v3 upward |
| World | 1600×1600 unit heightfield (321²), Delaunay province graph (~307 provinces), mountain chains, eroded rivers, lakes, roads, bridges, fords, 8 cultures, realm/culture naming lexicons |
| Content | 196 baked kits: 8 cultures × 15 (3 settlement models + 12 unit kits) = 120; 8 cultures × 8 city-interior parts = 64; 2 trees + 2 bridges + 8 props = 12. Data: 5 buildings, 8 edicts, 10 war-council doctrines, 8 cultures |
| Combat | lanes + flanking + shattered retreat + overrun; sieges with starvation/assault modes, wall HP, breach, grace days; supply and attrition |
| Economy | prosperity pool, tax heat, held-tax → **caravan delivery**, Divan automation, roads-with-a-price (`roadCostFor`), bridges, village migration |
| Diplomacy | relations, wars with warscore, treaties (alliance, NAP, trade, truce, vassal), coalitions, offers, infamy |
| Dynasty | characters with 10 traits, ageing, heirs, succession crises, bailiffs/governors |
| Renderer | three.js WebGL2, shader terrain with political/supply/diplomacy modes, borders, fog-of-war grid, realm label ribbons from a baked glyph atlas, weather, instanced armies, city-interior close-up, torch particles, day/night, 4-tier zoom |
| UI | plain-DOM panels on an observable store; Cinzel/EB Garamond embedded; design tokens single-source; 3 surface tiers; 49 glyphs; TR/EN ~1.0k keys; i18n parameters bound from engine values |
| Verification | `npm run verify` = 37 stages: typecheck → build → arch → UI/network probes → Firebase Functions build/emulator typecheck → bootcheck (4 WebGL modes) → frame-loop containment → scene smoke → determinism → balance probes → migration probes; `--fast` skips the long runs. Measured at prompt time: `--fast` PASS after `npm install` **and** `npm --prefix functions install` (the functions workspace has its own lockfile; a bare root install leaves two stages red) |
| Multiplayer | host-authoritative WebRTC over DataChannels, LAN copy/paste + Firebase invite-only rooms, lobby → match, delta replication, fog-filtered guest projection, session quality telemetry |
| Known balance truth | Measured 2026-12-12 by `npm run victoryprobe`: `sovereignty` wins at year 51.7, `throne` at year 15.5 (the free-throne problem), **`conquest` still reaches no victory in 150 years** even though one realm holds 53% of provinces. Determinism at 5 years, seed `123456`: `67f0e36424df7b49` (the status file still quotes `039dcc23f2a861d3` — the discrepancy is exactly why you re-run instead of trusting a doc) |
| Known gaps | no test framework beyond probes; mobile is "works" not "designed"; no audio assets (the synth engine is procedural); no replay/observer; no mod surface; the production build is a single `dist/index.html` of 3,633,421 bytes (1,182,338 gzip) — measured, not estimated |
| App entry | `src/main.ts` → `src/app/Game.ts` → worker `engine/sim/workerEntry.ts`; draw path `render/scene/SceneManager.ts` (1.4k lines), HUD `ui/HudOverlay.ts` (870 lines) |

**The one structural thing you must notice:** the current renderer is a *map with miniatures on it*.
This build turns it into a *world with a camera*. That is the difference between "a nicer 2D strategy
game" and "the game the owner asked for".

---

## 2. Non-negotiables of the rebuild

1. **Keep** the layer contract (`shared` → `data` → `engine/content` → `engine` → `render`/`ui` → `app`)
   and its automated enforcement. The rebuild moves files; it does not erase boundaries.
2. **Keep** determinism, save migration discipline, the system registry's explicit order, and the
   "one door for money / one writer for an order" rules from `AGENTS.md` §7.2.
3. **Keep** boot resilience and the typed failure screens.
4. **Keep** the design-system single-source rule (tokens/glyphs) and the no-emoji/no-inline-hex rule.
5. **Keep** TR/EN parity and no-numbers-in-text.
6. **Replace** the monolithic single-file bundle with a **streaming, multi-pack** delivery (§7) — the
   old single-file trick is why the game is one 3.6 MB document, and it is incompatible with
   photoreal-quality assets.
7. **Replace** the "no generation anywhere" art rule with **offline procedural production** (§6).
8. **Replace** the 2.5D map-as-board renderer with a **continuous world** (§7): terrain relief that
   reads as terrain at every zoom tier, water with a shoreline you can walk to, forests that are
   forests, settlements you can enter, and an atmosphere (haze, sun, weather, night) that changes the
   picture without changing the rules.
9. **Add** what a photoreal-leaning strategy game needs and the tree lacks: physically based
   materials with authored textures, atmospheric scattering, cascaded shadows, volumetric-ish haze,
   HDR tone mapping with a filmic curve, temporal stability, and a gradeable post stack — all with
   explicit cost tiers.
10. **Add** the gameplay loops the analysis already demanded but the build never closed, at the
    depth of an institutional simulation, not as a skin (§9).

---

## 3. Definition of "photoreal-leaning 3D" in a browser (so we argue about the right things)

Photorealism in a real-time browser game is not "more polygons". It is the following nine things, in
order of visual return. Every one of them gets a named subsystem, a cost tier, and a probe.

| # | Ingredient | Why it reads as real | Our implementation contract |
|---|---|---|---|
| 1 | **Material response** (PBR) | Surfaces catch light differently: wet river stone, dry plaster, polished bronze, old wool | Authored 4-channel PBR maps (albedo/ORMS/normal/height) for the materials that fill the screen: terrain splat layers, stone, plaster, timber, metal, cloth. MeshPhysical/Standard everywhere; no `MeshBasicMaterial` on world surfaces. |
| 2 | **Lighting & atmosphere** | The air is visible; distance lowers contrast and cools colour | Skydome with Rayleigh/Mie scattering, sun elevation/ azimuth from the season+day clock, height fog, aerial perspective per distance band, true night with moon and star field, and local light contributions (torches) in the dark |
| 3 | **Shadows & contact** | Objects sit *on* the ground, not above it | Cascaded directional shadow maps (3–4 cascades to 400+ world units), contact darkening (SSAO or GTAO) on structures/armies, soft PCF, and shadow cadence per quality tier |
| 4 | **Micro-detail density** | Real terrain has small-scale variation | Tiled detail normals + macro variation, terrain splatting across 5+ ground families, scattered instanced rock/grass/cliff props, triplanar detail on steep slopes |
| 5 | **Water as a body** | Water is never a flat colour | Gerstner-wave shoreline with foam band, depth-based colour + refraction tint, roughness variation, flow maps on rivers, lake stillness, sun glitter; no "blue plane" |
| 6 | **Vegetation & wind** | Forests move and have silhouettes | Instanced tree variants with wind vertex animation + billboard far LOD, forest-floor darkening, autumn/winter palettes, snow on canopy at winter in highlands |
| 7 | **Settlements & architecture** | Cities are made of *buildings*, not a single mesh | Modular architecture kit (walls, towers, gates, houses, keeps, markets, docks, fields) assembled from province data, with culture-specific material palettes, lit windows at night, smoke columns, pennants; a close-up tier you can walk a courtyard in |
| 8 | **Armies & life** | Scale is legible: banners, files, dust, campfires | Formation rendering (blocks with real spacing), billboard soldiers at distance, animated low-poly soldiers up close, dust trails on march, camp tents + fires while encamped, siege engines at the walls |
| 9 | **Image finishing** | Camera + grade unify the frame | ACES-style filmic tone mapping, exposure adaptation (optional), lens dirt off, subtle bloom on embers/windows, colour grade by season and war-state, vignette only in photo mode, DPR cap, TAA-lite history clamp, sharpening off (it fights AA) |

**Rule for judging pictures:** a screenshot is acceptable when (a) a first-time viewer can tell the
season, (b) terrain relief reads from the sun direction, (c) settlements have a silhouette and light
sources distinct from terrain, and (d) at least two material families are distinguishable at 10 m
equivalent distance. You will produce exactly these screenshots in §16 (gate 4) and hand them back per §17.

---

## 4. Delivery plan — vertical slices, each one shippable

Every slice ends with: code merged, `npm run verify` green, `docs/status/current-phase.md` updated,
and a benchmark note if a number moved. Do not start a slice before its predecessor's gates pass.

### Phase A — Strata: the render substrate (no gameplay change)

| Slice | Deliverable | Gate |
|---|---|---|
| A1 | **Renderer boundary**: a `WorldRenderer` interface with two backends (`three-webgpu`, `three-webgl2`) chosen at boot by capability probe; `FatalScreen` gains a "WebGL2 fallback active" informative state | bootcheck extended to 6 modes (webgpu-ok, webgpu-missing→webgl2, both-missing, device-lost, context-restored, stall) |
| A1b | **Node-based materials are the contract.** `WebGPURenderer` needs three's node material system (`WebGPURenderer` + `MeshStandardNodeMaterial`/TSL); the WebGL2 backend consumes the same node graphs through three's WebGL fallback path. Decide once, document it in ADR-0009, and forbid untyped `onBeforeCompile` shader surgery for anything that must run on both. The existing `SceneManager` shader hacks migrate to node materials or are deleted. | `materialParityProbe`: every material renders on both backends with identical inputs; `bootcheck` proves it |
| A2 | **Build pipeline**: Vite switches from single-file to code-split + asset packs; `index.html` loads a shell < 300 kB gz; deterministic asset manifest with content hashes; three.js splits cleanly (core + `addons` + WebGPU node modules) so a WebGL2-only browser does not download the WebGPU build and vice versa | build size report + first-paint budget check in `verify`; a per-backend chunk report |
| A3 | **Material library**: offline PBR texture generator + committed maps for the first families (grass, dirt, rock, sand, snow, stone, plaster, timber, metal, cloth); ORMS packing documented | `textureprobe`: every material family has all 4 maps, dimensions power-of-two, no runtime canvas |
| A4 | **Atmosphere & light**: skydome scattering shader, sun path, height fog, aerial perspective, night lights; settings wired to quality tiers | visual probes (`shotprobe` adds a night + a dawn frame) + screenshot review |
| A5 | **Terrain v2**: splatted ground shader (5 layers + triplanar detail), macro variation, slope-aware blending; contours and political overlays re-implemented on top | frame-time benchmark at 3 zoom tiers; `terrainSmokeProbe` asserts shader variants compile on both backends |
| A6 | **Water v2 + coastline**: Gerstner shoreline, foam, depth colour, flow-mapped rivers, lake mode | scene smoke additions; the coast is walkable at tactical tier |

### Phase B — Life: the world above the substrate

| Slice | Deliverable | Gate |
|---|---|---|
| B1 | **Vegetation**: instanced tree variants (4 species × 3 growth stages) with wind + far billboards, density masks from biome/moisture, seasonal palette swap | draw-call budget probe: ≤ 12 calls for all vegetation at any tier |
| B2 | **Settlement architecture kit v2**: modular wall/tower/gate/house/keep/market/dock/field pieces, assembled per province kind + development level + culture palette; damage state for sieges | `settlementProbe`: every settlement kind × culture × level assembles with 0 missing pieces; night windows light in war-free provinces |
| B3 | **Army rendering v2**: formation blocks with real spacing, banner + unit mix from `Army.slots`, march dust, camp visuals, siege engine silhouettes | `armyVisProbe`: 100 armies × 4 formations under the draw-call budget |
| B4 | **City interior 2.0**: courtyard walkthrough at the `city` zoom tier, clickable buildings keep their pins, doors/interiors stub-level (one interior per culture for v1) | `interiorProbe`: 6 clickable buildings resolve, camera collision works, exit restores tier |
| B5 | **Weather & time**: rain with ripple response, snow with accumulation tint, storms with cloud density, day/night cycle affecting windows/torches/armies' fires | screenshot set at 4 seasons × 2 times of day |

### Phase C — Systems: the institutional simulation

| Slice | Deliverable | Gate (§9 for detail) |
|---|---|---|
| C1 | War-score & occupation → annexation loop; war goals at declaration; warscore UI | `simprobe` reaches its target band; `victoryprobe` makes conquest reachable |
| C2 | Factions, legitimacy, estates, dynasty events (feast, duel, plot, marriage, education) | `courtProbe` (new) + determinism |
| C3 | Naval movement: coastal transport, straits, blockades, naval supply | `navalProbe` (new); pathfinder handles land+sea |
| C4 | Trade routes & markets (node graph, goods, blockade effects) | `tradeProbe` (new); economy KPIs re-benchmarked |
| C5 | Siege 2.0: postures and methods (§9.2), wall breach geometry, relief timing, sortie | `siegeholdprobe` extensions |
| C6 | Replay verifier: record seed + command log + periodic hashes; re-simulate and diff | `replayProbe` (new) — a 20-year replay must reproduce the same hash |

> C-slices are **balance-changing**. Each one must run the 30-year KPI harness on 3 seeds, record a
> benchmark entry, and add its KPI band to the harness's expectations table.

### Sequencing traps (learned from this repository's own history — avoid them)

1. **Do not rewrite the simulation while rebuilding the renderer.** The worker is the only part of
   this project with years of debugging baked into it. Phase A/B must leave `engine/` alone except for
   the read-only fields the renderer needs. C-slices start only after the new renderer boots a real world.
2. **Do not tune balance against a broken renderer.** The old KPIs were measured on a headless harness;
   keep using that harness for balance, never the frame rate.
3. **Do not let two asset pipelines coexist.** When the new pipeline lands, the old `kits.ts` path is
   deleted in the same slice and `assetprobe` is rewritten to guard the new one. A half-migrated asset
   layer is how a game ends up with two looks.
4. **Do not accept "it looks better on my machine".** Every visual claim goes through the reference
   scene set and the quality tiers.
5. **Do not lose the fallback.** A player without WebGPU must still get the full game; if you find
   yourself writing a feature only for WebGPU, either implement the WebGL2 path or declare it a
   photo-mode-only effect and gate it visibly.

### Phase D — Expression: UI, audio, camera, onboarding

| Slice | Deliverable | Gate |
|---|---|---|
| D1 | **UI v2**: same tokens, but a world-aware HUD (contextual unit cards, command ring, siege panel with the posture/method model of §9.2, wartime ledger, chronicle as an illustrated scroll), 3-tier surfaces retained | `uidomprobe` extended; `design` plates regenerated |
| D2 | **Camera & feel**: smooth anchored zoom with collision-aware rise, march-follow, cinematic "war room" idle camera in pause, shake budgets | `cameraProbe` (new) |
| D3 | **Audio**: layered ambience (wind/forest/sea/city), positional siege/battle, music stings at major events; all offline-produced audio assets, no runtime synth in the final mix | `audioProbe` (asset presence + mixer graph) |
| D4 | **Onboarding**: a 10-minute first-reign tutorial that teaches by playing (first tax caravan, first build, first war council, first siege) | `tutorialProbe` (state machine) |
| D5 | **Photo mode + replay viewer** | screenshots + `replayProbe` reuse |

### Phase E — Hardening, scale, release

| Slice | Deliverable | Gate |
|---|---|---|
| E1 | Performance hardening: frame-time p95 targets on the reference machine profile, memory ceilings, pack load times | `perfProbe` writes a table |
| E2 | Mobile/touch layout for the whole HUD + 30 fps tier | `mobileprobe` extended |
| E3 | Multiplayer re-verification on the new renderer (host + 2 guests, headless Chromium) | phase-4 probes green |
| E4 | Save version bump + migration path, replay compatibility statement, release checklist | `migrateprobe` + `replayProbe` + `savecompatProbe` |
| E5 | Documentation: ADR-0008 (assets), ADR-0009 (renderer boundary), ADR-0010 (sim additions), README/status rewrite | docs review |

---

## 5. Architecture of the rebuilt client

```
main thread (browser)                                        worker (deterministic)
┌───────────────────────────────────────────────────────┐    ┌──────────────────────┐
│ boot: capability probe → asset warm-up → menu → world │    │ workerEntry          │
│                                                       │    │  advanceTick()       │
│   Commands ───────────────────────────────────────────────▶  commands.ts         │
│                                                       │    │  ordered systems      │
│   ClientWorld (mirror) ◀──────── delta packets ──────────────  delta.ts           │
│        │                                              │    └──────────────────────┘
│        ▼                                              │
│   WorldRenderer  (interface, §5.1)                    │
│     ├─ WebGPU backend   ← primary                     │
│     └─ WebGL2 backend   ← fallback, feature-complete  │
│        │                                              │
│        ▼                                              │
│   SceneGraph + assemblers (settlements, armies, geo)  │
│   + env (sky, weather) + post (grade)                 │
│        │                                              │
│        ▼                                              │
│   FrameLoop (self-stopping) → Present + UI (plain DOM)│
└───────────────────────────────────────────────────────┘
              AssetRegistry: committed packs, decoded lazily (no network at play time)
```

### 5.1 Renderer boundary (new ADR-0009 territory)

- `render/world/WorldRenderer.ts` defines the interface: `init(canvas, quality)`, `setWorld(packet)`,
  `applyDelta`, `setCamera`, `render(frame)`, `pick(ndc)`, `dispose()`.
- Two backends implement it. **Feature parity is a release gate**: the WebGL2 backend may be cheaper
  (2 shadow cascades, half-rate clouds, no volumetric haze) but must never be missing a world
  feature. The capability probe writes which backend is active into the HUD's system line and into
  the telemetry event stream.
- Backends may share code, but a `three` dependency may not leak *above* the boundary: `render/scene`
  code talks to `WorldRenderer`, not to `WebGPURenderer`/`WebGLRenderer` internals.

### 5.2 What stays where

- `engine/` keeps its purity: no three, no DOM, no wall clock.
- `render/` gains sub-layers: `world/` (renderer boundary), `materials/` (PBR library), `env/`
  (sky/atmosphere/weather), `geo/` (terrain/water/vegetation), `settlements/`, `armies/`, `fx/`
  (particles, decals, dust), `post/` (tone map, bloom, grade).
- `ui/` stays plain DOM on the observable store; it may ask the renderer for a snapshot frame but
  never mutates the scene directly (go through `GameApi`).
- `app/` is the composition root and owns boot order: capability probe → asset warm-up → menu →
  loading → world.

### 5.3 Scenario requirements the old architecture could not meet

- **Streaming.** The world is one continuous map; geometry and textures must page in by camera
  proximity. Terrain is chunked (16×16 chunks over the 1600-unit map), each with its own mesh + splat
  weights + collision height data, loaded in a ring around the camera with LRU eviction. The
  heightfield remains authoritative and deterministic; only its *tessellation* is streamed.
- **Decimation.** Strategic-tier meshes are decimated LODs of the same heightfield, not a second
  generator. Chunk seams are stitched (skirts or matching edge vertices); a visible seam fails the
  visual gate.
- **Budgets.** Named budgets, enforced by probes: terrain chunks ≤ 90 draw calls, vegetation ≤ 12,
  settlements ≤ 60, armies ≤ 40, effects ≤ 30; UI overlay is DOM and independent. Frame budget:
  16.6 ms at 1080p on the reference profile for High; 33 ms for Medium.
- **Determinism of appearance.** Two machines with the same settings see the same world: scatter
  placement (trees, rocks, drift) is a pure function of `world seed × chunk id`, never a per-frame RNG.
- **Picking.** Ray-picking must keep working at every tier (a click on a soldier at tactical tier
  selects its army; a click on a gate at city tier opens the settlement), and a pick must never
  penetrate fog: a hidden enemy settlement is not a valid hit. The existing `PickHit` priority list
  is the skeleton to extend.
- **Host authority on the wire stays untouched.** The renderer is a consumer of `ClientWorld` and
  `DeltaPacket`; if a new effect needs data the delta does not carry, that is a protocol change with
  a version bump, not a client-side guess.

---

## 6. Procedural asset pipeline — the contract that replaces ADR-0006

The owner asked for the highest-quality 3D and for models produced by generation. The honest, durable
way to do both is: **we own the generators, we run them offline at build time, and we ship the bytes.**

### 6.1 The rule

- **Runtime generation is banned** in `src/` except (a) shader noise functions inside the material/
  environment shaders (documented and counted), (b) the deterministic scatter of already-authored
  asset instances per world seed, (c) UI CSS.
- **Offline generation is mandatory** for every model/texture/sound/vegetation/architecture piece. The
  generators live in `tools/assetgen/` (Node/TypeScript), are run at **build time** by
  `npm run assets`, and their committed parameters mean a fresh `git checkout` + `npm run assets`
  reproduces byte-identical output (the manifest hash is the check).
- Every generated asset is **reviewable as a committed file**: a GLB, a PNG/KTX2 set, a JSON
  descriptor. Nothing enters the repo that a human cannot open and inspect.

### 6.2 The generator toolkit (build these)

| Tool | Produces | Notes |
|---|---|---|
| `terrain-splat` | 5-layer splat weight export + detail normal tiles | driven by the existing biome/moisture fields |
| `pbr-forge` | tileable PBR map sets (albedo, ORMS, normal, height) | procedural noise stacks + hand-tuned parameters per material family; deterministic seed |
| `arch-kit` | modular architecture pieces (wall/gate/tower/house/keep/market/dock/field) per culture | parameterised massing + trim detail; exports quantities that the settlement assembler reads |
| `unit-forge` | soldier & animal low-poly rigs with LODs + team-colour mask | one rig per culture weapon style; palette from culture data |
| `tree-forge` | tree species × growth × season tint mask, wind-ready | billboards generated from the 3D at import time |
| `sound-forge` | ambience beds, siege/battle one-shots, music stings | offline rendering to OGG; no runtime synthesis in the final mix |
| `flag-forge` | heraldic cloth variants at 4K with weave normal | replaces the current tinted-cloth trick |
| `font-bake` | the existing glyph atlas, extended to the new UI needs | keep the no-runtime-font rule |

**Generator contract (all tools):** a fixed `seed` in the tool's config; output written under
`public/assets/` with a `*.manifest.json` entry (id, hash, pack, tier, deps); no network access; no
GPU dependency (CPU rasterisers only, so CI can reproduce a bake); a `--check` mode that re-generates
into a temp dir and diffs hashes. `npm run assets:check` runs the `--check` mode for every tool and is
part of `verify` in `--fast` mode.

### 6.3 Quality bar for generated art

- **Silhouette test:** at 1 px-per-metre zoom, every unit type is distinguishable by silhouette.
- **Material test:** every material family has ≥ 2 authored micro-variants so a wall is not one texture
  repeated eight times.
- **Seam test:** tileable maps have zero visible seam at 4K and at 25% scale (mip check).
- **LOD test:** LOD0→LOD2 transition delta under 1.5% of screen area flicker in a moving camera probe.
- **Scale test:** a gatehouse is 1.2–1.4× the height of a two-storey house; soldiers read at 1.75 m.

### 6.4 Asset registry & packs

- A manifest (`assets.manifest.json`) lists every asset: id, bytes hash, pack, tier, dependencies.
- Packs: `core` (splash/menu/HUD textures/fonts), `world-a`/`world-b` (terrain + vegetation),
  `settlements-<culture>`, `coastal`, `siege`, `audio-<mix>`. Boot loads `core` only; the loading
  screen warms `world-*` and the player's culture's settlement pack; the rest pages in.
- Missing asset behaviour stays loud: typed error naming the asset id and the pack, never a silent
  fallback (§0.2 directive 6).

### 6.5 The supersession

Write **ADR-0008 — Offline procedural production**: the decision, the ban-list, the determinism of
generated output, the quality gates, and the reversal cost. Update every doc that quotes ADR-0006
(AGENTS.md §6, docs/design/README, benchmark 0016 cross-reference) to point at ADR-0008 in the same
commit.

---

## 7. World rendering systems — implementation contracts

Each subsection is a contract: what it must do, what it costs, how it degrades, and how it is
verified. Numbers in brackets are starting targets; re-tune with measurements.

### 7.1 Terrain

- Chunked heightfield meshes (16×16 chunks, 32–64 m vertex spacing at close range, decimated at range).
  Stitching via skirts.
- Ground shader: 5 splat layers chosen by biome × moisture × slope × height (grass, dry grass,
  dirt/rock, sand, snow) plus a triplanar cliff detail layer on slopes > 35°.
- Macro variation noise at 200–800 m scale to break tiling; detail normals at 1–8 m.
- Political/Contour overlays are *shader modes* drawn from the existing `TerrainTextures`/raster data
  — the simulation's map mode data survives unchanged.
- Shadows: receives cascaded shadows; renders a contact-darkening pass.
- Cost tier: Ultra draws 4× LOD rings + detail normals; Low draws 2 rings, macro-only.

### 7.2 Water & coast

- Shoreline from the existing `Coastline.ts` waterline data extended to a foam band (2–6 m) with a
  noise-broken edge; depth colour from the heightfield's water-surface field.
- Rivers: flow-map strip meshes with bank blending; lakes: still-water roughness; ocean: Gerstner waves
  (3–4 components) with a swell direction from prevailing wind.
- At `tactical` tier, ferries and fords are visible places (they already exist in the sim); bridges
  cast shadows into the water.
- Night: moon glitter, per-sea roughness.

### 7.3 Atmosphere, sun & weather

- Time of day from `world.tick` (already), sun azimuth/elevation by season and latitude of the world.
- Sky scattering shader (Rayleigh + Mie approximations) with sun disc, sunset tint, and a moon disc +
  star field at night.
- Height fog + aerial perspective: distance bands tint toward the sky colour; the political overlay is
  composited *before* fog so borders stay readable at strategic tier.
- Weather from `world.weather` (already simulated): overcast dims direct light and softens shadows;
  rain darkens ground albedo + adds ripples; storm adds gusts (vegetation amplitude + camera-adjacent
  haze pulses — no screen flash above the accessibility threshold); snow accumulates a white blend on
  up-facing surfaces and canopies.
- Degradation: volumetric-ish haze at Ultra/High via post; Medium reduces to height fog; Low disables
  weather particles beyond a distance cap.
- **No static lighting bake.** The sun moves through a season and a day cycle; anything baked into
  vertex colours must be *ambient-only* and must not fight the dynamic sun. This is why the sky and
  sun are a shader, not a texture.

### 7.4 Vegetation & scatter

- Trees: 4 species (oak, pine, birch/poplar, cypress/olive family) × 3 growth stages; instanced with
  per-instance colour jitter bounded by culture biome palette; wind vertex shader with gust noise;
  far LOD = two crossed billboards generated in `tree-forge`.
- Scatter: rocks, shrubs, reeds along water, field patches near settlements (fields are data-driven:
  prosperity & irrigation change density and crop colour).
- Placement seeded from `world seed × chunk id`; density masks from moisture/forest/slope; settlements
  clear a margin. The scatter function must be *pure*: same seed, same placements, verified by probe.

### 7.5 Settlements

- Assembler reads province state (kind, development, buildings, culture, devastation, siege) and picks
  pieces from `arch-kit` packs: walls scale with `walls` level, watchtowers with `watchtower` level,
  market square with `market`, irrigation fields around, devastation darkens/adds rubble, an active
  siege adds damage + engines + smoke.
- A city is a compound: outer wall → gatehouse → streets → keep/church/market → fields. Villages are
  a handful of houses; castles a keep + curtain wall.
- Night: windows light (emissive textures), torches at gates (existing torch system), beacon fires in
  wartime.
- Close-up tier: the existing `CityInteriorView` becomes `SettlementWalkthrough` with a collision-aware
  orbit camera and one interior per culture (council chamber) for v1.

### 7.6 Armies, battles, sieges

- Army formation assembly from `slots`: front lines by `BattleLine`, counters for siege engines,
  banners per corps/heraldry; 6–30 figures per army, billboard past 250 m, animated soldiers under
  120 m.
- Marching: dust puffs per rank, wheel ruts on roads (decal streaks), hoof cadence audio.
- Battles: a battle at `tactical` shows the two formations meeting at the existing `Battle` data
  (lanes/sectors), banners bobbing, routs streaming away; at strategic it is an icon cluster with a
  pulse.
- Sieges: camp ring + engines + smoke; breach state changes a wall segment's mesh; sortie is visible
  as a sortie column.

### 7.7 Effects, decals, particles

- Particle systems: dust, smoke columns, embers, rain/snow, sea spray, torch flames (upgrade the
  existing point system to sprite-sheeted particles).
- Decals: footprints/tracks, siege impact marks, snow accumulation overlays (low-res terrain decal pass).
- Budget: each effect kind has a max live particle count per tier; particle updates are CPU-cheap
  (one typed-array system), GPU-instanced where possible.

### 7.8 Post-processing & camera

- ACES-ish tone map (three's `ACESFilmicToneMapping` acceptable), exposure 0.9–1.1 tuned per preset,
  optional auto-exposure for photo mode, bloom on emissives only, colour grade LUT per season and a
  warm/cool split for war/peace, no chromatic aberration, no vignette in play.
- Anti-aliasing: TAA is optional (WebGPU) with history clamp; otherwise MSAA 4× at High.
- Camera: 4 semantic tiers retained; rise with terrain collision; anchored cursor zoom; smooth
  follow for selected armies; cinematic idle orbit in pause (off by default, a setting).
- **Photo mode** (pause-only): free camera, DOF-lite, hide HUD, timer, PNG download. This *is* the
  screenshot pipeline for §16 gate 4; `shotprobe` drives the same camera presets headlessly so the two never
  drift apart.

---

## 8. Performance budgets & the reference machine

The build must state its reference profile in the status doc (e.g. "1080p, discrete GPU from 2021,
Chrome current, 16 GB RAM" and "integrated GPU from 2022"). Then:

| Scene | Budget (High) | Budget (Low) |
|---|---|---|
| Strategic tier, 300 provinces visible | 16.6 ms p95 | 33 ms p95 |
| Operational tier over a province cluster | 16.6 ms | 33 ms |
| Tactical tier with a battle + 6 settlements | 16.6 ms (≥ 90% frames) | 33 ms |
| City walkthrough | 16.6 ms | 33 ms |
| Draw calls (whole frame) | ≤ 260 | ≤ 160 |
| Texture memory | ≤ 1.4 GB | ≤ 700 MB |
| Geometry memory | ≤ 800 MB | ≤ 400 MB |
| Pack load: core | < 1.5 s | < 2 s |
| World warm-up to interactive | < 6 s on the reference SSD | < 10 s |
| Save load to interactive | < 3 s | < 5 s |

- A **perfProbe** runs each scene headlessly where possible (frame-time simulation in a DOM harness)
  and emits a table into `docs/benchmarks/`. GPU numbers must be captured from a real browser session
  (the sandbox has no GPU; state that honestly and use the in-app telemetry readout when the owner
  runs it).
- The frame loop keeps its self-stopping containment; a lost device must degrade (WebGPU → WebGL2 →
  FatalScreen) with a readable message.
- **The game is CPU-bound before it is GPU-bound, and the simulation always wins.** The worker tick
  budget is fixed (10 TPS, one tick must stay in single-digit milliseconds); the renderer may degrade,
  the simulation may not. If a frame runs long, the frame loop drops *render* work (LOD, effects,
  shadows), never tick count. `perfProbe` reports both budgets separately, and the in-game telemetry
  line shows `sim ms / render ms / draw calls / backend`.
- **A budget is not an average.** p95 and the worst 1% are what the player notices; a 60 fps average
  with one 200 ms hitch per minute reads as stutter. Record both.

---

## 9. Gameplay — make the loop real, then deepen it

The previous analysis (`docs/oyun-iyilestirme-analizi.md`) is a requirement list. Each item below is
both a design intent and a measurable acceptance criterion. **Do not regress the existing good parts**
(combat depth, courier economy, council doctrines).

### 9.1 Close the war loop (P0-1, P0-2, P0-5) — Phase C1

- **Occupation → annexation:** a province held by the controller for N months before peace transfers to
  the owner at the peace table if it is a war goal; otherwise it returns. Implement as an explicit
  `occupation` record with a countdown written by one system, read by the peace table.
- **War goals:** on declaration, the attacker selects 1–3 target provinces (AI picks by adjacency,
  culture, and value). Warscore is computed *against the goals*; the peace demand is limited to them.
  A war with no achievable goal auto-ends in white peace with a chronicle entry.
- **Warscore is legible:** a score ledger on the war panel: battles, sieges, occupied goals, blockades,
  with the weights exposed from `balance/victory.ts`.
- KPI targets (measure on 3 seeds, 30 years): ownership churn 8–15% / 10 years; completed sieges ≥ 70%
  of started; conquest victory reachable within 150 years by a determined player (probe a scripted
  aggressor, not just AI drift).
- **Use the harness that already exists.** `npm run simcheck -- 30 <seed> normal 5`, `npm run simprobe`,
  `npm run victoryprobe`, `npm run armyprobe`, and the skill tool `npx tsx .agents/skills/balance-and-simulation/tools/bench.ts`
  are the measuring sticks. Store each run as JSON so `compare.ts` can diff two records; do not retype
  a number from stdout into a doc by hand.

### 9.2 Sieges that look and feel like sieges (C5)

- Approaches: the two siege modes the engine already carries (`starve`, `assault`) become *postures*,
  and the four war-council siege doctrines (`starveOut`, `escalade`, `nightRaid`, `bribeGates`) become
  the *methods* that act on them. Each method gets a progress curve, a casualty curve on the besieger,
  and a counter on the defender (sortie, relief, wall repair). Do not invent a second vocabulary: the
  doctrine registry is the list.
- A relief army within the enemy-lift radius *now* triggers a field battle beside the walls; the siege
  pauses with `graceUntil` (already modelled).
- Breach geometry: wall segment swaps to a breached variant; assault success chance jumps.
- Estimated-days readout (P1-5) quoting the actual factors (fort, garrison, weather, supply).

### 9.3 Court, dynasty, factions (C2)

- Factions: 3–5 named factions with agendas per realm (army, clergy/ulema, merchants, nobles,
  bureaucracy); each has a standing and a demand; ignoring a demand raises unrest in their provinces
  and can trigger a *coup* event chain.
- Legitimacy: a first-class realm stat derived from succession, victories, marriage, gifts to the
  poor/pious acts; low legitimacy raises succession-crisis severity.
- Court events as **card choices** at most once a season (feast, duel, plot, royal marriage,
  education choice for heir), each with a cost and a state effect, each written as data
  (AGENTS.md §7 — a definition in `data/`, a number in `engine/content/balance/`) not as code branches.
- Estate/edict interplay: the edicts you keep active shape faction standing.
- **The War Council becomes a scene, not a dialog.** The engine already gives each doctrine option a
  proposer, a title, a loyalty flag, a success chance, a risk band and a cost. Render it: a council
  table (characters standing around it), each option a card with its proposer's portrait and their
  argument text, the risk band as a die-like gauge, the cost as a number bound from balance. Choosing
  a doctrine plays the outcome beat (enemy line breaks / the escalade fails) and logs it in the
  chronicle. This is the cheapest place in the whole game to make the simulation *feel* authored.

### 9.4 Trade & the sea (C3, C4)

- Sea provinces exist in logic (a maritime grid over the heightfield where depth allows), navies are
  armies with a `sea` flag (or a `NavalFleet` type), transports carry troops with an escort rule.
- Trade nodes: a 12–20 node graph over the map; each node has value from adjacent provinces' production
  (grain, cloth, iron, salt, silk, wine) and flows toward a hub your realm controls; blockades cut
  flow; tariffs are an edict.
- The economy must show this: the ledger gets an income breakdown (tax, trade, tribute, war spoils) and
  the province card gets its export goods.

### 9.5 Advice that teaches (P2-1) (D4)

- A **Divan council** produces 2–4 context-aware, clickable suggestions per month (low prosperity →
  build market; low manpower → recruit; neighbour relations falling → gift; war goal undefended →
  send an army), each with the expected effect and the price pulled from balance constants. This panel
  is the tutorial inside the game; the scripted onboarding (D4) is only for the first ten minutes.

### 9.6 Characters visible in the world (P2-2)

- Ruler, heir, marshal and governors appear: on their armies, in the council chamber, as portraits on
  the court panel (generated portrait pipeline kept cheap: composed silhouettes, not photo textures).
- Traits affect at least three systems each (war council risk, event outcomes, province governance).

### 9.7 The rules of change

- Every new system file ≤ ~400 lines and registered in `systemRegistry.ts` in an explicit position;
  changing the order requires an ADR note and a benchmark.
- New persisted state → `CURRENT_SAVE_VERSION++` and a migration step. A save from the previous
  release must open after this build (v12 → current).
- New definitions → `data/`; new numbers → `balance/`; new text → both locales.

---

## 10. Interface & tone — institutional, readable, world-aware

Keep the design-system discipline (tokens, glyphs, no emoji, tabular numbers) and rebuild the HUD around
the world:

- **Top bar**: realm crest, dynasty, ruler age/health, legitimacy, treasury (with income trend),
  manpower, stability, prestige, war exhaustion, date/season/speed cluster.
- **Context column**: province card (full), army card (full), siege card (approaches + estimate), battle
  card (sectors + momentum), court card (characters present).
- **Command ring**: on selected army, a radial of orders (march, camp, besiege, raid, escort, attach),
  keyboard-first, clickable, with tooltips quoting effects.
- **Chronicle**: the event log as a scroll with filters and pins to the map; every entry has a glyph,
  a date, and (when relevant) a "go to" button.
- **War room (pause)**: the campaign map dims, three suggested plans appear, ledger drawers open.
- **Tone**: the realm speaks as "the crown / our house / the realm"; the UI never says "I" or "you" in
  the ruler's voice unless it is a direct order confirmation. Keep it short; no exclamation marks.
- **Onboarding overlays** use the same card vocabulary, not a separate tutorial skin.

Accessibility retained: focus ring, `prefers-reduced-motion`, `prefers-contrast`, `forced-colors`,
colour-never-alone, icon-only buttons labelled.

---

## 11. Audio & atmosphere

- Layers: wind (altitude/variant by biome), forest bed, sea bed, city murmur scaled by population,
  siege bed (engines, shouts, fire), battle bed, court theme for pause, and stings for declaration of
  war, victory, disaster.
- Positional: at tactical tier, siege/battle audio is 3D-panned relative to the camera; at strategic,
  it collapses to a bed.
- Mixer: master/ambient/sfx/music buses; a limiter at the end; ducking of ambience under stings.
- All audio assets are offline-generated OGG files in packs; no runtime synthesis in the final mix
  (the current procedural engine may remain as a silent fallback for the menu, clearly marked).
- Budget: ≤ 12 simultaneous streams; loop points sample-accurate; total audio pack ≤ 12 MB.

---

## 12. Data & simulation contracts honoured while rebuilding

- `SimContext` stays the only home of mutable sim state; module-level mutable state is banned.
- The RNG is the only randomness; **presentation randomness must be derived** (a pure function of
  world seed and chunk/province id — §5.3).
- The system registry order is a contract; this build adds systems at named positions and records
  the move.
- Money has one door (`deliverTax`); orders are written once and read; prices depend on inputs.
- "The UI does not copy the gate": if the engine accepts an action, the UI must not hide it.
- Every new event kind, command and delta field is a protocol change: update
  `shared/types/*`, the guest projection, and the multiplayer probe.

---

## 13. Verification & evidence (extends `npm run verify`)

The existing gate stays the spine. This build adds:

| New stage | Proves |
|---|---|
| `textureprobe` | every material family has complete PBR maps; no runtime canvas/texture paint |
| `shotprobe` | boots headless Chromium (if available) or a WebGL2 emulated DOM, renders the reference scenes, saves PNGs to `docs/benchmarks/shots/`; fails on a black/blank frame (mean luminance / variance check) |
| `perfProbe` | emits the §8 table (frame-time simulation where GPU is unavailable; real-browser numbers recorded by the owner) |
| `replayProbe` | record seed + command log → re-simulate → same hashes over 20 years |
| `navalProbe` / `tradeProbe` / `courtProbe` / `tutorialProbe` / `cameraProbe` | the new systems' rules |
| `savecompatProbe` | a save produced by the previous release loads on the new build. Commit a real fixture (a `.json` save exported from the old build, with the seed and tick in the file name) under `scripts/fixtures/saves/`; if no old build is available in your environment, generate one with the **old** code from git history, export it, then test the new build against it one way only (old → new). |
| `assetManifestProbe` | manifest ↔ files ↔ packs agree; generators reproduce byte-identical output |
| `materialParityProbe` | the same node materials render on WebGPU and WebGL2 with matching inputs (sampled pixel tolerance) |
| `terrainSmokeProbe` | every terrain shader variant compiles on both backends; no seam at chunk borders beyond a pixel threshold |
| `saveRoundTripProbe` | new build → save → load → save produces an identical file (modulo timestamps) |

**Evidence discipline.** Each of these writes its output into the benchmark entry that claims it. A
report line like "the terrain now looks photoreal" is rejected; "shotprobe frame `dawn-highlands.png`,
mean luminance 0.42, p95 frame time 14.9 ms, 233 draw calls" is accepted.

---

## 14. Save, replay, determinism, multiplayer

- Save version increments with each schema change; migration steps cover the previous released version.
- Replay: a `ReplayLog` of (seed, config, command list with ticks) + periodic world hashes. The
  verifier re-simulates headlessly and must reproduce every hash. This is the regression test the
  game never had, and it is the only honest foundation for "deterministic".
- Multiplayer: the renderer rebuild must not change the wire protocol; re-run the host + 2 guests
  headless Chromium probe after A2 and after E4. The renderer's quality tiers must not affect deltas.
- Fog-of-war: guest projection continues to hide enemy armies/values; the new renderer must not leak
  hidden state through effects (e.g. no "smoke columns" for invisible sieges).

---

## 15. Boundaries, honesty, and forbidden shortcuts

Forbidden:
- Runtime mesh construction or animation baking from primitives inside `src/render` (the renderer
  places assets; it does not sculpt them). The only exceptions are the enumerated shader noise and the
  deterministic scatter (must be a *pure function* of `world seed × chunk id`, verified by probe).
- `Math.random`, `Date.now`, `performance.now`, `localStorage` in the simulation (existing allowlist
  only).
- Inline hex colours or emoji in `ui/`.
- A `TODO` that hides a missing asset, a silent fallback, or a shader variant that fails to compile.
- Claiming mobile, multiplayer, or "photoreal" without the probe/screenshot evidence.
- Copying a competitor's assets, music, names or UI wholesale. We take *principles* from the greats;
  the assets are ours.

Honesty rules:
- If the sandbox cannot run a browser, say it; provide the step-by-step the owner should click and the
  exact file the result belongs in.
- If a target in this document is not met, report the measured value and the reason; never re-word the
  target.
- Turkish belongs only in the locale and the name tables. Every comment, doc, ADR, benchmark, commit
  message and PR body is English.

---

## 16. Acceptance gates (the build is complete when all are true)

1. `npm run verify` passes, including every new stage, on both backends' boot matrix.
2. Determinism: same seed → same hash for the *simulation*, declared in the status file with the seed
   and year count; `replayProbe` reproduces 20 years. The renderer must not appear anywhere in that
   hash's inputs.
3. Save v12 (the previous release) opens on the new build; a save written by the new build round-trips
   through load-save-load; `migrateprobe` and `savecompatProbe` are green.
4. **Visual acceptance:** the screenshot set below exists, is committed, and each image passes the
   §3 judgement rules:
   - strategic dawn over a continent with a coastline, ≥ 2 realms' borders, ~100 armies, one siege.
   - operational tier over a mountain pass with a river crossing and a bridge.
   - tactical tier over a city under siege, engines visible, breach state visible.
   - city walkthrough courtyard, night, windows lit.
   - a battle at tactical tier, casualties/rout visible.
   - snow winter morning in highlands; a storm over a coast.
   - photo-mode shot with HUD hidden.
5. **Performance:** the §8 table is measured and recorded; High tier holds 16.6 ms p95 on the reference
   profile for the listed scenes (or the deviation is documented with the reason and the remediation
   plan).
6. **Gameplay KPIs:** §9.1 targets met on 3 seeds; ownership churn, siege completion, conquest probe,
   trade income present in the ledger; court events fire at a bounded rate.
7. **Tutorial:** a new player can reach the first successful siege within 20 real minutes using only
   the onboarding and the Divan advice (verified by a written playthrough script + `tutorialProbe`).
8. **Multiplayer:** host + 2 guests still pass; fog never leaks; no wire change without a protocol bump.
9. **Docs written:** ADR-0008 (offline procedural production), ADR-0009 (renderer boundary and
   backends), ADR-0010 (simulation additions: occupation/war goals, factions, trade, naval).
   `AGENTS.md`, `docs/README.md`, `docs/status/current-phase.md`, `docs/design/README.md` updated;
   this prompt's supersessions recorded.
10. **Report:** a `docs/benchmarks/0022-render-rebuild.md` entry (next free number) with before/after
    tables (bundle, first paint, frame time, draw calls, texture memory, KPI deltas, save version) and
    the commands that produced them. From then on, every slice that moves a number adds its own entry.
11. **No contradiction in the tree.** No document still states the old art rule as binding, no probe
    still looks for the old single-file bundle, and the only places that still mention ADR-0006 are
    the supersession notice and the historical record (`benchmarks/0016`) — never an active
    instruction. The check is a repository search recorded in the report, not a memory.
12. **The owner can run it.** `npm run dev` serves the rebuilt client on a host-agnostic port; the
    production build is a code-split set of files (not a single HTML blob); `dist/` size is reported
    per pack. The README says which backend the machine will get.

---

## 17. Final response format (what you hand back)

1. **What changed** — by phase, with the gates that passed.
2. **Screenshots** — the §16 gate-4 set, each with a one-line caption (scene, backend, tier, frame time).
3. **Measurements** — the tables, copied from tool output, not retyped.
4. **Decisions** — the ADRs written, with the one-sentence "why".
5. **Known gaps** — honestly listed, each with the next probe that would close it.
6. **How to run it** — exact commands: `npm run dev`, what to click, and where the screenshots landed.

---

## 18. Keeping this prompt honest

This file is a living contract, not a museum piece.

- If a slice discovers that a target in this prompt is **physically impossible** in the browser (e.g. a
  memory ceiling that no discrete GPU can meet at the stated quality), record the measurement, propose
  the nearest honest target, and amend this file **and** the ADR that owns it in the same PR. Never
  silently soften a gate.
- When a section becomes redundant because a later section supersedes it, **delete the old text** in the
  same change. Two contradictory contracts in one repository is how the last asset rule rotted.
- Keep the version in the title (`v1`, `v2`, …) and a one-line changelog at the bottom of this section.

### Changelog

| Version | Date | Change |
|---|---|---|
| v1 | 2026-12-12 | First master prompt for the photoreal-leaning, WebGPU-first rebuild. |

---

## 19. What this prompt deliberately does not contain

To keep it a usable build contract rather than a wish-book:

- **No level design.** The world is generated from a seed; there are no hand-authored maps to script.
  The *generators* are the content, and their quality bar lives in §6.3 and §7.
- **No story campaign.** The dynasty/faction layer (§9.3) is systemic, not a scripted plot. A scripted
  scenario format is a later, separate decision; if you build it, it is data (§9.7), not code.
- **No monetisation, telemetry PII, account system, or store integration.** Out of scope unless the
  owner asks in writing.
- **No mod runtime.** The data registries (ADR-0003) already make mods *thinkable*; shipping a loader
  is a post-release ADR, not part of this build.
- **No mobile-first redesign.** Mobile must *work* (E2) and the touch layout must be honest, but the
  reference experience is desktop-first, as the owner's machine profile says.
- **No engine shopping.** three.js is the choice; do not spend a slice evaluating Babylon/PlayCanvas.
  If three blocks a requirement (e.g. a WebGPU compute pass you truly need), write that down as an ADR
  with the measured cost before changing course.

---

## 20. Glossary (keeps the vocabulary consistent)

- **Tier** — semantic zoom level: `city | tactical | operational | strategic`.
- **Quality preset** — hardware budget: `low | medium | high | ultra`.
- **Backend** — graphics API path: `webgpu | webgl2`.
- **Pack** — a versioned bundle of committed assets.
- **Kit** — a modular asset piece (wall, tower, unit body) that the assemblers place.
- **Assembler** — deterministic code that turns simulation state + kits into scene instances.
- **Probe** — a headless script that asserts a contract and prints pass/fail.
- **Benchmark** — a dated record of measured numbers with the command that produced them.
- **Gate** — a probe or verifier that blocks commit/merge/release.
