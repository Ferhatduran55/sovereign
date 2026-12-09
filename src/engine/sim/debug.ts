/**
 * Opt-in diagnostics for the deterministic layer.
 *
 * Why this exists: a single `process.env.SIEGE_DEBUG` check inside `CombatResolver` was enough to
 * crash the whole simulation — `process` does not exist in a browser or inside a Web Worker, so
 * `tickSieges()` threw a ReferenceError the moment a siege was removed. The engine gate only greps for
 * `Math.random`/`Date.now`/`document`, so nothing caught it, and no harness ran a siege long enough to
 * reach that branch.
 *
 * Rules:
 *  - read the flag through this module, never `process.env` directly (that is a Node-only global);
 *  - the flag is set once at boot from the host (worker entry) and is `false` by default;
 *  - diagnostics must never change simulation state — only `console.*` output.
 */
const FLAGS = { siege: false } as Record<string, boolean>;

/** Enable diagnostics from the host. `names` are the keys of `FLAGS`. */
export function setDebugFlags(names: readonly string[], on = true): void {
  for (const n of names) FLAGS[n] = on;
}

export function enabled(name: keyof typeof FLAGS): boolean {
  return FLAGS[name] === true;
}

/** Flag names that are currently on (for harnesses that want to print what is enabled). */
export function enabledFlags(): readonly string[] {
  return Object.keys(FLAGS).filter((k) => FLAGS[k] === true);
}

/** Guarded log: does nothing (and allocates nothing) when the flag is off. */
export function debugLog(name: keyof typeof FLAGS, message: () => string): void {
  if (FLAGS[name] === true) console.log(`[${name}] ${message()}`);
}
