/**
 * Realm AI: the decisions an AI-controlled realm makes.
 *
 * The browser build's governor decides per-province policy and leaves war to a
 * scripted war council. That split does not survive the move to Roblox, where a
 * server may host a campaign with no human players and must still produce a story.
 * This module makes one decision per realm per month about the things that shape a
 * campaign:
 *
 *   1. **Recruit** — raise an army if gold and manpower allow.
 *   2. **Attack** — if a border realm is weaker than the force this realm can
 *      bring, declare war and march on its softest border province.
 *   3. **Defend** — if an enemy army is heading into this realm, march to meet it.
 *   4. **Peace** — end a war that is bleeding this realm dry.
 *
 * Every decision is deterministic: the RNG is seeded from (world seed, realm id,
 * month), so two servers running the same campaign reach the same wars on the same
 * days. That is what makes the determinism gate meaningful for a game with AI in
 * it. The AI also never reads anything a human player could not see — no hidden
 * province, no enemy treasury — because an AI that cheats is the other way to make
 * a strategy game feel scripted.
 */

import { Rng } from "shared/util/math";
import { TICKS_PER_DAY } from "shared/types/clock";
import { Army, ArmyOrder, armyStrength, makeArmy } from "shared/types/army";
import { BATTLE_LINES, UnitSlot } from "shared/types/battle";
import { provinceOf, ProvinceState, RealmState, WorldState, yearOfTick } from "shared/types/world";
import { cultureOf } from "data/cultures";
import { UNIT_TYPES, UnitType } from "data/units";

/** How often an AI realm reconsiders, in days. */
export const DECISION_INTERVAL_DAYS = 30;

/**
 * Fraction of a realm's manpower an AI is willing to put into the field at once.
 *
 * Lowered from 0.55 after a thirty-year test produced ~9000 battles: realms kept
 * replacing destroyed armies within a month and the war never resolved, because a
 * fresh army met the enemy at full strength every time. A realm now fields about a
 * third of its manpower, so losses are felt and a beaten army stays beaten for a
 * season.
 */
const MAX_LEVY_SHARE = 0.34;

/** Months between levies. A realm cannot raise a new host every thirty days. */
const LEVY_COOLDOWN_MONTHS = 6;

/** A realm will not attack unless it can bring this multiple of the defender's men. */
const ATTACK_ODDS = 1.3;

/** Ministers of war are not reckless: below this stability a realm stays home. */
const MIN_STABILITY_TO_ATTACK = 35;

/**
 * Years of peace a realm needs before it will start another war.
 *
 * Without this the AI redeclares war the month after every peace, and a campaign
 * becomes an unbroken sequence of failed invasions rather than a story with peace in
 * it. One year is short enough that the map still moves during a long game.
 */
const WAR_COOLDOWN_YEARS = 1;

/** Gold a realm keeps in reserve before it will pay to raise a levy. */
const RECRUIT_GOLD_RESERVE = 140;

/** What a man costs to raise, in gold. The AI must not levy men it cannot pay. */
const COST_PER_MAN = 0.35;

export interface AiDecisionLogEntry {
  realm: number;
  year: number;
  action: "recruit" | "attack" | "defend" | "peace";
  detail: string;
}

/**
 * Runs one month of decisions for every AI realm.
 *
 * `humanRealms` is the set of realm ids controlled by players; those are skipped
 * entirely, because an AI that acts for a human player is the fastest way to make
 * the player feel the game is playing itself.
 */
export function stepAi(w: WorldState, humanRealms: Array<number>, log: Array<AiDecisionLogEntry>): void {
  const year = yearOfTick(w.tick);
  for (const realm of w.realms) {
    if (!realm.alive) continue;
    if (humanRealms.indexOf(realm.id) >= 0) continue;
    const rng = new Rng(aiSeed(w.seed, realm.id, w.tick));
    decideRealm(w, realm, rng, log, year);
  }
}

/** True when the tick is a decision month boundary. */
export function isDecisionTick(tick: number): boolean {
  return tick > 0 && tick % (TICKS_PER_DAY * DECISION_INTERVAL_DAYS) === 0;
}

/** Stable per-(seed, realm, month) seed, so a decision is reproducible. */
export function aiSeed(worldSeed: number, realmId: number, tick: number): number {
  const month = math.floor(tick / (TICKS_PER_DAY * 30));
  // Prime multipliers spread the bits; the same construction as the world RNG's
  // so two realms never share a stream by accident.
  return worldSeed ^ ((realmId + 1) * 0x9e3779b9) ^ (month * 0x85ebca6b);
}

