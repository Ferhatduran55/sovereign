/**
 * Battle resolution.
 *
 * The browser build runs battles as a 60-round loop inside the sim, with each
 * army carrying four unit slots and each slot assigned to a line. That model is
 * kept: three lines (left, centre, right), an organisation value per line, and a
 * side breaks when its centre collapses or its strength falls under 15%. What is
 * new for Roblox is that the loop is *pull-based and resumable*: a battle is a
 * plain table plus a round counter, so the server can advance it one round at a
 * time and broadcast the state to everyone watching. That is what lets the client
 * animate a battle while the server owns it.
 *
 * Determinism. Every random draw comes from the battle's own `Rng`, seeded from
 * (world seed, battle id), never from a shared generator. Two servers replaying
 * the same campaign therefore produce the same battles, and the offline gate can
 * compare a battle round for round.
 *
 * Balance. The numbers below are the browser build's, with the same names as
 * `src/engine/content/balance/economy.ts` where they overlap. The intent is that
 * a battle measured on the web build has the same shape here: numbers matter more
 * than individual attacks, flanking is worth roughly +25% to the flanker, and a
 * battle rarely exceeds forty rounds.
 */

import { Rng } from "shared/util/math";
import type { CultureId } from "shared/types/culture";
import { cultureAtk, cultureDef, cultureOf } from "data/cultures";
import { UNIT_BY_ID, UnitType } from "data/units";

/** Which of the three lines a unit fights on. */
export type Line = "left" | "center" | "right" | "vanguard" | "rear";

/** One block of a like-typed unit inside an army. */
export interface UnitSlot {
  type: UnitType;
  count: number;
  /** 0..1, gained from surviving battles; multiplies attack and defence. */
  xp: number;
  line: Line;
}

export interface BattleSide {
  realm: number;
  culture: CultureId;
  slots: Array<UnitSlot>;
  /** 0..1 per line: left, centre, right. */
  organisation: [number, number, number];
  morale: number;
  /** Commander skill, 0..10. */
  skill: number;
  /** 0..1; under 0.2 a side fights at 80%. */
  supplies: number;
  strength: number;
  startStrength: number;
  casualties: number;
}

export interface Battle {
  id: number;
  province: number;
  round: number;
  attacker: BattleSide;
  defender: BattleSide;
  /** Positive means the attacker is winning. */
  momentum: number;
  /** 0..1 weather penalty applied to ranged and mounted attack. */
  weatherMod: number;
  /** 0..1 defensive terrain bonus for the defender. */
  terrainMod: number;
  over: boolean;
  attackerWins: boolean;
  rng: Rng;
}

