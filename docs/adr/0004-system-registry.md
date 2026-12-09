# 0004 — The system registration mechanism and the fixed call order

- **Status:** Accepted
- **Date:** 2025-12-08
- **Context:** `SimWorker.ts` (507 lines) carried the message pipeline, delta diffing, tick
  orchestration, ~20 command handlers, save/load and sandbox hooks all at once. Adding a new mechanic
  meant editing the `daily()` function, so every feature collided in the same file and the call order
  (the thing that determines balance) was invisible inside the code.
- **Options:**
  1. Keep the current `daily()` function and only split the file (orchestration stays in
     `workerEntry.ts`).
  2. **Registered systems:** each system declares
     `SystemDef { id, daily?, monthly?, order }`; the registry holds an ordered list; `workerEntry`
     iterates the list.
  3. Event-bus / pub-sub (systems call each other) — rejected (determinism and order become opaque).
- **Decision:** **2.** The registry order is **explicit and fixed**:

```ts
// engine/sim/registry/systemRegistry.ts
export const DAILY_SYSTEMS: readonly SystemDef[] = [
  weather, season, economyDaily, supplyDaily, governanceDaily,
  diplomacyDaily, armiesDaily, ai, victory,
];
export const MONTHLY_SYSTEMS: readonly SystemDef[] = [
  economyMonthly, governorInvestments, supplyMonthly, governanceMonthly,
  divanMonthly, dynastyMonthly, diplomacyMonthly, armiesMonthly, recalc, realmDeath,
];
```

- The order is the **exact** equivalent of today's `SimWorker.daily()` call order. Changing the order
  equals changing balance → a separate `feat`/`fix` commit + a benchmark comparison + a note in this
  ADR.
- `workerEntry.ts` roles: the `tick` loop, registry iteration, delta flush, `postMessage`, command
  routing (`bridge/commands.ts`), saving (`bridge/save.ts`), sandbox (`bridge/sandbox.ts`).
- Command handlers live in `bridge/commands.ts` as `Record<Command['type'], Handler>`; `workerEntry`
  only calls `handlers[cmd.type]?.(ctx, cmd)`. Unknown command → a warning in dev.
- **Consequences:**
  - Positive: a new mechanic = a new file + a registry line; the collision surface shrinks; the call
    order is readable in one place (balance review gets easier); `verify`+`determinism` catch an order
    mistake.
  - Negative: one extra level of indirection (registry → system); the performance impact is negligible
    (a 30-year run must stay at 6.2 s — measured).
  - Reversal: medium — the registry is one file, and the old `daily()` can be brought back.
