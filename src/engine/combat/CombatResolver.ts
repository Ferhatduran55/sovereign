/**
 * Combat resolution: combat width & lanes, flanking, shattered retreat with immunity,
 * Encirclement / Overrun (stackwipe) that makes infinite corner ping-pong impossible, and sieges.
 */
import type { Army, Battle, BattleSide, Siege } from '../../shared/types/entities';
import { clamp } from '../../shared/util/math';
import { sendCourier } from '../sim/CourierSystem';
import { regionIndex } from '../sim/SupplySystem';
import { atWar, emit, isFriendly, newId } from '../sim/WorldState';
import type { SimContext } from '../sim/WorldState';
import { provinceAt } from '../map/WorldGenerator';
import { armyTotal } from './ArmyTemplate';
import { CULTURE_BY_ID as CULTURE_PROFILE } from '../../data/cultures';
import { UNIT_BY_ID as UNIT_STATS } from '../../data/units';
import { findArmy, groupOf, removeArmy } from './ArmyManager';
import { aiCouncil } from './WarCouncil';
import { SIEGE_BALANCE as S } from '../content/balance/siege';

/** pre-battle organization (to judge "already shattered" when defeated) */
const startOrg = new Map<number, number>();
const IMMUNITY_TICKS = 40;
const ROUT_TICKS = 150;

export function tickCombat(ctx: SimContext): void {
  const w = ctx.world;
  engage(ctx);
  if (w.tick % 5 === 0) resolveBattles(ctx);
  if (w.tick % 10 === 0) {
    startSieges(ctx);
    tickSieges(ctx);
  }
}

function isBroken(a: Army): boolean {
  return a.stance === 'rout' || a.organization < 0.15;
}

function engage(ctx: SimContext): void {
  const w = ctx.world;
  const arr = w.armies;
  for (let i = 0; i < arr.length; i++) {
    const a = arr[i]!;
    if (a.attachedTo >= 0) continue;
    for (let j = i + 1; j < arr.length; j++) {
      const b = arr[j]!;
      if (b.attachedTo >= 0) continue;
      if (Math.abs(a.x - b.x) > 22 || Math.abs(a.z - b.z) > 22) continue;
      if (!atWar(w, a.owner, b.owner)) continue;
      if (a.immuneUntil > w.tick || b.immuneUntil > w.tick) continue;
      const range = a.stance === 'ambush' || b.stance === 'ambush' ? 20 : 14;
      if (Math.hypot(a.x - b.x, a.z - b.z) > range) continue;
      if (a.battle >= 0 && b.battle >= 0) continue;
      if (a.battle >= 0 || b.battle >= 0) {
        const inB = a.battle >= 0 ? a : b;
        const nc = a.battle >= 0 ? b : a;
        if (isBroken(nc)) overrun(ctx, nc, inB.owner, 'rout');
        else joinBattle(ctx, inB, nc);
        return;
      }
      const ab = isBroken(a);
      const bb = isBroken(b);
      if (ab || bb) {
        // routing / shattered armies caught after their immunity expired are overrun on contact
        if (ab && !bb) overrun(ctx, a, b.owner, a.stance === 'rout' ? 'rout' : 'shattered');
        else if (bb && !ab) overrun(ctx, b, a.owner, b.stance === 'rout' ? 'rout' : 'shattered');
        else if (armyTotal(a) < armyTotal(b)) overrun(ctx, a, b.owner, 'shattered');
        else overrun(ctx, b, a.owner, 'shattered');
        return;
      }
      const aAggr = a.path.length > 0 && b.path.length === 0;
      const bAggr = b.path.length > 0 && a.path.length === 0;
      if (bAggr && !aAggr) startBattle(ctx, b, a);
      else startBattle(ctx, a, b);
      return;
    }
  }
}

