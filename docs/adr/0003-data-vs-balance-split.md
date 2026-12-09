# 0003 — The split between `data/` (definition) and `engine/content/balance/` (balance)

- **Status:** Accepted
- **Date:** 2025-12-08
- **Context:** Game definitions and balance constants lived inside system files:
  `UNIT_STATS`/`CULTURE_PROFILE` → `engine/combat/ArmyTemplate.ts`; `EDICT_DEFS`/`DOCTRINES_BY_CONTEXT`
  → `types/diplomacy.ts`; siege duration → `CombatResolver.ts:471`; AI army demand →
  `AISystem.ts:152`; tax/regeneration → `EconomySystem.ts:27-48`; difficulty → `WorldState.ts:167`.
  Consequence: tuning balance meant touching system logic, and a revert via `git revert` got tangled
  up with the logic.
- **Options:**
  1. A single `data/` directory (definition and balance together).
  2. **Two separate places:** `data/` = something that exists in the world; `engine/content/balance/`
     = numeric balance.
  3. JSON files (runtime loading).
- **Decision:** **2.**
  - `src/data/*.ts`: `units`, `cultures`, `buildings`, `edicts`, `doctrines`, `emblems`, `victory`,
    `worldGen` + `registry.ts` (typed `get/has/all`, `validateDefinitions()` at startup).
  - `src/engine/content/balance/*.ts`: `balance` (root), `ai`, `economy`, `combat`, `siege`,
    `difficulty`, `supply` — `as const` + typed, with a unit comment each.
  - `src/engine/content/presets/*.ts`: `armyFormation`, `camera` (starting values, not behaviour).
- **Why not JSON (option 3):** JSON provides neither `as const`/type safety nor comments; the Vite
  import cost is negligible; a type error is caught at compile time (with JSON it moves to runtime).
  If mod support is needed, the door to JSON stays open (the registry already expects `readonly` data).
- **Why not a single directory (option 1):** adding content (a unit) and changing balance (siege
  duration) happen at different frequencies and need different review. Separate files mean a clean
  `git revert` and a benchmark comparison.
- **Consequences:**
  - Positive: balance tuning does not touch system files; as `data/` grows, registry validation catches
    errors early; groundwork for mod support.
  - Negative: there is a small conceptual boundary between the two directories — "is this number a
    definition or balance?" must be asked in code review. The rule: *"does the player see this number
    as a property of something (definition), or is it the game's difficulty/speed setting (balance)?"*
  - Reversal: not expensive — Phase 1 was shimmed, so a file-level revert is possible.
