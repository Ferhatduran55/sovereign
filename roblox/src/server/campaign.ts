/**
 * Server-side campaign loop.
 *
 * One authoritative simulation per server, stepped on a fixed 10 Hz clock, with
 * player commands entering through RemoteEvents and world state leaving through
 * a deliberately filtered replication stream. The structure mirrors the browser
 * build's worker/main-thread split — one owner of state, everyone else applies
 * deltas — but uses Roblox's own scheduling and transport.
 *
 * Timing. `task.wait` is not accurate enough to hold 10 Hz: it wakes on the next
 * engine step, which under load can be 33 ms or more. So the loop accumulates
 * elapsed time from `os.clock` and runs as many ticks as 100 ms of wall time
 * bought, capped so a hitch does not freeze the server trying to catch up. The
 * simulation itself is entirely tick-indexed, so a late tick produces the same
 * world as an on-time one.
 */

import { SPEEDS, TICKS_PER_DAY, TICK_MS } from "shared/types/clock";
import { Rng } from "shared/util/math";
import { advanceDay } from "engine/world";
import { WorldState, yearOfTick } from "shared/types/world";
import { assertDefinitions } from "data/registry";

/** Guard against a server that stalls and then tries to simulate an hour. */
const MAX_CATCHUP_TICKS = 20;

/** How often the client is told the world changed, in seconds. */
const REPLICATE_EVERY = 0.25;

export interface CampaignLoop {
  world: WorldState;
  /** Set by the lobby when a campaign starts. */
  running: boolean;
  stop(): void;
}

/**
 * Starts the loop. `onReplicate` is called at most four times a second with the
 * world; the transport layer decides how much of it a given player may see.
 */
export function startCampaign(world: WorldState, onReplicate: (w: WorldState) => void): CampaignLoop {
  assertDefinitions();
  if (world.realms.size() < 2) {
    // A world with fewer than two realms is over before it starts; `step()` would
    // end the campaign on its first tick. This is a boot error, not a game state.
    error(`campaign needs a populated world, got ${world.realms.size()} realms`);
  }
  let stopped = false;
  let accumulator = 0;
  let replicateClock = 0;

  const loop: CampaignLoop = {
    world,
    running: true,
    stop() {
      stopped = true;
    },
  };

  task.spawn(() => {
    let last = os.clock();
    while (!stopped) {
      const now = os.clock();
      const dt = now - last;
      last = now;

      if (world.paused) {
        accumulator = 0;
      } else {
        accumulator += dt;
        const tickSeconds = TICK_MS / 1000 / world.speed;
        let budget = 0;
        while (accumulator >= tickSeconds && budget < MAX_CATCHUP_TICKS) {
          accumulator -= tickSeconds;
          budget += 1;
          step(world);
        }
        if (budget === MAX_CATCHUP_TICKS) accumulator = 0;
      }

      replicateClock += dt;
      if (replicateClock >= REPLICATE_EVERY) {
        replicateClock = 0;
        onReplicate(world);
      }

      task.wait(0.03);
    }
    loop.running = false;
  });

  return loop;
}

/** One simulation tick. Exported so tests can step without a scheduler. */
export function step(world: WorldState): void {
  world.tick += 1;
  if (world.tick % TICKS_PER_DAY === 0) advanceDay(world);
  if (world.endedYear === 0 && world.aliveRealms <= 1) {
    world.endedYear = yearOfTick(world.tick);
    world.victory = "sovereignty";
    world.paused = true;
  }
}

/** Sets speed from a client request, clamped to the allowed ladder. */
export function setSpeed(world: WorldState, requested: number): boolean {
  for (const s of SPEEDS) {
    if (s === requested) {
      world.speed = s;
      return true;
    }
  }
  return false;
}

/** Deterministic state fingerprint: the same seed and ticks give the same value. */
export function worldHash(world: WorldState): number {
  const rng = new Rng(world.seed);
  let h = 2166136261;
  const push = (v: number) => {
    h = h ^ (math.floor(v) % 4294967296);
    h = (h * 16777619) % 4294967296;
  };
  push(world.tick);
  push(world.provinces.size());
  push(world.realms.size());
  for (const p of world.provinces) {
    push(p.realm);
    push(p.prosperity * 1000);
    push(p.population);
  }
  for (const r of world.realms) {
    push(r.gold);
    push(r.manpower);
  }
  return h;
}