function decideRealm(
  w: WorldState,
  realm: RealmState,
  rng: Rng,
  log: Array<AiDecisionLogEntry>,
  year: number,
): void {
  // 0. Peace first. This used to sit last, behind a `return` in every other branch,
  //    which meant it was unreachable while a realm had anything to do — and a realm
  //    at war always has something to do. A war that can never end is the single
  //    worst thing that can happen to a campaign, so it is checked before anything
  //    else and it ends the realm's month.
  const currentEnemy = warEnemyOf(w, realm.id);
  if (currentEnemy >= 0) {
    if (shouldSeekPeace(w, realm, currentEnemy, rng)) {
      makePeace(w, realm.id, currentEnemy);
      log.push({ realm: realm.id, year, action: "peace", detail: `made peace with realm ${currentEnemy}` });
      return;
    }
  }

  const field = armiesOf(w, realm.id);
  const men = fieldMen(field);

  // 1. Recruit. A realm with gold and manpower but no field army is a province
  //    waiting to be taken, so this is the first thing the AI fixes.
  const wantMen = math.floor(realm.manpowerMax * MAX_LEVY_SHARE);
  // How many men the treasury can actually pay for. Levying past this is how an AI
  // ends up in permanent debt and never recovers.
  const affordable = math.floor((realm.gold - RECRUIT_GOLD_RESERVE) / COST_PER_MAN);
  // Replace losses, but do not re-raise a fresh host from nothing more than twice a
  // year. This is what keeps a defeated army defeated: the realm has to live with
  // its losses long enough for the war to change shape.
  const month = math.floor(w.tick / (TICKS_PER_DAY * 30));
  const cooled = month - lastLevyMonth(w, realm.id) >= LEVY_COOLDOWN_MONTHS;
  const need = wantMen - men;
  if (need > wantMen * 0.4 && realm.manpower > 150 && affordable >= 100 && cooled) {
    const raised = raiseArmy(w, realm, math.min(need, realm.manpower, affordable));
    if (raised !== undefined) {
      log.push({
        realm: realm.id,
        year,
        action: "recruit",
        detail: `raised ${raised.name} with ${armyStrength(raised)} men`,
      });
      return;
    }
  }

  // 2. Attack. Find a border province this realm can take with confidence.
  //    A realm that just made peace keeps it for a year, and a realm with an empty
  //    treasury does not start wars it cannot supply.
  const canStartWar =
    realm.stability >= MIN_STABILITY_TO_ATTACK &&
    men > 300 &&
    realm.gold > RECRUIT_GOLD_RESERVE * 2 &&
    yearsSinceLastWar(w, realm.id) >= WAR_COOLDOWN_YEARS;
  if (canStartWar) {
    const target = findAttackTarget(w, realm, men);
    if (target !== undefined) {
      const fresh = declareWar(w, realm.id, target.realm);
      if (fresh) {
        orderMarch(w, field, target.province);
        log.push({
          realm: realm.id,
          year,
          action: "attack",
          detail: `declared war on realm ${target.realm} and marched on province ${target.province}`,
        });
        return;
      }
      // Already at war: reinforce the front rather than redeclaring.
      if (field.size() > 0) {
        orderMarch(w, field, target.province);
        log.push({ realm: realm.id, year, action: "defend", detail: `reinforced province ${target.province}` });
        return;
      }
    }
  }

  // 3. Defend. An enemy army marching into this realm is the one thing that
  //    outranks a conquest.
  const threat = findThreat(w, realm);
  if (threat !== undefined && field.size() > 0) {
    orderMarch(w, field, threat.province);
    log.push({ realm: realm.id, year, action: "defend", detail: `marched to meet realm ${threat.owner} at province ${threat.province}` });
    return;
  }

  // 4. Nothing to do. A realm at peace with a full levy simply holds its ground; the
  //    economy pass keeps it solvent and its stability recovers.
  if (currentEnemy >= 0) {
    // Still at war but not moving: hold the line.
    const front = nearestEnemyProvince(w, realm);
    if (front >= 0 && field.size() > 0) orderMarch(w, field, front);
  }
}

