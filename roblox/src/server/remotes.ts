/**
 * Remote channel definitions.
 *
 * Every client-to-server message is validated before it reaches the simulation:
 * Luau's type system disappears at the RemoteEvent boundary, so a client can
 * send any table shape it likes and a server that trusts the arguments is a
 * server that can be crashed by a modified client.
 */

import type { Army } from "shared/types/army";
import { provinceOf, WorldState } from "shared/types/world";
import { castVote, realmOfPlayer, Session } from "server/session";
import { SPEEDS } from "shared/types/clock";
import { borderRealms } from "engine/fog";
import { canStart, Lobby, winner } from "server/lobby";

export interface Remotes {
  requestSpeed: RemoteEvent;
  requestHash: RemoteEvent;
  hashReply: RemoteEvent;
  worldFrame: RemoteEvent;
  /** Client asks for an army to march somewhere. Server validates and may refuse. */
  requestOrder: RemoteEvent;
  /** Server tells one client whether an order was accepted, and why not. */
  orderReply: RemoteEvent;
  /** Client asks to declare war on a realm, or offer it peace. */
  requestDiplomacy: RemoteEvent;
  /** Server answers a diplomacy request, and reports wars starting. */
  diplomacyReply: RemoteEvent;
  /**
   * Server tells one client which realm it commands, and the public facts about it.
   *
   * A separate channel rather than a field in the world frame: assignment happens once
   * per player and the frame goes to everyone, so putting it in the frame would either
   * broadcast every player's realm to every client or force a per-client frame build.
   */
  assignment: RemoteEvent;
  /** Client proposes a starting year, or asks to start the match. */
  requestLobby: RemoteEvent;
  /** Server tells everyone the lobby state: proposals, the leading year, who may start. */
  lobbyUpdate: RemoteEvent;
}

const CHANNEL = "SovereignRemotes";

export function installRemotes(): Remotes {
  const existing = game.GetService("ReplicatedStorage").FindFirstChild(CHANNEL);
  const folder = existing !== undefined ? (existing as Folder) : new Instance("Folder");
  if (folder.Name !== CHANNEL) folder.Name = CHANNEL;
  folder.Parent = game.GetService("ReplicatedStorage");

  const make = (name: string): RemoteEvent => {
    const found = folder.FindFirstChild(name);
    if (found !== undefined) return found as RemoteEvent;
    const event = new Instance("RemoteEvent");
    event.Name = name;
    event.Parent = folder;
    return event;
  };

  return {
    requestSpeed: make("RequestSpeed"),
    requestHash: make("RequestHash"),
    hashReply: make("HashReply"),
    worldFrame: make("WorldFrame"),
    requestOrder: make("RequestOrder"),
    orderReply: make("OrderReply"),
    requestDiplomacy: make("RequestDiplomacy"),
    diplomacyReply: make("DiplomacyReply"),
    assignment: make("Assignment"),
    requestLobby: make("RequestLobby"),
    lobbyUpdate: make("LobbyUpdate"),
  };
}

/**
 * Sends a compact world frame. Only public facts travel: realm gold is secret,
 * province prosperity is not. The client never receives another realm's
 * treasury, and it never receives a province it cannot see.
 */
/**
 * Sends the world to every player, filtered to what each one may see.
 *
 * Per-player rather than broadcast-and-let-the-client-hide-it. Roblox replicates what
 * the server sends: a province in a FireAllClients payload is readable by every client,
 * so "hidden" terrain is not hidden at all. Building one frame per player is more work
 * and is the only version that is actually a fog of war.
 *
 * `viewer` is the realm the frame is for, or -1 for a spectator. A spectator sees the
 * map's shape — who owns what — but no armies, because an unowned player should not be
 * a free intelligence service for whoever is in the call with them.
 */
export function sendWorldFrame(remotes: Remotes, world: WorldState, player: Player, viewer: number): void {
  const realms = new Array<number>();
  for (const r of world.realms) {
    // id, alive, province count, stability, prestige. Gold is deliberately absent.
    realms.push(r.id, r.alive ? 1 : 0, r.provinces.size(), r.stability, r.prestige);
  }

  const provinces = new Array<number>();
  for (const p of world.provinces) {
    const sees = viewer >= 0 && p.visibleTo.indexOf(viewer) >= 0;
    // An unseen province still travels, but only its bare identity: the client needs it
    // to draw the map's shape. Owner, prosperity and population are replaced with -1,
    // and the client renders anything with owner -1 as fog. `kind` and `terrain` stay
    // because they are the map's geography, which every player can see from the world
    // map in the browser build too.
    if (!sees) {
      provinces.push(p.id, -1, p.x, p.z, -1, -1, kindCode(p.kind), terrainCode(p.terrain));
      continue;
    }
    provinces.push(
      p.id,
      p.realm,
      p.x,
      p.z,
      math.floor(p.prosperity),
      math.floor(p.population / 100),
      kindCode(p.kind),
      terrainCode(p.terrain),
    );
  }

  const armies = new Array<number>();
  for (const a of world.armies) {
    if (viewer >= 0) {
      if (a.owner !== viewer) {
        const p = provinceOf(world, a.province);
        if (p === undefined || p.visibleTo.indexOf(viewer) < 0) continue;
      }
    } else {
      // A spectator sees no armies at all.
      continue;
    }
    armies.push(
      a.id,
      a.owner,
      a.province,
      a.x,
      a.z,
      a.destination,
      armySize(a),
      stanceCode(a.stance),
      a.battle,
      a.siege,
      math.floor(a.morale * 100),
    );
  }

  // Wars are public: every realm knows when two realms are fighting, the same way every
  // court in Europe knew. Only the belligerents' details are private.
  const wars = new Array<number>();
  for (const war of world.wars) wars.push(war.a, war.b, war.startedYear);

  // Whose border the viewer actually touches. Sent per player rather than derived on the
  // client because the client does not have the adjacency graph, and because a war list
  // built from "every realm I can name" is a list that offers wars the server refuses.
  const borders = new Array<number>();
  if (viewer >= 0) {
    for (const r of borderRealms(world, viewer)) borders.push(r);
  }

  remotes.worldFrame.FireClient(
    player,
    world.tick,
    world.paused,
    world.speed,
    realms,
    provinces,
    armies,
    wars,
    borders,
    world.startYear,
  );
}