function makeSide(armies: Army[]): BattleSide {
  let total = 0;
  let org = 0;
  for (const a of armies) {
    const n = armyTotal(a);
    total += n;
    org += a.organization * (0.7 + 0.3 * a.morale) * n;
  }
  const o = total > 0 ? clamp(org / total, 0.1, 1) : 0.1;
  return { armyIds: armies.map((a) => a.id), strength: total, startStrength: total, sectors: [o, o, o], casualties: 0 };
}

function startBattle(ctx: SimContext, atk: Army, def: Army): void {
  const w = ctx.world;
  const atkG = groupOf(ctx, atk).filter((x) => x.battle < 0);
  const defG = groupOf(ctx, def).filter((x) => x.battle < 0);
  const x = (atk.x + def.x) / 2;
  const z = (atk.z + def.z) / 2;
  const pid = Math.max(0, provinceAt(ctx.geo, x, z, Math.max(0, def.lastProvince)));
  const g = ctx.geo.provinces[pid]!;
  const prov = w.provinces[pid]!;
  let terrain = g.biome === 'mountain' ? 0.25 : g.biome === 'hills' ? 0.15 : g.biome === 'forest' ? 0.1 : g.riverAdj ? 0.05 : 0;
  if (Math.hypot(def.x - g.x, def.z - g.z) < 24 && prov.buildings.walls > 0 && isFriendly(w, def.owner, prov.owner)) terrain += 0.05 * prov.buildings.walls;
  const rw = w.weather[regionIndex(x, z)];
  const weatherMod = rw ? (rw.kind === 'rain' || rw.kind === 'storm' ? 0.2 : rw.kind === 'snow' ? 0.1 : 0) : 0;
  const b: Battle = { id: newId(w), x, z, province: pid, attacker: makeSide(atkG), defender: makeSide(defG), round: 0, momentum: 0, startTick: w.tick, terrainMod: terrain, weatherMod, siegeProvince: prov.siegeId >= 0 ? pid : -1 };
  w.battles.push(b);
  for (const a of [...atkG, ...defG]) {
    a.battle = b.id;
    a.stance = 'battle';
    a.path = [];
    a.siege = -1;
    startOrg.set(a.id, a.organization);
  }
  const ra = w.realms[atk.owner];
  const rd = w.realms[def.owner];
  emit(ctx, 'battle', atk.owner, { a: ra ? ra.name : '', d: rd ? rd.name : '', province: g.name, phase: 'start' }, 'warn', { other: def.owner, province: pid });
  for (const a of [atk, def]) if (a.owner >= 0 && !w.realms[a.owner]!.isPlayer) aiCouncil(ctx, a.owner, a.id, 'battle', a === atk ? def.id : atk.id);
}

function joinBattle(ctx: SimContext, inB: Army, nc: Army): void {
  const w = ctx.world;
  const b = w.battles.find((x) => x.id === inB.battle);
  if (!b) {
    inB.battle = -1;
    return;
  }
  const inAtk = b.attacker.armyIds.includes(inB.id);
  const side = inAtk ? b.defender : b.attacker;
  for (const a of groupOf(ctx, nc)) {
    if (a.battle >= 0 || b.attacker.armyIds.includes(a.id) || b.defender.armyIds.includes(a.id)) continue;
    side.armyIds.push(a.id);
    side.strength += armyTotal(a);
    side.startStrength += armyTotal(a);
    a.battle = b.id;
    a.stance = 'battle';
    a.path = [];
    a.siege = -1;
    startOrg.set(a.id, a.organization);
  }
}

interface Lanes {
  atk: number[];
  def: number[];
  total: number[];
  rear: number;
  dmgMul: number;
  armies: Army[];
}

