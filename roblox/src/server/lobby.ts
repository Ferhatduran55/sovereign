/**
 * The lobby: who is playing, what year it is, and when the match begins.
 *
 * A Roblox server is already running when a player joins, so "before the game" does not
 * exist on the server -- it has to be constructed. This module is that construction: a
 * world is generated but *not stepped* until the lobby closes, players claim realms in
 * the meantime, and the year is chosen by vote rather than by the first player to click.
 *
 * Three rules, each of which exists because the obvious alternative is worse:
 *
 * **The year is a vote, and the majority wins.** A host who sets the year unilaterally
 * turns every other player into a passenger for the one decision that shapes the whole
 * match. Each player proposes one year; the year with the most proposals wins, ties go to
 * the *earlier* year so a tie cannot be broken by whoever voted last.
 *
 * **Nobody can start a match alone unless they are alone.** A player with three others
 * waiting cannot press start. The rule is "every claimed realm has proposed a year", so
 * a lobby of one starts at once and a lobby of four needs four proposals. That is also
 * what makes the vote mean something: a proposal that could be bypassed is a poll, not a
 * decision.
 *
 * **The lobby is not a separate scene.** There is no second place file and no teleport.
 * The board is already generated and drawn behind the lobby panel, fogged, so a player
 * choosing 1450 can see the world they are about to fight over. Building a real lobby
 * screen would have meant a second camera, a second replication path, and a loading
 * discontinuity for a decision that takes ten seconds.
 */

import { MAX_START_YEAR, MIN_START_YEAR } from "shared/types/clock";
import { WorldState } from "shared/types/world";

export type LobbyPhase = "open" | "starting" | "playing";

export interface Proposal {
  player: Player;
  year: number;
}

export interface Lobby {
  phase: LobbyPhase;
  /** One proposal per player, replaced when they change their mind. */
  proposals: Array<Proposal>;
  /** The year the match will start in, once the vote has been resolved. */
  chosenYear: number;
  /** The player who may press start: the first to have claimed a realm. */
  host: Player | undefined;
}

export function newLobby(): Lobby {
  return { phase: "open", proposals: [], chosenYear: MIN_START_YEAR, host: undefined };
}

/**
 * Records a player's year.
 *
 * Returns the year actually stored, or `undefined` when the request is out of range.
 * The range check is not decoration: the year index drives technology eras and a value
 * outside `0..2026` would index past the end of the era table, which is a server crash
 * triggered by a remote event.
 */
export function propose(lobby: Lobby, player: Player, year: number): number | undefined {
  if (lobby.phase !== "open") return undefined;
  if (typeOf(year) !== "number") return undefined;
  if (year !== math.floor(year)) return undefined;
  if (year < MIN_START_YEAR || year > MAX_START_YEAR) return undefined;
  for (const p of lobby.proposals) {
    if (p.player === player) {
      p.year = year;
      return year;
    }
  }
  lobby.proposals.push({ player, year });
  return year;
}

/** Drops a player's proposal when they leave, so a departed player cannot hold the vote. */
export function withdraw(lobby: Lobby, player: Player): void {
  const kept: Array<Proposal> = [];
  for (const p of lobby.proposals) {
    if (p.player !== player) kept.push(p);
  }
  lobby.proposals = kept;
  if (lobby.host === player) lobby.host = undefined;
}

/**
 * The winning year, or `undefined` when nobody has proposed one.
 *
 * Ties resolve to the earlier year. That is a deliberate arbitrary rule: the alternative,
 * "the first proposal wins", hands the decision to whoever clicked first, and "the latest
 * year wins" makes every close vote drift toward the end of the timeline. The earliest is
 * the only tie-break that is stable, explainable, and does not favour a voter.
 */
export function winner(lobby: Lobby): number | undefined {
  if (lobby.proposals.size() === 0) return undefined;
  const counts = new Map<number, number>();
  for (const p of lobby.proposals) {
    counts.set(p.year, (counts.get(p.year) ?? 0) + 1);
  }
  let bestYear = -1;
  let bestCount = -1;
  for (const [year, count] of counts) {
    if (count > bestCount || (count === bestCount && year < bestYear)) {
      bestYear = year;
      bestCount = count;
    }
  }
  return bestYear >= 0 ? bestYear : undefined;
}

/**
 * Whether the match may start.
 *
 * `claimed` is how many players hold a realm. The rule is that every one of them has
 * proposed a year: a player who is still choosing is a player the match should wait for.
 */
