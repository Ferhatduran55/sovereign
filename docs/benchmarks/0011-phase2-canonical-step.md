# 0011 — Phase 2.7: a single canonical simulation step (`engine/sim/advance.ts`)

Date: 2026-12-08 · Scope: `engine/sim/advance.ts` (new), `engine/sim/SimWorker.ts`,
`scripts/{determinism,simcheck,siegeprobe,victoryprobe,armyprobe,reloadprobe}.ts`

## Problem

The system order was **copied in six places**: `SimWorker.daily()/step()` + 5 harnesses. Each wrote its
own `updateWeather → seasonTransition → dailyEconomy → … → monthly*` sequence, and they had already
diverged:

| Difference | SimWorker | determinism.ts | simcheck.ts |
|---|---|---|---|
| `w.paused` set on victory | ✅ | ❌ | ❌ |
| quarterly `snapshots` | ✅ | ❌ | ❌ |
| monthly counter | `day % 30` | `day % 30` | `day % 30` (plus extra reporting) |

So the question "are we playing the same world?" could not be answered by looking at the code. Adding a
new system meant editing 6 files (report R1).

## Change

A new `src/engine/sim/advance.ts` — worker-independent, deterministic, one definition of the order:

```ts
export function advanceTick(c: SimContext): void   // tick: armies → combat → couriers → day boundary
export function advanceDay(c: SimContext): void    // day: weather/season/economy/…/AI/victory + monthly + quarterly snapshot
export function advanceDays(c, days)
export function advanceYears(c, years): number
```

`SimWorker.loop()` now calls `advanceTick(ctx)`; all 6 harnesses use the same function. The copied
`daily()` functions were deleted.

## Result

- Determinism: `87fd613211206e70` — **`run1 == run2`**, no difference between processes.
  (Different from the previous `8934e1aa…`; expected: the harness now also runs the worker's
  `w.paused`/snapshot side effects, i.e. exactly the code the game runs.)
- `reloadprobe`: after `--write`, two separate processes give the same hash (`b0a50f78daec5497`).
- `npm run verify` **9/9 PASS** (230 s).
- A new mechanic is now registered in **one place** (`advance.ts`), consistent with ADR-0004.
