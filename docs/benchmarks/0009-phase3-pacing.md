# 0009 — Phase 3.8/3.9: gameplay pacing (truce, war frequency, manpower)

Date: 2026-12-08 · Scope: `engine/content/balance/{ai,economy}.ts`,
`engine/sim/DiplomacySystem.ts`

## Problem

The world "moved", but its pacing was slow and wars could not reproduce themselves:

| Symptom | Measurement |
|---|---|
| Battles won | **6** over 30 years |
| Wars | 3–4 over 30 years, zero for years at a time |
| Truce | **1080 days (3 years)** — the world froze once a war ended |
| Manpower | after 30 years, 4 realms sat at 400–900 (4–8% of max) |
| `unrest` | 18.3 (siege load) |

## Change

| Key | Before | After | Rationale |
|---|---|---|---|
| `truceDays` | 1080 (fixed) | **360** | a follow-up can come after a won war |
| `warGraceDays` | 60 | 45 | the world moves earlier |
| `warChanceBase` | 0.10 | 0.14 | war declaration frequency |
| `manpowerReplenishRate` | 4.5%/month | **7%/month** | a realm fighting two wars back to back sat army-less for 5 years; refilling from 0 took ~14 months |

## Result (30 years, seed 123456)

| Metric | Phase 3.7 | Now |
|---|---|---|
| `battle` events | 6–111 | **115** |
| `overrun` | 1 | **52** |
| `siegeEnd` | 0 | **12** |
| Manpower (realms with max 4.8k–12.5k) | 264–4,883 | **149–10,881** |
| `unrest` | 18.3 | **4.8** |
| Wars (y30) | 4 | 4 |
| Largest / smallest realm | 74 / 21 | **94 / 18** |

## Time to victory (150 years)

| Victory | Phase 3.7 | Now |
|---|---|---|
| `sovereignty` | y34.3 | **y40.7** (b0) |
| `throne` | y40.3 | **y59.7** (b4 — the throne changes hands) |
| `conquest` | none | none |

All three victories are now at a "playable length" (40 / 60 / >150 years) and none of them is free.

## Gate

`npm run verify` **PASS 8/8** (222 s). Determinism `696f872ed4aca4a8`.
