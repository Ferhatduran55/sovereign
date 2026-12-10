/** Wars, peace terms, alliances, coalitions, trade pacts, vassalization and diplomatic offers. */
import type { DiplomacyAction, PeaceTerms, Treaty, TreatyKind, War } from '../../shared/types/diplomacy';
import { clamp } from '../../shared/util/math';
import { addRel, atWar, emit, getRel, hasTreaty, overlordOf, realmStrength } from './WorldState';
import type { SimContext } from './WorldState';
import { spawnTradeCaravan } from './CourierSystem';
import { AI_BALANCE as AI } from '../content/balance/ai';
import { DAYS_PER_YEAR, TICKS_PER_DAY } from '../../shared/types/world';

function isHumanRealm(ctx: SimContext, realmId: number): boolean {
  const world = ctx.world;
  return realmId === world.playerRealm || world.realms[realmId]?.isPlayer === true;
}

function startAllianceCooldown(ctx: SimContext, realmIds: readonly number[]): void {
  const world = ctx.world;
  const match = world.multiplayer;
  if (!match?.matchStarted) return;
  const until = world.tick + Math.round(match.allianceCooldownYears * DAYS_PER_YEAR * TICKS_PER_DAY);
  for (const realmId of realmIds) {
    if (isHumanRealm(ctx, realmId) && realmId >= 0 && realmId < match.allianceCooldownUntil.length) {
      match.allianceCooldownUntil[realmId] = Math.max(match.allianceCooldownUntil[realmId] ?? 0, until);
    }
  }
}

function allianceCooldownActive(ctx: SimContext, realmId: number): boolean {
  const match = ctx.world.multiplayer;
  return isHumanRealm(ctx, realmId) && !!match?.matchStarted && (match.allianceCooldownUntil[realmId] ?? 0) > ctx.world.tick;
}

// Phase 3.8: 1080 days (3 years) of forced peace made the world stall; 240 days lets a won war
// be followed up while still giving the loser time to recover.
const TRUCE_DAYS = AI.truceDays;

export function findWar(ctx: SimContext, a: number, b: number): War | undefined {
  return ctx.world.diplomacy.wars.find((w) => (w.attackers.includes(a) && w.defenders.includes(b)) || (w.attackers.includes(b) && w.defenders.includes(a)));
}

function addTreaty(ctx: SimContext, kind: TreatyKind, a: number, b: number, days: number): void {
  const d = ctx.world.diplomacy;
  d.treaties.push({ id: d.nextId++, kind, a, b, since: ctx.world.tick, until: days < 0 ? -1 : ctx.world.tick + days * 10 });
}

function removeTreaties(ctx: SimContext, a: number, b: number, kinds: TreatyKind[]): void {
  const d = ctx.world.diplomacy;
  d.treaties = d.treaties.filter((t) => !(kinds.includes(t.kind) && ((t.a === a && t.b === b) || (t.a === b && t.b === a))));
}

export function declareWar(ctx: SimContext, a: number, d: number): boolean {
  const w = ctx.world;
  const A = w.realms[a];
  const D = w.realms[d];
  if (!A || !D || !A.alive || !D.alive || a === d || atWar(w, a, d)) return false;
  if (hasTreaty(w, 'truce', a, d) || hasTreaty(w, 'vassal', a, d)) return false;
  const brokeAlliance = hasTreaty(w, 'alliance', a, d);
  const brokePact = hasTreaty(w, 'nap', a, d) || brokeAlliance;
  if (brokeAlliance) startAllianceCooldown(ctx, [a, d]);
  removeTreaties(ctx, a, d, ['nap', 'alliance', 'trade']);
  const war: War = { id: w.diplomacy.nextId++, attackers: [a], defenders: [d], started: w.tick, warscore: 0, battleScore: 0, leaderA: a, leaderD: d };
  const inCoalition = w.diplomacy.coalitions.some((c) => c.target === d && c.members.includes(a));
  for (const x of w.realms) {
    if (!x.alive || x.id === a || x.id === d) continue;
    const vA = overlordOf(w, x.id) === a;
    const vD = overlordOf(w, x.id) === d;
    if (vD || (hasTreaty(w, 'alliance', x.id, d) && ctx.rng.chance(0.85) && !atWar(w, x.id, d))) {
      war.defenders.push(x.id);
      if (isHumanRealm(ctx, x.id)) emit(ctx, 'war', x.id, { a: A.name, d: D.name, called: 1 }, 'warn', { other: a });
    } else if (vA || (hasTreaty(w, 'alliance', x.id, a) && ctx.rng.chance(0.7) && !atWar(w, x.id, a))) war.attackers.push(x.id);
  }
  w.diplomacy.wars.push(war);
  w.diplomacy.infamy[a] = (w.diplomacy.infamy[a] ?? 0) + (inCoalition ? 0 : 14) + (brokePact ? 8 : 0);
  addRel(w, a, d, -40);
  A.prestige = Math.max(0, A.prestige - (brokePact ? 8 : 0));
  emit(ctx, 'war', a, { a: A.name, d: D.name }, isHumanRealm(ctx, a) ? 'info' : isHumanRealm(ctx, d) ? 'bad' : 'info', { other: d });
  return true;
}

