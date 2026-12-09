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

`CombatResolver.startOrg` (battle opening formation, a temporary value inside a battle only) was
deliberately left at module scope: beaten enemy entries are cleaned up with `delete` and the value is
rewritten at the start of each battle → it cannot produce a difference between processes.

## Change

| What | Before | After |
|---|---|---|
| Council sessions | module `Map` | `world.councils: Record<number, CouncilSession>` |
| `WORLD_VERSION` | 3 | **4** |
| Old saves | **rejected** when `version` did not match | **upgraded** via `migrateSave()` |
| Migration | none | `shared/save/migrate.ts` — pure, DOM-free, step by step (`v3 → v4`) |
| Verification | — | `scripts/migrateprobe.ts` (step 9 of the gate) |

`migrateprobe` proves: v3 → v4 is applied, `councils` is created, it is **idempotent** (no steps on a
second pass), a current save passes through untouched, a save from the future is rejected, and a very
old save is rejected.

`reloadprobe` also puts pre-v4 dumps (no `councils` in the save) through the same path.

## Result

- `npm run verify` is now **9 steps**: tsc → build → arch → determinism → simcheck → simprobe →
  victoryprobe → armyprobe → **migrateprobe**. All PASS (227 s).
- Determinism: `8934e1aaf4b34e4b` (different from the previous hash because Council state is now part of
  the world — an expected behaviour change, `run1 == run2` preserved).
- `reloadprobe`: after `--write`, two separate processes produce the same continuation hash
  (`032bc74f524001a6`).