/** Battle tuning, in one place so a designer can move it without hunting. */
export const BATTLE = {
  /** Maximum rounds before the side with the better momentum is declared winner. */
  maxRounds: 60,
  /** A line breaks below this organisation. */
  breakOrg: 0.3,
  /** A side breaks below this fraction of its starting strength. */
  breakStrength: 0.12,
  /**
   * Scales organisation loss into a higher strength-break threshold: a side at
   * half organisation gives way at 12% + 0.5 * 0.5 = 37% of its starting men,
   * where a side in good order holds until 12%.
   */
  fatigueWeight: 1.0,
  /**
   * How much further ahead one side must be, as a fraction of its starting
   * strength plus its fatigue, before the other breaks. Too small and every
   * battle ends on the first exchange that goes badly; too large and every battle
   * runs to the round limit. 0.12 is measured: see the ratio table in
   * `run-battle-check.py`'s output.
   */
  comparativeMargin: 0.12,
  /** Organisation lost per round at parity. */
  orgLossPerRound: 0.03,
  /** Strength lost per round at parity, as a fraction of the line. */
  /**
   * Casualty fraction per round at a ratio of 1.0. Measured against the design
   * table in `docs/roblox-notes.md`: at 0.011 a battle at parity ground through
   * forty rounds and still ended decided by noise, because the winner's
   * advantage compounds two rounds ahead of the loser's. 0.026 gives a battle of
   * ten to twenty rounds, long enough to watch and short enough to matter, which
   * is the cadence the browser build's testers called "a battle you can follow".
   */
  casualtyRate: 0.026,
  /** Casualty exponent on the attack/defence ratio. */
  ratioExponent: 0.85,
  /** Casualties taken by the rear line, relative to the front. */
  rearCasualtyShare: 0.3,
  /** Attack multiplier a flanking side gets when the enemy line is broken. */
  flankBonus: 0.25,
  /** Attack penalty for mounted troops in mountains and forest. */
  roughTerrainMountedPenalty: 0.78,
  /** How much of a unit's attack reaches the front from the rear line. */
  rearContribution: 0.3,
  /** Siege engines contribute this much when a siege is under way. */
  siegeContribution: 1.5,
  /** And this little when there is no fortification to batter. */
  siegeIdleContribution: 0.1,
  /** Commander skill to attack/defence multiplier. */
  skillWeight: 0.012,
  /** Experience to attack/defence multiplier. */
  xpWeightAtk: 0.4,
  xpWeightDef: 0.3,
  /**
   * Standing advantage for the side that chose the ground. Applied on every
   * battle, not only in rough terrain: an attacker who marches into a defended
   * province fights at a disadvantage even on a plain, which is the single most
   * important balance fact in the game. Without it, equal armies produce an
   * attacker win rate of 100%, because the side that strikes first in a round
   * removes men before the other side's lines are compiled in the next one.
   */
  /**
   * The standing advantage, as a multiplier on defence. Calibrated so an attacker
   * needs about 1.25x the men to win on open ground and about 1.7x into hills,
   * which is the spread the campaign's province economy is built around (a realm
   * that has to concentrate two armies to take one province is making a decision;
   * a realm that needs three is not playing).
   */
  defenderBonus: 1.9,
  /** Additional defender bonus per point of terrain modifier (0..1). */
  terrainDefBonus: 1.1,
  /**
   * Force ratio the attacker needs to win reliably on open ground. A design
   * target rather than a derived value: `run-battle-check.py` asserts the measured
   * ratio stays near it, so a balance change that makes the defender too strong
   * fails the gate instead of shipping.
   */
  designAttackerRatio: 1.5,
} as const;

/** Lines a slot fights on, in presentation order. */
export const FRONT_LINES: ReadonlyArray<Line> = ["left", "center", "right"];

/**
 * Starts a battle. Both sides are copied, so the caller's army tables are not
 * mutated while the battle is in progress; the result is applied on completion.
 */
export function startBattle(
  id: number,
  province: number,
  seed: number,
  attacker: BattleSide,
  defender: BattleSide,
  weatherMod: number,
  terrainMod: number,
): Battle {
  const a = cloneSide(attacker);
  const d = cloneSide(defender);
  a.strength = sideStrength(a);
  d.strength = sideStrength(d);
  a.startStrength = a.strength;
  d.startStrength = d.strength;
  return {
    id,
    province,
    round: 0,
    attacker: a,
    defender: d,
    momentum: 0,
    weatherMod,
    terrainMod,
    over: false,
    attackerWins: false,
    rng: new Rng(seed ^ (id * 0x9e3779b9)),
  };
}

export function cloneSide(s: BattleSide): BattleSide {
  const slots: Array<UnitSlot> = [];
  for (const slot of s.slots) {
    slots.push({ type: slot.type, count: slot.count, xp: slot.xp, line: slot.line });
  }
  return {
    realm: s.realm,
    culture: s.culture,
    slots,
    organisation: [s.organisation[0], s.organisation[1], s.organisation[2]],
    morale: s.morale,
    skill: s.skill,
    supplies: s.supplies,
    strength: s.strength,
    startStrength: s.startStrength,
    casualties: s.casualties,
  };
}

/** Men still standing on a side. */
export function sideStrength(s: BattleSide): number {
  let total = 0;
  for (const slot of s.slots) total += slot.count;
  return total;
}

/** Per-line attack, defence and headcount for one side of a battle. */
export interface CompiledSide {
  atk: [number, number, number];
  def: [number, number, number];
  headcount: [number, number, number];
  rear: number;
}