function valueOf(ctx: SimContext, provId: number): number {
  const st = ctx.geo.provinces[provId]!.settlement;
  return 4 + (st === 'city' ? 12 : st === 'castle' ? 6 : 0);
}

export function peaceCost(ctx: SimContext, terms: PeaceTerms): number {
  let c = terms.tribute / 25 + (terms.vassalize ? 55 : 0);
  for (const p of terms.provinces) c += valueOf(ctx, p) + 8;
  return c;
}

export function endWar(ctx: SimContext, war: War, terms: PeaceTerms | null, winner: number, loser: number): void {
  const w = ctx.world;
  if (terms) {
    for (const pid of terms.provinces) {
      const p = w.provinces[pid];
      if (!p || p.owner !== loser) continue;
      p.owner = winner;
      p.controller = winner;
      p.siegeId = -1;
      p.unrest = Math.min(100, p.unrest + 12);
      p.loyalty = Math.max(0, p.loyalty - 15);
      p.governor = -1;
    }
    const L = w.realms[loser]!;
    const W = w.realms[winner]!;
    const pay = clamp(terms.tribute, -Math.max(0, W.gold), Math.max(0, L.gold));
    L.gold -= pay;
    W.gold += pay;
    if (terms.vassalize) {
      addTreaty(ctx, 'vassal', winner, loser, -1);
      L.vassalOf = winner;
    }
    W.prestige += 4 + terms.provinces.length * 2;
  }
  w.diplomacy.wars = w.diplomacy.wars.filter((x) => x.id !== war.id);
  // start the post-war recovery clock for everyone who was fighting (see ECONOMY_BALANCE.peaceRecoveryDays)
  for (const id of [...war.attackers, ...war.defenders]) {
    const realm = w.realms[id];
    if (realm) realm.lastWarTick = w.tick;
  }
  for (const a of war.attackers) for (const d of war.defenders) {
    addTreaty(ctx, 'truce', a, d, TRUCE_DAYS);
    addRel(w, a, d, 10);
  }
  for (const p of w.provinces) if (p.controller !== p.owner && p.controller >= 0 && !atWar(w, p.controller, p.owner)) {
    p.controller = p.owner;
    p.siegeId = -1;
  }
  for (const r of w.realms) r.warExhaustion = Math.max(0, r.warExhaustion - 20);
  emit(ctx, 'peace', winner, { a: w.realms[winner]?.name ?? '', d: w.realms[loser]?.name ?? '', prov: terms ? terms.provinces.length : 0 }, 'good', { other: loser });
}

function warPerspective(war: War, who: number): number {
  return war.attackers.includes(who) ? war.warscore : -war.warscore;
}

export function aiAcceptsPeace(ctx: SimContext, ai: number, proposer: number, war: War, terms: PeaceTerms): boolean {
  const ws = warPerspective(war, proposer);
  const demand = peaceCost(ctx, terms);
  const exh = ctx.world.realms[ai]!.warExhaustion;
  return ws + exh * 0.5 + (demand === 0 ? 4 : 0) >= demand && (ws > -30 || demand < 0);
}