/** Sends each player the frame for their own realm. */
export function broadcastWorld(remotes: Remotes, world: WorldState, players: Array<Player>, session: Session): void {
  for (const player of players) {
    const viewer = realmOfPlayer(session, player);
    sendWorldFrame(remotes, world, player, viewer);
  }
}

/**
 * Province kind as a byte.
 *
 * The frame is a flat number array rather than a table of tables because it is sent
 * four times a second to every player; a 464-province world as numbers costs a few
 * kilobytes, the same data as nested tables costs four times that in Roblox's
 * serialisation and allocates 464 tables per frame.
 */
export function kindCode(kind: string): number {
  if (kind === "city") return 1;
  if (kind === "castle") return 2;
  if (kind === "village") return 3;
  return 0;
}

export function terrainCode(terrain: string): number {
  if (terrain === "plain") return 1;
  if (terrain === "hill") return 2;
  if (terrain === "mountain") return 3;
  if (terrain === "desert") return 4;
  if (terrain === "forest") return 5;
  if (terrain === "swamp") return 6;
  return 0;
}

export function stanceCode(stance: string): number {
  if (stance === "march") return 1;
  if (stance === "camp") return 2;
  if (stance === "siege") return 3;
  if (stance === "battle") return 4;
  if (stance === "rout") return 5;
  if (stance === "defend") return 6;
  if (stance === "raid") return 7;
  return 0;
}

function armySize(a: { slots: Array<{ count: number }> }): number {
  let total = 0;
  for (const slot of a.slots) total += slot.count;
  return total;
}

/**
 * Validates and applies a client's march order.
 *
 * Everything here is untrusted. A modified client can send any numbers it likes, so
 * each field is range-checked against the world rather than against the client's
 * claims, and the reply tells the player *why* an order was refused instead of
 * silently ignoring it — a strategy game whose orders vanish without explanation is
 * indistinguishable from one that is broken.
 */
export interface OrderRequest {
  armyId: number;
  provinceId: number;
}

export interface OrderReply {
  ok: boolean;
  reason: string;
}

const NO_ARMY = "no such army";
const NOT_YOURS = "that army is not yours";
const NO_PROVINCE = "no such province";
const ENGAGED = "that army is fighting";
const ROUTING = "that army is routing";

/**
 * Parses a client's order payload into a request, or returns an error string.
 *
 * Luau's `type` is checked before every field because `0 / 0` and `"12"` both arrive
 * happily from a modified client and would otherwise poison the simulation with NaN
 * or a string in a numeric slot.
 */
export function parseOrder(world: WorldState, payload: Array<unknown> | unknown): OrderRequest | string {
  if (!typeIs(payload, "table")) return "malformed order";
  const args = payload as Array<unknown>;
  const armyId = args[0];
  const provinceId = args[1];
  if (!typeIs(armyId, "number") || !typeIs(provinceId, "number")) return "malformed order";
  const aid = armyId as number;
  const pid = provinceId as number;
  if (aid !== math.floor(aid) || pid !== math.floor(pid)) return "malformed order";
  if (aid < 0 || pid < 0) return "malformed order";
  let found: boolean = false;
  for (const a of world.armies) {
    if (a.id === aid) {
      found = true;
      break;
    }
  }
  if (!found) return NO_ARMY;
  if (pid >= world.provinces.size()) return NO_PROVINCE;
  return { armyId: aid, provinceId: pid };
}

/** True when an order may be executed right now. Separated so the smoke can test it. */
export function validateOrder(world: WorldState, realmId: number, order: OrderRequest): string | undefined {
  const army = armyById(world, order.armyId);
  if (army === undefined) return NO_ARMY;
  if (army.owner !== realmId) return NOT_YOURS;
  if (army.battle >= 0) return ENGAGED;
  if (army.siege >= 0) return ENGAGED;
  if (army.stance === "rout") return ROUTING;
  if (order.provinceId >= world.provinces.size()) return NO_PROVINCE;
  return undefined;
}

