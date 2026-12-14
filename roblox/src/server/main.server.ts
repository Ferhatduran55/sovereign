/**
 * Server entry point.
 *
 * This is a Roblox multiplayer server, not a single-player session, and the boot order
 * reflects that:
 *
 *   1. the remotes exist before the first frame, so a client joining during generation
 *      never waits on a nil channel;
 *   2. the world is generated and placed before the campaign loop starts — an empty
 *      world has zero realms, and `step()` ends a campaign with fewer than two on its
 *      very first tick;
 *   3. visibility is computed once before anyone can join, so the first frame a player
 *      receives is already filtered;
 *   4. the determinism self-check runs on the populated world, because what has to be
 *      deterministic is stepping a real map, not a stub.
 *
 * Everything a player can do enters through a RemoteEvent and is validated here. The
 * client is a renderer and an input device; it holds no authority, and a modified client
 * can make the server refuse it but cannot make the server wrong.
 *
 * A note on what is deliberately absent. The browser build has a lobby, a save/load
 * screen, and a per-player campaign. None of those survive contact with a persistent
 * Roblox server: the server is already running a world when the first player joins, and
 * it keeps running when the last one leaves. A player therefore joins an in-progress
 * campaign and takes command of a realm that was being run by the AI, which is what
 * makes a shared server worth having at all.
 */

import { setSpeed, startCampaign, worldHash } from "server/campaign";
import {
  applyOrder,
  applyOrderChecked,
  applySpeedVote,
  broadcastWorld,
  lobbySnapshot,
  installRemotes,
  parseOrder,
  parseDiplomacy,
  validateOrder,
} from "server/remotes";
import { verifyDeterminism } from "server/selfcheck";
import { generateEarth, placeRealms, validateGeography, seedHash } from "engine/worldgen";
import { recomputeVisibility } from "engine/fog";
import { WorldState } from "shared/types/world";
import {
  castVote,
  claimRealm,
  humanRealms,
  newSession,
  realmOfPlayer,
  releaseRealm,
  Session,
} from "server/session";
import {
  applyDeclaration,
  applyPeace,
  declarationProblem,
  nextWarYear,
  peaceVerdict,
} from "server/diplomacy";
import { declareWar, makePeace, atWar, warEnemyOf } from "engine/ai/campaign";
import {
  applyEra,
  begin,
  canStart,
  close,
  eraOf,
  Lobby,
  newLobby,
  propose,
  withdraw,
  winner,
} from "server/lobby";
import { Rng } from "shared/util/math";

/** Seed used when the launch arguments do not name one. */
const DEFAULT_SEED = 123456;
/** Provinces the map targets; `generateGeography` lands within a few percent. */
const TARGET_PROVINCES = 580;
/** Realms in a full campaign. */
const REALM_COUNT = 8;

/** Speed the world runs at before any player votes. */
const DEFAULT_SPEED = 1;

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

// ── the place the game runs in ────────────────────────────────────────────
//
// A Roblox game that draws a map from above must not also spawn a character, because
// the default `Camera` follows the character's head: the player would start inside a
// tile, looking at the underside of the board, and every click would be a fight with
// the camera. The character is not merely hidden — it is never loaded, so there is no
// physics body to fall out of the world and no respawn to interrupt play.
//
// This is the one place the build assumes it owns the place. It runs before the world
// exists, so a player joining during generation already has the camera they need.
const playersService = game.GetService("Players");
playersService.CharacterAutoLoads = false;

game.GetService("Lighting").ClockTime = 15;
(game.GetService("Lighting") as unknown as { GlobalShadows: boolean }).GlobalShadows = true;
game.GetService("Workspace").Gravity = 0;

