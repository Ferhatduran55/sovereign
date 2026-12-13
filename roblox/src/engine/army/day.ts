/**
 * The campaign day: everything that happens to armies in one day.
 *
 * This is the join between the systems that each know one thing well. Movement
 * knows how fast a column walks, siege knows how fast a wall falls, battle knows who
 * wins, the AI knows what a realm wants — and none of them knows what happens when
 * an army arrives at a province it does not own while another army is already
 * sitting there. That is this file's whole job.
 *
 * The order below is the game's rules, not an implementation detail:
 *
 *   1. **March.** Armies move and consume supply. An army in a fight or a siege does
 *      not march, which is what makes a siege a commitment rather than a raid.
 *   2. **Arrive.** An army that reaches its destination has to resolve what it finds
 *      there: an enemy army means a battle, an enemy province means a siege, its own
 *      province means it camps.
 *   3. **Battle.** Battles advance one round per day. A battle that resolves applies
 *      casualties, morale and ownership.
 *   4. **Siege.** Sieges advance one day. A siege that resolves transfers the
 *      province.
 *   5. **Rout.** A routing army runs home and recovers.
 *
 * Stepping armies before resolving their fights means a relieving army can arrive on
 * the same day a siege would have fallen, which is the single most dramatic thing
 * that can happen in a campaign and worth the ordering cost.
 */

import { Army, armyStrength, makeArmy } from "shared/types/army";
import { Battle, BattleSide, BATTLE, startBattle, stepBattle } from "engine/combat/battle";
import { provinceOf, ProvinceState, WorldState } from "shared/types/world";
import { TICKS_PER_DAY } from "shared/types/clock";
import { Rng } from "shared/util/math";
import { changeOwner, garrisonOf, resolveSiege, Siege, startSiege, stepSiege } from "engine/army/siege";
import { pruneArmy, routTarget, stepArmySupply, stepMarch } from "engine/army/movement";
import { armiesOf, atWar, defendersOfProvince, orderMarch } from "engine/ai/campaign";

/**
 * The two armies fighting a battle, by id.
 *
 * Stored next to the battle rather than derived from it. Matching a battle side back
 * to an army by realm is wrong the moment a realm has two armies in the field, and
 * that happens in the first month of every campaign: the AI raises a second host and
 * the first one silently stops taking casualties.
 */
export interface BattlePair {
  battle: Battle;
  attacker: number;
  defender: number;
}

/** Result of one campaign day, for the replay log and the gates. */
export interface CampaignDayReport {
  marched: number;
  arrived: number;
  battlesStarted: number;
  battlesResolved: number;
  siegesStarted: number;
  siegesResolved: number;
  provincesTaken: number;
  armiesDestroyed: number;
  menLost: number;
}

function emptyReport(): CampaignDayReport {
  return {
    marched: 0,
    arrived: 0,
    battlesStarted: 0,
    battlesResolved: 0,
    siegesStarted: 0,
    siegesResolved: 0,
    provincesTaken: 0,
    armiesDestroyed: 0,
    menLost: 0,
  };
}

/**
 * Advances every army in the world by one day.
 *
 * Battles and sieges live in side tables keyed by army id rather than inside the
 * army, so that a battle's round-by-round state does not bloat the army record that
 * is replicated to clients four times a second. The caller owns those tables and
 * passes them back in, which also makes a save a flat serialisation of two lists.
 */
