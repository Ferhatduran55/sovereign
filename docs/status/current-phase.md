# Active Status

> This file is the **living** record: it is updated at the end of every phase/step. A new session or
> agent reads this first, then moves to `AGENTS.md` and the relevant skill file.

**Last updated:** 2026-12-09
**Active phase:** Phase 3 — 3.1–3.9 **complete** · Phase 2 — 2.1–2.13 complete, 2.7–2.8 (worker split + shim) still open
**Branch:** `arena/4fb09bfc-sovereign`
**Documentation language:** every instruction and documentation file is English, including code comments
and the skill contracts. The only Turkish text in the tree is the `tr` locale
(`src/shared/i18n/locales/tr.ts`) and the Turkish name tables (`src/shared/util/names.ts`) — both are game
content, not documentation.

---

## Phase status

| Phase | Scope | Status | Gate |
|---|---|---|---|
| 0 | AGENTS.md, skills, ADR, verify/determinism/arch, baseline | ✅ **Complete** | `verify` PASS |
| 1 | Data & balance extraction (registry, `data/`, `content/balance/`) | ✅ **Complete** | hash `7e6ce0bb…` unchanged |
| 2 | Directory/layer refactor (shared, render, bridge, shim removal) | 🟡 2.1–2.13 ✅ · 2.7–2.8 still open | hash/arch PASS |
| 3 | 5 gameplay moves + P1 | ✅ **3.1–3.9 complete** | `verify` + benchmarks 0003–0009 |

## Phase 0 outputs

| File | Purpose |
|---|---|
| `AGENTS.md` | Binding contract: layers, determinism, standards, verification |
| `.agents/skills/balance-and-simulation/skill.json` | Harness usage + KPI table + protocol |
| `.agents/skills/architecture-boundaries/skill.json` | Decision tree, data flow, move procedure, arch rules |
| `.agents/skills/data-driven-assets/skill.json` | Unit/building/event/balance addition flow, registry, save migration |
| `docs/adr/0001…0006` + README | UI model, shared direction, data/balance split, system registry, determinism |
| `docs/benchmarks/0001-phase0-baseline.md` | Reference KPIs and the phase gate checklist |
| `docs/plans/0001-architecture-orchestration.md` | The approved four-phase plan |
| `scripts/verify.sh` | Single verification gate |
| `scripts/architecture-check.sh` | Layer/determinism/i18n/size audit (tests itself) |
| `scripts/determinism.ts` | Same seed → same world (a failing gate) |
| `scripts/reloadprobe.ts` | Save → resume in a separate process is equivalent |

### Verification commands (new)

```bash
npm run verify        # everything: tsc → build → arch → determinism → 4 benchmarks
npm run verify -- --fast   # fast: tsc → build → arch → determinism (~20 s)
npm run arch          # layer audit only
npm run determinism   # determinism only (default 5 years / 123456)
```

> The `simprobe` script name was corrected: `tsx scripts/siegeprobe.ts` (the file is `siegeprobe.ts`,
> the command is `simprobe`).

---

## Open risks / known issues

| # | Risk | Status | Planned fix |
|---|---|---|---|
| R1 | `WarCouncil.sessions` and `CombatResolver.startOrg` are module-level `Map`s | **Open** — `reloadprobe` did not catch it on this seed; save/load is broken while a council session is open | Phase 2.8 (move into state + a targeted test) |
| R2 | `types/protocol.ts` → `engine/sim/WorldState` reverse dependency | **Closed (2.1)** | — |
| R3 | `ClientWorld` in the wrong layer (`engine/render/`, zero three.js) | **Closed (2.3)** | — |
| R4 | HUD did a full DOM rebuild at 4 Hz | **Closed (2.5)** — clock/mode/drawer moved to selector subscriptions; 60 ticks → 0 panel rebuilds | `hudprobe` counts it |
| R5 | `engine/util/NameGenerator.rollName()` used `Math.random` inside the sim | **Accepted** (UI-side dice only; the sim never calls it) | ADR-0005 allowlist |
| R6 | `WORLD_VERSION` is strict — any state change kills old saves | Open | `migrate()` + a version bump on every state change (Phase 1/2) |
| R7 | Balance constants still inside system files (12 locations) | **Closed (Phase 1)** | — |

## Phase 1 outputs

| File | Scope |
|---|---|
| `src/data/{registry,units,cultures,buildings,edicts,doctrines}.ts` | every game definition + boot validation |
| `src/engine/content/balance/{ai,siege,economy,supply,difficulty,victory}.ts` | every balance constant |
| `docs/benchmarks/0002-phase1-data-extraction.md` | proof of hash + KPI equality |

Details and the shim list: `docs/benchmarks/0002-phase1-data-extraction.md`.

## Next step (Phase 2.7)

Add the aliases (`@shared`, `@data`, `@engine`, `@render`, `@ui`) to `tsconfig.paths` + `vite.config`,
split `SimWorker` into `workerEntry` + `bridge/*` + `systemRegistry`, and move the remaining module
state (`WarCouncil.sessions`, `CombatResolver.startOrg`) into `WorldState`. Both are the riskiest steps
for call order and determinism; do them in order and in a single commit each.

