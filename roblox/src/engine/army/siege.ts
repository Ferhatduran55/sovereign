/**
 * Sieges: taking a fortified province.
 *
 * A siege is a race between the besieger's engineers and the defender's stores.
 * The besieger invests the province, the walls come down at a rate set by his
 * siege train and the defender's garrison, and the garrison starves on a clock of
 * its own. Whichever runs out first decides the outcome: the walls fall and the
 * province changes hands, or the garrison sorties out and the besieger gives up.
 *
 * Why this is a separate system from battle. A battle is a day; a siege is a
 * season. The browser build models both in the same function because its player
 * never runs more than one battle at a time. A Roblox server may host eight realms
 * besieging each other at once, and the cost of running eight battle simulations
 * per tick to model walls falling is absurd when the answer is a curve. So sieges
 * advance per day against a few scalars, and a battle happens only when a relieving
 * army arrives or the garrison sorties.
 */

import { Army, armyStrength } from "shared/types/army";
import { provinceOf, ProvinceState, WorldState } from "shared/types/world";
import { UNIT_BY_ID } from "data/units";
import { SIEGE } from "data/balance";

/**
 * A siege in progress.
 *
 * `progress` runs 0..1 for the walls. `supply` runs 1..0 for the garrison. At
 * progress 1 the province falls; at supply 0 the garrison surrenders, which is the
 * same outcome reached from the other side. Modelling both is deliberate: an
 * attacker with no siege train can still starve a castle out, and a defender with
 * full granaries can outlast a weak besieger, which is what makes fortifications
 * worth their price.
 */
export interface Siege {
  id: number;
  province: number;
  /** Attacking army. One army besieges; its realm claims the province. */
  army: number;
  /** Realm that holds the province, -1 for rebels. */
  defender: number;
  /** 0..1, progress toward breaching the walls. */
  progress: number;
  /** 1..0, the garrison's stores. */
  supply: number;
  /** Days invested so far. */
  days: number;
}

/** A province's base garrison: the men who fight on the walls. */
export function garrisonOf(p: ProvinceState): number {
  const base = p.population * SIEGE.garrisonShare;
  const wall = p.kind === "castle" ? 1.6 : p.kind === "city" ? 1.35 : 1;
  return math.floor(base * wall * (1 + p.development * 0.08));
}

/**
 * The strength of a siege train: how fast it can bring a wall down.
 *
 * Siege engines count fully, infantry counts a little (you can always dig), and
 * cavalry counts not at all. A realm without a siege train can still invest a city
 * — it just takes a season longer, which is the intended cost of skipping that arm.
 */
export function siegePower(a: Army): number {
  let power = 0;
  for (const slot of a.slots) {
    if (slot.count <= 0) continue;
    const stats = UNIT_BY_ID.get(slot.type);
    if (stats === undefined) continue;
    if (stats.siege) power += slot.count * 1.0;
    else if (!stats.mounted) power += slot.count * 0.12;
  }
  return power;
}

/** Begins a siege. The attacking army is pinned where it stands. */
export function startSiege(id: number, w: WorldState, army: Army, provinceId: number): Siege {
  const p = provinceOf(w, provinceId);
  const siege: Siege = {
    id,
    province: provinceId,
    army: army.id,
    defender: p === undefined ? -1 : p.realm,
    progress: 0,
    supply: 1,
    days: 0,
  };
  army.siege = siege.id;
  army.stance = "siege";
  army.destination = -1;
  return siege;
}

export interface SiegeStep {
  /** Walls breached; the province should change hands this day. */
  fell: boolean;
  /** Garrison surrendered from starvation. */
  starved: boolean;
  /** The besieger gave up. */
  abandoned: boolean;
}

/**
 * One day of a siege.
 *
 * `provinceAt` resolves the province so the caller does not have to keep the siege
 * and the province in sync by hand; a siege on a province that has already fallen to
 * someone else is abandoned, which is what stops two realms from both "holding" it.
 */
