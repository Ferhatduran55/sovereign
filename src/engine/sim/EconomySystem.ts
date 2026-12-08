/** Cumulative tax pool economy: prosperity pools, diminishing returns, regeneration and multi-actor investments. */
import { aggregateEdicts } from '../../types/diplomacy';
import { BUILDINGS, MAX_BUILDING_LEVEL } from '../../types/world';
import type { BuildingId, ProvinceState } from '../../types/world';
import { clamp } from '../util/math';
import { CULTURE_PROFILE, UNIT_STATS } from '../combat/ArmyTemplate';
import { atWar, emit } from './WorldState';
import type { SimContext } from './WorldState';

export const buildingCost = (level: number): number => Math.round(90 * Math.pow(level + 1, 1.4));

export function provinceCap(ctx: SimContext, p: ProvinceState): number {
  const g = ctx.geo.provinces[p.id]!;
  const b = p.buildings;
  return clamp(55 + p.development * 4 + g.fertility * 14 + b.irrigation * 6 + b.roads * 2 + b.market * 2, 40, 100);
}

export function popCap(ctx: SimContext, p: ProvinceState): number {
  const g = ctx.geo.provinces[p.id]!;
  const k = g.settlement === 'city' ? 3 : g.settlement === 'castle' ? 1.5 : g.settlement === 'village' ? 1 : 0.35;
  return (700 + g.fertility * 2400) * k * (1 + 0.12 * p.development + 0.1 * p.buildings.irrigation);
}

export function projectedYield(ctx: SimContext, p: ProvinceState, f: number): number {
  const realm = ctx.world.realms[p.owner];
  if (!realm) return 0;
  const fx = aggregateEdicts(realm.edicts);
  const eff = (1 + 0.15 * p.development + 0.12 * p.buildings.market + fx.taxMul + fx.goldMul) * CULTURE_PROFILE[realm.culture].incomeMul * ctx.world.sandbox.taxMul;
  const heat = 1 / (1 + p.taxHeat / 40);
  const admin = p.governor >= 0 ? 1.08 : 1;
  return Math.max(0, p.prosperity * f * eff * (p.population / 1200) * heat * 1.1 * admin);
}

/** Extract gold from the province's wealth pool (diminishing returns when over-taxed). */
export function collectTax(ctx: SimContext, realmId: number, provId: number, manual: boolean): number {
  const p = ctx.world.provinces[provId];
  const realm = ctx.world.realms[realmId];
  if (!p || !realm || p.owner !== realmId || p.controller !== realmId) return 0;
  const f = manual ? 0.25 : 0.07;
  const gold = projectedYield(ctx, p, f);
  p.prosperity = Math.max(0, p.prosperity - p.prosperity * f * 0.9);
  p.taxHeat = Math.min(100, p.taxHeat + (manual ? 35 : 6));
  if (manual) {
    p.unrest = Math.min(100, p.unrest + 3);
    p.loyalty = Math.max(0, p.loyalty - 1);
  }
  realm.gold += gold;
  return gold;
}

export function collectAll(ctx: SimContext, realmId: number, manual: boolean): number {
  let sum = 0;
  for (const p of ctx.world.provinces) if (p.owner === realmId) sum += collectTax(ctx, realmId, p.id, manual);
  if (manual) emit(ctx, 'tax', realmId, { gold: Math.round(sum) }, 'good');
  return sum;
}

export function upkeepOf(ctx: SimContext, realmId: number): number {
  const realm = ctx.world.realms[realmId];
  if (!realm) return 0;
  const fx = aggregateEdicts(realm.edicts);
  let u = 0;
  for (const a of ctx.world.armies) {
    if (a.owner !== realmId) continue;
    for (const s of a.slots) u += (s.count / 100) * UNIT_STATS[s.type].upkeep;
  }
  return u * (1 + fx.upkeepMul);
}

/** Commission a province upgrade. payer: 'hero' (on-site), 'courier' (prepaid funds delivered) or 'vassal' (governor). */
export function tryInvest(ctx: SimContext, realmId: number, provId: number, b: BuildingId, payer: 'hero' | 'courier' | 'vassal', prepaid: boolean): boolean {
  const w = ctx.world;
  const p = w.provinces[provId];
  const realm = w.realms[realmId];
  if (!p || !realm || p.owner !== realmId) return false;
  const lvl = p.buildings[b];
  if (lvl >= MAX_BUILDING_LEVEL) return false;
  const cost = Math.round(buildingCost(lvl) * (payer === 'vassal' ? 0.8 : 1));
  if (!prepaid) {
    if (realm.gold < cost) return false;
    realm.gold -= cost;
  }
  p.buildings[b] = lvl + 1;
  p.prosperityCap = Math.round(provinceCap(ctx, p));
  if (b === 'roads') {
    const g = ctx.geo.provinces[provId]!;
    const mod = { kind: 'road' as const, x: g.x, z: g.z, by: realmId, tick: w.tick };
    w.terrainMods.push(mod);
    ctx.pf.applyMod(mod);
  }
  p.loyalty = Math.min(100, p.loyalty + 2);
  emit(ctx, 'invest', realmId, { building: b, level: lvl + 1, payer }, 'good', { province: provId });
  return true;
}