function compile(ctx: SimContext, side: BattleSide, b: Battle, isDef: boolean): Lanes {
  const w = ctx.world;
  const L: Lanes = { atk: [0, 0, 0], def: [0, 0, 0], total: [0, 0, 0], rear: 0, dmgMul: 1, armies: [] };
  for (const id of side.armyIds) {
    const a = findArmy(ctx, id);
    if (!a) continue;
    L.armies.push(a);
    const culture = a.owner >= 0 ? w.realms[a.owner]!.culture : 'feudal';
    const prof = CULTURE_PROFILE[culture];
    const mods = (1 + a.commander.skill * 0.012) * (0.7 + 0.3 * a.morale * (a.owner >= 0 ? w.sandbox.moraleMul : 1)) * (a.supplies < 0.2 ? 0.8 : 1);
    const dm = a.doctrineUntil > w.tick ? a.doctrine : '';
    const g = ctx.geo.provinces[b.province]!;
    if (dm === 'feignedRetreat' && b.round <= 8) L.dmgMul *= 1.0 + 0.35 / 8 * 8 * (b.round <= 6 ? 1 : 0.5);
    if (dm === 'ambush' && b.round <= 2) L.dmgMul *= 1.5;
    for (const s of a.slots) {
      if (s.count <= 0) continue;
      const st = UNIT_STATS[s.type];
      let atk = st.attack * (prof.atk[s.type] ?? 1) * (1 + s.xp * 0.4);
      let def = st.defense * (prof.def[s.type] ?? 1) * (1 + s.xp * 0.3);
      if (b.weatherMod > 0 && (st.ranged || st.mounted)) atk *= 1 - b.weatherMod;
      if ((g.biome === 'mountain' || g.biome === 'forest') && st.mounted) atk *= 0.78;
      if (dm === 'shieldWall') {
        def *= 1.3;
        atk *= 0.85;
      }
      if (dm === 'flankCharge' && st.mounted) atk *= 1.3;
      if (isDef) def *= 1 + b.terrainMod;
      const n = s.count;
      switch (s.line) {
        case 'left': L.atk[0]! += n * atk * mods; L.def[0]! += n * def * mods; L.total[0]! += n; break;
        case 'right': L.atk[2]! += n * atk * mods; L.def[2]! += n * def * mods; L.total[2]! += n; break;
        case 'center': L.atk[1]! += n * atk * mods; L.def[1]! += n * def * mods; L.total[1]! += n; break;
        case 'vanguard': {
          const f = b.round <= 3 ? 0.6 : 0.15;
          L.atk[1]! += n * atk * mods * f; L.def[1]! += n * def * mods * f; L.total[1]! += n;
          break;
        }
        default:
          if (st.ranged && !st.siege) L.rear += n * atk * mods * 0.3;
          else if (st.siege) L.rear += b.siegeProvince >= 0 ? n * atk * 1.5 : n * atk * 0.1;
          else {
            L.atk[1]! += n * atk * mods * 0.3; L.def[1]! += n * def * mods * 0.3; L.total[1]! += n;
          }
      }
    }
  }
  for (let l = 0; l < 3; l++) L.atk[l]! += L.rear / 3;
  return L;
}

function applyCasualties(armies: Army[], lane: number, frac: number): number {
  let lost = 0;
  const lines = lane === 0 ? ['left'] : lane === 2 ? ['right'] : ['center', 'vanguard'];
  for (const a of armies) {
    for (const s of a.slots) {
      const f = lines.includes(s.line) ? frac : s.line === 'rear' ? frac * 0.3 / 3 : 0;
      if (f <= 0) continue;
      const k = Math.min(s.count, Math.ceil(s.count * f));
      s.count -= k;
      lost += k;
    }
  }
  return lost;
}

