# 0010 — Phase 2.8: module-level state → WorldState + save migration

Date: 2026-12-08 · Scope: `shared/types/worldState.ts`, `shared/save/migrate.ts`,
`engine/combat/WarCouncil.ts`, `engine/sim/{WorldState,SimWorker}.ts`, `scripts/{migrateprobe,reloadprobe}.ts`

## Problem

`WarCouncil.ts` kept open Council sessions in a **module-scoped** `Map`:

```ts
const sessions = new Map<number, CouncilSession>();
```

Consequences:
1. **Determinism risk (R1)**: the same seed, in the same process, depended on state left over from
   previous sessions.
2. **Save/load loss**: an open Council saved and reloaded was lost (the player lost their choice).
3. Leak: AI sessions were never removed from `sessions` (there was a cap of 20, but they still piled up).

`CombatResolver.startOrg` (the opening organization used to decide whether a defeat is a shattered
overrun) was initially left at module scope because entries are cleaned up when a battle ends and
rewritten when another begins. That rationale was incomplete: a save made mid-battle and loaded in a
fresh worker loses the baseline. This was the remaining Phase 2.8 item at the original checkpoint; it
was closed on 2026-12-09 as documented below.

## Change

| What | Before | After |
|---|---|---|
| Council sessions | module `Map` | `world.councils: Record<number, CouncilSession>` |
| Battle opening organization | module `Map` (`startOrg`) | `world.battleStartOrg: Record<number, number>` |
| Save format | v3 at initial council migration | v4 at that checkpoint; **v9 currently** |
| Old saves | rejected when `version` did not match | upgraded via `migrateSave()` |
| Migration | none | pure, DOM-free, stepwise chain (`v3 → v9`, including v8 → v9) |
| Verification | initial `migrateprobe` | migration assertions plus fresh-process `battleresumeprobe` in `verify` |

`migrateprobe` now proves the full v3 → v9 chain, council initialization, active-battle baseline
backfill, idle-army exclusion, idempotence, current-save pass-through, future-version rejection,
held-tax preservation and older-version rejection. `reloadprobe` wraps raw-world dumps as a save and
routes them through the same production migration chain the worker uses.

## Initial council-migration result — 2026-12-08

- The initial `npm run verify` had **9 steps**: tsc → build → arch → determinism → simcheck → simprobe →
  victoryprobe → armyprobe → migrateprobe. All PASS (227 s).
- Initial determinism hash: `8934e1aaf4b34e4b` (Council state became part of the world; repeat runs still
  matched).
- Initial `reloadprobe`: two processes produced the same continuation hash (`032bc74f524001a6`).

## Phase 2.8 closeout — 2026-12-09

- `CombatResolver` records opening organization in `world.battleStartOrg` both on battle start and when
  a reinforcement group joins. It clears entries on battle resolution, rout/overrun and army removal.
- Save format v9 adds the serialized registry. The v8 → v9 migration backfills active armies from their
  current organization (the true opening value is absent in v8) and leaves idle armies out.
- `battleresumeprobe` creates an active battle and joins a low-org attached reinforcement, saves before
  the deciding round, then compares uninterrupted and fresh-process continuation. Hashes match; the
  reinforcement is eliminated as shattered; all entries are cleaned up.
- Latest full `npm run verify`: **PASS, all 23 steps**. Five-year determinism hashes are
  `87c865124623331f` (repeat) and `ce97b61b338b3a0d` (alternate seed). Build: 2,952.82 kB
  (975.23 kB gzip).