export function stepSiege(s: Siege, w: WorldState, army: Army): SiegeStep {
  const p = provinceOf(w, s.province);
  if (p === undefined) return { fell: false, starved: false, abandoned: true };

  // If the province has already changed hands, the siege is over.
  if (p.realm === army.owner) return { fell: false, starved: false, abandoned: true };

  // An army that has been destroyed or routed cannot maintain a siege.
  if (armyStrength(army) <= 0 || army.battle >= 0) {
    return { fell: false, starved: false, abandoned: true };
  }

  s.days += 1;

  const garrison = garrisonOf(p);
  // Walls come down faster when the besieger outnumbers the garrison and has
  // engines; slower against a fortress and a full garrison.
  const ratio = math.max(0.15, math.min(4, (siegePower(army) + armyStrength(army) * 0.05) / math.max(1, garrison)));
  const wallFactor = p.kind === "castle" ? SIEGE.castleWallMul : p.kind === "city" ? SIEGE.cityWallMul : 1;
  const progressPerDay = (SIEGE.progressBase * ratio) / wallFactor;
  s.progress = math.min(1, s.progress + progressPerDay);

  // The garrison eats; a big garrison or a small province runs out sooner.
  const supplyPerDay = SIEGE.supplyDrainBase * (garrison / math.max(1, armyStrength(army)) + 0.25);
  s.supply = math.max(0, s.supply - supplyPerDay);

  if (s.progress >= 1) return { fell: true, starved: false, abandoned: false };
  if (s.supply <= 0) return { fell: false, starved: true, abandoned: false };
  if (s.days > SIEGE.maxDays) return { fell: false, starved: false, abandoned: true };
  return { fell: false, starved: false, abandoned: false };
}

/**
 * Applies a successful siege: the province changes hands and the attacker's army
 * occupies it. `realm` may be -1 for a rebellion taking its own province back.
 *
 * The garrison that died is taken out of the population as well, because a city
 * that surrendered after a siege did not do so without cost, and a province whose
 * population never moves is a province where war has no consequence.
 */
export function resolveSiege(w: WorldState, s: Siege, army: Army, realm: number): void {
  const p = provinceOf(w, s.province);
  if (p === undefined) return;
  changeOwner(w, p, realm);
  // A stormed city is sacked; a starved one is merely taken. Both hurt, the sack
  // more, and this is the single biggest lever on how fast a campaign can move.
  const sacked = s.progress >= 1 && s.supply > 0;
  p.devastation = math.min(100, p.devastation + (sacked ? SIEGE.sackDevastation : SIEGE.takeDevastation));
  p.prosperity = math.max(0, p.prosperity * (sacked ? SIEGE.sackProsperityMul : SIEGE.takeProsperityMul));
  p.unrest = math.min(100, p.unrest + (sacked ? 22 : 10));
  p.kind = p.kind === "castle" ? "castle" : p.kind;

  army.province = p.id;
  army.x = p.x;
  army.z = p.z;
  army.siege = -1;
  army.stance = "camp";
  army.order = { kind: "defend", province: p.id, army: -1 };
}

/**
 * Moves a province from its current realm to `realm`, keeping both realms'
 * province lists consistent. Realm bookkeeping is the part that goes wrong silently:
 * a province whose `realm` field says one thing and whose realm's `provinces` list
 * says another makes a realm that can never be defeated.
 */
export function changeOwner(w: WorldState, p: ProvinceState, realm: number): void {
  const from = p.realm;
  if (from >= 0 && from < w.realms.size()) {
    // roblox-ts arrays have no `splice`; shift the tail down by hand. The list is
    // at most a few hundred entries and ownership changes are rare.
    const list = w.realms[from].provinces;
    const idx = list.indexOf(p.id);
    if (idx >= 0) {
      for (let i = idx; i < list.size() - 1; i++) list[i] = list[i + 1];
      list.pop();
    }
  }
  p.realm = realm;
  if (realm >= 0 && realm < w.realms.size()) {
    const to = w.realms[realm];
    if (to.provinces.indexOf(p.id) < 0) to.provinces.push(p.id);
    to.provinces.sort((a, b) => a < b);
  }
  // Losing a province is a blow to the loser's standing and a boost to the winner's.
  if (from >= 0 && from < w.realms.size()) w.realms[from].stability = math.max(0, w.realms[from].stability - 2);
  if (realm >= 0 && realm < w.realms.size()) w.realms[realm].prestige += 5;

  // A realm that holds nothing is out of the game.
  for (const r of w.realms) {
    if (!r.alive) continue;
    if (r.provinces.size() === 0) {
      r.alive = false;
      r.defeatedYear = 0;
    }
  }
  let alive = 0;
  for (const r of w.realms) if (r.alive) alive += 1;
  w.aliveRealms = alive;
}