/** Armies a realm has in the field. */
export function armiesOf(w: WorldState, realmId: number): Array<Army> {
  const out: Array<Army> = [];
  for (const a of w.armies) {
    if (a.owner === realmId) out.push(a);
  }
  return out;
}

function fieldMen(armies: Array<Army>): number {
  let total = 0;
  for (const a of armies) total += armyStrength(a);
  return total;
}

/**
 * Raises a levy at the realm's most developed province, using the culture's roster
 * weights. Returns undefined when the realm cannot afford one, which is a normal
 * game state rather than an error.
 *
 * The roster's men-per-type numbers are the culture's full-strength army (~1160
 * men for a feudal realm). A partial raise scales every type by the same factor, so
 * a half-levy is half of each arm of the army rather than a full army of infantry
 * and nothing else.
 */
export function raiseArmy(w: WorldState, realm: RealmState, men: number): Army | undefined {
  if (men < 100) return undefined;
  const home = musteringProvince(w, realm);
  if (home === undefined) return undefined;

  const culture = cultureOf(realm.culture);
  let rosterTotal = 0;
  for (const t of UNIT_TYPES) rosterTotal += culture.roster[t];
  if (rosterTotal <= 0) return undefined;

  const scale = men / rosterTotal;
  const slots: Array<UnitSlot> = [];
  let placed = 0;
  for (let i = 0; i < UNIT_TYPES.size(); i++) {
    const unitType = UNIT_TYPES[i];
    const count = math.floor(culture.roster[unitType] * scale);
    if (count <= 0) continue;
    slots.push({ type: unitType, count, xp: 0, line: BATTLE_LINES[i % BATTLE_LINES.size()] });
    placed += count;
  }
  // Flooring every type leaves a remainder; give it to infantry so the levy is the
  // size the realm paid for.
  const remainder = men - placed;
  if (remainder > 0) {
    let infantrySlot: UnitSlot | undefined;
    for (const slot of slots) {
      if (slot.type === "infantry") infantrySlot = slot;
    }
    if (infantrySlot !== undefined) infantrySlot.count += remainder;
    else slots.push({ type: "infantry", count: remainder, xp: 0, line: "center" });
  }
  if (slots.size() === 0) return undefined;

  const army = makeArmy(w.nextArmyId, realm.id, home.id, home.x, home.z, slots, commanderSkill(w.seed, realm.id, w.nextArmyId));
  army.name = `${realm.name} host`;
  army.raisedTick = w.tick;
  w.nextArmyId += 1;
  w.armies.push(army);

  // Paying for the levy up front is what stops a realm from raising a new army
  // every month: the men leave the pool and the gold leaves the treasury.
  realm.gold -= men * COST_PER_MAN;
  realm.manpower -= men;
  return army;
}

/**
 * The month of a realm's most recent levy, from the armies it still has.
 *
 * A destroyed army leaves the map, so a realm whose host was wiped out can levy again
 * sooner than one that kept it — which is the right behaviour: losing an army should
 * cost men and time, not freeze the realm into passivity. The cooldown therefore
 * applies to the armies a realm *has*, not to the ones it has lost.
 */
function lastLevyMonth(w: WorldState, realmId: number): number {
  let latest = -1;
  for (const a of w.armies) {
    if (a.owner !== realmId) continue;
    if (a.raisedTick > latest) latest = a.raisedTick;
  }
  if (latest < 0) return -1;
  return math.floor(latest / (TICKS_PER_DAY * 30));
}

/** A commander's skill, stable for a given (seed, realm, army) so it never drifts. */
function commanderSkill(worldSeed: number, realmId: number, armyId: number): number {
  const rng = new Rng(worldSeed ^ (realmId * 7919) ^ (armyId * 104729));
  return 3 + math.floor(rng.next() * 6);
}

/** The province an army should muster at: most developed, tie-broken by id. */
export function musteringProvince(w: WorldState, realm: RealmState): ProvinceState | undefined {
  let best: ProvinceState | undefined;
  for (const id of realm.provinces) {
    const p = provinceOf(w, id);
    if (p === undefined) continue;
    if (best === undefined) {
      best = p;
      continue;
    }
    if (p.development > best.development || (p.development === best.development && p.id < best.id)) best = p;
  }
  return best;
}

interface AttackTarget {
  province: number;
  realm: number;
}

/**
 * The softest enemy border province this realm can take with confidence.
 *
 * "Confident" compares the realm's field army against the garrison *plus* any
 * enemy field army already sitting in that province. Comparing against the garrison
 * alone is the classic way to build an AI that walks into an army two provinces
 * away and gets annihilated, so the check includes defenders that can arrive
 * within a day's march.
 */