function resolveBattles(ctx: SimContext): void {
  const w = ctx.world;
  for (const b of [...w.battles]) {
    b.round++;
    const A = compile(ctx, b.attacker, b, false);
    const D = compile(ctx, b.defender, b, true);
    const sides: [BattleSide, Lanes, Lanes][] = [
      [b.defender, A, D],
      [b.attacker, D, A],
    ];
    const orgAfter = [b.attacker.sectors.slice(), b.defender.sectors.slice()];
    for (const [target, att, def] of sides) {
      const idx = target === b.attacker ? 0 : 1;
      const brokenFlanks = (target.sectors[0]! <= 0.2 ? 1 : 0) + (target.sectors[2]! <= 0.2 ? 1 : 0);
      for (let l = 0; l < 3; l++) {
        if (def.total[l]! <= 0) {
          orgAfter[idx]![l] = l === 1 ? orgAfter[idx]![l]! : 0.0;
          continue;
        }
        const flank = l === 1 ? 1 + 0.25 * brokenFlanks : 1;
        const ratio = clamp((att.atk[l]! * flank) / Math.max(1, def.def[l]!), 0.2, 3.5);
        const rnd = 0.85 + ctx.rng.next() * 0.3;
        const pw = Math.pow(ratio, 0.85) * rnd * att.dmgMul;
        const lost = applyCasualties(def.armies, l, 0.011 * pw);
        target.casualties += lost;
        orgAfter[idx]![l] = clamp(orgAfter[idx]![l]! - 0.04 * pw * flank, 0, 1);
      }
    }
    b.attacker.sectors = orgAfter[0]!;
    b.defender.sectors = orgAfter[1]!;
    for (const side of [b.attacker, b.defender]) {
      let t = 0;
      for (const id of side.armyIds) {
        const a = findArmy(ctx, id);
        if (a) t += armyTotal(a);
      }
      side.strength = t;
      // mirror org onto the largest lane if the center lane is empty
      const sectorsTotal = side === b.attacker ? A.total : D.total;
      if (sectorsTotal[1]! < Math.max(1, t * 0.05)) side.sectors[1] = Math.max(side.sectors[0]!, side.sectors[2]!);
    }
    const avg = (s: BattleSide): number => (s.sectors[0]! + s.sectors[1]! + s.sectors[2]!) / 3;
    b.momentum = clamp(avg(b.attacker) - avg(b.defender), -1, 1);
    for (const [side, avgOrg, other] of [[b.attacker, avg(b.attacker), avg(b.defender)], [b.defender, avg(b.defender), avg(b.attacker)]] as [BattleSide, number, number][]) {
      for (const id of side.armyIds) {
        const a = findArmy(ctx, id);
        if (!a) continue;
        a.organization = clamp(avgOrg, 0.02, 1);
        a.morale = clamp(a.morale + (avgOrg < other ? -0.005 : 0.002), 0.05, 1);
      }
    }
    const aBreak = b.attacker.sectors[1]! <= 0.12 || b.attacker.strength < b.attacker.startStrength * 0.15;
    const dBreak = b.defender.sectors[1]! <= 0.12 || b.defender.strength < b.defender.startStrength * 0.15;
    if (aBreak || dBreak || b.round >= 60) {
      let attackerWins: boolean;
      if (aBreak && dBreak) attackerWins = avg(b.attacker) >= avg(b.defender);
      else if (aBreak) attackerWins = false;
      else if (dBreak) attackerWins = true;
      else attackerWins = b.momentum >= 0;
      endBattle(ctx, b, attackerWins);
    }
  }
}

function warOf(ctx: SimContext, a: number, b: number) {
  return ctx.world.diplomacy.wars.find((x) => (x.attackers.includes(a) && x.defenders.includes(b)) || (x.attackers.includes(b) && x.defenders.includes(a)));
}

