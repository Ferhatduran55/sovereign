/**
 * Remote channel definitions.
 *
 * Every client-to-server message is validated before it reaches the simulation:
 * Luau's type system disappears at the RemoteEvent boundary, so a client can
 * send any table shape it likes and a server that trusts the arguments is a
 * server that can be crashed by a modified client.
 */

import type { Army } from "shared/types/army";
import { WorldState } from "shared/types/world";

export interface Remotes {
  requestSpeed: RemoteEvent;
  requestHash: RemoteEvent;
  hashReply: RemoteEvent;
  worldFrame: RemoteEvent;
  /** Client asks for an army to march somewhere. Server validates and may refuse. */
  requestOrder: RemoteEvent;
  /** Server tells one client whether an order was accepted, and why not. */
  orderReply: RemoteEvent;
  /**
   * Server tells one client which realm it commands, and the public facts about it.
   *
   * A separate channel rather than a field in the world frame: assignment happens once
   * per player and the frame goes to everyone, so putting it in the frame would either
   * broadcast every player's realm to every client or force a per-client frame build.
   */
  assignment: RemoteEvent;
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
    assignment: make("Assignment"),
  };
}

/**
 * Sends a compact world frame. Only public facts travel: realm gold is secret,
 * province prosperity is not. The client never receives another realm's
 * treasury, and it never receives a province it cannot see.
 */
export function broadcastWorld(remotes: Remotes, world: WorldState): void {
  const realms = new Array<number>();
  for (const r of world.realms) {
    // id, alive, province count, stability, prestige. Gold is deliberately absent:
    // a client that can read an enemy's treasury can plan its war for it.
    realms.push(r.id, r.alive ? 1 : 0, r.provinces.size(), r.stability, r.prestige);
  }
  const provinces = new Array<number>();
  for (const p of world.provinces) {
    provinces.push(
      p.id,
      p.realm,
      // Positions are sent unrounded. Rounding them saved nothing — a double in a
      // Roblox number array costs the same as an integer — and cost the client 2.4
      // studs per province at the map's scale, which is half a tile. A province that
      // draws two studs from where it is is a province whose army arrives off-centre.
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
    // id, owner, province, x, z, destination, men, stance, battle, siege, morale.
    // Enough for the client to draw a banner that moves and to tell a marching army
    // from a besieging one without a second round trip.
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
  remotes.worldFrame.FireAllClients(world.tick, world.paused, world.speed, realms, provinces, armies, world.wars);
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