export function recalcRealms(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    const fx = aggregateEdicts(r.edicts);
    let mp = 0;
    let n = 0;
    let proj = 0;
    for (const p of w.provinces) {
      if (p.owner !== r.id) continue;
      n++;
      if (p.controller === r.id) {
        mp += p.population * 0.03;
        proj += projectedYield(ctx, p, 0.07);
      }
    }
    r.provinceCount = n;
    r.manpowerMax = Math.round(mp * CULTURE_PROFILE[r.culture].manpowerMul * (1 + fx.manpowerMul) * w.sandbox.manpowerMul);
    r.manpowerRate = Math.round(r.manpowerMax * 0.045);
    r.income = Math.round(proj - upkeepOf(ctx, r.id));
    if (r.manpower > r.manpowerMax) r.manpower = r.manpowerMax;
  }
}

export function dailyEconomy(ctx: SimContext): void {
  const w = ctx.world;
  for (const p of w.provinces) {
    const g = ctx.geo.provinces[p.id]!;
    const cap = provinceCap(ctx, p);
    p.prosperityCap = Math.round(cap);
    const realm = w.realms[p.owner];
    const fx = realm ? aggregateEdicts(realm.edicts) : null;
    const occupied = p.controller !== p.owner;
    const peace = realm && !w.diplomacy.wars.some((wr) => wr.attackers.includes(p.owner) || wr.defenders.includes(p.owner));
    const regen =
      ((0.4 + g.fertility * 0.7 + 0.06 * p.development + 0.12 * p.buildings.irrigation + 0.08 * p.buildings.roads + 0.04 * p.tradeFlow) * clamp((cap - p.prosperity) / cap, 0, 1) * (peace ? 1.15 : 0.7) * (occupied || p.siegeId >= 0 ? 0.25 : 1)) / 5 +
      (fx ? fx.prosperityRegen : 0);
    p.prosperity = clamp(p.prosperity + regen - p.devastation * 0.01, 0, cap);
    p.taxHeat = Math.max(0, p.taxHeat - 1.2);
    p.devastation = Math.max(0, p.devastation - 0.15);
    p.tradeFlow = Math.max(0, p.tradeFlow * 0.99);
    const pc = popCap(ctx, p);
    p.population = Math.max(50, Math.round(p.population + (pc - p.population) * 0.0015 - p.devastation * 0.4));
  }
}

export function monthlyEconomy(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    if (!r.alive) continue;
    const before = r.gold;
    let collected = 0;
    for (const p of w.provinces) if (p.owner === r.id && p.controller === r.id) collected += collectTax(ctx, r.id, p.id, false);
    const upkeep = upkeepOf(ctx, r.id);
    r.gold -= upkeep;
    r.manpower = Math.min(r.manpowerMax, r.manpower + r.manpowerRate);
    if (r.gold < 0) {
      r.stability = Math.max(0, r.stability - 4);
      for (const a of w.armies) if (a.owner === r.id) a.morale = Math.max(0.1, a.morale - 0.05);
      r.gold = Math.max(-600, r.gold);
    }
    r.income = Math.round(r.gold - before);
    void collected;
    r.score = 0;
  }
  recalcRealms(ctx);
  for (const r of w.realms) {
    if (!r.alive) continue;
    let total = 0;
    for (const p of w.provinces) if (p.owner === r.id) {
      const st = ctx.geo.provinces[p.id]!.settlement;
      total += 10 + (st === 'city' ? 40 : st === 'castle' ? 15 : 0) + p.development * 1.5;
    }
    let troops = 0;
    for (const a of w.armies) if (a.owner === r.id) for (const s of a.slots) troops += s.count;
    r.score = Math.round(total + r.prestige * 0.5 + Math.max(0, r.gold) / 150 + troops / 400 + (w.battlesWon[r.id] ?? 0) * 3);
  }
}

/** Autonomous NPC governors reinvest surplus local revenue. */
export function governorInvestments(ctx: SimContext): void {
  const w = ctx.world;
  for (const p of w.provinces) {
    if (p.governor < 0 || p.owner < 0) continue;
    const realm = w.realms[p.owner]!;
    if (p.prosperity < 55 || realm.gold < 250 || p.controller !== p.owner || !ctx.rng.chance(0.2)) continue;
    let best: BuildingId = 'irrigation';
    let bl = 9;
    for (const b of BUILDINGS) if (p.buildings[b] < bl) {
      bl = p.buildings[b];
      best = b;
    }
    tryInvest(ctx, p.owner, p.id, best, 'vassal', false);
  }
}

export function wartimeRisk(ctx: SimContext, realmId: number, provId: number): number {
  const p = ctx.world.provinces[provId];
  if (!p) return 0;
  return p.owner >= 0 && atWar(ctx.world, realmId, p.owner) ? 1 : 0;
}
