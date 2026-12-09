# Implementation Plan: Game-Centred Architecture, Data Layer and Agent Infrastructure

**Status:** Awaiting approval (no files moved)
**Branch:** `arena/d7b76e83-sovereign`
**Prerequisite report:** [`docs/oyun-iyilestirme-analizi.md`](../oyun-iyilestirme-analizi.md)

---

## 0. Executive summary

For these 4 pillars the code base is **in better shape than it looks**: the `engine/` layer already does
not touch DOM/React, the simulation is deterministic and isolated in a worker, and `tsc` strict +
`noUnusedLocals` are on. The problem is not "dirty code", it is that **the boundaries are not written down**
and **the data is embedded inside the logic**.

The 5 facts that stood out in the audit:

| # | Finding | Evidence | Consequence |
|---|---|---|---|
| 1 | `engine/sim`, `engine/combat`, `engine/map`, `engine/util` contain **zero** DOM/React/window/localStorage references | grep sweep | Layer discipline already exists in practice → if we write it into an ADR and lock it in CI, it stays |
| 2 | **The `src/types` layer depends on engine** (inverted dependency) | `types/protocol.ts:7` → `engine/sim/WorldState` | This is the first real job of the refactor: move the `WorldState` type into `shared/` |
| 3 | `ClientWorld` (a 1.5k-line client mirror) sits under `engine/render/` but uses **zero** three.js/DOM | the import list of `ClientWorld.ts` | The wrong layer: it will move to `engine/bridge/` (it belongs to the sim, not the renderer) |
| 4 | The UI is **not really React**: 2,762 lines of imperative DOM, React is only an 8-line shell (`App.tsx`) | a single `createRoot` use | The "thin React layer" decision must be settled as **ADR-001** (3 options below) |
| 5 | Delta diffing costs **2.8 ms per sim-second** (307 provinces + 18 armies, `JSON.stringify`), while the HUD rebuilds itself completely 4 times a second | measurement (`scripts/_bench.ts`, temporary) | The performance priority is **the UI, not netcode**: pillar 3's "GC/alloc" item really earns its keep here |

The audit also turned up a **bonus bug**: `WarCouncil.sessions` and `CombatResolver.startOrg` are
module-level `Map`s — after save/load the War Council sessions are lost (`chooseDoctrine` returns null) and
the "shattered" verdict is computed wrongly. Phase 2 moves them into state (this is also the first concrete
violation of the determinism rule).

---

## 1. Current state audit (4 pillars)

### Pillar 1 — Agent context / coordination
| HAS | MISSING |
|---|---|
| `docs/oyun-iyilestirme-analizi.md` (a measured report) | `AGENTS.md`, `SKILLS`, ADRs |
| `scripts/` headless harness (`simcheck/simprobe/victoryprobe/armyprobe`) | A single-command "verify" gate (`verify.sh`) |
| `tsc` strict, 3.4 s build | No determinism regression test (same seed → same state proof) |
| — | No phase status / active work record (context continuity) |

### Pillar 2 — Game-centred architecture
| HAS | MISSING |
|---|---|
| The `engine/{sim,combat,map,util,render,audio}` split | `render/` inside the engine, `ui/` and `game/` mixed together |
| Worker + delta netcode work | `SimWorker.ts` (507 lines) = message pipeline + tick orchestration + 20 command handlers + save + sandbox |
| Deterministic RNG (`Rng`, `rngState` in state) | Module-level hidden state (`sessions`, `startOrg`) |
| — | No system registration mechanism: a new mechanic means editing `SimWorker.daily()` |
| — | `types/protocol.ts` → `engine` inverted dependency |

### Pillar 3 — Data-driven definitions / memory
| HAS | MISSING |
|---|---|
| Some tables in `types/*` (`UNIT_STATS`, `CULTURE_PROFILE`, `EDICT_DEFS`, `DOCTRINES_BY_CONTEXT`) | They are **inside system files** (`ArmyTemplate.ts`, `types/diplomacy.ts`) |
| A measured performance baseline (§4 below) | Balance constants embedded: `AISystem.ts:131/152/161`, `CombatResolver.ts:97/471`, `EconomySystem.ts:27-48` |
| | No registry (id → definition, init validation) |
| | Difficulty is a single multiplier (`DIFF_AI`) |

**Embedded balance constants (inventory — extracted in Phase 1):**