function endBattle(ctx: SimContext, b: Battle, attackerWins: boolean): void {
  const w = ctx.world;
  const win = attackerWins ? b.attacker : b.defender;
  const lose = attackerWins ? b.defender : b.attacker;
  const winArmies = win.armyIds.map((i) => findArmy(ctx, i)).filter((a): a is Army => !!a);
  const loseArmies = lose.armyIds.map((i) => findArmy(ctx, i)).filter((a): a is Army => !!a);
  const outnumber = win.strength / Math.max(1, lose.strength);
  w.battles = w.battles.filter((x) => x.id !== b.id);
  const winOwner = winArmies[0]?.owner ?? -1;
  const loseOwner = loseArmies[0]?.owner ?? -1;
  const war = warOf(ctx, winOwner, loseOwner);
  if (war) war.battleScore = clamp(war.battleScore + (war.attackers.includes(winOwner) ? 3 : -3), -60, 60);
  if (winOwner >= 0) {
    w.battlesWon[winOwner] = (w.battlesWon[winOwner] ?? 0) + 1;
    w.realms[winOwner]!.prestige += 1;
  }
  for (const a of winArmies) {
    a.battle = -1;
    a.stance = a.order.kind === 'none' ? 'idle' : 'march';
    a.morale = clamp(a.morale + 0.1, 0, 1);
    for (const s of a.slots) s.xp = Math.min(1, s.xp + 0.05);
    startOrg.delete(a.id);
  }
  const g = ctx.geo.provinces[b.province]!;
  emit(ctx, 'battle', winOwner, { a: w.realms[winOwner]?.name ?? '', d: w.realms[loseOwner]?.name ?? '', province: g.name, phase: 'won', loss: lose.casualties + win.casualties }, winOwner === w.playerRealm ? 'good' : loseOwner === w.playerRealm ? 'bad' : 'info', { other: loseOwner, province: b.province });
  for (const a of loseArmies) resolveDefeat(ctx, a, winArmies, outnumber, startOrg.get(a.id) ?? 1);
  dispatchReport(ctx, winOwner, b.province);
  dispatchReport(ctx, loseOwner, b.province);
}

function dispatchReport(ctx: SimContext, realmId: number, provId: number): void {
  const r = ctx.world.realms[realmId];
  if (!r || !r.isPlayer || r.capital === provId) return;
  if (ctx.world.couriers.filter((c) => c.owner === realmId && c.payload === 'report').length >= 3) return;
  sendCourier(ctx, realmId, { kind: 'report', from: provId, to: r.capital, gold: 0, manpower: 0, armyId: -1, mode: 'safest', invest: '' });
}

/** Valid multi-hop escape: nearest safe friendly fortress reachable without crossing enemy forces. */
function findRetreat(ctx: SimContext, a: Army, enemies: Army[]): { province: number; path: { x: number; z: number }[] } | null {
  const w = ctx.world;
  if (a.isRebel || a.owner < 0) return null;
  const cands = w.provinces
    .filter((p) => p.owner >= 0 && isFriendly(w, a.owner, p.owner) && p.controller === p.owner && p.siegeId < 0 && ctx.geo.provinces[p.id]!.settlement !== 'none' && ctx.geo.provinces[p.id]!.settlement !== 'village')
    .sort((p, q) => {
      const gp = ctx.geo.provinces[p.id]!;
      const gq = ctx.geo.provinces[q.id]!;
      return Math.hypot(gp.x - a.x, gp.z - a.z) - Math.hypot(gq.x - a.x, gq.z - a.z);
    })
    .slice(0, 6);
  for (const p of cands) {
    const g = ctx.geo.provinces[p.id]!;
    if (Math.hypot(g.x - a.x, g.z - a.z) < 18) continue;
    const path = ctx.pf.findPath({ x: a.x, z: a.z }, { x: g.x, z: g.z }, { mode: 'fastest' });
    if (!path) continue;
    let ok = true;
    let travelled = 0;
    let px = a.x;
    let pz = a.z;
    for (const q of path) {
      travelled += Math.hypot(q.x - px, q.z - pz);
      px = q.x;
      pz = q.z;
      if (travelled < 26) continue;
      for (const e of enemies) if (Math.hypot(e.x - q.x, e.z - q.z) < 24) ok = false;
      if (!ok) break;
    }
    if (ok) return { province: p.id, path };
  }
  return null;
}

