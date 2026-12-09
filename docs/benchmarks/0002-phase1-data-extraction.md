# 0002 — Phase 1: data/balance extraction (behaviour unchanged)

- **Date:** 2025-12-08
- **Purpose:** Prove that Phase 1 preserved behaviour **bit for bit**, and document the new data layer.

## 1. Determinism (the main proof)

| Run | Hash |
|---|---|
| Phase 0 baseline (5 years / 123456) | `7e6ce0bb4e380b16` |
| Phase 1.2 (units + cultures) | `7e6ce0bb4e380b16` ✅ |
| Phase 1.3 (buildings + edicts + doctrines) | `7e6ce0bb4e380b16` ✅ |
| Phase 1.4 (AI + siege constants) | `7e6ce0bb4e380b16` ✅ |
| Phase 1.6 (economy coefficients) | `7e6ce0bb4e380b16` ✅ |
| Phase 1.7 (difficulty + victory + supply) | `7e6ce0bb4e380b16` ✅ |

**Result:** the data extraction did not change the simulation result by a single bit.

## 2. Balance KPIs — `simcheck 30y`, `simprobe 15y`, `victoryprobe`, `armyprobe`

**Line for line identical** to the Phase 0 baseline:

| KPI | Phase 0 | Phase 1 |
|---|---|---|
| realm 0 (Aldermark) gold / soldiers | 311,228 / 1,393 | 311,228 / 1,393 |
| Prosperity / capacity / taxHeat | 55.2 / 93.3 / 5.9 | 55.2 / 93.3 / 5.9 |
| Idle armies | 44/47 | 44/47 |
| Event counter | invest 352, rebel 96, siegeStart 18, war 3, peace 2 | same |
| Ownership changes / completed sieges | 4 / 0 | 4 / 0 |
| `throne` / `sovereignty` / `conquest` | 5.0y / 24.2y / none | 5.0y / 24.2y / none |
| Siege maths (200/400/1000 strength) | 259 / 203 / 81 days | same |

## 3. New structure

### `src/data/` (definitions)
| File | Contents | Former home |
|---|---|---|
| `registry.ts` | `createRegistry`, `validateDefinitions`, `register` | new |
| `units.ts` | 6 unit definitions (`UNIT_DEFS`, `UNIT_BY_ID`) | `ArmyTemplate.ts` |
| `cultures.ts` | 8 culture profiles (`CULTURE_DEFS`, `CULTURE_BY_ID`) | `ArmyTemplate.ts` |
| `buildings.ts` | 5 buildings (`BUILDING_DEFS`, `BUILDING_IDS`) | `types/world.ts` |
| `edicts.ts` | 8 edicts + `aggregateEdicts` | `types/diplomacy.ts` |
| `doctrines.ts` | 10 doctrines + `DOCTRINES_BY_CONTEXT` | `types/diplomacy.ts` |

### `src/engine/content/balance/` (balance)
| File | Scope |
|---|---|
| `ai.ts` | 26 AI constants (declaring war, peace thresholds, army demand, thinking interval, investment) |
| `siege.ts` | 14 siege constants (duration formula, power bounds, assault, lift radius) |
| `economy.ts` | 70 economy coefficients (tax, prosperity, population, building cost, score, bankruptcy) |
| `supply.ts` | 30 supply/attrition coefficients |
| `difficulty.ts` | 4 difficulty profiles (only `aiGoldStart` is active for now — expanded in Phase 3) |
| `victory.ts` | victory thresholds (throne duration, sovereignty share, year limit) |

### Shims (deleted in Phase 2.9)
`ArmyTemplate.ts` → `UNIT_STATS`, `CULTURE_PROFILE`, `UnitStats`, `CultureProfile`
`types/diplomacy.ts` → `EDICT_DEFS`, `EDICT_PILLARS`, `ZERO_EFFECTS`, `aggregateEdicts`, `DOCTRINES_BY_CONTEXT`
`types/world.ts` → `BUILDINGS`

## 4. Gain

- Balance tuning no longer touches a system file: e.g. siege duration = `content/balance/siege.ts`.
- `validateDefinitions()` runs at worker boot: a duplicate/missing id prevents the game from starting
  (throws in dev).
- `ArmyTemplate.ts` 196 → 160 lines; `types/diplomacy.ts` 169 → 105; `types/world.ts` was stripped of
  data tables.
- `npm run arch` also audits the new `data/` layer (DOM/engine imports are forbidden).

## 5. Known debt

- Victory thresholds and economy score weights are **duplicated in two places** (`economy.ts` score
  weights and `victory.ts` province scores). To be reduced to a single source in Phase 3.3 (`victory.ts`
  is the correct one).
- 5 fields of the `difficulty.ts` profile are not used yet (to be wired into the AI economy in Phase 3.1).
- The ordering of `data/doctrines.ts` determines `WarCouncil` behaviour; a change of order equals a
  balance change.
