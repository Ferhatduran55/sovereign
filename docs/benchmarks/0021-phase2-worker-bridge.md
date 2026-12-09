# 0021 — Phase 2.7: worker bridge split and save-version alignment

Date: 2026-12-09 · Scope: `engine/sim/{workerEntry,advance}.ts`,
`engine/sim/registry/systemRegistry.ts` (new), `engine/bridge/{commands,delta,sandbox}.ts` (new),
`app/Game.ts`, save-version assertions, ADR-0004 and phase status.

## Change

- `SimWorker.ts` is now `workerEntry.ts`; it owns boot/load, the worker interval, geometry transfer and
  message transport.
- Command handling, per-worker delta state and sandbox actions are in separate `engine/bridge/` files.
- Tick, daily and monthly system order is registered in one immutable list in
  `engine/sim/registry/systemRegistry.ts`. `advance.ts` remains the only scheduler used by the worker
  and headless harnesses.
- The save migration module declared v8 while `WorldState.ts` still declared v7. `WORLD_VERSION` now
  aliases the shared `CURRENT_SAVE_VERSION`; `migrateprobe` asserts that the constants and new-world
  version stay aligned. No migration was needed: the v7 → v8 transform already existed.

## Determinism and balance

The plumbing refactor preserved the pre-existing 5-year hash exactly:

```text
before/after worker split: 8e048d81fa2dd252
```

At the Phase 2.7 / v8 checkpoint, the hash was `b0a82208eff90ac6` because `world.version` was aligned
from 7 to 8. Two runs matched, and a different seed produced `c0158634dc708061`. No system order or
balance value changed. The later v9 schema and current determinism hash are recorded in the Phase 2.8
closeout below.

The current 30-year / seed `123456` baseline remains 99 armies (82 idle), 53 rebel armies, 30 occupied
provinces, 558,148 world gold, 38.6 average prosperity and 21.2 average unrest. Current victory timings
are sovereignty at year 65.6, throne at year 15.7, and no conquest within 150 years. These are the
post-0020 gameplay values, not an effect of this refactor.

## Verification

| Gate | Result |
|---|---|
| `npm run verify -- --fast` after the worker split | PASS; hash unchanged at `8e048d81fa2dd252` |
| `npm run verify` after version alignment | **PASS — all 22 steps** |
| Single-file build | 2,952.22 kB (975.05 kB gzip) |
| `migrateprobe` | v8 alignment, v3 → v8 upgrade, idempotence and held-tax preservation PASS |
| `npm run arch` | PASS, including deterministic API checks for `engine/bridge/` |

## Phase 2.8 closeout — 2026-12-09

`CombatResolver.startOrg` is now `world.battleStartOrg`, keyed by army id. The resolver writes the
baseline when a battle starts and when a reinforcement joins, and removes it when the army leaves battle
or is removed. The canonical scheduler order and battle math are unchanged.

Save format v9 adds this field. The v8 → v9 migration initializes the registry and backfills only armies
already in battle from their current organization; v8 never stored the true opening value. The migration
preserves any valid preexisting entry and does not add idle armies.

`scripts/battleresumeprobe.ts` starts a battle through the real combat path, joins a low-organization
attached reinforcement, and saves before the decisive round. Uninterrupted and fresh-Node-process
continuations produce identical world hashes; the reinforcement is eliminated with the `shattered`
verdict, and all baseline entries are cleared.

The latest `npm run verify` passes all 23 steps, including the v3 → v9 and v8 → v9 migration assertions,
plus the battle-resume probe. Current build: 2,952.82 kB (975.23 kB gzip). Current five-year
same-seed hash is `87c865124623331f`; alternate seed is `ce97b61b338b3a0d`.