## Decision log (summary)

- **A** (UI): imperative + `ui/state` diff subscriptions; new panels in React → ADR-0001
- **B** (scope): full move → plan §2.2
- **C** (aliases): `@shared/@data/@engine/@render/@ui` → ADR-0002
- **D** (shims): kept through Phase 1, deleted in Phase 2.9
- **E** (determinism): a **failing** gate → ADR-0005
- **F** (`types/`): removed entirely in Phase 2.9


## Phase 2 progress (partial)

| Step | Status | Note |
|---|---|---|
| 2.1 `shared/` + breaking the cycle | ✅ | `types/` → `shared/types/`, `WorldState` type → `shared/types/worldState.ts`; arch allowlist deleted |
| 2.2 `util` + `i18n` → `shared` | ✅ | `shared/util/{math,names}.ts`, `shared/i18n/`; i18n is DOM-free (`document.lang` set in the app layer) |
| 2.3 `ClientWorld` → `engine/bridge/` | ✅ | wrong layer fixed |
| 2.4 `render/` layer | ✅ | `render/{scene,assets,camera,audio}`; `engine/render` removed |
| 2.5 `ui/state` store + HUD diff | ✅ | `ui/state/{store,uiState}.ts`; HUD clock/mode/drawer on selector subscriptions (`hudprobe`) |
| 2.6 `app/` (Game split, input) | ✅ | `game/`+`persistence/` → `app/`; selection rules in `app/input/selection.ts` |
| 2.7 `SimWorker` → workerEntry + bridge | ⬜ | next |
| 2.8 module state → WorldState | ⬜ | next (R1) |
| 2.9 shim cleanup | ⬜ | after 2.6–2.8 |

The determinism hash stayed fixed at `7e6ce0bb4e380b16` through every step.

## Phase 3 progress

| Step | Status | KPI |
|---|---|---|
| 3.1 AI army demand + regiment reinforcement | ✅ | 47→74 armies, 3.4k→29.8k soldiers; also pathfinder 184s→8.3s |
| 3.2 War cycle + conquest | ✅ | ownerChanges 0→46 over 60 years, war 0→continuous; peace thresholds relaxed |
| 3.3 Siege cycle | ✅ | ownerChanges 0→58 over 30 years, completed sieges 0→15; rebel suppression added |
| 3.4 Victory conditions | ✅ | throne y5 free → y15.5 (free city + 15 years), sovereignty y19 → y32.7 (leadership requirement), conquest measurable |
| 3.5 Divan + HUD diff | ✅ | AI opens a Divan (tax/build/recruit), troop supply tied to manpower (59.5k→23.1k), HUD 4 Hz full rebuild → diff patch |
| 3.6/3.7 Peace recovery | ✅ | devastation/unrest fall in peacetime, prosperity and manpower return |
| 3.8/3.9 Pacing | ✅ | truce 1080→360 days, manpower refill 4.5%→7%; battles 6→115, manpower 4-8%→60-90% |


---

## Phase 3 summary (complete)