export function advanceArmies(
  w: WorldState,
  battles: Map<number, BattlePair>,
  sieges: Map<number, Siege>,
  nextIds: { battle: number; siege: number },
): CampaignDayReport {
  const report = emptyReport();
  const rng = new Rng(w.rngState ^ 0x2545f491);

  // --- 1. March -------------------------------------------------------------
  for (const a of w.armies) {
    if (a.battle >= 0 || a.siege >= 0) continue;
    if (a.stance === "rout") {
      stepRout(w, a, report);
      continue;
    }
    if (a.path.size() === 0) {
      // Idle armies still eat; a garrison at home recovers supply.
      const home = a.province >= 0 && a.province < w.provinces.size() ? provinceOf(w, a.province) : undefined;
      const friendly = home !== undefined && home.realm === a.owner;
      stepArmySupply(a, 1, friendly, rng);
      continue;
    }

    const current = a.province >= 0 && a.province < w.provinces.size() ? provinceOf(w, a.province) : undefined;
    const friendly = current !== undefined && current.realm === a.owner;
    const before = armyStrength(a);
    const result = stepMarch(a, 1, friendly, (x, z) => provinceAt(w, x, z));
    report.marched += 1;
    if (result.arrived) report.arrived += 1;
    report.menLost += math.max(0, before - armyStrength(a));
    stepArmySupply(a, 1, friendly, rng);
    pruneArmy(a);
  }

  // --- 2. Arrive ------------------------------------------------------------
  for (const a of w.armies) {
    if (a.battle >= 0 || a.siege >= 0) continue;
    if (a.path.size() > 0) continue;
    if (a.destination >= 0) continue; // still en route to a province we have not reached
    if (a.stance === "rout") continue;
    arrive(w, a, battles, sieges, nextIds, report, rng);
  }

  // --- 3. Battle ------------------------------------------------------------
  const finished: Array<number> = [];
  for (const [battleId, pair] of battles) {
    if (pair.battle.over) {
      finished.push(battleId);
      continue;
    }
    stepBattleDay(pair.battle);
    if (pair.battle.over) finished.push(battleId);
  }
  for (const battleId of finished) {
    const pair = battles.get(battleId);
    if (pair === undefined) continue;
    report.battlesResolved += 1;
    const lost = applyBattleResult(w, pair, sieges);
    report.menLost += lost;
    battles.delete(battleId);
  }

  // --- 4. Siege -------------------------------------------------------------
  const brokenSieges: Array<number> = [];
  const taken: Array<number> = [];
  for (const [sid, siege] of sieges) {
    const army = findArmy(w, siege.army);
    if (army === undefined) {
      brokenSieges.push(sid);
      continue;
    }
    const step = stepSiege(siege, w, army);
    if (step.abandoned) {
      brokenSieges.push(sid);
      army.siege = -1;
      army.stance = "camp";
      continue;
    }
    if (step.fell || step.starved) {
      report.siegesResolved += 1;
      resolveSiege(w, siege, army, army.owner);
      report.provincesTaken += 1;
      taken.push(sid);
    }
  }
  for (const sid of brokenSieges) sieges.delete(sid);
  for (const sid of taken) sieges.delete(sid);

  // --- 5. Bookkeeping -------------------------------------------------------
  const survivors: Array<Army> = [];
  for (const a of w.armies) {
    if (armyStrength(a) > 0) {
      survivors.push(a);
    } else {
      // A destroyed army may still be mid-battle; let the battle resolve first.
      if (a.battle >= 0) survivors.push(a);
      else report.armiesDestroyed += 1;
    }
  }
  w.armies = survivors;
  w.rngState = rng.state;
  return report;
}

/** One round of a battle, on the day's clock. */
function stepBattleDay(b: Battle): void {
  if (b.round >= BATTLE.maxRounds) {
    b.over = true;
    b.attackerWins = b.attacker.strength > b.defender.strength;
    return;
  }
  // Fighting a round is a day's work: the front lines grind, and a battle that has
  // not broken after two months grinds to a decision on men remaining.
  const dayBattle = stepBattle(b);
  b.round = dayBattle.round;
  b.over = dayBattle.over;
  b.attackerWins = dayBattle.attackerWins;
  b.momentum = dayBattle.momentum;
  b.attacker = dayBattle.attacker;
  b.defender = dayBattle.defender;
}

/** The province a world position falls inside, or -1 in the gaps between provinces. */
export function provinceAt(w: WorldState, x: number, z: number): number {
  let best = -1;
  let bestD = math.huge;
  for (const p of w.provinces) {
    const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
    if (d < bestD) {
      bestD = d;
      best = p.id;
    }
  }
  return best;
}

function findArmy(w: WorldState, id: number): Army | undefined {
  for (const a of w.armies) {
    if (a.id === id) return a;
  }
  return undefined;
}

/**
 * What happens when an army with no orders reaches the end of its path.
 *
 * This is the heart of the campaign's ground truth. The three cases are genuinely
 * different games: an enemy army is a battle the player may want to decline, an
 * enemy province is a siege the player may not be able to afford, and home is where
 * an army recovers. Everything else — the AI's decisions, the player's orders, the
 * victory conditions — reduces to producing these three situations.
 */
