# AGENTS.md — Project Sovereign

This file is the binding contract for **every** developer and AI agent working in this repository.
Read it before writing code; run §5 before committing.

> Short version: **the simulation is deterministic and the layer boundaries are sacred.** If either
> breaks, the game silently diverges and the save/benchmark infrastructure stops meaning anything.

---

## 1. What this project is

A 3D grand strategy game that runs in the browser. `three.js` + TypeScript, bundled by Vite into a
single file. The simulation runs **in a Web Worker** at 10 TPS (ticks/s) and is the sole owner of
game state; the main thread only applies delta packets and draws.

```
worker (deterministic sim)  ──delta packets──▶  ClientWorld (mirror)  ──▶  render / ui
        ▲                                                            │
        └──────────────────── Command ◀──────────────────────────────┘
```

---

## 2. Layer boundaries (a violation fails the build)

| Layer | Responsibility | Allowed dependencies | **Forbidden** |
|---|---|---|---|
| `src/shared/` | types, pure utilities, RNG, i18n | (none) | DOM, React, `engine/` |
| `src/data/` | game definitions (unit, building, culture, edict, doctrine) | `shared/` | DOM, React, `engine/`, computation |
| `src/engine/content/` | balance/tuning constants (`balance/*`, `presets/*`) | `shared/`, `data/` | DOM, React |
| `src/engine/` | deterministic sim, rules, worker entry | `shared/`, `data/`, `content/` | **React, DOM, `window`, `document`, `ui/`, `app/`, `render/`** |
| `src/render/` | scene, terrain, camera, audio, assets | `shared/`, `data/`, `engine/` (read-only) | `ui/`, `app/` |
| `src/ui/` | presentation (HUD, panels, modals, `GameApi`) | `shared/`, `data/`, `engine/` (read-only) | `render/` (mutating the scene is forbidden; go through `GameApi`) |
| `src/app/` | composition root: Game orchestration, input, persistence, React shell | anything | — |

`npm run arch` enforces this table automatically. To add a rule, add it inside
`scripts/architecture-check.sh`.

---

## 3. Determinism guarantees (for the simulation)

**Forbidden (under `engine/`):**
- `Math.random()` — without exception. Randomness goes through `SimContext.rng` (the `Rng` class).
- `Date.now()`, `new Date()`, `performance.now()` — sim time is `world.tick`. Exceptions: `savedAt`
  metadata in `engine/bridge/commands.ts`, plus the dedicated `shared/util/sessionClock.ts` adapter for
  real-time LAN reconnect grace. That adapter is called only by `workerEntry.ts`'s multiplayer session
  lifecycle to persist/expire disconnect reservations; it must never influence deterministic rules,
  scoring, AI, or world generation. `scripts/architecture-check.sh` enforces the narrow call boundary.
- `crypto.*`, `localStorage`, `fetch`, `WebSocket` — the sim performs no I/O.
- Game decisions that depend on Map/Set iteration order (JS insertion order is deterministic, but
  `structuredClone`/JSON round-trips can reorder it). Use an ordered array.
- **Module-level mutable state** (`let`, top-level `new Map`). All mutable sim state must live in
  `WorldState`; otherwise behaviour can change after a save → load round-trip. `CombatResolver` now
  stores battle-opening organization in `world.battleStartOrg` (Phase 2.8, save v9).

**Rules:**
- If you add persisted sim state, increment `CURRENT_SAVE_VERSION` and add a migration step in
  `shared/save/migrate.ts`; `WORLD_VERSION` aliases that shared constant.
- `npm run determinism` must pass on every commit. If it fails, **commit nothing.**
- The system call order in `engine/sim/registry/systemRegistry.ts`, scheduled by `advance.ts`, is a
  contract; changing it changes balance. If the order changes, write an ADR and add a benchmark comparison.

---

## 4. Code standards

- TypeScript `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch` — all on.
- **A system file is ≤ ~400 lines.** A new mechanic means a new system file plus a registration in
  `engine/sim/registry/systemRegistry.ts` (ADR-0004). Rather than growing an existing system, open a
  new file.
- **The system order lives in one place:** `registry/systemRegistry.ts`; `engine/sim/advance.ts`
  schedules it. Do not write your own `daily()`/`step()` loop in a harness or in the worker — use
  `advanceTick()` / `advanceDays()`.
- **Keyboard input** is resolved as a pure function in `app/hotkeys.ts`; `Game` only applies the
  intent. A new shortcut means a case in the resolver plus a check in `hotkeyprobe`.
- **If the save schema changes**, increment `CURRENT_SAVE_VERSION` and add a step to
  `shared/save/migrate.ts`; `WORLD_VERSION` follows automatically and old supported saves are upgraded.