function resolveDefeat(ctx: SimContext, a: Army, winners: Army[], outnumber: number, preOrg: number): void {
  const w = ctx.world;
  const captor = winners[0]?.owner ?? -1;
  a.battle = -1;
  startOrg.delete(a.id);
  const retreat = findRetreat(ctx, a, winners);
  const cornered = !retreat;
  const wasShattered = preOrg < 0.15;
  if (cornered || wasShattered || outnumber >= 3) {
    overrun(ctx, a, captor, cornered ? 'cornered' : wasShattered ? 'shattered' : 'outnumbered');
    return;
  }
  for (const s of a.slots) s.count = Math.max(1, Math.floor(s.count * 0.88));
  a.baggage = Math.max(0, a.baggage - 0.5);
  a.organization = clamp(a.organization, 0.05, 0.3);
  a.stance = 'rout';
  a.path = retreat!.path;
  a.retreatTarget = retreat!.province;
  a.immuneUntil = w.tick + IMMUNITY_TICKS;
  a.routUntil = w.tick + ROUT_TICKS;
  a.siege = -1;
  a.attachedTo = -1;
  const g = ctx.geo.provinces[Math.max(0, a.lastProvince)]!;
  emit(ctx, 'rout', a.owner, { army: a.commander.name, province: g.name }, 'bad', { other: captor });
}

/** Encirclement / stackwipe: army eliminated, troops surrender or disperse, equipment looted, commander captured or flees. */
export function overrun(ctx: SimContext, victim: Army, captor: number, reason: string): void {
  const w = ctx.world;
  const total = armyTotal(victim);
  if (captor >= 0 && w.realms[captor]) {
    w.realms[captor]!.gold += total * 0.4;
    w.realms[captor]!.prestige += 1;
  }
  const captured = ctx.rng.chance(0.5);
  const r = victim.owner >= 0 ? w.realms[victim.owner] : undefined;
  if (victim.isHero && r) {
    r.heroArmyId = -1;
    if (captured) {
      r.stability = Math.max(0, r.stability - 12);
      r.prestige = Math.max(0, r.prestige - 8);
    }
  }
  for (const b of w.battles) {
    b.attacker.armyIds = b.attacker.armyIds.filter((i) => i !== victim.id);
    b.defender.armyIds = b.defender.armyIds.filter((i) => i !== victim.id);
  }
  const g = ctx.geo.provinces[Math.max(0, victim.lastProvince)]!;
  emit(ctx, 'overrun', victim.owner, { army: victim.commander.name || '—', reason, captured: captured ? 1 : 0, men: total, province: g.name }, 'bad', { other: captor });
  startOrg.delete(victim.id);
  removeArmy(ctx, victim.id);
}

/* ------------------------------------------------------------------ sieges */
function fortLevel(ctx: SimContext, provId: number): number {
  const st = ctx.geo.provinces[provId]!.settlement;
  const p = ctx.world.provinces[provId]!;
  return (st === 'city' ? 3 : st === 'castle' ? 4 : st === 'village' ? 1 : 0.5) + p.buildings.walls * 0.8;
}