export function canStart(lobby: Lobby, claimed: number): boolean {
  if (lobby.phase !== "open") return false;
  if (claimed <= 0) return false;
  if (claimed === 1) return lobby.proposals.size() >= 1;
  return lobby.proposals.size() >= claimed;
}

/**
 * Closes the lobby and fixes the year.
 *
 * Returns the chosen year, or `undefined` if it cannot start yet. The phase moves to
 * `starting` rather than straight to `playing`: the world has to be built for the chosen
 * year before the campaign loop may step it, and a frame sent in the gap would show a
 * board whose technology is still the placeholder era.
 */
export function close(lobby: Lobby): number | undefined {
  if (lobby.phase !== "open") return undefined;
  const year = winner(lobby);
  if (year === undefined) return undefined;
  lobby.phase = "starting";
  lobby.chosenYear = year;
  return year;
}

/** Called once the world exists for `chosenYear`, so the loop may step it. */
export function begin(lobby: Lobby): void {
  lobby.phase = "playing";
}

/**
 * The era a year belongs to.
 *
 * Eras are not cosmetic: they decide which unit a realm can raise and how much a province
 * is worth. A game that runs from 0 to 2026 without changing anything would be a game
 * about 1200 that happens to display a different date.
 */
export interface Era {
  readonly id: string;
  readonly name: string;
  /** Inclusive first year. */
  readonly from: number;
  /** Exclusive last year; the last era uses `MAX_START_YEAR + 1`. */
  readonly untilYear: number;
  /** Multiplier on province population: the same ground feeds more people later. */
  readonly population: number;
  /** Multiplier on province prosperity. */
  readonly prosperity: number;
  /** Multiplier on unit attack, so a 1914 army beats a 1200 one of the same size. */
  readonly arms: number;
  /** Whether siege engines exist yet. A trebuchet in 400 BC is a bug. */
  readonly siege: boolean;
}

/**
 * The six eras, as year ranges.
 *
 * Boundaries are the conventional ones a player will recognise rather than precise
 * historical dates: the point is that a player who picks 1500 and a player who picks 1700
 * are in different worlds, not that the boundary is defensible to a historian.
 */
export const ERAS: ReadonlyArray<Era> = [
  { id: "iron", name: "Iron Age", from: 0, untilYear: 500, population: 0.45, prosperity: 0.5, arms: 0.55, siege: false },
  { id: "classical", name: "Classical", from: 500, untilYear: 1000, population: 0.7, prosperity: 0.72, arms: 0.75, siege: true },
  { id: "medieval", name: "Medieval", from: 1000, untilYear: 1450, population: 1, prosperity: 1, arms: 1, siege: true },
  { id: "gunpowder", name: "Gunpowder", from: 1450, untilYear: 1750, population: 1.3, prosperity: 1.35, arms: 1.3, siege: true },
  { id: "industrial", name: "Industrial", from: 1750, untilYear: 1914, population: 1.9, prosperity: 1.9, arms: 1.75, siege: true },
  { id: "modern", name: "Modern", from: 1914, untilYear: MAX_START_YEAR + 1, population: 2.8, prosperity: 2.7, arms: 2.4, siege: true },
];

/** The era a year belongs to. Clamped, so an out-of-range year can never index past the end. */
export function eraOf(year: number): Era {
  if (year <= ERAS[0].from) return ERAS[0];
  for (const era of ERAS) {
    if (year >= era.from && year < era.untilYear) return era;
  }
  return ERAS[ERAS.size() - 1];
}

/**
 * Applies an era's numbers to a freshly placed world.
 *
 * Called once, after `placeRealms` and before the first tick, for two reasons. It is
 * cheaper than teaching every economy formula about eras; and it is honest, because an
 * era's effect on a province is exactly "this ground supports this many people now", which
 * is a multiplication on the numbers the province already has.
 *
 * Population scales both the pool and its cap; prosperity scales the tax base. `arms` is
 * applied in combat rather than here, because it is a property of armies and armies are
 * raised later.
 */
export function applyEra(world: WorldState, era: Era): void {
  for (const p of world.provinces) {
    p.population = math.max(60, p.population * era.population);
    p.prosperity = math.min(100, p.prosperity * era.prosperity);
  }
  for (const r of world.realms) {
    r.manpowerMax = math.max(500, r.manpowerMax * era.population);
    r.manpower = r.manpowerMax;
    r.gold = r.gold * era.prosperity;
  }
}