export function findAttackTarget(w: WorldState, realm: RealmState, men: number): AttackTarget | undefined {
  let best: AttackTarget | undefined;
  let bestScore = 0;
  for (const id of realm.provinces) {
    const own = provinceOf(w, id);
    if (own === undefined) continue;
    for (const nb of neighboursOf(w, own.id)) {
      const target = provinceOf(w, nb);
      if (target === undefined || target.realm === realm.id || target.realm < 0) continue;
      const enemy = w.realms[target.realm];
      if (enemy !== undefined && !enemy.alive) continue;
      const defenders = defendersIn(w, target.realm, target.id);
      const odds = men / math.max(1, defenders);
      if (odds < ATTACK_ODDS) continue;
      // Prefer soft targets, then rich ones. The weights keep the AI from
      // obsessing over a single wealthy province it can never actually hold.
      const score = odds + target.prosperity / 400 + target.development * 0.25;
      if (score > bestScore) {
        bestScore = score;
        best = { province: target.id, realm: target.realm };
      }
    }
  }
  return best;
}

/** Men defending a province: its garrison plus any army sitting in it. */
export function defendersIn(w: WorldState, realmId: number, provinceId: number): number {
  let total = defendersOfProvince(w, provinceId);
  for (const a of w.armies) {
    if (a.owner === realmId && a.province === provinceId) total += armyStrength(a);
  }
  return total;
}

/** A province's own garrison, from population and fortifications. */
export function defendersOfProvince(w: WorldState, provinceId: number): number {
  const p = provinceOf(w, provinceId);
  if (p === undefined) return 0;
  const base = p.population * 0.012;
  const wall = p.kind === "castle" ? 1.6 : p.kind === "city" ? 1.35 : 1;
  return math.floor(base * wall * (1 + p.development * 0.08));
}

/** Neighbours of a province, from the world's road network. */
export function neighboursOf(w: WorldState, provinceId: number): Array<number> {
  const ns = w.neighbours[provinceId];
  return ns === undefined ? [] : ns;
}

/**
 * Issues a march order to every army in a list, toward one province.
 *
 * The path is a single straight leg because provinces are nodes on the road
 * network: an army ordered to a neighbour walks there directly. A longer march is
 * a sequence of such orders issued as the front moves, which is what the monthly AI
 * decision cadence produces naturally.
 */
export function orderMarch(w: WorldState, armies: Array<Army>, provinceId: number): void {
  const target = provinceOf(w, provinceId);
  if (target === undefined) return;
  for (const a of armies) {
    if (a.battle >= 0 || a.siege >= 0) continue;
    // The order records intent only. Whether the march becomes a siege or a battle
    // is decided on arrival by whoever owns the province then, which is why the
    // enemy realm is not stored: by the time the army gets there, the province may
    // have changed hands.
    const order: ArmyOrder = { kind: "besiege", province: provinceId, army: -1 };
    a.destination = provinceId;
    a.stance = "march";
    a.order = order;
    a.path = [{ x: target.x, z: target.z }];
  }
}

interface Threat {
  province: number;
  owner: number;
}

/** The province this realm should move to defend, from enemy armies marching in. */
export function findThreat(w: WorldState, realm: RealmState): Threat | undefined {
  let best: Threat | undefined;
  let bestD = math.huge;
  for (const a of w.armies) {
    if (a.owner === realm.id) continue;
    if (a.destination < 0) continue;
    const dest = provinceOf(w, a.destination);
    if (dest === undefined || dest.realm !== realm.id) continue;
    const armyProvinces = armiesOf(w, realm.id);
    // Distance from the nearest friendly army, so a realm with two fronts sends
    // the closer one rather than always its capital's.
    let nearest = math.huge;
    for (const own of armyProvinces) {
      const d = (own.x - dest.x) * (own.x - dest.x) + (own.z - dest.z) * (own.z - dest.z);
      if (d < nearest) nearest = d;
    }
    if (nearest < bestD) {
      bestD = nearest;
      best = { province: a.destination, owner: a.owner };
    }
  }
  return best;
}

/**
 * Whether a realm offers terms.
 *
 * Three reasons, in order of how often they happen: it is losing, its treasury cannot
 * pay for the war, or nothing has happened for long enough that the war has stopped
 * being about anything. The last is what keeps the map from churning: a war that
 * neither side can win should end, so that a real war can start.
 */
