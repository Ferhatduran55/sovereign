# 0008 — Phase 3.6/3.7: post-war recovery + rebel suppression balance

Date: 2026-12-08 · Scope: `engine/content/balance/{economy,victory}.ts`,
`engine/sim/EconomySystem.ts`

## Problem

In Phase 3.3 the world started "changing", but **permanent damage** was piling up:

- `devastation` fell by 0.15/day and rose by 0.3/day during a siege → battlefield provinces never
  recovered.
- Over 30 years `prosperity 55.2 → 37.3`, `unrest 1.3 → 5.3`, and 8 rebel armies became permanent.
- The rebel suppression order (3.3) worked, but rebellions kept regenerating.

## Change

Peace-time recovery was added to `ECONOMY_BALANCE` (the old values still apply during war):

| Key | Value | Effect |
|---|---|---|
| `peaceDevastationDecay` | 0.2 (0.15 at war) | devastation clears faster in peacetime |
| `peaceUnrestDecay` | 0.35/day | unrest falls in peacetime |
| `peaceProsperityBonus` | 0.15/day | the province returns to prosperity |
| `peaceManpowerRegen` | 0.004·max/day | armies refill in peacetime |
| `peaceRecoveryDays` | 365 | (used for reporting) |

Also `sovereigntyChaserShare 0.6 → 0.7` — because growth speeds up in peacetime, the leadership
requirement was tightened.

## Result (30 years, seed 123456)

| Metric | Phase 3.5 | Now |
|---|---|---|
| Rebel armies | 8 | **2** |
| `unrest` | 5.3 | **3.0** |
| Largest realm | 86 | 79 |
| Idle armies | 76 | 64 |
| Idle armies (of total) | 34/76 | 31/64 |
| Total soldiers | 23.1k | 22.4k |
| Gold (richest) | 264k | 354k |

War still changes the map (20 ownership changes over 30 years), but the world can now **recover**:
rebellions are put down, prosperity returns, armies refill in peacetime.

## Time to victory (150 years, seed 123456)

| Victory | Phase 3.5 | Now |
|---|---|---|
| `sovereignty` | y32.7 | y34.3 |
| `throne` | y15.5 | y40.3 (the throne changes hands more often) |
| `conquest` | none | none (5 realms alive) |

## Gate

`npm run verify` **PASS 8/8** (177 s). Determinism `45488418418e68c6`.