| File:line | Constant | Example |
|---|---|---|
| `AISystem.ts:131` | war declaration chance | `0.1 + aggression*0.14`, `day > 60` |
| `AISystem.ts:152-153` | army demand | `2 + prov/14 + war` , `gold > 260` |
| `AISystem.ts:161` | investment frequency | `gold > 350`, `chance(0.4)` |
| `AISystem.ts:193` | thinking interval | `int(40,90)` ticks |
| `AISystem.ts:108` | peace thresholds | `ws<-22`, `exhaustion>62`, `age>4800` |
| `CombatResolver.ts:471-472` | siege duration | `20 + fort*18 + garrison/25`, `clamp(0.4,3)` |
| `CombatResolver.ts:97` | terrain defence modifier | mountain 0.25 / hills 0.15 / forest 0.1 |
| `EconomySystem.ts:27-48` | tax/heat/regeneration | `f=0.07`, `heat+=6`, `cap = 55 + dev*4 …` |
| `EconomySystem.ts:10` | building cost | `90 * (lvl+1)^1.4` |
| `WorldState.ts:167` + `:205` | difficulty | `DIFF_AI = {easy:0.8 … brutal:1.5}` |
| `WorldState.ts:366-376` | victory thresholds | `60% score`, `5 years`, `150 years` |
| `SupplySystem.ts` | supply/attrition | `0.0006`, `0.026`, `0.005` |

### Pillar 4 — Gameplay/balance
The report is ready, listing 5 moves + P1–P3. In this plan it becomes Phase 3, now applied **through
config**.

---

## 2. Target architecture

### 2.1 Directory tree

```
sovereign/
├─ AGENTS.md                       ← NEW  (agent contract)
├─ .agents/skills/                 ← NEW  (modular agent guides)
│  ├─ balance-and-simulation.md
│  ├─ architecture-boundaries.md
│  └─ data-driven-assets.md
├─ docs/
│  ├─ adr/                         ← NEW  (0001…, README index, template)
│  ├─ status/current-phase.md      ← NEW  (living phase status)
│  ├─ benchmarks/                  ← NEW  (pre/post-phase KPI records)
│  ├─ plans/0001-*.md              ← this document
│  └─ oyun-iyilestirme-analizi.md
├─ scripts/                        ← EXISTS (+ verify.sh, determinism.ts)
├─ src/
│  ├─ shared/                      ← NEW  (core that depends on nothing)
│  │  ├─ types/{world,entities,config,diplomacy,events,worldState}.ts
│  │  ├─ protocol.ts               (worker ⇄ main contract)
│  │  ├─ util/{math,rng,names}.ts
│  │  └─ i18n/{index,locales/{en,tr}}.ts
│  ├─ data/                        ← NEW  (pure data, no code)
│  │  ├─ units.ts  cultures.ts  buildings.ts  edicts.ts  doctrines.ts
│  │  ├─ emblems.ts  victory.ts  worldGen.ts
│  │  └─ registry.ts               (typed id → def + init validation)
│  ├─ engine/                      ← deterministic core (DOM forbidden)
│  │  ├─ sim/
│  │  │  ├─ state/{world,context}.ts        (from WorldState.ts)
│  │  │  ├─ rules/{victory,queries,modifiers}.ts
│  │  │  ├─ systems/                        (existing sim/* + combat/*)
│  │  │  │  ├─ economy.ts  supply.ts  diplomacy.ts  dynasty.ts
│  │  │  │  ├─ governance.ts  couriers.ts  settlements.ts  ai.ts  warCouncil.ts
│  │  │  │  └─ combat/{army,battle,siege,units}.ts
│  │  │  ├─ map/{generator,pathfinder,heightfield,borders}.ts
│  │  │  ├─ bridge/{clientWorld,delta,commands,sandbox}.ts
│  │  │  ├─ registry/{systemRegistry,definitionRegistry}.ts
│  │  │  ├─ save/{serialize,migrate,version}.ts
│  │  │  └─ workerEntry.ts                  (old SimWorker.ts, plumbing only)
│  │  └─ content/
│  │     ├─ balance/{balance,economy,combat,siege,ai,difficulty}.ts   ← NEW
│  │     └─ presets/{armyFormation,camera}.ts
│  ├─ render/                      ← NEW  (visuals + input; DOM allowed)
│  │  ├─ scene/{sceneManager,terrain/*,water,arrows,cityInterior}.ts
│  │  ├─ assets/{assetFactory,crest,palette}.ts
│  │  ├─ camera/controller.ts
│  │  └─ audio/soundEngine.ts
│  ├─ ui/                          ← presentation layer
│  │  ├─ runtime/                  (existing imperative widgets — moved)
│  │  │  ├─ hud/…  panels/…  modals/…
│  │  ├─ state/{store,selectors,subscriptions}.ts   ← NEW (diff-based subscription)
│  │  ├─ format.ts
│  │  └─ GameApi.ts                (stays at the ui/ root)
│  ├─ app/                         ← NEW  (orchestration; React lives here)
│  │  ├─ Game.ts                   (old game/Game.ts, shrinks to ~250 lines)
│  │  ├─ input/{pointer,keyboard,marquee}.ts
│  │  ├─ persistence/saveManager.ts
│  │  └─ App.tsx  main.ts
│  └─ styles/index.css
├─ tests/                          ← NEW  (determinism + KPI threshold tests in Phase 0)
└─ index.html  vite.config.ts  package.json
```