- A function is ≤ ~80 lines; no more than 3 levels of nesting.
- No magic numbers: a balance value goes in `engine/content/balance/*`, a game definition in `data/*`.
- Naming: systems use a verb group (`dailyEconomy`, `tickSieges`), rules are pure functions
  (`warScore`, `provinceCap`), types are `PascalCase`.
- UI text is never inlined: `t('key')`; **TR and EN are updated in the same commit**.
- Comments explain "why", not "what"; a one-line purpose comment at the top of a file is mandatory.
- **Everything written for humans is English**: documentation, ADRs, plans, benchmarks, commit messages,
  PR descriptions, code comments and JSDoc. The only Turkish in the tree is the `tr` locale
  (`src/shared/i18n/locales/tr.ts`) and the Turkish name tables (`src/shared/util/names.ts`) — both are
  game content. A new Turkish doc or comment is a defect, not a style choice.

---

## 5. Mandatory verification (after every commit)

```bash
npm run verify        # single gate: tsc → build → arch → determinism → benchmarks
```

To run the pieces separately:

| Command | What it does | Passing condition |
|---|---|---|
| `npm run typecheck` | `tsc --noEmit` | 0 errors |
| `npm run build` | Vite single-file bundle | succeeds; size is recorded |
| `npm run arch` | layer/import audit | no violations |
| `npm run determinism` | same seed 2× → same hash | **PASS** |
| `npm run simcheck -- 30 123456 normal 5` | 30-year balance run | no KPI regression |
| `npm run simprobe -- 15` | siege/ownership churn (`scripts/siegeprobe.ts`) | compare against the reference table |
| `npm run victoryprobe` | time to victory | compare with reference |
| `npm run armyprobe` | army/garrison maths | compare with reference |
| `npm run migrateprobe` | save migration (v3 → current) | idempotent + old saves upgrade |
| `npm run hotkeyprobe` | keyboard contract (pure resolver) | 19 checks PASS |
| `npm run bootcheck` | boot in a DOM: WebGL `ok/null/throw/stall` | 4 modes PASS (no blank screen) |
| `npm run frameloop` | rAF exception wrapping + self-stop | 11 checks PASS |
| `npm run selectionprobe` | click/selection rules (`app/input/selection.ts`) | 23 checks PASS |
| `npm run uistateprobe` | UI store contract (notify/selector/leak) | 25 checks PASS |
| `npm run hudprobe` | HUD update accounting (tick → panel rebuild?) | 12 checks PASS |
| `npm run siegeholdprobe` | siege liveness (frozen province, orphaned siege, grace) | 7 checks PASS |
| `npm run assetprobe` | assets are repo files (no runtime generation/canvas) | 10 checks PASS |
| `npm run rivercrossingprobe` | water is a barrier + crossings are real places + march hijack | 7 checks PASS |
| `npm run scene-smoke` | scene assets actually resolve (kits/atlas/text) | 12 checks PASS |

> **The gate never fakes a green.** Every step must return its real exit code: `bash -c "… | tail"`
> loses `pipefail` and prints "✓" even for a file that does not exist (that is how `simprobe` once
> behaved). When adding a step, use `run_ts` inside `scripts/verify.sh`.

Benchmark baseline: [`docs/benchmarks/0001-phase0-baseline.md`](docs/benchmarks/0001-phase0-baseline.md).
A new record is added at the end of each phase; if KPIs **get worse**, the reason is written down.

---

### 5.1 What "I tested it" means

`tsc` + `build` + the headless simulation harnesses **do not exercise the render/DOM path**. So "green"
does not mean "it opens in a browser". Before telling a user "I tested it":

1. `npm run bootcheck` — does the shell actually mount in a DOM, and does it give a readable screen
   when WebGL is unavailable?
2. `npm run frameloop` — does the frame loop stop itself when it fails?
3. If behaviour changed, are the 30-year KPI table and the determinism hash unchanged?

Catch rule: **an uncaught exception = a blank screen = unacceptable.** If an engine/GPU call can
throw, it is either caught or the calling layer receives a typed error such as `RenderInitError`.

## 6. Adding visual assets (summary)

Rule (ADR-0006): **no runtime generation.** Models live as data in `src/render/assets/kits.ts`, map
labels come from the `assets/font.ts` glyph atlas, flags/coats of arms from `assets/heraldry.ts` SVG;
scene code **imports** them through `assets.*` / `kit(key)`. No `new THREE.XGeometry`,
`CanvasTexture` or `toDataURL` in the scene.

1. Add the model as an asset (a `kits.ts` key; for a new culture/kind, `KIT_PALETTES` and a kit set).
2. Update the `npm run assetprobe` count; `npm run arch` (`assets-not-generated`, `assets-no-canvas`)
   and `scripts/smoke/scene.ts` must be green.