function arrive(
  w: WorldState,
  a: Army,
  battles: Map<number, BattlePair>,
  sieges: Map<number, Siege>,
  nextIds: { battle: number; siege: number },
  report: CampaignDayReport,
  rng: Rng,
): void {
  const province = a.province;
  if (province < 0) return;
  const p = provinceOf(w, province);
  if (p === undefined) return;

  // A hostile army in the province means a fight, whoever owns the ground. "Hostile"
  // means *at war*: two realms at peace share a province without drawing swords, which
  // is what makes a peace treaty mean anything. Without this check the whole diplomacy
  // system is decorative — realms fight whoever they bump into and no war ever ends.
  const enemy = armyIn(w, p.id, a.owner, a.id);
  if (enemy !== undefined) {
    if (!atWar(w, a.owner, enemy.owner)) return;
    if (a.battle >= 0 || enemy.battle >= 0) return;
    const battle = beginBattle(w, a, enemy, p, nextIds);
    battles.set(battle.id, { battle, attacker: a.id, defender: enemy.id });
    a.battle = battle.id;
    enemy.battle = battle.id;
    a.stance = "battle";
    enemy.stance = "battle";
    report.battlesStarted += 1;
    return;
  }

  // Someone else's ground means a siege. The army stops where it stands.
  if (p.realm !== a.owner) {
    if (sieges.has(a.id)) return;
    if (garrisonOf(p) <= 0) {
      // No garrison worth the name: the province falls without a siege.
      changeOwner(w, p, a.owner);
      report.provincesTaken += 1;
      a.stance = "camp";
      a.order = { kind: "defend", province: p.id, army: -1 };
      return;
    }
    const siege = startSiege(nextIds.siege, w, a, p.id);
    nextIds.siege += 1;
    sieges.set(siege.id, siege);
    report.siegesStarted += 1;
    return;
  }

  // Own ground: camp.
  a.stance = "camp";
  a.order = { kind: "defend", province: p.id, army: -1 };
}

/** An army of another realm standing in a province, if any. */
function armyIn(w: WorldState, provinceId: number, owner: number, exclude: number): Army | undefined {
  for (const a of w.armies) {
    if (a.id === exclude) continue;
    if (a.province !== provinceId) continue;
    if (a.owner === owner) continue;
    if (a.battle >= 0) continue;
    if (armyStrength(a) <= 0) continue;
    return a;
  }
  return undefined;
}

/** Builds a battle from two armies and the ground they meet on. */
export function beginBattle(w: WorldState, attacker: Army, defender: Army, p: ProvinceState, nextIds: { battle: number; siege: number }): Battle {
  const atkSide = sideFromArmy(w, attacker);
  const defSide = sideFromArmy(w, defender);
  // The defender in the field gets the terrain of the province, and weather comes
  // from the season rather than the die: two battles in the same month on the same
  // ground should feel the same.
  const terrain = terrainModOf(p);
  const weather = weatherOf(w.seed, w.tick);
  const id = nextIds.battle;
  nextIds.battle += 1;
  // The battle's own RNG is seeded from the world seed *and* the pair of armies, so
  // the same two armies meeting on the same day always fight the same battle, even
  // if a different number of other battles happened first that morning.
  const seed = w.seed ^ (attacker.id * 0x9e3779b9) ^ (defender.id * 0x85ebca6b);
  return startBattle(id, p.id, seed, atkSide, defSide, weather, terrain);
}

/**
 * Defensive bonus of a province's ground, as the battle model wants it: a fraction
 * added to the defender's effective strength. Hills and mountains favour a defender
 * who has had time to choose his ground; a plain does not.
 *
 * These are deliberately small. The battle model already gives the defender a
 * substantial base bonus and a siege a wall multiplier, so terrain is the third
 * modifier rather than the deciding one — a defender who loses on a hill should feel
 * he lost the battle, not that the map beat him.
 */
export function terrainModOf(p: ProvinceState): number {
  if (p.terrain === "mountain") return BATTLE.terrainDefBonus * 1.8;
  if (p.terrain === "hill") return BATTLE.terrainDefBonus * 1.35;
  if (p.terrain === "forest") return BATTLE.terrainDefBonus * 1.15;
  if (p.terrain === "swamp") return BATTLE.terrainDefBonus * 1.05;
  return BATTLE.terrainDefBonus * 0.6;
}

/**
 * Weather penalty for the day, from the season. Bad weather only hurts what it can
 * actually hurt — ranged and mounted arms — but the battle model applies it as a
 * single fraction, so this returns the seasonal average and the model's own
 * per-arm handling does the rest.
 */
export function weatherOf(worldSeed: number, tick: number): number {
  const rng = new Rng(worldSeed ^ (tick * 0x85ebca6b));
  const season = math.floor((tick / (TICKS_PER_DAY * 90)) % 4);
  // Winter is wet and cold, summer clear; spring and autumn are the mud months.
  const base = season === 3 ? 0.18 : season === 1 ? 0.12 : 0.04;
  return base * rng.next();
}

