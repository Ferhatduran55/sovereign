# 0003 — Phase 3.1: AI army demand and regiment reinforcement

Date: 2026-12-08 · Scope: `engine/content/balance/ai.ts`, `engine/sim/AISystem.ts`,
`engine/combat/ArmyManager.ts`, `engine/map/Pathfinder.ts`

## Problem

In the `simcheck` baseline (30 years, seed 123456, normal) the world stalled at 47 armies: the
6 realms accumulated ~34,000 manpower and their treasuries held ~300,000 gold, yet only ~3,400
soldiers were in the field. Army demand was `armyBase 2 + prov/14`; being at war added 1 army. So
**gold and manpower never returned to the field** — which is why wars, sieges and conquests were
cautious and slow.

## Change

New balance keys (`AI`):

| Key | Value | Meaning |
|---|---|---|
| `armyPerProvinces` | 20 (was 14) | in peacetime, one field army per 20 provinces |
| `armyWarBase` / `armyPerProvincesWar` | 4 / 10 | demand at war: 4 + prov/10 |
| `surplusGoldMonths` | 3 | a treasury above 3 months of income adds +1 army demand |
| `reinforceBelowRatio` | 0.7 | reinforce when field soldiers are below 70% of manpowerMax |
| `reinforceBatch` | 100 | soldiers per reinforcement batch |
| `reinforceManpowerReserve` | 0.5 | manpower reserve — do not drain the realm dry |

`recruitUnits()` now takes a `hostId`: reinforcement **grows an existing regiment** instead of
creating a new army per batch (the first attempt exploded from 74 to 268 armies, which is why this was
added).

## Result (simcheck 30y 123456 normal 5)

| Metric | Before | After |
|---|---|---|
| Field armies | 44–47 | 74 |
| Total soldiers | ~3,400 | ~29,800 (+780%) |
| Rebels (alive) | 6 | 5 |
| prosperity avg. | 55.2 | 53.6 |
| unrest avg. | 1.3 | 1.1 |
| Richest treasury | 313,401 | 285,026 |
| Determinism | `7e6ce0bb4e380b16` | `1d6866e10897b318` (expected: a behaviour change) |

## Side finding: pathfinding performance (separate commit)

As the army count grew, the 30-year simulation went from **7 s → 184 s**. The profile (timing per file)
showed 96% of the cost in `Pathfinder.findPath`: 38,811 **failed** searches, 3.4 ms on average, 18 ms
worst case. Armies were searching for paths to unreachable targets (provinces cut off by sea or
mountains), and A* scanned the whole continent before giving up.

Fix: `Pathfinder.components()` — a union-find **connected component** array per cost grid (cached by
version). Before running A*, `findPath` checks `comp[start] !== comp[goal]` and returns `null` in O(1).
The result is identical (same number of calls/failures, determinism and KPIs bit for bit); the duration
went **184 s → 8.3 s**.

## Gate

`npx tsc --noEmit` clean · `npm run arch` PASS · `npm run build` 3.3 s ·
`npm run determinism` PASS ·
`victoryprobe`: sovereignty y23.9 (b5), throne y5.0 (b5), conquest not within 150y.