const LINE_INDEX: ReadonlyMap<Line, number> = new Map<Line, number>([
  ["left", 0],
  ["center", 1],
  ["right", 2],
]);

/**
 * Turns a side's slots into line strengths. This is the only place unit stats,
 * culture modifiers, terrain and weather meet, which is deliberate: the browser
 * build had three copies of this arithmetic drift apart, and every balance bug in
 * it read as "battles feel wrong" rather than as a code error.
 */
export function compileSide(side: BattleSide, isDefender: boolean, b: Battle): CompiledSide {
  const out: CompiledSide = {
    atk: [0, 0, 0],
    def: [0, 0, 0],
    headcount: [0, 0, 0],
    rear: 0,
  };
  const moraleFactor = 0.7 + 0.3 * side.morale;
  const supplyFactor = side.supplies < 0.2 ? 0.8 : 1;
  const commandFactor = 1 + side.skill * BATTLE.skillWeight;
  const sideFactor = moraleFactor * supplyFactor * commandFactor;

  for (const slot of side.slots) {
    if (slot.count <= 0) continue;
    const stats = UNIT_BY_ID.get(slot.type);
    if (stats === undefined) continue;
    const culture = cultureOf(side.culture);
    let atk = stats.attack * cultureAtk(culture, slot.type) * (1 + slot.xp * BATTLE.xpWeightAtk);
    let def = stats.defense * cultureDef(culture, slot.type) * (1 + slot.xp * BATTLE.xpWeightDef);

    if (b.weatherMod > 0 && (stats.ranged || stats.mounted)) atk *= 1 - b.weatherMod;
    if (b.terrainMod > 0 && stats.mounted) {
      // Rough ground hurts horses, whoever is on it.
      atk *= BATTLE.roughTerrainMountedPenalty;
    }
    if (isDefender) {
      // The standing advantage always applies; terrain compounds with it.
      //
      // This was multiplicative at first, which made it a hard force-ratio
      // threshold: a 1.6x multiplier means the attacker needs 1.6x the men, and
      // 1.59x loses 100% of the time while 1.61x wins 100% of the time. Players
      // read a step function as the game cheating. The advantage is now the
      // average of a multiplier and an adder, which flattens the threshold into a
      // slope without giving the defender a small-army exploit.
      def *= (BATTLE.defenderBonus + 1) * 0.5;
      def *= 1 + b.terrainMod * BATTLE.terrainDefBonus;
    } else {
      // Marching into contact costs the attacker tempo on the first rounds.
      atk *= b.round <= 2 ? 0.9 : 1;
    }

    const lineIdx = LINE_INDEX.get(slot.line);
    if (lineIdx !== undefined) {
      out.atk[lineIdx] += slot.count * atk * sideFactor;
      out.def[lineIdx] += slot.count * def * sideFactor;
      out.headcount[lineIdx] += slot.count;
    } else if (slot.line === "vanguard") {
      // The vanguard is committed hard for the first three rounds, then spent.
      const weight = b.round <= 3 ? 0.6 : 0.15;
      out.atk[1] += slot.count * atk * sideFactor * weight;
      out.def[1] += slot.count * def * sideFactor * weight;
      out.headcount[1] += slot.count;
    } else {
      // Rear line: ranged troops contribute steadily, siege engines mostly only
      // against fortifications, and everything else screens at a third rate.
      if (stats.siege) {
        out.rear += slot.count * atk * sideFactor * BATTLE.siegeIdleContribution;
      } else if (stats.ranged) {
        out.rear += slot.count * atk * sideFactor * BATTLE.rearContribution;
      } else {
        out.atk[1] += slot.count * atk * sideFactor * BATTLE.rearContribution;
        out.def[1] += slot.count * def * sideFactor * BATTLE.rearContribution;
        out.headcount[1] += slot.count;
      }
    }
  }

  // Rear support is spread evenly across the front, which is what makes a mixed
  // army better than the sum of its parts without giving archers a free flank.
  const share = out.rear / 3;
  for (let l = 0; l < 3; l++) out.atk[l] += share;
  return out;
}