export function proposePeace(ctx: SimContext, from: number, to: number, terms: PeaceTerms): boolean {
  const w = ctx.world;
  const war = findWar(ctx, from, to);
  if (!war) return false;
  if (isHumanRealm(ctx, to)) {
    if (!w.diplomacy.offers.some((o) => o.from === from && o.to === to && o.action === 'proposePeace')) w.diplomacy.offers.push({ id: w.diplomacy.nextId++, from, to, action: 'proposePeace', terms, expires: w.tick + 600 });
    emit(ctx, 'offer', to, { from: w.realms[from]!.name, action: 'proposePeace' }, 'warn', { other: from });
    return true;
  }
  if (aiAcceptsPeace(ctx, to, from, war, terms)) {
    const winner = warPerspective(war, from) >= 0 ? from : to;
    endWar(ctx, war, winner === from ? terms : { provinces: [], tribute: -terms.tribute, vassalize: false }, winner, winner === from ? to : from);
    return true;
  }
  addRel(w, from, to, -1);
  emit(ctx, 'treaty', from, { action: 'proposePeace', result: 'rejected', target: w.realms[to]!.name }, 'warn', { other: to });
  return false;
}

function treatyAcceptable(ctx: SimContext, kind: TreatyKind, from: number, to: number): boolean {
  const w = ctx.world;
  const rel = getRel(w, from, to);
  if (atWar(w, from, to)) return false;
  if (kind === 'alliance') {
    const common = w.diplomacy.wars.some((wr) => (wr.attackers.includes(from) && wr.attackers.includes(to)) || (wr.defenders.includes(from) && wr.defenders.includes(to)));
    return rel > 25 && (common || rel > 45);
  }
  if (kind === 'nap') return rel > -15;
  if (kind === 'trade') return rel > -5;
  return false;
}

export function proposeTreaty(ctx: SimContext, kind: 'alliance' | 'nap' | 'trade', from: number, to: number): boolean {
  const w = ctx.world;
  if (hasTreaty(w, kind, from, to)) return false;
  if (kind === 'alliance' && (allianceCooldownActive(ctx, from) || allianceCooldownActive(ctx, to))) {
    emit(ctx, 'treaty', from, { action: kind, result: 'cooldown', target: w.realms[to]?.name ?? '' }, 'warn', { other: to });
    return false;
  }
  if (isHumanRealm(ctx, to)) {
    if (!w.diplomacy.offers.some((o) => o.from === from && o.to === to && o.action === kind)) w.diplomacy.offers.push({ id: w.diplomacy.nextId++, from, to, action: kind, terms: null, expires: w.tick + 600 });
    emit(ctx, 'offer', to, { from: w.realms[from]!.name, action: kind }, 'info', { other: from });
    return true;
  }
  if (treatyAcceptable(ctx, kind, from, to)) {
    addTreaty(ctx, kind, from, to, kind === 'nap' ? 3600 : -1);
    addRel(w, from, to, 12);
    emit(ctx, 'treaty', from, { action: kind, result: 'accepted', target: w.realms[to]!.name }, 'good', { other: to });
    return true;
  }
  addRel(w, from, to, -1);
  emit(ctx, 'treaty', from, { action: kind, result: 'rejected', target: w.realms[to]!.name }, 'warn', { other: to });
  return false;
}

export function vassalize(ctx: SimContext, from: number, to: number): boolean {
  const w = ctx.world;
  const F = w.realms[from]!;
  const T = w.realms[to]!;
  const ok = !atWar(w, from, to) && realmStrength(w, from) > realmStrength(w, to) * 2.5 && F.provinceCount > T.provinceCount * 1.5 && T.vassalOf < 0 && !isHumanRealm(ctx, T.id);
  if (!ok) {
    emit(ctx, 'treaty', from, { action: 'vassalize', result: 'rejected', target: T.name }, 'warn', { other: to });
    return false;
  }
  if (hasTreaty(w, 'alliance', from, to)) startAllianceCooldown(ctx, [from, to]);
  removeTreaties(ctx, from, to, ['nap', 'alliance']);
  addTreaty(ctx, 'vassal', from, to, -1);
  T.vassalOf = from;
  addRel(w, from, to, -20);
  emit(ctx, 'treaty', from, { action: 'vassalize', result: 'accepted', target: T.name }, 'good', { other: to });
  return true;
}

export function breakTreaty(ctx: SimContext, from: number, to: number): void {
  const w = ctx.world;
  const had = w.diplomacy.treaties.some((t) => ['alliance', 'nap', 'trade', 'vassal'].includes(t.kind) && ((t.a === from && t.b === to) || (t.a === to && t.b === from)));
  if (!had) return;
  const brokeAlliance = hasTreaty(w, 'alliance', from, to);
  if (brokeAlliance) startAllianceCooldown(ctx, [from, to]);
  const wasVassal = overlordOf(w, to) === from || overlordOf(w, from) === to;
  removeTreaties(ctx, from, to, ['alliance', 'nap', 'trade', 'vassal']);
  if (wasVassal) {
    const v = w.realms[overlordOf(w, to) === from ? to : from];
    if (v) v.vassalOf = -1;
  }
  addRel(w, from, to, -25);
  w.diplomacy.infamy[from] = (w.diplomacy.infamy[from] ?? 0) + 5;
  emit(ctx, 'treaty', from, { action: 'breakTreaty', result: 'accepted', target: w.realms[to]!.name }, 'warn', { other: to });
}

