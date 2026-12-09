# 0014 — Phase 2.6 + 2.5 + 2.10: the `app/` layer, the UI store, and closing open items

Date: 2026-12-08 · Scope: `src/app/*` (Game, SaveManager, input/selection),
`src/ui/state/{store,uiState}.ts`, `src/shared/types/save.ts`,
`src/engine/content/balance/difficulty.ts`, `src/engine/sim/{EconomySystem,DiplomacySystem}.ts`,
`src/shared/save/migrate.ts`, `scripts/{selectionprobe,hudprobe,uistateprobe}.ts`, `verify.sh`

## Scope

The plan asked for the next two steps: **2.6 (splitting out app/)** and **2.5 (the ui/state store)**.
They were done together because both ask the same question: *"which layer owns which piece of
information?"* Three items left open in the report were also closed: `peaceRecoveryDays` and the
difficulty multipliers were defined but nothing `sense`d them.

| Step | Work | Result |
|---|---|---|
| 2.6a | `git mv src/game/Game.ts → src/app/Game.ts` | a separate commit, a 100% rename diff |
| 2.6b | selection rules moved to `app/input/selection.ts` | 23 checks, 2 real bugs fixed |
| 2.6c | `git mv src/persistence/SaveManager.ts → src/app/SaveManager.ts` | a separate commit |
| 2.6d | the `ui/` → `app/` dependency was cut | a `SaveStore` contract in `shared/types/save.ts` |
| 2.5a | `ui/state/store.ts` + `ui/state/uiState.ts` | a selector subscription channel |
| 2.5b | HUD clock/mode/drawer wired to the store | measured: 60 ticks → 60 set writes, 0 panel rebuilds |
| 2.10 | difficulty multipliers + post-war recovery | `save v4 → v5` |

## Real bugs found

### 1. Selection: clicking an enemy army wiped the selection

`Game.selectArmies` did this:

```ts
const mine = valid.filter((i) => this.cw.armies.get(i)!.owner === this.cw.playerRealm);
this.mutateSel('armies', mine.length ? mine : [valid[0]!], -1, -1);
```

The comment said "if you have no army of your own, select the first one", but the code **always**
selected `valid[0]` — so clicking an enemy army selected that enemy army without an `owner` check,
then played `sfx('click')` and showed enemy data in `InfoBoxPanel`. And on a shift-click, when a dead id
entered the selection, `valid.length === 0` became true and **the whole selection was cleared**. Neither
was visible without a renderer. The rule is now a pure function:
`resolveArmySelection(world, current, ids, additive)`.

### 2. `peaceRecoveryDays` was never read

Defined in `ECONOMY_BALANCE` since Phase 1 and used nowhere — because the world had no notion of "when
the war ended". The result was the **opposite** of the intent: the post-war bonus (faster devastation
and unrest decay, a prosperity bonus) applied to **every** province at peace **for ever**. A duchy that
had fought in year 3 was still healing at post-war speed in year 60.

- `Realm.lastWarTick` (the tick of the last war, -1 = never) → `endWar()` writes it on both sides.
- The bonus is granted only while at peace **and** if the war ended within `peaceRecoveryDays`; a realm
  that never fought gets no bonus (-1 is not a recovery window).
- The save shape changed → `WORLD_VERSION 4 → 5` + a v4→v5 migration (`lastWarTick = -1`).

### 3. The difficulty profile did not actually make a difference

`DIFFICULTY_PROFILES` defined seven fields and only `aiGoldStart` was read. `aiIncomeMul`,
`aiManpowerMul` and `playerUpkeepMul` are now applied **where the value is produced** (income
projection, manpower cap, upkeep). `playerGraceDays` and `aiWarArmyBonus` are deliberately still
unused — they belong to the AI army demand work, and taking credit for them here would be selling a
dream.

| Difficulty | Samat manpower | Cordoion manpower |
|---|---|---|
| easy | 225 | 4,491 |
| normal | 649 | 4,875 |
| brutal | 3,488 | 6,716 |

*(12 years, seed 123456; the default hash did not change because `normal` is the identity row.)*

## UI store: measure first, then claim

The HUD's 4 Hz full rebuild was item **R4** in the report and was marked "not measured, perceptual".
Since this sandbox has no real GPU, producing a **timing** number would have been fiction; instead the
**notification count** was measured (`scripts/hudprobe.ts`):

| Scenario | Slice writes | Drawer | Map-mode | Treasury |
|---|---|---|---|---|
| 60 day ticks | 60 | 0 | 0 | 0 |
| 40 pushes of the same day | 0 | 0 | 0 | 0 |
| open drawer | 0 | 1 | 0 | 0 |
| change mode | 0 | 0 | 1 | 0 |

So when a tick changes only gold, the clock is **not touched at all**; when the clock changes, the panel
is not rebuilt. The store achieves this with two rules: (1) an unchanged field keeps its previous
snapshot, (2) `select(pick, cb)` only calls when its own slice changed.

## Gate

10 → **15 steps** (new: `selectionprobe` 23, `uistateprobe` 25, `hudprobe` 12 checks).

`VERIFY: PASS` · ~305 s · determinism **`0a379a8000a12473`** (a new hash because behaviour changed;
`run1 == run2` preserved).

## Simulation KPIs (30 years, seed 123456)

| Metric | Before | After | Note |
|---|---|---|---|
| `unrest` avg. | 4.8 | **2.3** | post-war recovery is no longer unlimited |
| provinces with `unrest>50` | 18 | **10** | |
| rebels | 7 | **3** | |
| occupied provinces | 11 | **3** | |
| `battle` | 115 | 104 | |
| prosperity avg. | 39.4 | 38.1 | the recovery bonus is no longer free |
| idle armies | 45/70 | 33/72 | |
| victory (150 years) | sover. y40.7 / throne y59.7 | sover. y39.6 / throne y30.5 | |

## Remaining work (next steps)

- **2.7** the `SimWorker` split (`workerEntry` + `bridge/*` + `systemRegistry`) — the highest-risk step;
  the call order must be preserved.
- **2.5b (continued)** `InfoBoxPanel.refresh()` still compares a signature every 0.5 s; it could be
  wired to the selection slice.
- **3.x** the remaining gameplay moves; `playerGraceDays` / `aiWarArmyBonus` together with the AI army
  demand work.
