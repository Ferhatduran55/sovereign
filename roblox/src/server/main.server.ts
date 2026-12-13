/**
 * Server entry point.
 *
 * Boot order is declared here rather than discovered through imports, because the
 * order is load-bearing:
 *
 *   1. the remotes exist before the first replication frame, so a client joining
 *      during generation never waits on a nil channel;
 *   2. the world is generated and placed before the campaign loop starts — an
 *      empty world has zero realms, and `step()` ends a campaign with fewer than
 *      two of them on its very first tick;
 *   3. the determinism self-check runs on the populated world, because what has to
 *      be deterministic is stepping a real map, not generating a stub.
 */

import { setSpeed, startCampaign, worldHash } from "server/campaign";
import { installRemotes, broadcastWorld } from "server/remotes";
import { verifyDeterminism } from "server/selfcheck";
import { generateGeography, placeRealms, validateGeography, seedHash } from "engine/worldgen";
import { WorldState } from "shared/types/world";

/** Seed used when the launch arguments do not name one. */
const DEFAULT_SEED = 123456;
/** Provinces the map targets; `generateGeography` lands within a few percent. */
const TARGET_PROVINCES = 580;
/** Realms in a full campaign. */
const REALM_COUNT = 8;

/** Resumes if paused, then applies the speed-ladder step. Returns whether it moved. */
function setSpeedChecked(world: WorldState, requested: number): boolean {
  world.paused = false;
  return setSpeed(world, requested);
}

/**
 * `-seed <string>` from the server's command line, hashed to a number, or
 * `undefined` when the server was launched without one.
 *
 * Command line rather than a DataStore because a deployment needs to be able to
 * say "this server hosts campaign X" without a lobby having written anything, and
 * because a seed that comes from outside the simulation is trivially testable.
 */
function seedFromLaunchArgs(): number | undefined {
  const line = commandLine();
  if (line === undefined) return undefined;
  // `string.find` returns a LuaTuple of (start, end); destructure it instead of
  // comparing the tuple itself, which is what the compiler is objecting to.
  const [at] = string.find(line, "-seed");
  if (at === undefined) return undefined;
  const after = string.sub(line, at + 5);
  const [trimmed] = string.gsub(after, "^%s+", "");
  const matched = string.match(trimmed, "^[^%s]+")[0];
  if (typeOf(matched) !== "string") return undefined;
  return seedHash(matched as string);
}

function commandLine(): string | undefined {
  const [ok, line] = pcall(() => {
    const runService = game.GetService("RunService") as unknown as { GetCommandLine?: () => string };
    return runService.GetCommandLine === undefined ? "" : runService.GetCommandLine();
  });
  return ok ? (line as string) : undefined;
}

const remotes = installRemotes();

const seed = seedFromLaunchArgs() ?? DEFAULT_SEED;
const geography = generateGeography(seed, TARGET_PROVINCES);
const startingWorld = placeRealms(geography, REALM_COUNT, seed);
const report = validateGeography(geography, startingWorld);

if (!report.ok) {
  // A bad map is loud, not silent. A world that quietly regenerated under a
  // player's chosen seed is worse than one that refused to start.
  warn(`world seed ${seed} failed validation: ${report.problems.join("; ")}`);
} else {
  print(
    `world seed ${seed}: ${report.provinces} provinces, ${report.realms} realms, ` +
      `land ${string.format("%.1f%%", report.landFraction * 100)}, ` +
      `realm size ${report.minRealmSize}-${report.maxRealmSize}`,
  );
}

const campaign = startCampaign(startingWorld, (world) => broadcastWorld(remotes, world));

remotes.requestSpeed.OnServerEvent.Connect((_player: Player, ...args: Array<unknown>) => {
  const requested = args[0];
  if (typeOf(requested) !== "number") return;
  if (setSpeedChecked(campaign.world, requested as number)) {
    broadcastWorld(remotes, campaign.world);
  }
});

remotes.requestHash.OnServerEvent.Connect((player: Player) => {
  remotes.hashReply.FireClient(player, worldHash(campaign.world));
});

// A server that cannot reproduce its own world must not host a match. The check
// is cheap (400 ticks on a populated world) and runs once at boot.
const determinism = verifyDeterminism(campaign.world, 400);
if (!determinism.ok) {
  warn(`determinism self-check FAILED: ${determinism.a} != ${determinism.b}`);
} else {
  print(`determinism self-check ok: ${determinism.a}`);
}