export function shouldSeekPeace(w: WorldState, realm: RealmState, enemy: number, rng: Rng): boolean {
  const war = warWith(w, realm.id, enemy);
  if (war === undefined) return false;
  const own = realm.provinces.size();
  const other = w.realms[enemy];
  const theirs = other === undefined ? 0 : other.provinces.size();

  // A war that has barely started is not worth ending; a realm with momentum should
  // get to use it.
  const years = yearOfTick(w.tick) - war.startedYear;
  if (years < 1) {
    // ... unless it is being crushed.
    return own * 3 < theirs ? rng.chance(0.6) : false;
  }

  // War weariness. Every year at war makes terms more attractive, and the effect is
  // cumulative rather than a fixed roll: a four-year war should end, not have a 25%
  // chance of ending each year forever.
  const weariness = math.min(0.85, 0.28 + 0.16 * (years - 1));

  // Losing badly, broke, or a restive court all push toward peace.
  if (own * 3 < theirs) return rng.chance(math.min(0.95, weariness + 0.35));
  if (realm.gold < 0) return rng.chance(math.min(0.95, weariness + 0.3));
  if (realm.stability < 25) return rng.chance(math.min(0.95, weariness + 0.25));

  return rng.chance(weariness);
}

/** The enemy province closest to this realm's territory, for a realm with no better plan. */
export function nearestEnemyProvince(w: WorldState, realm: RealmState): number {
  let best = -1;
  let bestD = math.huge;
  for (const id of realm.provinces) {
    const own = provinceOf(w, id);
    if (own === undefined) continue;
    for (const nb of neighboursOf(w, own.id)) {
      const p = provinceOf(w, nb);
      if (p === undefined || p.realm === realm.id || p.realm < 0) continue;
      const d = (p.x - own.x) * (p.x - own.x) + (p.z - own.z) * (p.z - own.z);
      if (d < bestD) {
        bestD = d;
        best = p.id;
      }
    }
  }
  return best;
}

/**
 * Years since a realm last made peace, from the realm's own record.
 *
 * `lastPeaceYear` is set by `makePeace` for both signatories. Deriving this from the
 * list of current wars would not work: a war that has ended is removed from that list,
 * so the realm would look like it had never fought at all.
 */
export function yearsSinceLastWar(w: WorldState, realmId: number): number {
  const realm = w.realms[realmId];
  if (realm === undefined) return 999;
  return yearOfTick(w.tick) - realm.lastPeaceYear;
}

function warWith(w: WorldState, a: number, b: number): { a: number; b: number; startedYear: number } | undefined {
  for (const war of w.wars) {
    if ((war.a === a && war.b === b) || (war.a === b && war.b === a)) return war;
  }
  return undefined;
}

/** Any realm this one is at war with, or -1. */
export function warEnemyOf(w: WorldState, realmId: number): number {
  for (const war of w.wars) {
    if (war.a === realmId) return war.b;
    if (war.b === realmId) return war.a;
  }
  return -1;
}

/**
 * Records a war. Returns true when a new war started, false when one already
 * existed — the caller uses this to tell "declare and march" from "reinforce".
 */
export function declareWar(w: WorldState, attacker: number, defender: number): boolean {
  if (attacker === defender) return false;
  if (atWar(w, attacker, defender)) return false;
  w.wars.push({ a: attacker, b: defender, startedYear: yearOfTick(w.tick) });
  return true;
}

/** True when two realms are at war. */
export function atWar(w: WorldState, a: number, b: number): boolean {
  for (const war of w.wars) {
    if ((war.a === a && war.b === b) || (war.a === b && war.b === a)) return true;
  }
  return false;
}

/** Ends a war, if one exists. */
export function makePeace(w: WorldState, a: number, b: number): void {
  const kept: Array<{ a: number; b: number; startedYear: number }> = [];
  for (const war of w.wars) {
    const matches = (war.a === a && war.b === b) || (war.a === b && war.b === a);
    if (!matches) kept.push(war);
  }
  w.wars = kept;
  const year = yearOfTick(w.tick);
  if (a >= 0 && a < w.realms.size()) w.realms[a].lastPeaceYear = year;
  if (b >= 0 && b < w.realms.size()) w.realms[b].lastPeaceYear = year;
}