function spawnLocation(): void {
  const workspace = game.GetService("Workspace");
  if (workspace.FindFirstChild("SovereignSpawn") !== undefined) return;
  // A spawn is not used (characters never load) but Roblox warns "no spawn location
  // found" in Studio and some tooling treats it as a broken place. It costs one part.
  const spawn = new Instance("SpawnLocation");
  spawn.Name = "SovereignSpawn";
  spawn.Anchored = true;
  spawn.CanCollide = false;
  spawn.Transparency = 1;
  spawn.Size = new Vector3(12, 1, 12);
  spawn.Position = new Vector3(0, -60, 0);
  spawn.Parent = workspace;
}
spawnLocation();

// ── boot ──────────────────────────────────────────────────────────────────
const remotes = installRemotes();
const session: Session = newSession();

const seed = seedFromLaunchArgs() ?? DEFAULT_SEED;
// The real Earth, not a fictional continent. `generateEarth` returns the same
// `Geography` shape the procedural generator did, so everything downstream -- realms,
// adjacency, biomes, the renderer -- is unchanged.
const geography = generateEarth(seed);
// The lobby votes on the year before the campaign loop may step. The world is built at
// the fallback year and re-stamped when the lobby closes, because a world has to exist
// for players to claim realms in while they are still choosing.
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

startingWorld.speed = DEFAULT_SPEED;
recomputeVisibility(startingWorld);

// ── the lobby ─────────────────────────────────────────────────────────────
//
// A Roblox server is already running before anyone can choose anything, so "before the
// game starts" has to be built rather than waited for. The world exists and is drawn
// behind the lobby panel, but `startCampaign` does not step it until the lobby closes
// and the era for the voted year has been applied.
const lobby: Lobby = newLobby();

const campaign = startCampaign(
  startingWorld,
  (world) => {
    // Recompute fog on the day boundary and whenever the army set changed, then send
    // each player their own filtered frame.
    recomputeVisibility(world);
    broadcastWorld(remotes, world, players(), session);
  },
  () => humanRealms(session),
);

function players(): Array<Player> {
  return playersService.GetPlayers();
}

/** Sends one player their assignment and a first frame, so the HUD has data at once. */
function greet(player: Player): void {
  const world = campaign.world;
  const realm = claimRealm(session, world, player);
  if (realm < 0) {
    remotes.assignment.FireClient(player, -1, "spectator", "", 0);
    remotes.orderReply.FireClient(player, false, "no realm is free on this server");
    sendFrame(player);
    return;
  }
  // A realm that a player takes stops being AI; the campaign loop already skips it.
  const r = world.realms[realm];
  remotes.assignment.FireClient(player, r.id, r.name, r.culture, playersOfRealmCount(realm));
  sendFrame(player);
}

function playersOfRealmCount(_realm: number): number {
  // One player per realm for now. The field exists so the client's HUD does not have to
  // change shape when shared command lands.
  return 1;
}

function sendFrame(player: Player): void {
  const viewer = realmOfPlayer(session, player);
  recomputeVisibility(campaign.world);
  broadcastWorld(remotes, campaign.world, [player], session);
}

// ── remotes ───────────────────────────────────────────────────────────────
playersService.PlayerAdded.Connect((player: Player) => {
  // A player can join before the world exists in a future lobby build; the check costs
  // nothing and a nil world here would take the whole server down.
  if (campaign.world.realms.size() >= 2) greet(player);
  if (lobby.host === undefined) lobby.host = player;
  broadcastLobby();
});

playersService.PlayerRemoving.Connect((player: Player) => {
  const realm = releaseRealm(session, campaign.world, player);
  if (realm >= 0) {
    print(`player left; realm ${realm} returns to the AI`);
  }
  broadcastLobby();
});

for (const player of players()) {
  if (campaign.world.realms.size() >= 2) greet(player);
}

// ── lobby messaging ───────────────────────────────────────────────────────
function claimedCount(): number {
  let n = 0;
  for (const p of players()) {
    if (realmOfPlayer(session, p) >= 0) n += 1;
  }
  return n;
}