function startSieges(ctx: SimContext): void {
  const w = ctx.world;
  for (const a of w.armies) {
    if (a.siege >= 0 || a.battle >= 0 || a.stance === 'rout' || a.attachedTo >= 0 || armyTotal(a) <= 0) continue;
    const p = w.provinces[a.lastProvince];
    const g = ctx.geo.provinces[a.lastProvince];
    // an army explicitly ordered to besiege this province may start from further out (it is
    // standing in front of the walls); everything else needs to be on the tile
    const ordered = a.order.kind === 'besiege' && a.order.province === p?.id;
    if (!p || !g || Math.hypot(a.x - g.x, a.z - g.z) > (ordered ? S.orderedSiegeRadius : S.siegeProximity)) continue;
    let hostile = false;
    if (a.isRebel) hostile = p.id === a.rebelProvince && p.controller === p.owner;
    else if (p.controller >= 0) hostile = p.controller !== a.owner && atWar(w, a.owner, p.controller);
    // an independent free city (owner -1) can be stormed by anyone; owned land needs a war
    else hostile = p.owner < 0 ? p.controller < 0 : isFriendly(w, a.owner, p.owner);
    if (!hostile) continue;
    if (g.settlement === 'none') {
      p.controller = a.isRebel ? -1 : (p.controller < 0 ? p.owner : a.owner);
      continue;
    }
    if (w.armies.some((e) => e.id !== a.id && atWar(w, a.owner, e.owner) && Math.hypot(e.x - g.x, e.z - g.z) < S.enemyLiftRadius && e.attachedTo < 0)) continue;
    let s: Siege | undefined = w.sieges.find((x) => x.province === p.id);
    if (!s) {
      s = { id: newId(w), province: p.id, attacker: a.owner, armyIds: [], progress: 0, wallHP: 100, startTick: w.tick, mode: 'starve', breached: false, graceUntil: -1 };
      w.sieges.push(s);
      emit(ctx, 'siegeStart', a.owner, { province: g.name }, a.owner === w.playerRealm ? 'info' : p.owner === w.playerRealm ? 'bad' : 'info', { other: p.owner, province: p.id });
    } else if (!isFriendly(w, s.attacker, a.owner) && s.attacker !== a.owner) continue;
    a.siege = s.id;
    // sync the roster every tick — armies join/leave, so a stale armyIds made the siege look
    // abandoned (attackers "gone") and cancelled it at 92-100% progress
    s.armyIds = w.armies.filter((x) => x.siege === s.id).map((x) => x.id);
    if (!s.armyIds.includes(a.id)) s.armyIds.push(a.id);
    a.stance = 'siege';
    a.path = [];
    p.siegeId = s.id;
  }
}

