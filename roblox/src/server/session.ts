/**
 * Session state: who is playing, as which realm, and who is allowed to do what.
 *
 * Roblox's multiplayer model is not a lobby-then-match model. Players join a server,
 * the server already has a running world, people leave, and the world keeps going.
 * That shape is fine for a grand campaign — the browser build's campaign ends when the
 * player closes the tab, which is precisely the thing a persistent server can do
 * better — but it means every decision here is about *the server*, not the client:
 *
 * - **A realm is assigned by the server and owned by a player.** Not chosen by the
 *   client, because a client that can name its realm can name its opponent's.
 * - **A player who leaves keeps their realm.** The world does not pause for them, and
 *   their realm reverts to AI so the campaign does not freeze. That hand-off is the
 *   whole point of a persistent server and is done in `releaseRealm`.
 * - **Speed is a vote, not a command.** The browser build's speed control is a single
 *   player's preference; on a shared server it is a shared decision. Any player may
 *   propose, and the simulation runs at the slowest proposed speed so one player
 *   cannot rush another's decision.
 * - **Only a player's own realm may be ordered.** Every check that matters lives here
 *   rather than in the client, because the client's checks are advisory.
 *
 * Nothing in this module trusts its input: every id it receives from a RemoteEvent is
 * range-checked against the world before it is used to index anything.
 */

import { WorldState } from "shared/types/world";

export interface Session {
  /** Player -> realm id. A player without an entry is a spectator. */
  realms: Map<Player, number>;
  /** Realm id -> the player commanding it, if any. */
  owners: Map<number, Player>;
  /** Player -> the speed they have proposed, 0 for paused. */
  votes: Map<Player, number>;
  /** The speed the world is actually running at, derived from the votes. */
  applied: number;
}

export function newSession(): Session {
  return {
    realms: new Map<Player, number>(),
    owners: new Map<number, Player>(),
    votes: new Map<Player, number>(),
    applied: 1,
  };
}

/** The realm a player commands, or -1 for a spectator. */
export function realmOfPlayer(session: Session, player: Player): number {
  const id = session.realms.get(player);
  return id === undefined ? -1 : id;
}

/**
 * The player commanding a realm, or undefined when it is AI-run.
 *
 * The AI uses this to decide whether to act for a realm: a realm with a human at the
 * controls is skipped entirely, because an AI that plays the player's turn for them is
 * worse than no AI at all.
 */
export function playerOfRealm(session: Session, realm: number): Player | undefined {
  return session.owners.get(realm);
}

/** Realm ids currently commanded by a human. Passed to `stepAi` to skip them. */
export function humanRealms(session: Session): Array<number> {
  const out: Array<number> = [];
  for (const [realm] of session.owners) out.push(realm);
  return out;
}

/**
 * Binds a player to a realm, or returns -1 if none is free.
 *
 * Free means: alive, and not already commanded. A realm is never claimed twice, and a
 * player never holds two, because both would let one client play both sides of a war
 * and the fog would stop meaning anything.
 */
export function claimRealm(session: Session, world: WorldState, player: Player): number {
  const existing = session.realms.get(player);
  if (existing !== undefined) return existing;
  if (session.realms.size() >= MAX_PLAYERS) return -1;
  for (const r of world.realms) {
    if (!r.alive) continue;
    if (session.owners.has(r.id)) continue;
    session.realms.set(player, r.id);
    session.owners.set(r.id, player);
    // The realm stops being AI-run the moment a player takes it.
    world.realms[r.id].isPlayer = true;
    return r.id;
  }
  return -1;
}

/**
 * Gives a realm back to the AI when its player leaves.
 *
 * The realm is *not* removed from the world: a persistent campaign cannot delete a
 * player's country because they disconnected, and a player who rejoins should find
 * their war where they left it. What changes is who drives it — the AI picks it up on
 * its next decision month, so a game does not stall waiting for somebody's router.
 */
export function releaseRealm(session: Session, world: WorldState, player: Player): number {
  const realm = session.realms.get(player);
  session.realms.delete(player);
  session.votes.delete(player);
  if (realm === undefined) return -1;
  session.owners.delete(realm);
  if (realm >= 0 && realm < world.realms.size()) world.realms[realm].isPlayer = false;
  return realm;
}

/**
 * Records a speed vote and returns the speed the world should run at.
 *
 * The rule is the slowest vote among players who have voted, and 1x when nobody has
 * voted yet. Slowest rather than fastest or an average because time in this game is
 * the resource players compete for: a player who needs a minute to think must not be
 * rushed by another who has already decided.
 *
 * A spectator's vote does not count. Spectators can watch; they cannot steer.
 */
export function castVote(session: Session, player: Player, speed: number): number {
  if (!session.realms.has(player)) return session.applied;
  session.votes.set(player, speed);
  session.applied = resolveVotes(session);
  return session.applied;
}

/** The effective speed from the current votes. Paused wins over everything. */
export function resolveVotes(session: Session): number {
  let slowest = -1;
  let voted = 0;
  for (const [player, speed] of session.votes) {
    if (!session.realms.has(player)) continue;
    voted += 1;
    if (speed === 0) return 0;
    if (slowest < 0 || speed < slowest) slowest = speed;
  }
  if (voted === 0) return 1;
  return slowest;
}

/** Whether a player may issue orders for a realm. */
export function canCommand(session: Session, player: Player, realm: number): boolean {
  if (realm < 0) return false;
  const mine = session.realms.get(player);
  return mine !== undefined && mine === realm;
}

/** How many players can hold realms at once. */
export const MAX_PLAYERS = 8;
