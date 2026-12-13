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
import { AiDecisionLogEntry, isDecisionTick, stepAi } from "engine/ai/campaign";
import { advanceArmies, BattlePair, CampaignDayReport } from "engine/army/day";
import { Siege } from "engine/army/siege";
import type { Battle } from "engine/combat/battle";

/** How many months of AI decisions the server keeps for the chronicle. */
const DECISION_LOG_LIMIT = 400;

/** Guard against a server that stalls and then tries to simulate an hour. */
const MAX_CATCHUP_TICKS = 20;

/** How often the client is told the world changed, in seconds. */
const REPLICATE_EVERY = 0.25;

/**
 * The parts of a campaign that are not the world.
 *
 * Battles and sieges live here rather than in `WorldState` for two reasons: they are
 * big (a battle carries two full rosters plus per-line state) and they are transient
 * (a battle lasts days, a world lasts centuries). Keeping them out of the save also
 * means a save taken mid-battle does not have to serialise a half-fought battle, which
 * is the kind of thing that produces a campaign that cannot be loaded.
 */
export interface CampaignRuntime {
  battles: Map<number, BattlePair>;
  sieges: Map<number, Siege>;
  nextIds: { battle: number; siege: number };
  /** Recent AI decisions, for the chronicle the client shows. */
  decisions: Array<AiDecisionLogEntry>;
  /** Last day's report, exposed for tests and telemetry. */
  lastReport: CampaignDayReport | undefined;
}

export function newRuntime(): CampaignRuntime {
  return {
    battles: new Map<number, BattlePair>(),
    sieges: new Map<number, Siege>(),
    nextIds: { battle: 1, siege: 1 },
    decisions: [],
    lastReport: undefined,
  };
}

export interface CampaignLoop {
  world: WorldState;
  runtime: CampaignRuntime;
  /** Set by the lobby when a campaign starts. */
  running: boolean;
  stop(): void;
}

/**
 * Starts the loop. `onReplicate` is called at most four times a second with the
 * world; the transport layer decides how much of it a given player may see.
 */
export function startCampaign(
  world: WorldState,
  onReplicate: (w: WorldState) => void,
  /**
   * Realms a human is currently commanding.
   *
   * A function rather than a list because the answer changes while the loop runs: a
   * player joins, takes a realm away from the AI, and leaves again. Capturing a list at
   * boot would leave the AI playing a human's realm for the rest of the server's life.
   */
  humanRealms: () => Array<number>,
): CampaignLoop {
  assertDefinitions();
  if (world.realms.size() < 2) {
    // A world with fewer than two realms is over before it starts; `step()` would
    // end the campaign on its first tick. This is a boot error, not a game state.
    error(`campaign needs a populated world, got ${world.realms.size()} realms`);
  }
  let stopped = false;
  let accumulator = 0;
  let replicateClock = 0;
  const runtime = newRuntime();

  const loop: CampaignLoop = {
    world,
    runtime,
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
          step(world, runtime, humanRealms());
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

/**
 * One simulation tick. Exported so tests can step without a scheduler.
 *
 * The day boundary is where the game actually happens, and the order inside it is
 * the game's rules: the AI decides once a month, then the economy settles, then the
 * armies march and fight on the outcome. Running the AI *before* the day's economy
 * means a realm decides with yesterday's treasury, which is what a real war council
 * does — it does not know what today's harvest will bring.
 */
export function step(world: WorldState, runtime: CampaignRuntime = newRuntime(), humanRealms: Array<number> = []): void {
  world.tick += 1;
  if (isDecisionTick(world.tick)) {
    stepAi(world, humanRealms, runtime.decisions);
    trimLog(runtime.decisions, DECISION_LOG_LIMIT);
  }
  if (world.tick % TICKS_PER_DAY === 0) {
    advanceDay(world);
    runtime.lastReport = advanceArmies(world, runtime.battles, runtime.sieges, runtime.nextIds);
  }
  if (world.endedYear === 0 && world.aliveRealms <= 1) {
    world.endedYear = yearOfTick(world.tick);
    world.victory = "sovereignty";
    world.paused = true;
  }
}

/**
 * Drops the oldest entries once a log passes its limit.
 *
 * Kept as a helper because the obvious version — a `while` popping index 0 — is O(n)
 * per pop in Luau and this runs every month for the life of a campaign.
 */
export function trimLog(log: Array<AiDecisionLogEntry>, limit: number): void {
  const overflow = log.size() - limit;
  if (overflow <= 0) return;
  for (let i = 0; i < limit; i++) log[i] = log[i + overflow];
  for (let i = 0; i < overflow; i++) log.pop();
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