/** A battle side from an army's roster and state. */
export function sideFromArmy(w: WorldState, a: Army): BattleSide {
  const realm = a.owner >= 0 && a.owner < w.realms.size() ? w.realms[a.owner] : undefined;
  const culture = realm === undefined ? "feudal" : realm.culture;
  const slots: Array<{ type: typeof a.slots[number]["type"]; count: number; xp: number; line: typeof a.slots[number]["line"] }> = [];
  for (const slot of a.slots) slots.push({ type: slot.type, count: slot.count, xp: slot.xp, line: slot.line });
  return {
    realm: a.owner,
    culture,
    slots,
    // Organisation is tracked per army in this build; the battle model wants it per
    // line, so an army's organisation is applied evenly across the three lines.
    organisation: [a.organisation, a.organisation, a.organisation],
    morale: a.morale,
    skill: a.skill,
    supplies: a.supplies,
    strength: 0,
    startStrength: 0,
    casualties: 0,
  };
}

/**
 * Applies a finished battle: casualties to both armies, the loser routs, and the
 * province changes hands if the attacker won it.
 */
export function applyBattleResult(w: WorldState, pair: BattlePair, sieges: Map<number, Siege>): number {
  const b = pair.battle;
  const attacker = findArmy(w, pair.attacker);
  const defender = findArmy(w, pair.defender);
  let lost = 0;

  for (const entry of [
    { army: attacker, side: b.attacker, won: b.attackerWins },
    { army: defender, side: b.defender, won: !b.attackerWins },
  ]) {
    if (entry.army === undefined) continue;
    const a = entry.army;
    const before = armyStrength(a);
    a.battle = -1;
    // Survivors go back into the army's roster, with the xp the battle awarded.
    const slots: Array<typeof a.slots[number]> = [];
    for (const slot of entry.side.slots) {
      if (slot.count <= 0) continue;
      slots.push({
        type: slot.type,
        count: slot.count,
        xp: math.min(1, slot.xp + (entry.won ? 0.08 : 0.03)),
        line: slot.line,
      });
    }
    a.slots = slots;
    lost += math.max(0, before - armyStrength(a));
    a.organisation = math.max(
      0.05,
      (entry.side.organisation[0] + entry.side.organisation[1] + entry.side.organisation[2]) / 3,
    );
    a.morale = entry.side.morale;
    a.supplies = entry.side.supplies;

    if (!entry.won) {
      // The loser routs for home. It keeps its surviving men, which is what makes a
      // defeat costly but recoverable: a realm can lose a battle and still defend.
      a.stance = "rout";
      a.routUntil = w.tick + 7 * TICKS_PER_DAY;
      a.retreatTarget = routTarget(a, w.provinces);
      a.siege = -1;
      a.destination = -1;
      a.path = [];
    }
  }

  const winner = b.attackerWins ? attacker : defender;
  if (winner !== undefined) {
    winner.stance = "camp";
    winner.organisation = math.min(1, winner.organisation + 0.1);
  }

  // An attacker who wins the field takes the province unless a garrison still holds
  // the walls, in which case the siege that follows is the next decision the realm
  // has to make. That asymmetry is the point of fortification.
  if (b.attackerWins && attacker !== undefined) {
    const p = provinceOf(w, b.province);
    if (p !== undefined && p.realm !== attacker.owner) {
      attacker.province = p.id;
      attacker.x = p.x;
      attacker.z = p.z;
      if (garrisonOf(p) <= 0) changeOwner(w, p, attacker.owner);
    }
  }

  return lost;
}

/** A routing army runs for its retreat target and recovers morale on the way. */
function stepRout(w: WorldState, a: Army, report: CampaignDayReport): void {
  if (a.routUntil > 0 && w.tick >= a.routUntil) {
    a.stance = "camp";
    a.routUntil = 0;
    return;
  }
  if (a.retreatTarget >= 0 && a.path.size() === 0) {
    const p = provinceOf(w, a.retreatTarget);
    if (p !== undefined) {
      a.path = [{ x: p.x, z: p.z }];
      a.destination = p.id;
    }
  }
  if (a.path.size() > 0) {
    stepMarch(a, 1, false, (x, z) => provinceAt(w, x, z));
  }
  // Morale recovers slowly while running; the army is not fighting anyone.
  a.morale = math.min(0.9, a.morale + 0.01);
}

export { garrisonOf, defendersOfProvince, armiesOf, orderMarch, makeArmy };
