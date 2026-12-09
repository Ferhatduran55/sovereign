# 0006 — Phase 3.4: make the victory conditions meaningful

Date: 2026-12-08 · Scope: `engine/map/WorldGenerator.ts`, `engine/sim/WorldState.ts`,
`engine/sim/AISystem.ts`, `engine/combat/CombatResolver.ts`,
`engine/content/balance/{victory,ai}.ts`, `scripts/victoryprobe.ts`

## Baseline (end of Phase 3.3)

| Victory | Result | Problem |
|---|---|---|
| `throne` | **y5.0**, b5 | the throne city was not unowned; it spawned directly in b5's capital → a free victory after 5 years, without a single battle |
| `sovereignty` | y19.0 (sometimes b1) | a realm growing in peacetime reached the 60% score threshold by year 20 → victory without war |
| `conquest` | not within 150 years | the world could not produce a winner |

## Root causes

1. **The throne was owned.** `WorldGenerator` picked the "most central city" as the throne; ownership
   came via `startOwners`, and the throne was always a capital → `throneHolder` was that realm from day 0.
2. **The sovereignty threshold was absolute.** `total * 0.6` — it did not look at the runner-up's
   score. Any realm growing in peacetime passed it sooner or later.
3. **Conquest was structurally impossible.** In peacetime the winner took at most a border province; over
   150 years no realm could pass 60% of the map.

## Change

| What | Before | After |
|---|---|---|
| Throne city | a capital | an **independent free city** (`owner = -1, controller = -1`), the most central of the capitals |
| Free city rules | — | anyone may besiege it (the `hostile` rule); taking it **annexes** it; a `-60` attraction bonus in the AI target list |
| `throneHoldYears` | 5 | **15** (conquest + holding requires a real war) |
| `throneRivalryBonus` | — | 0.55 — the throne holder becomes everyone's rival and cannot sit on it |
| `sovereigntyChaserShare` | — | 0.6 — the target is `total*0.6 + runnerUp*0.6`, i.e. **leadership** is required |
| `peaceMaxBorderClaims` | 2 (only if no occupation) | **3** (always, with decisive victory) |

`victoryprobe` now also prints map leadership for every victory (`provinces leading=…`), so how close
conquest is becomes measurable.

## Result (150 years, seed 123456)

| Victory | Baseline | Now | Comment |
|---|---|---|---|
| `sovereignty` | y19–23, without war | **y52.9**, b0 | half a lifetime; you must overtake second place |
| `throne` | y5.0 free | **y22.7**, b5 | first take the free city, then hold it for 15 years |
| `conquest` | impossible | none (largest realm **53%** at 150 years, 5 realms alive) | now *measurable*: one realm does not manage to conquer, the world stays multipolar |

Conquest not completing within 150 years is a deliberate balance decision: for one superpower to swallow
the map, `peaceMaxBorderClaims` or the peace thresholds would have to be made more aggressive. Today
"winning by conquest" remains the hardest and longest road.

## Gate

`npm run verify` **PASS 8/8** (143 s). Determinism `5cd96f6db6f1edd8`.