function tickSieges(ctx: SimContext): void {
  const w = ctx.world;
  for (const s of [...w.sieges]) {
    const p = w.provinces[s.province]!;
    const g = ctx.geo.provinces[s.province]!;
    const besiegers = w.armies.filter((a) => a.siege === s.id && a.battle < 0);
    const attackerGone = besiegers.length === 0;
    const rebelSiege = s.attacker < 0 || (besiegers.length > 0 && besiegers.every((a) => a.isRebel));
    // an independent free city (owner -1) is always a valid target; owned land needs a war
    const valid = rebelSiege
      ? p.controller === p.owner
      : p.owner < 0 && p.controller < 0
        ? true
        : p.controller >= 0
          ? atWar(w, s.attacker, p.controller)
          : isFriendly(w, s.attacker, p.owner);
    if (attackerGone && valid && s.progress > 0) {
      // hold the siege open for a grace window so a besieger stepping away (or dying) does not
      // wipe months of progress; another army of the same attacker can take over
      if (s.graceUntil < 0) s.graceUntil = w.tick + S.graceTicks;
      if (w.tick < s.graceUntil) {
        const heir = w.armies.find(
          (x) =>
            x.siege < 0 &&
            x.battle < 0 &&
            x.owner === s.attacker &&
            x.stance !== 'rout' &&
            Math.hypot(x.x - g.x, x.z - g.z) < S.orderedSiegeRadius,
        );
        if (heir) {
          heir.siege = s.id;
          heir.stance = 'siege';
          heir.path = [];
          s.graceUntil = -1;
        }
        continue;
      }
    }
    if (attackerGone || !valid) {
      if (process.env.SIEGE_DEBUG) {
        console.log(`  [siege ${s.id}] removed t${w.tick} prov=${s.province} attacker=${s.attacker} prog=${s.progress.toFixed(0)} gone=${attackerGone} valid=${valid} controller=${p.controller} owner=${p.owner} armies=${s.armyIds.map((id) => { const x = w.armies.find((z) => z.id === id); return x ? `#${id}(b${x.battle},${x.stance},${x.order.kind},siege${x.siege})` : `#${id}(deleted)`; }).join(',')}`);
      }
      for (const a of w.armies) if (a.siege === s.id) {
        a.siege = -1;
        if (a.stance === 'siege') a.stance = 'idle';
      }
      p.siegeId = -1;
      w.sieges = w.sieges.filter((x) => x.id !== s.id);
      continue;
    }
    let power = 0;
    let siegeBonus = 0;
    for (const a of besiegers) {
      for (const grp of groupOf(ctx, a)) {
        power += armyTotal(grp);
        for (const sl of grp.slots) if (sl.type === 'siege') siegeBonus += sl.count * 5;
      }
    }
    power += siegeBonus;
    const fort = fortLevel(ctx, s.province);
    const garrison = p.garrison + p.population * 0.01;
    const baseDays = S.baseDays + fort * S.fortDays + garrison / S.defenderDaysDivisor;
    let rate = (100 / baseDays) * clamp(power / (garrison + S.defenderFloor), S.powerFloor, S.powerCap);
    if (s.mode === 'assault') {
      rate *= S.assaultRateMul;
      for (const a of besiegers) for (const sl of a.slots) sl.count = Math.max(0, Math.floor(sl.count * (1 - S.assaultAttrition)));
      p.garrison = Math.max(0, Math.floor(p.garrison * (1 - S.assaultGarrisonAttrition)));
    } else if (besiegers.some((a) => a.doctrine === 'starveOut')) rate *= S.starveDoctrineMul;
    s.graceUntil = -1;
    s.progress = Math.min(100, s.progress + rate);
    p.garrison = Math.max(0, p.garrison - 1);
    p.devastation = Math.min(60, p.devastation + 0.3);
    if (s.progress >= 100) {
      const attackerRealm = s.attacker;
      const gold = p.prosperity * 0.6;
      if (rebelSiege) {
        p.controller = -1;
        p.rebelTimer = 0;
      } else if (p.owner < 0) {
        // taking a free city annexes it — ownership follows the flag on the walls
        p.owner = attackerRealm;
        p.controller = attackerRealm;
      } else p.controller = p.controller < 0 ? p.owner : attackerRealm;
      if (attackerRealm >= 0 && w.realms[attackerRealm] && !rebelSiege) w.realms[attackerRealm]!.gold += gold;
      p.garrison = Math.floor((g.settlement === 'city' ? 300 : g.settlement === 'castle' ? 400 : 80) * S.captureGarrisonFraction);
      p.prosperity *= 0.75;
      p.devastation = Math.min(60, p.devastation + 15);
      p.unrest = Math.min(100, p.unrest + 10);
      p.siegeId = -1;
      for (const a of w.armies) if (a.siege === s.id) {
        a.siege = -1;
        a.stance = a.order.kind === 'besiege' ? 'idle' : a.stance === 'siege' ? 'idle' : a.stance;
        if (a.order.kind === 'besiege') a.order = { ...a.order, kind: 'none' };
      }
      w.sieges = w.sieges.filter((x) => x.id !== s.id);
      const war = warOf(ctx, attackerRealm, p.owner);
      if (war && !rebelSiege) war.battleScore = clamp(war.battleScore + (war.attackers.includes(attackerRealm) ? 2 : -2), -60, 60);
      emit(ctx, 'siegeEnd', attackerRealm, { province: g.name, rebels: rebelSiege ? 1 : 0, gold: Math.round(gold) }, attackerRealm === w.playerRealm ? 'good' : p.owner === w.playerRealm ? 'bad' : 'info', { other: p.owner, province: p.id });
      dispatchReport(ctx, attackerRealm, p.id);
    }
  }
  // garrisons recover, rebel-held provinces eventually return
  for (const p of w.provinces) {
    const g = ctx.geo.provinces[p.id]!;
    const base = (g.settlement === 'city' ? 300 : g.settlement === 'castle' ? 400 : g.settlement === 'village' ? 80 : 0) + p.buildings.walls * 40;
    if (p.siegeId < 0 && p.garrison < base) p.garrison = Math.min(base, p.garrison + 2);
    if (p.controller === -1) {
      p.rebelTimer++;
      if (p.rebelTimer >= 120) {
        p.controller = p.owner;
        p.unrest = 40;
        p.rebelTimer = 0;
        for (const a of [...w.armies]) if (a.isRebel && a.rebelProvince === p.id) removeArmy(ctx, a.id);
      }
    }
  }
}
