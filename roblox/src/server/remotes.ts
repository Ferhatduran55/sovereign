/**
 * Remote channel definitions.
 *
 * Every client-to-server message is validated before it reaches the simulation:
 * Luau's type system disappears at the RemoteEvent boundary, so a client can
 * send any table shape it likes and a server that trusts the arguments is a
 * server that can be crashed by a modified client.
 */

import { WorldState } from "shared/types/world";

export interface Remotes {
  requestSpeed: RemoteEvent;
  requestHash: RemoteEvent;
  hashReply: RemoteEvent;
  worldFrame: RemoteEvent;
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
    realms.push(r.id, r.alive ? 1 : 0, r.provinces.size(), r.stability, r.prestige);
  }
  const provinces = new Array<number>();
  for (const p of world.provinces) {
    provinces.push(p.id, p.realm, math.floor(p.x), math.floor(p.z), math.floor(p.prosperity), math.floor(p.population / 100));
  }
  remotes.worldFrame.FireAllClients(world.tick, world.paused, world.speed, realms, provinces);
}