### 2.2 One-to-one mapping of existing files

| Now | Target | Note |
|---|---|---|
| `src/types/world.ts` `entities.ts` `config.ts` `diplomacy.ts` `events.ts` | `src/shared/types/*` | mechanical move |
| `src/types/protocol.ts` (except WorldState) | `src/shared/protocol.ts` | the inverted dependency is cut |
| The `WorldState` **type** (from inside `engine/sim/WorldState.ts`) | `src/shared/types/worldState.ts` | **ADR-002**, the cycle is broken |
| `src/engine/util/math.ts` | `src/shared/util/math.ts` | `Rng`, `hashString`, `clamp` |
| `src/engine/util/NameGenerator.ts` | `src/shared/util/names.ts` | deterministic name tables |
| `src/i18n/*` | `src/shared/i18n/*` | pure data + formatting |
| `src/engine/sim/WorldState.ts` | `sim/state/world.ts` + `sim/rules/{victory,queries,modifiers}.ts` | 382 lines → 3 files |
| `src/engine/sim/SimWorker.ts` (507) | `sim/workerEntry.ts` + `sim/bridge/{delta,commands,sandbox}.ts` + `sim/registry/systemRegistry.ts` | 4 parts |
| `src/engine/sim/{AISystem,EconomySystem,DiplomacySystem,DynastySystem,VassalGovernance,SupplySystem,CourierSystem,SettlementSystem}.ts` | `sim/systems/*.ts` | naming standard: `ai.ts`, `economy.ts`, `diplomacy.ts`, `dynasty.ts`, `governance.ts`, `supply.ts`, `couriers.ts`, `settlements.ts` |
| `src/engine/combat/ArmyManager.ts` | `sim/systems/combat/army.ts` | |
| `src/engine/combat/ArmyTemplate.ts` | `sim/systems/combat/units.ts` (**rules only**) + `data/units.ts` + `data/cultures.ts` | the tables are split out |
| `src/engine/combat/CombatResolver.ts` (521) | `sim/systems/combat/battle.ts` + `siege.ts` | |
| `src/engine/combat/WarCouncil.ts` | `sim/systems/combat/warCouncil.ts` + sessions into `state/` | the determinism fix |
| `src/engine/map/*` | `sim/map/*` | `generator.ts` splits into 3 parts in Phase 2.6 (terrain / provinces / settlements) |
| `src/engine/render/ClientWorld.ts` | `sim/bridge/clientWorld.ts` | **not render**: zero three.js (finding #3) |
| `src/engine/render/{SceneManager,TerrainShader,TerrainMeshBuilder,WaterAndWeather,CityInteriorView,CampaignArrows,AssetFactory,RTSCameraController}.ts` | `src/render/scene/*`, `render/assets/*`, `render/camera/*` | |
| `src/engine/audio/SoundEngine.ts` | `src/render/audio/soundEngine.ts` | |
| `src/game/Game.ts` (635) | `src/app/Game.ts` (~250) + `app/input/{pointer,keyboard,marquee}.ts` + `app/persistence/saveManager.ts` | |
| `src/persistence/SaveManager.ts` | `src/app/persistence/saveManager.ts` + `sim/save/*` | storage (IndexedDB) ≠ format |
| `src/ui/*` | `src/ui/runtime/*` (same names) | same behaviour, new path |
| `src/ui/format.ts` | `src/ui/format.ts` | stays in place (presentation) |
| `src/App.tsx` `src/main.ts` | `src/app/App.tsx` `src/app/main.ts` | `index.html` updated by one line |
| `src/index.css` | `src/styles/index.css` | |
| `src/types/*` (left empty) | **deleted** (end of Phase 2) | shims removed |

> **The `git mv` + single "import rewrite" commit** rule: in every sub-step, `git mv` first (diff = rename),
> then the `import` fixes as a separate commit → `git log --follow` keeps working and a rollback is a single
> `git revert`.

### 2.3 Layer contract (locked in CI)

```
shared/  ──▶ nothing (types + pure util only)     allowed: pure, no DOM, no imports
data/    ──▶ shared                               allowed: pure data + registry
engine/  ──▶ shared, data                         FORBIDDEN: react, react-dom, ui/, app/, render/
ui/      ──▶ shared, data, engine (read-only)     FORBIDDEN: render/ (scene), app/
render/  ──▶ shared, data, engine (read-only)     FORBIDDEN: ui/ (no cycles), app/
app/     ──▶ everything (orchestrator)            — composition root
```

Audit tool: `scripts/architecture-check.sh` (grep-based, ~20 lines) → inside `verify.sh`.
Example violation: a `from 'react'` or a `document.` under `engine/` → **fail**.

---

## 3. Data layer design

### 3.1 Registry pattern

```ts
// src/data/registry.ts
export interface Def { readonly id: string }

export function createRegistry<D extends Def>(defs: readonly D[], kind: string) {
  const map = new Map<string, D>();
  for (const d of defs) {
    if (map.has(d.id)) throw new Error(`[${kind}] duplicate id: ${d.id}`);
    map.set(d.id, d);
  }
  return {
    get: (id: string): D => { const d = map.get(id); if (!d) throw new Error(`[${kind}] unknown id: ${id}`); return d; },
    has: (id: string): boolean => map.has(id),
    all: (): readonly D[] => defs,
    ids: (): string[] => [...map.keys()],
  };
}
```

When it runs: **at application start** (worker `boot()`), `validateDefinitions()` runs → a missing reference
(e.g. a `UnitType` not in `units.ts`, a `BuildingId` not in `edicts`) stops the game from starting and gives
a clear error in the console. That way a data error never becomes a silent `NaN` at runtime.

### 3.2 Example: `data/units.ts` (today embedded in `ArmyTemplate.ts`)

```ts
// src/data/units.ts  — pure data, no logic
import type { UnitType } from '../shared/types/entities';
export interface UnitDef extends Def {
  readonly id: UnitType;
  readonly attack: number; readonly defense: number; readonly speed: number;
  readonly costPer100: number; readonly upkeepPer100: number;
  readonly ranged: boolean; readonly mounted: boolean; readonly siege: boolean;
  readonly defaultLine: BattleLine; readonly recon: number;
  readonly icon: string;                    // the UI icon also comes from data
}
export const UNITS: readonly UnitDef[] = [
  { id: 'spear', attack: 7, defense: 12, speed: 0.95, costPer100: 35, upkeepPer100: 1.2,
    ranged: false, mounted: false, siege: false, defaultLine: 'center', recon: 0.1, icon: '🔱' },
  … 5 more records
];
```

### 3.3 Example: `content/balance/siege.ts` (today inside `CombatResolver.ts:471`)

```ts
// src/engine/content/balance/siege.ts
export interface SiegeBalance {
  readonly baseDays: number; readonly fortDaysMul: number; readonly garrisonDaysDiv: number;
  readonly powerFloor: number; readonly powerCap: number;
  readonly assaultRateMul: number; readonly abandonEnemyRadius: number;
}
export const SIEGE: SiegeBalance = {
  baseDays: 20, fortDaysMul: 18, garrisonDaysDiv: 25,   // ← changes here in Phase 3.2
  powerFloor: 0.4, powerCap: 3, assaultRateMul: 1.9, abandonEnemyRadius: 26,
};
```

`CombatResolver` now reads `100 / (SIEGE.baseDays + fort * SIEGE.fortDaysMul + garrison / SIEGE.garrisonDaysDiv)`.
**Without touching a single system file**, siege duration can be tuned.

### 3.4 Example: `content/balance/difficulty.ts` (finding: a single multiplier today)

```ts
export interface DifficultyProfile {
  readonly aiGoldStart: number; readonly aiIncomeMul: number; readonly aiManpowerMul: number;
  readonly aiAggression: number; readonly aiThinkTicks: readonly [number, number];
  readonly aiPeaceThreshold: number; readonly playerUpkeepMul: number;
  readonly playerGraceDays: number;
}
export const DIFFICULTY: Record<Difficulty, DifficultyProfile> = {
  easy:   { aiGoldStart: 0.8, aiIncomeMul: 0.85, aiManpowerMul: 0.85, aiAggression: 0.75, aiThinkTicks: [70, 120], aiPeaceThreshold: -12, playerUpkeepMul: 0.9,  playerGraceDays: 240 },
  normal: { aiGoldStart: 1.0, aiIncomeMul: 1.0,  aiManpowerMul: 1.0,  aiAggression: 1.0,  aiThinkTicks: [40, 90],  aiPeaceThreshold: -22, playerUpkeepMul: 1.0,  playerGraceDays: 150 },
  hard:   { … }, brutal: { … },
};
```

### 3.5 What comes from where (summary table)

| Current location | New location | Kind |
|---|---|---|
| `ArmyTemplate.ts` `UNIT_STATS` | `data/units.ts` | definition |
| `ArmyTemplate.ts` `CULTURE_PROFILE` | `data/cultures.ts` | definition (atk/def/roster/income) |
| `types/diplomacy.ts` `EDICT_DEFS` | `data/edicts.ts` | definition + effect table |
| `types/diplomacy.ts` `DOCTRINES_BY_CONTEXT` | `data/doctrines.ts` | definition |
| `CityInteriorView.ts` `CITY_BUILDINGS` | `data/buildings.ts` (merged with `BUILDINGS`) | definition |
| `types/config.ts` `EMBLEMS/BANNER_*` | `data/emblems.ts` | visual definition |
| `AISystem.ts` magic numbers | `content/balance/ai.ts` | balance |
| `CombatResolver.ts` terrain/siege | `content/balance/combat.ts` + `siege.ts` | balance |
| `EconomySystem.ts` tax/regeneration/buildings | `content/balance/economy.ts` | balance |
| `WorldState.ts` `DIFF_AI`, victory thresholds | `content/balance/difficulty.ts` + `data/victory.ts` | balance |
| `TerrainShader.ts` `MAP_MODES` | `render/scene/mapModes.ts` | visual constant |
| `RTSCameraController.ts` `TIER_LIMITS` | `content/presets/camera.ts` | setting |

**Rule:** `data/` = "things that exist in the game world" (a unit, a building, a culture),
`content/balance/` = "numeric balance" (a duration, a multiplier, a threshold). They are separate because
one is content and the other is tuning.

---

## 4. Memory/performance: measurement priorities

What I measured (307 provinces, 18 armies, seed 123456):

| Path | Cost | Assessment |
|---|---|---|
| Delta diffing (`JSON.stringify` × 307 + 18) | **0.28 ms/tick → 2.8 ms per sim-second** | ~14 ms/s at 5× speed. **Acceptable**, low priority |
| HUD `clear()` + fresh DOM (4 Hz, `HudOverlay.update`) | not measured, but the whole `topLeft` subtree | **The real GC/perception cost** → Phase 2.5 / 3.5 |
| `InfoBoxPanel.refresh` (a new signature every 0.5 s) | the same panel redrawn | Phase 2.5 |
| Sim tick (0.4 ms/day → 6.2 s for 40 years) | 10 TPS × 0.4 ms/day ≈ negligible | good |

So pillar 3's "per-tick allocation" item will be applied **in the UI**: with `ui/state/store.ts` +
`selectors` only the changed field is updated (`el.textContent !== v` check) and the HUD is not rebuilt from
scratch. On the netcode side **no micro-optimisation is proposed** (the measurement does not support it);
only in Phase 3 is a "dirty-flag" noted as an optional improvement.

---

## 5. Agent infrastructure (`AGENTS.md`, `.agents/skills/`, ADRs)

### 5.1 `AGENTS.md` outline (section headings)

1. **What this project is** — a 3D grand strategy game running in the browser; sim in a worker, render on
   the main thread.
2. **Mandatory layer boundaries** — the §2.3 table; examples of violations (red lines).
3. **Determinism guarantees** — `Math.random()` forbidden (in the sim), `Date.now()` forbidden, ordering
   based on Map/Set iteration forbidden, all mutable sim state inside `WorldState`; module-level `let`/`Map`
   **forbidden in the sim**. When the save format changes, `WORLD_VERSION` + `migrate()` are mandatory.
4. **Code standards** — strict TS, `noUnusedLocals`, functions ≤ ~80 lines, system files ≤ ~400 lines, a new
   mechanic = a new system file + registry entry (bloating an existing file is forbidden).
5. **Verification gate** — after every commit: `npm run verify` (tsc → build → architecture-check →
   determinism → simcheck → simprobe → victoryprobe → armyprobe). On a KPI regression the table is written
   to `docs/benchmarks/`.
6. **Data addition flow** — edit `data/*` → `validateDefinitions()` passes → `npm run verify`.
7. **Commit/PR discipline** — atomic commits, one logical change, `git mv` in a separate commit.
8. **Forbidden list** — React/DOM in `engine/`, mutating the scene from `ui/`, `performance.now()` in the
   sim (free in the renderer), direct `localStorage`.

### 5.2 `.agents/skills/`

| File | Content |
|---|---|
| `balance-and-simulation.md` | the 4 harness commands + their arguments, the KPI target table (§6.4), baseline numbers, the "change → measure → record" protocol, the determinism test |
| `architecture-boundaries.md` | layer diagram, permission matrix, forbidden imports, the "which job belongs to which layer" decision tree, the `verify.sh` architecture check |
| `data-driven-assets.md` | steps for adding a unit/building/event/balance (with 3 example diffs), registry validation, the `data` vs `content/balance` split, the i18n key requirement (TR+EN together) |

### 5.3 ADRs + living status

```
docs/adr/README.md                 index + format rule (abbreviated MADR)
docs/adr/template.md
docs/adr/0001-ui-reactivity-model.md        ← the decision submitted for approval (§7)
docs/adr/0002-shared-types-direction.md     ← cutting the types→engine inverted dependency
docs/adr/0003-data-vs-balance-split.md      ← the data/ vs content/balance/ split
docs/adr/0004-system-registry.md            ← a new mechanic = a registered system
docs/adr/0005-determinism-contract.md       ← forbidden APIs in the sim + the determinism test
docs/status/current-phase.md       ← "Phase X, step Y, last verification output, open risks"
```

At the end of every phase `current-phase.md` is updated → the next session/agent does not have to build
context from scratch.

### 5.4 `scripts/verify.sh` (the single gate)

```
1. npx tsc --noEmit
2. npm run build              → bundle size (recorded)
3. scripts/architecture-check.sh   → layer violation grep
4. npx tsx scripts/determinism.ts  → 2× 5 years, is the final state hash equal
5. npx tsx scripts/simcheck.ts 30 …  → KPIs into the table
6. npx tsx scripts/simprobe.ts / victoryprobe / armyprobe
7. → write docs/benchmarks/<date>-<phase>.md automatically
```

`determinism.ts` (added in Phase 0, ~40 lines): runs 5 years twice with the same seed and compares the
sha256 of `JSON.stringify(world)`. This test catches leaks such as `Math.random`, Map ordering and module
state immediately — the **most valuable safety net** during the refactor.

---

## 6. Phase plan

### General rules (for every phase)
- At the end of the phase **4 commands + tsc + build** are green; the KPI table is written to
  `docs/benchmarks/`.
- Every commit is atomic and revertible; `git mv` and a content change are **never** in the same commit.
- Until the end of Phase 1 **behaviour must not change**: the simulation output must be bit-identical
  (`determinism.ts` + the same `simcheck` KPIs). This is the correctness proof of the refactor.

### Phase 0 — Agent infrastructure (code behaviour does not change)
| Step | Commit | Content |
|---|---|---|
| 0.1 | `docs: add AGENTS.md contract` | §5.1 |
| 0.2 | `docs: add agent skills` | 3 skill files |
| 0.3 | `docs: add ADR scaffolding + status` | §5.3, first versions of ADRs 0001–0005 (0001 an approved decision) |
| 0.4 | `chore: add verify + determinism harness` | `verify.sh`, `architecture-check.sh`, `determinism.ts`, `package.json` scripts |
| 0.5 | `docs: record baseline benchmark` | today's KPIs (report §1 table) |

**Gate:** `npm run verify` passes in one command; the determinism test **must pass** (does it pass today?
Because of the `startOrg`/`sessions` module state probably on the first run, but it may differ on the second
boot — if the test exposes this it is marked as a "known issue" to be fixed in Phase 2).
**Duration:** ~half a day. **Risk:** none (documents + scripts only).

### Phase 1 — Data/balance extraction (same behaviour, with shims)
| Step | Commit | Content |
|---|---|---|
| 1.1 | `feat(data): registry + definition validation` | `data/registry.ts`, `validateDefinitions()` (dev-only assert) |
| 1.2 | `refactor(data): extract units + cultures` | `data/units.ts`, `data/cultures.ts`; `ArmyTemplate.ts` reads from them (**old exports kept as shims**) |
| 1.3 | `refactor(data): extract buildings + edicts + doctrines` | `data/buildings.ts`, `edicts.ts`, `doctrines.ts` |
| 1.4 | `refactor(balance): ai constants` | `content/balance/ai.ts`; `AISystem` reads the constants |
| 1.5 | `refactor(balance): combat + siege constants` | `content/balance/{combat,siege}.ts` |
| 1.6 | `refactor(balance): economy + supply constants` | `content/balance/{economy,supply}.ts` |
| 1.7 | `refactor(balance): difficulty profile + victory thresholds` | `difficulty.ts`, `data/victory.ts` |

**Gate:** `determinism.ts` **exactly the same hash**; `simcheck` KPIs ±0.
**Duration:** 1–2 days. **Risk:** medium-low — if the values are not copied exactly the balance drifts, so a
KPI comparison at every step is mandatory. **Rollback:** revert a single file (thanks to the shims).
**Payoff:** all of the balance work in Phase 3 can now be done without touching a system file.

### Phase 2 — Directory and layer refactor (same behaviour)
| Step | Commit | Content | Risk |
|---|---|---|---|
| 2.1 | `refactor(shared): move types + break cycles` | `types/*` → `shared/`; the `WorldState` type into `shared/types/worldState.ts`; `protocol.ts` cleaned up | **high** (117 imports) — a single pass with the `@shared` alias |
| 2.2 | `refactor(shared): move util + i18n` | `util/math`, `names`, `i18n/*` | low |
| 2.3 | `refactor(engine): move ClientWorld to bridge` | the finding #3 fix | low |
| 2.4 | `refactor(render): extract render/ layer` | `engine/render/*` → `render/scene|assets|camera`, `audio` | medium |
| 2.5 | `refactor(ui): split runtime + add state store` | `ui/runtime/*` moved; `ui/state/store.ts` + diff-based HUD update | medium (**measurable payoff**) |
| 2.6 | `refactor(app): split Game orchestrator + input` | `Game.ts` 635 → ~250 + `app/input/*` + persistence | medium |
| 2.7 | `refactor(sim): split worker + system registry` | `workerEntry` + `bridge/*` + `systemRegistry` (call order **preserved**) | **high** |
| 2.8 | `fix(sim): move module state into WorldState` | Council sessions and battle-opening organization → state; v8 → v9 migration + fresh-process battle-resume probe | medium |
| 2.9 | `chore: remove shims + enable architecture-check` | `types/` deleted, the `verify.sh` architecture gate becomes mandatory | low |

**Gate:** tsc/build/architecture-check green; `determinism.ts` the same hash; KPIs ±0; **HUD FPS
measurement** (after 2.5: a `requestAnimationFrame` jank counter, before/after).
**Duration:** 3–4 days. **Risk:** the highest phase. Mitigation: one commit per step + alias + `verify.sh` at
every step; 2.1 and 2.7 are each a session on their own.
**Note:** in Phase 2.7, if the `systemRegistry` call order is not preserved **exactly**, the balance drifts →
the order table is mandatory in ADR-0004 and the determinism test catches it.

### Phase 3 — Gameplay: 5 moves + P1 (the report)
| Step | Commit | Content | Target KPI |
|---|---|---|---|
| 3.1 | `feat(ai): dynamic army demand + reinforce` | `balance/ai.ts`: peacetime `2+prov/20`, wartime `4+prov/10`, gold > 3× income → extra; fill existing regiments with `recruitUnits` | army/manpowerMax 20–45% → 60–80% |
| 3.2 | `feat(combat): siege pacing aligned with peace timer` | `balance/siege.ts` retuned; a siege lock in the AI (`abandonEnemyRadius`); peace threshold 480→900 days (config) | sieges completed 0/12 → >70% |
| 3.3 | `feat(diplomacy): occupation→annexation + war goals` | occupation timer, N months held → `owner`; target provinces at the peace table; a `claim` field | provinces changing hands/10 years: 1% → 8–15% |
| 3.4 | `fix(worldgen): neutral throne placement` | `realmStarts` removed from the throne candidates, `owner=-1` + a guard garrison | `throne` victory 5 years → 25–60 years |
| 3.5 | `feat(ui): divan recommendations panel` | `ui/state` + a rule-based recommendation generator (P2-1) | ≥2 clickable objectives in the first 10 minutes |
| 3.6 | `feat(ai): army roles (front/siege/home/raid)` | P1-2 | idle armies 44/47 → <40% |
| 3.7 | `feat(economy): tax policy cycle + visible heat` | P1-3 | prosperity/capacity 55/93 → ≥75% |
| 3.8 | `feat(governance): rebellion outcomes` | P1-4 | rebel victory → ownership change |
| 3.9 | `feat(ui): diff-based HUD + save migration` | P2-3, P2-5 | HUD rebuild 4 Hz → 0 |

**Gate:** at the end of every step the KPI table must move towards the target; a step that does not reach it
gets a second round of tuning through the `content/balance/` constants (no code change — that is the payoff
of Phase 1).
**Duration:** 3.1–3.5 ~3–4 days, 3.6–3.9 ~3 days. **Risk:** balance; mitigation: measure every step on its
own and `git revert` when needed.

### Total
| Phase | Duration | Does behaviour change | Main risk |
|---|---|---|---|
| 0 | 0.5 days | no | — |
| 1 | 1–2 days | no (bit-identical) | value copying error |
| 2 | 3–4 days | no (bit-identical) | import/call order |
| 3 | 6–7 days | **yes** (intended) | balance |

---

## 7. Decisions submitted for your approval (ADR candidates)

| # | Decision | Options | My recommendation |
|---|---|---|---|
| **A** | UI reactivity model | (1) Full move to React (a renaissance), (2) **imperative controller + `ui/state` diff-based subscription** (keeps the existing code, solves the 4 Hz problem), (3) hybrid: new panels (Divan) in React, old widgets imperative | **(2) + (3)**: React only in new/complex panels; the existing 2.7k lines are not broken. Lowest risk and effort, same payoff |
| **B** | Refactor scope | (a) move everything (full §2.2), (b) separate only `engine/` + `render/`, leave `ui/` in place | **(a)**, but Phase 2.5 (moving `ui/`) last (lowest-risk order) |
| **C** | `shared/` vs alias | (a) a deep `@shared/...` alias, (b) relative paths | **(a)**: the alias goes into `vite.config.ts` + `tsconfig.paths`, the move diff shrinks by 70% |
| **D** | Keep shims in Phase 1? | (a) yes, removed at the end of Phase 2, (b) no, straight to the new paths | **(a)**: rollback and gradual migration are easy |
| **E** | Determinism test gate | (a) warning, (b) **fail** | **(b)** — the only real guarantee of the refactor |
| **F** | Delete `types/` entirely? | (a) yes, (b) keep a thin re-export layer | **(a)**, in Phase 2.9 (the one right way; the shims are temporary) |

In addition, things I **recommend leaving out of scope** (for now): mobile/touch (P2-4), bundle splitting,
netcode dirty-flag optimisation — the measurement and the phase order put them after Phase 3.

---

## 8. Risk management

| Risk | Impact | Mitigation |
|---|---|---|
| A path missed while moving 117 imports | the build breaks | alias + a single "import rewrite" commit + `tsc` at every step |
| Silent balance drift during the refactor | the game changes and nobody notices | Phase 0 `determinism.ts` + the KPI ±0 gate |
| The `systemRegistry` call order changes | the simulation diverges | the order table in ADR-0004; the determinism test |
| A large diff, poor review | risk of error | `git mv` in a separate commit, content changes in another |
| In Phase 3 a KPI does not reach target | disappointment | a second round of tuning through `content/balance/` with no code change |
| Old saves break | playtest data loss | `migrate()` + a `WORLD_VERSION` bump in Phase 2.8 + 3.9 |

---

## 9. First step after approval

**Phase 0.1 → 0.4** (one session): `AGENTS.md`, 3 skills, ADR scaffolding + 0001–0005, `verify.sh` +
`determinism.ts` + `architecture-check.sh`, the baseline benchmark record. Code behaviour does not change,
`npm run verify` goes green, and the gate for every later phase is ready.

> If you disagree with any of the **A–F decisions** while approving, say so and the plan is updated
> accordingly. If approval means "start Phase 0", I go straight to applying 0.1.