export function gift(ctx: SimContext, from: number, to: number, amount: number): boolean {
  const F = ctx.world.realms[from]!;
  if (F.gold < amount) return false;
  F.gold -= amount;
  ctx.world.realms[to]!.gold += amount;
  addRel(ctx.world, from, to, amount / 10);
  return true;
}

export function callCoalition(ctx: SimContext, caller: number, target: number): boolean {
  const w = ctx.world;
  let c = w.diplomacy.coalitions.find((x) => x.target === target);
  if (!c) {
    c = { id: w.diplomacy.nextId++, target, members: [], formed: w.tick };
    w.diplomacy.coalitions.push(c);
  }
  if (!c.members.includes(caller)) c.members.push(caller);
  for (const x of w.realms) {
    if (!x.alive || x.id === target || c.members.includes(x.id) || isHumanRealm(ctx, x.id)) continue;
    if (getRel(w, x.id, target) < 10 && getRel(w, x.id, caller) > -20 && !hasTreaty(w, 'alliance', x.id, target) && ctx.rng.chance(0.55 + w.diplomacy.infamy[target]! * 0.004)) c.members.push(x.id);
  }
  emit(ctx, 'coalition', caller, { target: w.realms[target]!.name, n: c.members.length }, 'warn', { other: target });
  return true;
}

export function checkRealmDeath(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    if (!r.alive) continue;
    let n = 0;
    for (const p of w.provinces) if (p.owner === r.id) n++;
    r.provinceCount = n;
    if (n > 0) continue;
    r.alive = false;
    w.armies = w.armies.filter((a) => a.owner !== r.id);
    w.couriers = w.couriers.filter((c) => c.owner !== r.id);
    const alliancePartners = w.diplomacy.treaties
      .filter((treaty) => treaty.kind === 'alliance' && (treaty.a === r.id || treaty.b === r.id))
      .map((treaty) => treaty.a === r.id ? treaty.b : treaty.a);
    startAllianceCooldown(ctx, alliancePartners);
    w.diplomacy.treaties = w.diplomacy.treaties.filter((t) => t.a !== r.id && t.b !== r.id);
    for (const x of w.realms) if (x.vassalOf === r.id) x.vassalOf = -1;
    for (const war of [...w.diplomacy.wars]) {
      war.attackers = war.attackers.filter((x) => x !== r.id);
      war.defenders = war.defenders.filter((x) => x !== r.id);
      if (war.attackers.length === 0 || war.defenders.length === 0) w.diplomacy.wars = w.diplomacy.wars.filter((x) => x.id !== war.id);
    }
    emit(ctx, 'conquest', r.id, { name: r.name, destroyed: 1 }, isHumanRealm(ctx, r.id) ? 'bad' : 'warn');
  }
}

export function dailyDiplomacy(ctx: SimContext): void {
  const w = ctx.world;
  const d = w.diplomacy;
  d.offers = d.offers.filter((o) => o.expires > w.tick);
  d.treaties = d.treaties.filter((t) => t.until < 0 || t.until > w.tick);
  d.infamy = d.infamy.map((v) => Math.max(0, v - 0.1));
  // relation drift
  const R = w.realms.length;
  for (let a = 0; a < R; a++)
    for (let b = a + 1; b < R; b++) {
      const i = a * R + b;
      let v = d.relations[i]!;
      v += (0 - v) * 0.004 + (hasTreaty(w, 'alliance', a, b) ? 0.05 : 0) + (hasTreaty(w, 'trade', a, b) ? 0.03 : 0) - (atWar(w, a, b) ? 0.2 : 0);
      v = clamp(v, -100, 100);
      d.relations[i] = v;
      d.relations[b * R + a] = v;
    }
  // war score
  for (const war of d.wars) {
    let occ = 0;
    for (const p of w.provinces) {
      if (p.controller === p.owner) continue;
      if (war.defenders.includes(p.owner) && war.attackers.includes(p.controller)) occ += valueOf(ctx, p.id);
      else if (war.attackers.includes(p.owner) && war.defenders.includes(p.controller)) occ -= valueOf(ctx, p.id);
    }
    war.warscore = clamp(occ + war.battleScore, -100, 100);
    for (const id of [...war.attackers, ...war.defenders]) {
      const r = w.realms[id];
      if (r) r.warExhaustion = Math.min(100, r.warExhaustion + 0.02);
    }
  }
  checkRealmDeath(ctx);
}