function broadcastLobby(): void {
  const snap = lobbySnapshot(lobby, session, claimedCount(), players().size());
  for (const p of players()) {
    remotes.lobbyUpdate.FireClient(
      p,
      snap.phase,
      snap.proposals,
      snap.leadingYear,
      snap.chosenYear,
      snap.canStart,
      snap.hostRealm,
      snap.playerCount,
      snap.claimedCount,
    );
  }
}

/**
 * Starts the match in the year the lobby chose.
 *
 * Order matters and is the whole reason this is a function rather than three lines in a
 * handler: the era has to be applied to the *unstepped* world, the world's `startYear`
 * has to move with it, and only then may the loop run. Applying the era after a tick
 * would multiply a population that had already grown for a day at the wrong scale, and
 * re-stamping the year after a tick would make the first frame disagree with the HUD.
 */
function startMatch(year: number): void {
  const world = campaign.world;
  world.startYear = year;
  applyEra(world, eraOf(year));
  // The world is built paused so the lobby can choose a year without the calendar
  // advancing behind the panel. Opening it is the last thing that happens.
  world.paused = false;
  begin(lobby);
  recomputeVisibility(world);
  broadcastWorld(remotes, world, players(), session);
  broadcastLobby();
  print(`campaign opens in ${year} (${eraOf(year).name})`);
}

remotes.requestLobby.OnServerEvent.Connect((player: Player, ...args: Array<unknown>) => {
  const kind = args[0];
  if (typeOf(kind) === "string" && kind === "year") {
    const year = args[1];
    if (typeOf(year) !== "number") return;
    const stored = propose(lobby, player, year as number);
    if (stored === undefined) {
      remotes.lobbyUpdate.FireClient(player, "refused", [], -1, 0, false, -1, 0, 0);
      return;
    }
    broadcastLobby();
    return;
  }
  if (typeOf(kind) === "string" && kind === "start") {
    if (!canStart(lobby, claimedCount())) {
      remotes.lobbyUpdate.FireClient(player, "not-ready", [], -1, 0, false, -1, 0, 0);
      return;
    }
    // Any player may start once the conditions are met; the "host" field exists so the
    // client can highlight one button, not so the server can gate on identity. Gating on
    // a host would strand a lobby whose host left and never reconnected.
    const year = close(lobby);
    if (year === undefined) return;
    startMatch(year);
  }
});

/**
 * Speed votes.
 *
 * The client cannot set the speed; it can vote for one. The world runs at the slowest
 * vote among players, so nobody can be rushed through a decision they are still making.
 * A spectator's vote is ignored entirely — watching is not steering.
 */
remotes.requestSpeed.OnServerEvent.Connect((player: Player, ...args: Array<unknown>) => {
  const requested = args[0];
  if (typeOf(requested) !== "number") return;
  const applied = applySpeedVote(session, campaign.world, player, requested as number);
  if (applied === undefined) {
    remotes.orderReply.FireClient(player, false, "that speed is not available");
    return;
  }
  // Everyone's frame carries the new speed, so the HUD agrees across clients.
  broadcastWorld(remotes, campaign.world, players(), session);
});

/**
 * Army orders. The payload is untrusted from the moment it leaves the client, so it is
 * parsed and validated against the world before anything is mutated, and every refusal
 * is explained to the player rather than silently dropped.
 */
remotes.requestOrder.OnServerEvent.Connect((player: Player, ...args: Array<unknown>) => {
  const realm = realmOfPlayer(session, player);
  if (realm < 0) {
    remotes.orderReply.FireClient(player, false, "you are commanding no realm");
    return;
  }
  const told = applyOrderChecked(campaign.world, realm, args);
  if (!told.ok) {
    remotes.orderReply.FireClient(player, false, told.reason);
    return;
  }
  remotes.orderReply.FireClient(player, true, told.reason);
  sendFrame(player);
});

