# 0001 — UI reactivity model

- **Status:** Accepted
- **Date:** 2025-12-08
- **Context:** The UI consisted of 2,762 lines of imperative DOM; React existed only as an 8-line
  shell in `App.tsx` (a single `createRoot`). The main problem: `HudOverlay.update()` called
  `clear()` and rebuilt the whole `topLeft` tree every 250 ms (a full DOM rebuild at 4 Hz), and
  `InfoBoxPanel.refresh()` rebuilt the panel on every signature change every 0.5 s. The delta netcode
  cost was measured at 0.28 ms/tick (≈2.8 ms per sim-second) — so the real perception and GC cost sat
  in the UI, not in the sim.
- **Options:**
  1. **Full move to React:** a 2.7k-line rewrite; high risk, unclear gain (the same React mistakes can
     be repeated), and the existing widgets (marquee, pin placement, minimap) do not suit React.
  2. **Imperative controller + `ui/state` diff subscription:** the existing code is kept; the `store`
     notifies subscribers only about changed fields; widgets update their own field with the
     `if (el.textContent !== next) el.textContent = next` pattern.
  3. **Hybrid:** existing code stays imperative; new/complex panels (Divan advice, war outcome) are
     written as React function components subscribing to the same `store`.
- **Decision:** **2 + 3.** The core mechanism becomes `src/ui/state/{store,selectors}.ts`:
  - After every delta the `store` computes **selected slices** (realm, manpower, selection, alerts),
    compares them **field by field** with the previous ones, and fires `subscribe(path, fn)` only for
    changed fields.
  - HUD numeric fields are now updated with a `textContent` diff; the `clear()` loop is removed.
  - The new Divan panel (Phase 3.5) is written in React; because it subscribes to the `store`, it does
    its own re-rendering through React's reconciler.
- **Consequences:**
  - Positive: the 4 Hz rebuild ends; risk is low (existing code does not break); both models are fed
    from the same data source; the migration can be gradual.
  - Negative: two UI authoring styles coexist for a while (accepted — after the migration both use the
    same `store`); the `store` schema demands discipline (adding a selector needs code review).
  - Reversal: low — the `store` is optional, and widgets can still read `api` directly.
