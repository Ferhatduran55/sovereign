# 0015 — Siege lock-up: the root cause and measurement of "the siege freezes in place"

Date: 2026-12-08 · Scope: `src/engine/combat/CombatResolver.ts` (`tickSieges`, `startSieges`,
`cancelSiege`, `claimantRealm`, `reconcileSiege`, `besiegingArmies`),
`src/engine/content/balance/siege.ts`, `src/engine/sim/{debug,WorldState}.ts`,
`src/shared/save/migrate.ts`, `src/shared/types/events.ts`,
`src/shared/i18n/locales/{en,tr}.ts`, `scripts/{siegeholdprobe,siegeprobe,migrateprobe}.ts`,
`scripts/verify.sh`

## Reported symptom

> "If, while a siege is running, the opposing army arrives and destroys the besieging army, or the
> besieging force moves away, the siege stays stuck where it is."

Measurement (30 years, seed `123456`, previous build):

| Measurement | Before |
|---|---|
| Province-ticks left "under siege" with no army | **14,417** |
| Longest time a single province stayed frozen | **1,131 days** |
| Longest life of an orphaned siege | **309 ticks (30.9 days)** |
| Dead `province.siegeId` (a siege that does not exist) | 0 |

## Root cause — one wrong assumption

`tickSieges` counted a siege's armies through `a.siege === s.id`. `a.siege` is a **cache**: it is set
once and not cleared when the army enters battle. The resulting chain:

1. The besieging army enters a field battle at the foot of the wall (`a.battle >= 0`, `a.siege` still set).
2. That army drops out of the "besiegers" list → the list empties.
3. `attackerGone` is computed incorrectly; the "no army" branch **re-establishes the grace period on
   every tick**.
4. The province keeps `siegeId >= 0`: the garrison does not heal, prosperity is halved, unrest and
   refugees pile up. The siege does not advance but the province freezes — exactly the reported bug.

Second variant: after a province changes hands, the siege's `attacker` field still names the old owner.
The armies standing at the foot of the wall are now the *owner's* armies, yet the siege looks "still
running" (trace: `siege 733 / prov 51`, `attacker=3`, besieging armies realm 0, progress stuck at 60%
for 200 days).

Third bug (`startSieges`): an army *joined* another belligerent's siege because the `continue` check came
**after** the new-siege branch. That also left the `attacker` field stale.

## Fix — the single source of truth is "who is at the foot of the wall"

- `besiegingArmies(ctx, s)`: the army list is **re-derived every tick**; `a.siege` is only a hint, not
  evidence. Armies in battle/rout/attached do not count as besiegers.
- `claimants(ctx, s)`: armies that still *claim* the province (in battle or on the road). They cannot
  advance it, but within the grace period they keep the siege alive — a besieger fighting a relief army
  does not lose months of progress.
- `claimantRealm(ctx, s)`: says who should continue the siege; if the old `attacker` is no longer valid
  (province changed hands, war ended, realm died) the siege is **handed over** to the strongest present
  claimant; if there is none it returns `-1` → cancel.
- `reconcileSiege`: rewrites the `a.siege`, `s.armyIds`, `p.siegeId` triple every tick.
- Grace is **one-shot**: `graceUntil` is set only once (if `< 0`), and when it expires the siege is
  removed with `expired`.
- `cancelSiege(ctx, s, reason)`: releases the armies, sets `p.siegeId = -1`, deletes the siege, and emits
  a `siegeLift` event (with TR/EN text). The capture path no longer calls `cancelSiege`: filtering
  `w.sieges` on a snapshot re-"completed" the same siege every tick and flooded `siegeEnd` events
  (measured: 1 event per tick for the same province).

Balance constants (`src/engine/content/balance/siege.ts`): `graceTicks: 300` → **`graceDays: 3`**
(the unit changed: a 300-tick = 30-day window re-established itself for ever) plus a new
**`siegeHoldRadius: 40`** (the radius the siege considers "at the foot of the wall").

## Result

The same measurement, seed `123456`:

| Measurement | Before | After |
|---|---|---|
| Frozen province-ticks with no army | 14,417 | **no freeze longer than 3.9 days** |
| Longest time a single province stayed frozen | **1,131 days** | **3.9 days** (= the grace period) |
| Longest life of an orphaned siege | 30.9 days | 3.9 days |
| Sieges completed in 15 years | 0 (not measurable) | **108** |
| Sieges lifted in 15 years | — | 239 (withdrew 159 / war ended 44 / did not return 36) |
| Provinces changing hands in 15 years | 0 (not measurable) | **1,892** |

`siegeprobe` now measures this: `started=7567 completed=108 lifted=239`, peak progress 100%, "longest
siege without progress" 3.9 days.

## Permanent gates

- `scripts/siegeholdprobe.ts` (**new**, `verify` step 9): 7 contracts over a 12-year run — a province
  does not freeze for more than 5 days, there is no dead `province.siegeId`, a held siege is **always**
  released on its deadline, `attacker` is always one of the present besiegers, sieges really happen, and
  when the besiegers are removed by hand it is cleared within 3 days and the province leaves the
  besieged state.
- `scripts/siegeprobe.ts` was **rewritten**: the old version kept its counters inside a `daily()`
  function nothing ever called, so it always printed `0` — the bug could not be caught in that state.
  It now measures start/completion/lift through `advanceTick`, peak progress, the number of provinces
  changing hands, and "longest stretch without progress"; it exits 1 on failure.
- `scripts/migrateprobe.ts`: 3 new checks for the `v5 → v6` step.

## Save format

`WORLD_VERSION 5 → 6`, `CURRENT_SAVE_VERSION 5 → 6`, a new `migrateV5toV6`. In an old save, sieges whose
walls already belong to the besieger (i.e. the frozen form of this bug) are **dropped** and
`province.siegeId` is cleared; legitimate sieges are preserved. The determinism hash changed
deliberately (`a0e7ed3795790603` → `7121701cef64fc50`, 5 years / seed 123456) — the siege lifecycle is
different now.

## Deliberate decisions

- Instead of resetting siege progress, **grace + hand-over**: for the player "the siege was suspended
  for a few days" is understandable, "progress was reset" is not.
- The `siegeLift` event is emitted with `warn/good/info` severity: a warning if the player's siege is
  lifted, good news if the player's province is saved.
- For rebel sieges (`attacker < 0`) `claimantRealm` returns -1; that case is handled separately through
  `rebelSiege`, otherwise every rebel siege would be cancelled immediately.