3. A missing asset **does not silently fall back** — it throws `missing asset "…"` at runtime.

## 7. Adding data (summary)

1. Add the definition → `src/data/<area>.ts` (unit/building/culture/edict/doctrine/emblem).
2. Add the balance value → `src/engine/content/balance/<area>.ts`.
3. Verify `validateDefinitions()` (at startup) passes: a missing id / duplicate id / unknown
   reference prevents the game from starting.
4. Add the i18n key to **both `en.ts` and `tr.ts`**. Do **not** put a game number inside the value —
   for a price, duration or multiplier use `{param}` (see §7.1).
5. `npm run verify`.

### 7.1 Text carries no numbers

If a number lives in the game, it belongs in `src/data/` or `src/engine/content/balance/`. The text
receives it as a parameter such as `{cost}`, supplied by `src/ui/i18n-bindings.ts`:

```ts
// locale
'settlement.buildRoad': 'Build road ({cost})',
// i18n-bindings.ts
'settlement.buildRoad': () => ({ cost: ECONOMY_BALANCE.roadCost }),
// ui
iconButton(viaIcon, bound('settlement.buildRoad'), …)
```

- If the value is constant → add it to the manifest (`BINDINGS`).
- If the value comes from world state (siege progress, days remaining) → use `t(key, {...})` at the
  call site; the manifest is for constants and should stay small.
- `npm run i18nprobe` checks both: a value carrying a number, an unbound key, an unfilled `{param}`,
  a TR/EN parameter mismatch. It runs inside `npm run verify`.

Plan and rationale: [`docs/plans/0003-i18n-values-from-engine.md`](docs/plans/0003-i18n-values-from-engine.md).

Detail: [`.agents/skills/data-driven-assets/skill.json`](.agents/skills/data-driven-assets/skill.json) + `npm run i18nprobe`.

### 7.2 One source does not do the work in two places

The mistake that repeated across tax, corps and roads: **a layer that looks like it does the work and
does not.**

- **Money enters through one door.** There is exactly one path that writes `realm.gold`; for tax it is
  `deliverTax`. `collectTax` only fills `province.heldTax`. When adding a new income source, the
  answer to "instant, or carried?" must be visible in the code, not in a comment.
- **An order is written once and read.** If `corps.order` is written and nothing reads it, either
  consume the order or delete the field. In a corps the order is written to the **leader**; members do
  not inherit it, they follow the leader (inheriting it let a distant member hold a siege open).
- **If a price depends on input, the formula must too.** A flat price means the player's choice is not
  reflected in the price. `roadCostFor` measures length × terrain.
- **The UI does not copy the gate.** If the engine accepts an action, the UI does not hide it; when the
  two drift apart the button looks like "it does nothing" (that was the Divan on empty land).

---

## 8. Commit / PR discipline

- **Atomic commit:** one logical change. `git mv` (a move) and a content change **never** share a
  commit — `git log --follow` and `git revert` must keep working.
- Commit message: `type(scope): summary starting with a verb` (e.g. `refactor(shared): move protocol types`).
- Refactor commits **do not change behaviour**; a behaviour change is a separate `feat`/`fix` commit.
- On a phase transition, update `docs/status/current-phase.md`.
- Architectural decision → `docs/adr/NNNN-*.md`; no structural change without a recorded decision.

---

## 9. Quick context (for an agent arriving fresh)

- Game flow: `src/app/Game.ts` → `engine/sim/workerEntry.ts` → `engine/sim/advance.ts` +
  `engine/bridge/{commands,delta,sandbox}.ts` → `ClientWorld` → `render`/`ui`.
- Doing balance work? [`.agents/skills/balance-and-simulation/skill.json`](.agents/skills/balance-and-simulation/skill.json).
- Doing structure/moves? [`.agents/skills/architecture-boundaries/skill.json`](.agents/skills/architecture-boundaries/skill.json).
- Active phase: [`docs/status/current-phase.md`](docs/status/current-phase.md).
- Working on invite-only Firebase remote multiplayer? Read [`docs/plans/0006-firebase-remote-multiplayer.md`](docs/plans/0006-firebase-remote-multiplayer.md), [`docs/adr/0007-firebase-control-plane.md`](docs/adr/0007-firebase-control-plane.md), and [`.agents/skills/firebase-multiplayer/skill.json`](.agents/skills/firebase-multiplayer/skill.json) before changing the control plane.
- Known open issues: the same file — the "Open risks" section.
- Gameplay improvement backlog: [`docs/oyun-iyilestirme-analizi.md`](docs/oyun-iyilestirme-analizi.md).
- Refactor plan: [`docs/plans/0001-architecture-orchestration.md`](docs/plans/0001-architecture-orchestration.md).