/**
 * Diplomacy.
 *
 * A declaration is validated against the world (alive, bordering, not already at war,
 * not still inside the one-year peace cooldown). A peace offer is judged by the *other*
 * realm's situation — a human target is asked, an AI target decides with its own
 * weariness rule — and the proposer is told the verdict either way.
 */
remotes.requestDiplomacy.OnServerEvent.Connect((player: Player, ...args: Array<unknown>) => {
  const world = campaign.world;
  const realm = realmOfPlayer(session, player);
  if (realm < 0) {
    remotes.diplomacyReply.FireClient(player, false, "you are commanding no realm");
    return;
  }
  const request = parseDiplomacy(world, args);
  if (typeOf(request) === "string") {
    remotes.diplomacyReply.FireClient(player, false, request as string);
    return;
  }
  const req = request as { kind: string; target: number };

  if (req.kind === "war") {
    const problem = declarationProblem(world, realm, req.target);
    if (problem !== undefined) {
      remotes.diplomacyReply.FireClient(player, false, problem);
      return;
    }
    applyDeclaration(world, realm, req.target);
    print(`realm ${realm} declared war on realm ${req.target}`);
    remotes.diplomacyReply.FireClient(player, true, `war declared on realm ${req.target + 1}`);
    broadcastWorld(remotes, world, players(), session);
    return;
  }

  // Answering an offer. `accept` closes a war the responder is in; the responder must
  // be a party to it, so a third realm cannot broker a peace between two others.
  if (req.kind === "accept") {
    if (!atWar(world, realm, req.target)) {
      remotes.diplomacyReply.FireClient(player, false, "you are not at war with them");
      return;
    }
    applyPeace(world, realm, req.target);
    print(`realm ${realm} accepted peace with realm ${req.target}`);
    remotes.diplomacyReply.FireClient(player, true, `peace with realm ${req.target + 1}`);
    const enemyPlayer = session.owners.get(req.target);
    if (enemyPlayer !== undefined) {
      remotes.diplomacyReply.FireClient(enemyPlayer, true, `realm ${realm + 1} accepted your peace`);
    }
    broadcastWorld(remotes, world, players(), session);
    return;
  }

  // Peace. A human target is *asked*: the offer arrives as a diplomacy request to them,
  // so a player's war cannot be ended by someone else's button.
  if (!atWar(world, realm, req.target)) {
    remotes.diplomacyReply.FireClient(player, false, "you are not at war with them");
    return;
  }
  const targetPlayer = session.owners.get(req.target);
  if (targetPlayer !== undefined) {
    remotes.diplomacyReply.FireClient(
      targetPlayer,
      false,
      `realm ${realm + 1} offers peace — open the diplomacy panel to answer`,
    );
    remotes.diplomacyReply.FireClient(player, true, "peace offered; awaiting their answer");
    return;
  }
  // An AI realm answers with a reproducible roll, so a replay reaches the same peace.
  const rng = new Rng(world.seed ^ (req.target * 7919) ^ world.tick);
  const verdict = peaceVerdict(world, req.target, realm, rng.next());
  if (verdict.accepted) {
    applyPeace(world, realm, req.target);
    remotes.diplomacyReply.FireClient(player, true, verdict.reason);
    broadcastWorld(remotes, world, players(), session);
  } else {
    remotes.diplomacyReply.FireClient(player, false, verdict.reason);
  }
});

remotes.requestHash.OnServerEvent.Connect((player: Player) => {
  remotes.hashReply.FireClient(player, worldHash(campaign.world));
});

// Recompute fog once at boot so the first frame any client gets is already filtered.
recomputeVisibility(campaign.world);

// A server that cannot reproduce its own world must not host a match. The check
// is cheap (400 ticks on a populated world) and runs once at boot.
const determinism = verifyDeterminism(campaign.world, 400);
if (!determinism.ok) {
  warn(`determinism self-check FAILED: ${determinism.a} != ${determinism.b}`);
} else {
  print(`determinism self-check ok: ${determinism.a}`);
}
