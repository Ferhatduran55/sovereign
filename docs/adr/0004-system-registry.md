# 0004 — Ordered simulation systems and the fixed call order

- **Status:** Accepted
- **Date:** 2025-12-08
- **Context:** The original `SimWorker.ts` combined the message pipeline, delta diffing, tick
  orchestration, command handlers, save/load and sandbox hooks. This made the call order—the part that
  determines balance—hard to inspect and coupled every new mechanic to worker plumbing.
- **Options:**
  1. Keep the simulation schedule inside the worker and only split the file.
  2. **Use a fixed ordered system registry** and keep calendar scheduling in a worker-agnostic stepper.
  3. Use an event bus / pub-sub (systems call each other), which was rejected because determinism and
     order become opaque.
- **Decision:** **2.** `engine/sim/registry/systemRegistry.ts` holds immutable lists of
  `SystemDef { id, run }` entries. `advance.ts` is the sole scheduler used by both the worker and the
  headless harnesses. The registry order is explicit:

```ts
export const TICK_SYSTEMS = [
  armies, combat, couriers,
];
export const DAILY_SYSTEMS = [
  weather, season, economy, supply, governance, diplomacy, armies, ai, victory,
];
export const MONTHLY_SYSTEMS = [
  economy, tax, governorInvestments, supply, governance, divan, dynasty,
  diplomacy, armies, recalculateRealms, realmDeath,
];
```

The order preserves the existing call sequence. Reordering it changes balance and requires a separate
behavior change, a benchmark comparison and a note in this ADR.

## Worker boundary

- `engine/sim/workerEntry.ts` owns worker boot/load, the interval loop, geometry transfer and message
  transport. It calls `advanceTick()`; it does not define simulation order.
- `engine/bridge/delta.ts` owns the per-worker delta bookkeeping. `DeltaBuilder` is instantiated per
  worker and reset when a world is booted.
- `engine/bridge/commands.ts` routes non-boot commands through a mapped handler record keyed by the
  command discriminant. Every `GameCommand` key is required by its mapped type; adding a command without
  a handler is a compile-time error. Boot/load stay in `workerEntry.ts`.
- `engine/bridge/sandbox.ts` applies developer sandbox operations. Save metadata is emitted by the
  command boundary; `savedAt` is not part of simulation state.

## Consequences

- **Positive:** a new mechanic is implemented in its own system and registered in one ordered list;
  the collision surface between rules and worker transport is smaller; `verify` and the determinism
  gate catch accidental order changes.
- **Negative:** one level of indirection (registry → system) and a small bridge layer; the benchmark
  must remain within the established simulation budget.
- **Reversal:** medium—the registry is centralized, so the original direct calls can be restored in a
  single place if necessary.
