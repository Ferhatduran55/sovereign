/**
 * Boot-time determinism self-check.
 *
 * The browser build proves determinism with `npm run determinism`, which runs the
 * whole simulation twice in one process and compares a hash. The port does the
 * same on the server: generate from a seed, tick N times, hash; generate again,
 * tick again, hash; compare. If the two disagree the server is not allowed to
 * host, because every save and every balance number assumes they would not.
 */

import { cloneWorld, WorldState } from "shared/types/world";
import { step } from "server/campaign";
import { worldHash } from "server/campaign";

export interface DeterminismResult {
  ok: boolean;
  a: number;
  b: number;
}

/**
 * Simulates `ticks` steps on a copy of the world and hashes the result.
 *
 * The world is cloned rather than regenerated: generating twice proves the
 * generator is deterministic, which `scripts/run-worldgen.py` already does. What
 * the server needs to know at boot is that *stepping* a populated world is
 * deterministic, because that is the thing that runs ten times a second while
 * players are watching.
 */
function run(source: WorldState, ticks: number): number {
  const w = cloneWorld(source);
  w.paused = false;
  for (let i = 0; i < ticks; i++) {
    step(w);
  }
  return worldHash(w);
}

export function verifyDeterminism(world: WorldState, ticks: number): DeterminismResult {
  const a = run(world, ticks);
  const b = run(world, ticks);
  return { ok: a === b, a, b };
}
