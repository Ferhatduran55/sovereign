# 0002 — The `shared/` layer and cutting the reverse dependency

- **Status:** Accepted
- **Date:** 2025-12-08
- **Context:** The `src/types` layer depended on engine: `src/types/protocol.ts:7`
  `import type { WorldState } from '../engine/sim/WorldState'`. That thickens the "types" layer and
  invites a cycle (not yet broken today, but `WorldState`'s fields import from `types/*`). Because
  `tsc` tolerates cycles, the error deepens silently. On top of that, pure helpers such as i18n, RNG
  and math lived under `engine/`, so the UI layer *looked* dependent on "engine" — the dependency
  direction was not wrong, the file was in the wrong place.
- **Options:**
  1. Keep `types/` where it is and separate only the `WorldState` type (minimal fix).
  2. **A full `shared/` layer:** `types/*`, `protocol.ts`, `util/{math,rng,names}`, `i18n/*` move there;
     it depends on nothing.
  3. Copy the `WorldState` type into `types/` (which "hides" the cycle) — rejected.
- **Decision:** **2.** `src/shared/` is the one-way bottom layer:

```
shared/types/{world,entities,config,diplomacy,events,worldState}.ts
shared/protocol.ts        (worker ⇄ main)
shared/util/{math,rng,names}.ts
shared/i18n/{index,locales/*}
```

- The `WorldState` **type** moves to `shared/types/worldState.ts`; `engine/sim/state/world.ts` keeps
  only the creation/mutation functions and imports that type.
- Aliases: `@shared/*`, `@data/*`, `@engine/*`, `@render/*`, `@ui/*` (`tsconfig.paths` + `vite.config`).
- Migration rule: the move is a `git mv` commit (a 100% rename diff); fixing imports is a separate
  commit.
- **Consequences:**
  - Positive: the cycle is gone at the root; the UI's import of `i18n`/`math` no longer counts as
    "depending on engine"; the aliases shrink the refactor diff by ~70%. 117 imports can be fixed in a
    single pass.
  - Negative: a one-off large diff (Phase 2.1, the riskiest step); the migration cannot be done without
    shims.
  - Reversal: medium — the Phase 2.1 commit can be reverted on its own; the aliases stay.
