/**
 * Player diplomacy: declaring war and offering peace.
 *
 * The AI's version of this lives in `engine/ai/campaign`. A player's version is
 * different in exactly one way that matters: a player can start a war the AI would
 * refuse to, and can be refused a peace the AI would accept. That asymmetry has to be
 * deliberate rather than accidental, so the rules are stated here and the AI keeps its
 * own copy of what *it* considers acceptable.
 *
 * What a player may do:
 *
 * - **Declare war on a bordering realm**, if not already at war, if the realm is alive,
 *   and if the player's own realm has been at peace for a year. No war at a distance:
 *   the campaign has no expeditionary logistics, and a war across the map would be a
 *   war nobody can fight.
 * - **Offer peace to a realm it is at war with.** The offer is accepted or refused by
 *   the target's controller — a human sees a prompt, the AI decides with its own
 *   weariness rule. A refused peace is not a failure; it is the other side choosing to
 *   keep fighting, and the player should be told so.
 *
 * Why the player cannot simply declare peace unilaterally: if either side can leave a
 * war at will, no war is ever a commitment, and the whole reason to weigh a war's cost
 * disappears.
 */

import { WorldState, yearOfTick } from "shared/types/world";
import { atWar, declareWar, makePeace, yearsSinceLastWar } from "engine/ai/campaign";
import { borderRealms } from "engine/fog";

/** Why a declaration was refused, or undefined when it may proceed. */
export function declarationProblem(w: WorldState, realm: number, target: number): string | undefined {
  if (realm < 0 || realm >= w.realms.size()) return "no such realm";
  if (target < 0 || target >= w.realms.size()) return "no such realm";
  if (realm === target) return "you cannot declare war on yourself";
  const mine = w.realms[realm];
  const theirs = w.realms[target];
  if (!mine.alive) return "your realm has fallen";
  if (!theirs.alive) return "that realm has fallen";
  if (atWar(w, realm, target)) return "you are already at war with them";
  // A border is required. `borderRealms` is the same function the client uses to build
  // its target list, so the list can never offer a war the server will refuse.
  if (borderRealms(w, realm).indexOf(target) < 0) return "you do not border that realm";
  const since = yearsSinceLastWar(w, realm);
  if (since < 1) return "your realm needs a year of peace first";
  return undefined;
}

/**
 * A peace offer, and what the other side should do with it.
 *
 * The answer is computed from the *target's* situation, not the proposer's, because a
 * realm accepts terms when it is tired or losing, not when its enemy is.
 */
export interface PeaceVerdict {
  accepted: boolean;
  reason: string;
}

export function peaceVerdict(w: WorldState, target: number, proposer: number, roll: number): PeaceVerdict {
  const t = w.realms[target];
  const p = w.realms[proposer];
  if (!t.alive) return { accepted: true, reason: "that realm has already fallen" };
  if (!atWar(w, target, proposer)) return { accepted: true, reason: "you were not at war" };

  // A realm losing ground badly takes terms. `roll` is supplied by the caller so the
  // decision is reproducible: a save and a replay must reach the same peace.
  const own = t.provinces.size();
  const theirs = p.provinces.size();
  if (own * 3 < theirs) return { accepted: true, reason: "they are losing and accept" };
  // A realm that is winning declines. This is the case a player will meet most often
  // and the one that makes the mechanic feel like a negotiation rather than a button.
  if (theirs * 3 < own) return { accepted: false, reason: "they believe they are winning" };
  // Otherwise it is a judgement call with a bias toward accepting, because a stalemate
  // is the common case and a permanent war is the least interesting outcome.
  if (roll < 0.55) return { accepted: true, reason: "they agree to terms" };
  return { accepted: false, reason: "they refuse for now" };
}

/** Applies a declaration after `declarationProblem` returned undefined. */
export function applyDeclaration(w: WorldState, realm: number, target: number): void {
  declareWar(w, realm, target);
}

/** Applies an accepted peace. */
export function applyPeace(w: WorldState, realm: number, target: number): void {
  makePeace(w, realm, target);
}

/** The year a realm may next declare a war, for the client to show. */
export function nextWarYear(w: WorldState, realm: number): number {
  const since = yearsSinceLastWar(w, realm);
  return yearOfTick(w.tick) + math.max(0, 1 - since);
}