| Step | What was done | Measurable result |
|---|---|---|
| 3.1 | AI army demand tied to war/treasury, reinforcement into an existing regiment | 44 → 74 armies, 3.4k → 29.8k soldiers |
| — | `Pathfinder` component index (side finding) | 30-year sim **184 s → 8.3 s** |
| 3.2 | War gate tied to aggression, peace thresholds | ownership changes 0 → 46 over 60 years, war continuous |
| 3.3 | Siege cycle: order completion, radius, grace, rebel suppression, local threat | ownership changes 0 → 58 over 30 years, completed sieges 0 → 15 |
| 3.4 | Throne = independent free city, sovereignty needs leadership | throne y5 (free) → y59.7 · sovereignty y19 → y40.7 |
| 3.5 | Divan automation + troop supply tied to manpower + HUD diff | soldiers 59.5k → 23.1k, HUD 4 Hz full rebuild → patch |
| 3.6/3.7 | Peace recovery (devastation/unrest/prosperity/manpower) | rebels 8 → 2, unrest 18.3 → 4.8 |
| 3.8/3.9 | Truce 1080 → 360 days, manpower refill 4.5% → 7% | battles 6 → 115, manpower 4-8% → 60-90% |
| 2.9 | Phase-1 shims deleted, `shared/types` → `data/` banned | determinism bit-for-bit identical (`696f872e…`) |
| 2.8 | Council sessions moved into `world.councils`, `WORLD_VERSION 3 → 4` + `migrateSave()` | old saves are upgraded, not rejected; `verify` 9 steps |
| 2.7 | Single canonical step `engine/sim/advance.ts`; worker + 6 harnesses share the code | system order 6 places → 1, `run1 == run2` |
| 2.6 | `app/hotkeys.ts`: the keyboard resolver is a pure function, `Game` only applies the intent | `hotkeyprobe` 19 checks, `verify` 10 steps |
| 2.6b | `game/` → `app/`, `persistence/` → `app/`, selection rules in `app/input/selection.ts` | 2 real selection bugs fixed; `selectionprobe` 23 checks |
| 2.5 | `ui/state/{store,uiState}.ts`; HUD clock/mode/drawer on selector subscriptions | 60 ticks → 0 panel rebuilds (`hudprobe`) |
| 2.10b | Difficulty multipliers actually applied; `peaceRecoveryDays` + `lastWarTick` (save v4→v5) | unrest 4.8 → 2.3, rebels 7 → 3, `verify` 15 steps |
| 2.10 | Boot resilience: typed `RenderInitError`, `FatalScreen` (TR/EN), `FrameLoop`, `attempt()` on teardown | readable screen instead of a blank one when WebGL is missing; `verify` 12 steps (4 boot modes + 11 `FrameLoop` checks) |
| 2.11 | Siege lock-up: besieger presence is the single source of truth, one-shot `graceDays`, `claimantRealm` hand-over, `siegeLift`; `process.env` out of the engine (save v5→v6) | worst frozen province **1,131 days → 3.9 days**; completed sieges over 15 years **0 → 108**; `verify` 16 steps · benchmark 0015 |
| 2.12 | Runtime generation removed from the Asset Factory (ADR-0006): models in `assets/kits.ts`, text in `assets/font.ts`, heraldry in `heraldry.ts` SVG, one `banner.png` | `dist` **3.20 → 2.76 MB**; runtime canvas **0**; `assetprobe` 10 + `scene smoke` 12 checks; `verify` 18 steps · benchmark 0016 |
| 2.13 | River crossing: water is a barrier, crossings are places (`crossing`), march hijack gone, `MARCH_MAX_*` single source, save v6→v7 | reachable province pairs **84.99% → 100.00%**; routes crossing a deep river without a crossing **5 → 0**; hijack **3/22 → 0/22**; `rivercrossingprobe` 7 checks; `verify` 19 steps · benchmark 0017 |
| R-0018 | Coastline: the sea ends at the true waterline, beach distance-based; `Coastline.ts` is the single source | coastline error **9.58 → 2.19 m**; water above land **0**; coverage **4,782/4,782**, overflow **0**; river ribbon overflow **85.6% → 8.3%**; `scene smoke` 5 coastline checks; `verify` 20 steps · benchmark 0018 |

### 2.13 note

- **A river is now a barrier and a crossing is a place.** A deep river with no bridge and no ford
  blocks an army; there are fords (8), bridges (2) and ferries (18) where needed. Fords are placed at
  natural narrow points first, then `repairCrossings()` connects every remaining cut-off region to the
  mainland with **at least one new crossing** — reachability is a rule, not a heuristic.
- **A march is no longer hijacked by a siege.** An army with a route does not get converted into a
  siege just because it passes near an undefended enemy seat (`isPassingThrough`). This was the real
  cause of "the army is stuck at the river" (castles ~30 units apart, hijack radius was 16).
- **Seats are where armies can walk.** 6 province seats sat on peaks above 70 m (one on a filled
  city); `MARCH_MAX_SLOPE`/`MARCH_MAX_HEIGHT` are now the single source and `chooseSeat` honours them.
- Call sites: `Pathfinder.findPath` (lazy repair for queries off the road), `WorldGenerator` (once,
  after the road/bridge phase). Detail: benchmark 0017.

### 2.11–2.12 notes

- **Siege:** the armies at the foot of the wall are now the sole owners of the "under siege" state.
  `a.siege` is only a hint; `claimantRealm` picks the realm that deserves the siege, and if nobody does
  it is removed with a `siegeLift` event. A province stays army-less for at most `graceDays` (3 days);
  that is the ceiling measured across a 30-year sim.
- **Assets:** the render layer builds no meshes and paints no textures. `scripts/assetprobe.ts` and
  `scripts/smoke/scene.ts` enforce this permanently; `architecture-check.sh` guards the same contract
  with two new rules (`assets-not-generated`, `assets-no-canvas`). Detail: ADR-0006, benchmark 0016.

### Known open points

- `conquest` does not complete within 150 years (the largest realm reaches ~53%). If wanted, it can be
  shortened by making `peaceMaxBorderClaims` or the peace thresholds more aggressive — the current
  setting is a deliberate balance decision.
- Phase 2.7–2.8 remain: the `SimWorker` split (`workerEntry` + `bridge/*` + `systemRegistry`) and moving
  `WarCouncil.sessions` / `CombatResolver.startOrg` module state into `WorldState`. Both are the
  riskiest steps for call order and determinism; do them in order and one commit at a time.
- `InfoBoxPanel.refresh()` still compares a signature every 0.5 s (Phase 2.5b follow-up).
- `playerGraceDays` and `aiWarArmyBonus` are defined but unused — they belong to the AI army demand work.
- `bootcheck` does not run a real GPU: the shader compile path is skipped on fake GL. If a compile error
  happens on real hardware, the result is no longer a blank screen but the "3D view is not responding"
  warning.
- The old gate used `bash -c "… | tail"` and therefore lost `pipefail`; the **non-existent**
  `scripts/simprobe.ts` showed "✓" for a long time. `run_ts` now returns the real exit code (the correct
  file is `scripts/siegeprobe.ts`).
