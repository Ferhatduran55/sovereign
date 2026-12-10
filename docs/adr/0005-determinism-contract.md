# 0005 — The determinism contract and the mandatory verification gate

- **Status:** Accepted
- **Date:** 2025-12-08
- **Context:** The simulation runs in a worker, saves and loads are made, and benchmarks are re-run
  with the same seed. All three depend on **same seed → same world**. Today that assumption was
  measured and passed (5 years, 2 runs, the same sha256; save → resume in a separate process is also
  identical). But nothing automatic guards it; it can break silently during a refactor.
- **Options:**
  1. No test at all (the current state).
  2. A determinism test exists but only warns (CI passes anyway).
  3. **The determinism test is a mandatory gate:** if it differs, `npm run verify` fails.
- **Decision:** **3.** `scripts/determinism.ts`:
  - Runs the simulation twice with the same seed through the full pipeline (5 years) and compares the
    sha256 of the `WorldState` `JSON.stringify`.
  - A third run with a different seed **must** differ (it proves the comparison is not broken).
  - On failure it prints the first top-level key that differed
    (`MISMATCH first differing key: "armies"`).
  - `scripts/reloadprobe.ts`: save → resume **in a separate process** → hash. Used to catch
    module-level state leaks (such as council sessions).
- **Rule list (forbidden under `engine/`):** `Math.random`, `Date.now`, `new Date`, `performance.now`,
  `crypto.*`, `localStorage`, `fetch`; game decisions that depend on Map/Set iteration order;
  module-level mutable state.
- **Exceptions (justified, on the allowlist):**
  - `engine/bridge/commands.ts` → `savedAt: Date.now()` (save metadata only; does not affect the
    simulation result).
  - `shared/util/sessionClock.ts` → epoch milliseconds for real-time multiplayer seat reservation.
    Only `engine/sim/workerEntry.ts` may call this adapter, through `multiplayerWallClock()`, to persist
    disconnect times and enforce the 60-second reconnect grace across pause/save-resume. It must never
    feed simulation rules, score, AI, or world generation; the architecture gate enforces the call site.
  - `shared/util/names.ts` → `rollName()` (the UI name dice, outside the sim; the call site is
    `ui/MainMenu.ts`).
- **Consequences:**
  - Positive: the only real guarantee for a refactor; save compatibility and benchmark comparison stay
    meaningful; a silent balance drift is caught early.
  - Negative: `verify` takes ~15 s longer (3 runs). Accepted; there is a fast mode with `--years 2` for
    local development.
  - Reversal: low — nothing goes wrong unless we want to loosen the test, and loosening it requires an
    ADR change.