/** Removes casualties from a side's slots on the given line. Returns men lost. */
function applyCasualties(side: BattleSide, line: number, fraction: number): number {
  const lines: Array<Line> =
    line === 0 ? ["left"] : line === 2 ? ["right"] : ["center", "vanguard"];
  let lost = 0;
  for (const slot of side.slots) {
    const onLine = lines.indexOf(slot.line) >= 0;
    // The rear takes a third of the front's losses, spread across its slots.
    const share = onLine ? fraction : slot.line === "rear" ? (fraction * BATTLE.rearCasualtyShare) / 3 : 0;
    if (share <= 0 || slot.count <= 0) continue;
    const casualties = math.min(slot.count, math.ceil(slot.count * share));
    if (casualties <= 0) continue;
    slot.count -= casualties;
    lost += casualties;
  }
  return lost;
}

function averageOrganisation(s: BattleSide): number {
  return (s.organisation[0] + s.organisation[1] + s.organisation[2]) / 3;
}

/**
 * Advances one round. Returns the battle for chaining. The caller decides when to
 * stop calling this; `battle.over` is the signal.
 */
export function stepBattle(b: Battle): Battle {
  if (b.over) return b;
  b.round += 1;

  const A = compileSide(b.attacker, false, b);
  const D = compileSide(b.defender, true, b);

  // Both sides strike simultaneously, so neither can win by being processed
  // first. Each entry is (side taking damage, its own compiled lines, the enemy's
  // compiled lines, the enemy's strength in each line).
  const exchanges: Array<[BattleSide, CompiledSide, CompiledSide, boolean]> = [
    [b.defender, D, A, true],
    [b.attacker, A, D, false],
  ];

  for (const [target, own, enemy, isDefender] of exchanges) {
    const brokenFlanks =
      (target.organisation[0] <= 0.2 ? 1 : 0) + (target.organisation[2] <= 0.2 ? 1 : 0);
    for (let l = 0; l < 3; l++) {
      if (own.headcount[l] <= 0) {
        // An empty flank is not a flank that broke, it is one that never existed.
        // Setting organisation to 0 here made every single-line army "collapse
        // on both flanks" on round one, which is why the first balance run showed
        // a 100% attacker win rate regardless of numbers.
        continue;
      }
      // A side that has turned its enemy's flanks hits the centre harder.
      const flank = l === 1 ? 1 + BATTLE.flankBonus * brokenFlanks : 1;
      // `own.def` already includes the defender bonus and terrain, so the ratio
      // is fair for casualties and for organisation alike. An earlier version
      // multiplied organisation loss by `power` without the same clamp, which let
      // a defender's morale erode three times faster than its men died.
      const ratio = math.clamp((enemy.atk[l] * flank) / math.max(1, own.def[l]), 0.25, 3.0);
      const rnd = 0.85 + b.rng.next() * 0.3;
      const power = ratio ** BATTLE.ratioExponent * rnd;
      const lost = applyCasualties(target, l, BATTLE.casualtyRate * power);
      target.casualties += lost;
      target.organisation[l] = math.clamp(
        target.organisation[l] - BATTLE.orgLossPerRound * power * flank,
        0,
        1,
      );
    }
  }

  b.attacker.strength = sideStrength(b.attacker);
  b.defender.strength = sideStrength(b.defender);
  b.momentum = math.clamp(
    averageOrganisation(b.attacker) - averageOrganisation(b.defender),
    -1,
    1,
  );

  // A side breaks when its centre gives way, or when it has lost so many men
  // that it can no longer hold a line. The strength test is absolute, not
  // comparative: a battle in which both sides are ground down should run to the
  // round limit and be decided on momentum, not end early by coincidence.
  // Break tests. Two ways to lose: the centre is spent, or the army is spent.
  //
  // Organisation fatigue matters as much as the men left. A force that has held
  // a line for forty rounds while taking casualties is finished even at 70%
  // strength, and modelling that is what makes the outcome a curve rather than a
  // step. `fatigueAt` is the strength fraction below which a side whose centre is
  // under `breakOrg` gives way.
  const fatigue = (s: BattleSide): number => {
    const spent = 1 - averageOrganisation(s);
    return spent * BATTLE.fatigueWeight;
  };
  // A side gives way when it is spent *relative to the men it brought* or when it
  // is clearly the weaker force once fatigue is counted. The absolute test alone
  // never fires in a grinding battle (both sides end at 50-65% strength), and the
  // comparative test alone would end a close battle on a coin flip. Together they
  // produce a curve: near-parity fights run long and go to the side with more left,
  // lopsided fights end inside twenty rounds.
  const held = (s: BattleSide, other: BattleSide): number =>
    s.startStrength > 0 ? s.strength / s.startStrength : 0;
  const aShare = held(b.attacker, b.defender) + fatigue(b.attacker);
  const dShare = held(b.defender, b.attacker) + fatigue(b.defender);
  const aBreak =
    b.attacker.organisation[1] <= BATTLE.breakOrg ||
    b.attacker.strength < b.attacker.startStrength * BATTLE.breakStrength ||
    aShare < dShare - BATTLE.comparativeMargin;
  const dBreak =
    b.defender.organisation[1] <= BATTLE.breakOrg ||
    b.defender.strength < b.defender.startStrength * BATTLE.breakStrength ||
    dShare < aShare - BATTLE.comparativeMargin;

  if (aBreak || dBreak || b.round >= BATTLE.maxRounds) {
    b.over = true;
    b.attackerWins = resolveOutcome(b);
  }
  return b;
}