export function armyById(world: WorldState, id: number): Army | undefined {
  for (const a of world.armies) {
    if (a.id === id) return a;
  }
  return undefined;
}

/**
 * Applies a validated order: the army marches on the province.
 *
 * The path is a straight leg to the province centre. Routing it over the road network
 * would look better on a map with roads drawn on it and is the next thing to do here;
 * a straight line is honest about what the movement model currently supports.
 */
export function applyOrder(world: WorldState, order: OrderRequest): void {
  const army = armyById(world, order.armyId);
  if (army === undefined) return;
  const p = world.provinces[order.provinceId];
  if (p === undefined) return;
  army.destination = p.id;
  army.stance = "march";
  army.order = { kind: "defend", province: p.id, army: -1 };
  army.path = [{ x: p.x, z: p.z }];
}

function typeIs(value: unknown, kind: string): boolean {
  return typeOf(value) === kind;
}

/**
 * The full order path: parse, validate, apply, and a message for the player.
 *
 * Folded into one function so the server's handler and the play gate exercise the same
 * sequence of checks. When these were three separate calls in the handler, the gate
 * tested a copy of the sequence rather than the real one, and the copy drifted.
 */
export function applyOrderChecked(
  world: WorldState,
  realm: number,
  payload: Array<unknown>,
): { ok: boolean; reason: string } {
  const parsed = parseOrder(world, payload);
  if (typeOf(parsed) === "string") return { ok: false, reason: parsed as string };
  const order = parsed as OrderRequest;
  const problem = validateOrder(world, realm, order);
  if (problem !== undefined) return { ok: false, reason: problem };
  applyOrder(world, order);
  return { ok: true, reason: "marching" };
}

/**
 * Applies a speed vote and returns the speed the world now runs at, or undefined when
 * the requested speed is not on the ladder.
 *
 * Speed is a *vote* rather than a command because a Roblox server hosts several
 * players. A player who sets 32x would otherwise be deciding, for everyone, that the
 * war happens in the next four seconds.
 */
export function applySpeedVote(
  session: Session,
  world: WorldState,
  player: Player,
  requested: number,
): number | undefined {
  // 0 means paused and is always a legal vote. Anything else must be on the ladder:
  // a client that asks for 500x gets nowhere, and a client that asks for 0.5 gets
  // nowhere either, because the frame rate of a strategy game is not a free variable.
  if (requested !== 0) {
    let allowed = false;
    for (const s of SPEEDS) {
      if (s === requested) allowed = true;
    }
    if (!allowed) return undefined;
  }
  const applied = castVote(session, player, requested);
  world.speed = applied;
  world.paused = applied === 0;
  return applied;
}

/** A parsed diplomacy request. */
export interface DiplomacyRequest {
  /** "war", "peace" or "accept". */
  kind: string;
  target: number;
}

/**
 * Parses a diplomacy payload into a request, or returns a reason string.
 *
 * The kind is checked against a whitelist rather than used as a table key: a modified
 * client sending `kind = "constructor"` or a table is a real thing that happens, and a
 * server that dispatches on an unvalidated string is a server with a bug that reads as
 * a crash.
 */
export function parseDiplomacy(world: WorldState, payload: Array<unknown> | unknown): DiplomacyRequest | string {
  if (!typeIs(payload, "table")) return "malformed request";
  const args = payload as Array<unknown>;
  const kind = args[0];
  const target = args[1];
  if (!typeIs(kind, "string")) return "malformed request";
  if (!typeIs(target, "number")) return "malformed request";
  const t = target as number;
  if (t !== math.floor(t) || t < 0 || t >= world.realms.size()) return "no such realm";
  const k = kind as string;
  if (k !== "war" && k !== "peace" && k !== "accept") return "unknown request";
  return { kind: k, target: t };
}

/**
 * The lobby as every client may see it.
 *
 * Proposals travel as flat pairs `(realm, year)` rather than as player names, for the
 * same reason the world frame does: the client needs to draw a vote tally, and who voted
 * for what is already public in the lobby panel. A player's UserId never leaves the
 * server.
 */
export interface LobbySnapshot {
  phase: string;
  proposals: Array<number>;
  leadingYear: number;
  chosenYear: number;
  canStart: boolean;
  /** The realm that may press start, or -1 when nobody may. */
  hostRealm: number;
  playerCount: number;
  claimedCount: number;
}

export function lobbySnapshot(
  lobby: Lobby,
  session: Session,
  claimed: number,
  playerCount: number,
): LobbySnapshot {
  const proposals = new Array<number>();
  for (const p of lobby.proposals) {
    const realm = realmOfPlayer(session, p.player);
    if (realm >= 0) proposals.push(realm, p.year);
  }
  const lead = winner(lobby);
  return {
    phase: lobby.phase,
    proposals,
    leadingYear: lead === undefined ? -1 : lead,
    chosenYear: lobby.chosenYear,
    canStart: canStart(lobby, claimed),
    hostRealm: lobby.host !== undefined ? realmOfPlayer(session, lobby.host) : -1,
    playerCount,
    claimedCount: claimed,
  };
}
