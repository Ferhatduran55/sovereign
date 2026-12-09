# 0004 — Phase 3.2: make wars produce outcomes (conquest + the war cycle)

Date: 2026-12-08 · Scope: `engine/content/balance/ai.ts`, `engine/sim/AISystem.ts`,
`scripts/armyprobe.ts`

## Problem (baseline, measured over 30 and 60 years)

1. **No conquest at all:** `ownerChanges = 0` over 30 years. Sieges reached 99.7% and were then
   cancelled; 365 sieges were lifted, every one of them "besiegers=0" (the army had been pulled to a
   battlefield or had fled).
2. **The war cycle was dead:** from year 11 onward `wars = 0` permanently. Six realms, ~10 war
   declaration chances per year, zero wars.
3. Peace came far too early: `warscore < -22` or 480 days → wars closed before even a few sieges could
   finish.

## Root cause (found by measurement)

The continuous reinforcement from Phase 3.1 brought every realm to **equal strength** (power ratios
0.5–1.4). The declaration gate was `ratio < 1.0` (defender 0.6), so nobody could attack; on top of
that, 2 realms had the `merchant` personality and that personality never declared war. Result:
permanent peace.

## Change

| Key | Before | After | Rationale |
|---|---|---|---|
| `attackRatioDefault` + `aggressionRatioBonus` | 1.0 (fixed) | 1.0 + agg×0.75 | an aggressive ruler accepts a worse ratio (1.0–1.75) |
| `merchantAttackRatio` | (no war) | 0.6 | a merchant realm only attacks a weak target |
| `peaceWarscoreLow` | -22 | -35 | accepting defeat comes later |
| `peaceExhaustion` | 62 | 72 | |
| `peaceMaxWarTicks` | 480 days | 720 days | leaves room for one siege+march cycle |
| `peaceWarscoreHigh` | 35 | 45 | the winner demands more land |

`armyprobe` now reads the peace thresholds from `AI_BALANCE` instead of hardcoded text (so it does not
report stale numbers after tuning).

## Result

| Metric (60 years) | Baseline | Now |
|---|---|---|
| `ownerChanges` (province ownership change) | 0 | 46 |
| `controllerChanges` (occupation) | ~193 (over 12 years) | 919 |
| Years without war | 11–60 (no war at all) | 0 (1–4 wars every year) |
| War declarations | 1 | 5 (over 60 years) + continuous |
| `battle` events | 4 | 93 |
| `overrun` | 1 | 49 |
| `siegeEnd` | 0 | 2 |

30-year simcheck: prestige 55–324 → 62–485 (wars are being won), manpower 5.1k–9.8k → 0.7k–5.5k
(units are actually being fed), rebels 5–6 → 25 (conquest + war exhaustion; the 3.3/3.6 target).

`victoryprobe`: sovereignty y26.0 (the player wins — to be made harder in 3.4),
throne y5.0 (3.4), conquest not within 150 years (3.4).

## Gate

`npm run verify` **PASS 8/8** (95 s). Determinism: `88e013e9d21dded8` (a behaviour change, expected).