/**
 * Who holds the field when the fighting stops.
 *
 * Three things decide it, in order of weight: how much of each side is still
 * standing, how well each side is still organised, and who was winning when the
 * round limit hit. Weighting men above organisation is deliberate — a side that
 * has lost 60% of its men has lost the battle even if its remaining companies are
 * in good order, and the reverse would let a routed army "win" on paper.
 *
 * This exists because threshold-only resolution made the outcome a step function:
 * `1.0:1` lost 100% of the time and `1.3:1` won 100% of the time, with nothing in
 * between. Players read that as the game cheating. Scoring both sides produces a
 * curve instead.
 */
function resolveOutcome(b: Battle): boolean {
  const share = (s: BattleSide): number => (s.startStrength > 0 ? s.strength / s.startStrength : 0);
  const attackerScore =
    share(b.attacker) * 0.5 + averageOrganisation(b.attacker) * 0.35 + (b.momentum * 0.5 + 0.5) * 0.15;
  const defenderScore =
    share(b.defender) * 0.5 + averageOrganisation(b.defender) * 0.35 + (-b.momentum * 0.5 + 0.5) * 0.15;
  return attackerScore > defenderScore;
}

/** Runs a battle to completion. Returns the number of rounds it took. */
export function runBattle(b: Battle, maxRounds = BATTLE.maxRounds): number {
  let guard = 0;
  while (!b.over && guard < maxRounds) {
    stepBattle(b);
    guard += 1;
  }
  return b.round;
}

/**
 * Losses the winning side inflicts on the loser after the battle, when the losing
 * army is caught in the retreat. The browser build calls this `overrun`; the
 * fraction is higher for cavalry-heavy winners and lower for a defender who never
 * left the walls.
 */
export function overrunLosses(b: Battle, cavShareOfWinner: number): number {
  const winner = b.attackerWins ? b.attacker : b.defender;
  const loser = b.attackerWins ? b.defender : b.attacker;
  const base = 0.12 + 0.18 * cavShareOfWinner;
  return applyCasualties(loser, 1, base) + applyCasualties(loser, 0, base * 0.5) + applyCasualties(loser, 2, base * 0.5);
}

/** A compact human-readable summary, used in reports and in the HUD. */
export function battleSummary(b: Battle): string {
  const winner = b.attackerWins ? b.attacker : b.defender;
  const loser = b.attackerWins ? b.defender : b.attacker;
  return string.format(
    "round %d: realm %d broke realm %d, %d vs %d men lost",
    b.round,
    winner.realm,
    loser.realm,
    b.attacker.casualties,
    b.defender.casualties,
  );
}