export function monthlyDiplomacy(ctx: SimContext): void {
  const w = ctx.world;
  // trade caravans between trading partners
  for (const t of w.diplomacy.treaties as Treaty[]) {
    if (t.kind !== 'trade') continue;
    const active = w.couriers.filter((c) => c.trade && (c.owner === t.a || c.owner === t.b)).length;
    if (active < 4) {
      spawnTradeCaravan(ctx, t.a, t.b);
      spawnTradeCaravan(ctx, t.b, t.a);
    }
  }
  // coalitions form against aggressive realms
  for (const r of w.realms) {
    if (!r.alive) continue;
    if ((w.diplomacy.infamy[r.id] ?? 0) > 35) {
      const c = w.diplomacy.coalitions.find((x) => x.target === r.id);
      if (!c || c.members.length < 2) {
        const cand = w.realms.find((x) => x.alive && x.id !== r.id && !isHumanRealm(ctx, x.id) && getRel(w, x.id, r.id) < 15 && !hasTreaty(w, 'alliance', x.id, r.id));
        if (cand) callCoalition(ctx, cand.id, r.id);
      }
    }
  }
  for (const c of w.diplomacy.coalitions) {
    const target = w.realms[c.target]!;
    c.members = c.members.filter((m) => w.realms[m]?.alive);
    if (!target.alive || c.members.length < 2) continue;
    for (const m of c.members) {
      if (isHumanRealm(ctx, m) || atWar(w, m, c.target) || !ctx.rng.chance(0.3)) continue;
      declareWar(ctx, m, c.target);
    }
  }
  w.diplomacy.coalitions = w.diplomacy.coalitions.filter((c) => c.members.length >= 1 && (w.realms[c.target]?.alive ?? false) && (w.diplomacy.infamy[c.target] ?? 0) > 5);
}

export function handleDiplomacy(ctx: SimContext, from: number, action: DiplomacyAction, target: number, terms?: PeaceTerms): void {
  switch (action) {
    case 'declareWar': declareWar(ctx, from, target); break;
    case 'proposePeace': proposePeace(ctx, from, target, terms ?? { provinces: [], tribute: 0, vassalize: false }); break;
    case 'alliance': proposeTreaty(ctx, 'alliance', from, target); break;
    case 'nap': proposeTreaty(ctx, 'nap', from, target); break;
    case 'trade': proposeTreaty(ctx, 'trade', from, target); break;
    case 'vassalize': vassalize(ctx, from, target); break;
    case 'breakTreaty': breakTreaty(ctx, from, target); break;
    case 'coalition': callCoalition(ctx, from, target); break;
    case 'gift': gift(ctx, from, target, 100); break;
  }
}

export function answerOffer(ctx: SimContext, offerId: number, accept: boolean): void {
  const w = ctx.world;
  const i = w.diplomacy.offers.findIndex((o) => o.id === offerId);
  if (i < 0) return;
  const o = w.diplomacy.offers[i]!;
  w.diplomacy.offers.splice(i, 1);
  if (!accept) {
    addRel(w, o.from, o.to, -2);
    return;
  }
  if (o.action === 'proposePeace') {
    const war = findWar(ctx, o.from, o.to);
    if (war && o.terms) endWar(ctx, war, o.terms, o.from, o.to);
  } else if (o.action === 'alliance' || o.action === 'nap' || o.action === 'trade') {
    if (o.action === 'alliance' && (allianceCooldownActive(ctx, o.from) || allianceCooldownActive(ctx, o.to))) {
      emit(ctx, 'treaty', o.to, { action: o.action, result: 'cooldown', target: w.realms[o.from]!.name }, 'warn', { other: o.from });
      return;
    }
    addTreaty(ctx, o.action, o.from, o.to, o.action === 'nap' ? 3600 : -1);
    addRel(w, o.from, o.to, 12);
    emit(ctx, 'treaty', o.to, { action: o.action, result: 'accepted', target: w.realms[o.from]!.name }, 'good', { other: o.from });
  }
}
