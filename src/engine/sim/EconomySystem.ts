/** Cumulative tax pool economy: prosperity pools, diminishing returns, regeneration and multi-actor investments. */
import { aggregateEdicts } from '../../data/edicts';
import { MAX_BUILDING_LEVEL } from '../../shared/types/world';
import { BUILDING_IDS as BUILDINGS } from '../../data/buildings';
import type { BuildingId, ProvinceState } from '../../shared/types/world';
import { clamp } from '../../shared/util/math';
import { CULTURE_BY_ID as CULTURE_PROFILE } from '../../data/cultures';
import { UNIT_BY_ID as UNIT_STATS } from '../../data/units';
import { atWar, emit } from './WorldState';
import type { SimContext } from './WorldState';
import { ECONOMY_BALANCE as E } from '../content/balance/economy';
import { DIFFICULTY_PROFILES } from '../content/balance/difficulty';
import { taxCityForProvince } from '../../shared/util/tax';

/** City attribution is valid only while the source and its administering city are realm-controlled. */
export function taxCityId(ctx: SimContext, provinceId: number, realmId?: number): number {
  const source = ctx.world.provinces[provinceId];
  if (!source || source.owner < 0 || (realmId !== undefined && source.owner !== realmId)) return -1;
  const cityId = taxCityForProvince(ctx.geo.provinces, provinceId);
  if (cityId < 0) return -1;
  const city = ctx.world.provinces[cityId];
  if (!city || city.owner !== source.owner || city.controller !== source.owner || city.siegeId >= 0) return -1;
  return cityId;
}

export const buildingCost = (level: number): number => Math.round(E.buildingCostBase * Math.pow(level + 1, E.buildingCostExponent));

export function provinceCap(ctx: SimContext, p: ProvinceState): number {
  const g = ctx.geo.provinces[p.id]!;
  const b = p.buildings;
  return clamp(E.capBase + p.development * E.capPerDevelopment + g.fertility * E.capPerFertility + b.irrigation * E.capPerIrrigation + b.roads * E.capPerRoads + b.market * E.capPerMarket, E.capMin, E.capMax);
}

export function popCap(ctx: SimContext, p: ProvinceState): number {
  const g = ctx.geo.provinces[p.id]!;
  const k = g.settlement === 'city' ? E.popKindCity : g.settlement === 'castle' ? E.popKindCastle : g.settlement === 'village' ? E.popKindVillage : E.popKindNone;
  return (E.popBase + g.fertility * E.popPerFertility) * k * (1 + E.popPerDevelopment * p.development + E.popPerIrrigation * p.buildings.irrigation);
}

export function projectedYield(ctx: SimContext, p: ProvinceState, f: number): number {
  const realm = ctx.world.realms[p.owner];
  if (!realm || taxCityId(ctx, p.id, p.owner) < 0) return 0;
  const fx = aggregateEdicts(realm.edicts);
  const eff = (1 + E.yieldDevMul * p.development + E.yieldMarketMul * p.buildings.market + fx.taxMul + fx.goldMul) * CULTURE_PROFILE[realm.culture].incomeMul * ctx.world.sandbox.taxMul;
  const heat = 1 / (1 + p.taxHeat / E.heatYieldDivisor);
  const admin = p.governor >= 0 ? E.yieldGovernorBonus : 1;
  return Math.max(0, p.prosperity * f * eff * (p.population / E.yieldPopDivisor) * heat * E.yieldScalar * admin);
}

/**
 * Assess tax in a province: drain its wealth pool, heat it, and park the yield in `heldTax`.
 *
 * This deliberately does **not** credit the treasury. A province on the far side of the map cannot
 * pay from there — the money has to be carried. `realm.gold` only grows when a tax caravan arrives
 * (see `deliverTax`), which is what makes the caravan on the screen mean something.
 *
 * Returns the amount assessed, which is now the same number that lands in `heldTax`.
 */
export function collectTax(ctx: SimContext, realmId: number, provId: number, manual: boolean): number {
  const p = ctx.world.provinces[provId];
  const realm = ctx.world.realms[realmId];
  if (!p || !realm || p.owner !== realmId || p.controller !== realmId || taxCityId(ctx, provId, realmId) < 0) return 0;
  const f = manual ? E.taxFractionManual : E.taxFractionAuto;
  const gold = projectedYield(ctx, p, f);
  p.prosperity = Math.max(0, p.prosperity - p.prosperity * f * E.taxPoolDrainMul);
  p.taxHeat = Math.min(100, p.taxHeat + (manual ? E.heatPerManual : E.heatPerAuto));
  if (manual) {
    p.unrest = Math.min(100, p.unrest + E.manualUnrest);
    p.loyalty = Math.max(0, p.loyalty - E.manualLoyaltyLoss);
  }
  p.heldTax += gold;
  return gold;
}

/**
 * Move `heldTax` out of the provinces into a caravan's cargo.
 *
 * `perProvince` is the share a single caravan takes from each province. Taking everything at once
 * would empty the province into one wagon and leave nothing for the next one; taking a share keeps
 * a steady flow and lets several caravans coexist.
 */
export function loadTax(ctx: SimContext, realmId: number, provIds: readonly number[], perProvince = 1): number {
  let loaded = 0;
  for (const id of provIds) {
    const p = ctx.world.provinces[id];
    if (!p || p.owner !== realmId) continue;
    const take = Math.min(p.heldTax, p.heldTax * perProvince);
    if (take <= 0) continue;
    p.heldTax -= take;
    loaded += take;
  }
  return loaded;
}

/**
 * Credit a delivered caravan to the treasury.
 *
 * The only place tax reaches `realm.gold` on a normal month. Returns the amount credited so the
 * caller can emit an event with the real figure.
 */
export function deliverTax(ctx: SimContext, realmId: number, amount: number): number {
  const realm = ctx.world.realms[realmId];
  if (!realm || amount <= 0) return 0;
  const gold = Math.round(amount);
  realm.gold += gold;
  return gold;
}

/** Total tax assessed but not yet in the treasury — what the player sees as "in transit". */
export function heldTaxTotal(ctx: SimContext, realmId: number): number {
  let sum = 0;
  for (const p of ctx.world.provinces) {
    if (p.owner === realmId && p.controller === realmId && taxCityId(ctx, p.id, realmId) >= 0) sum += p.heldTax;
  }
  return sum;
}

/** Assess controlled settlements and return each city's tax pool total for this collection pass. */
export function collectTaxByCity(ctx: SimContext, realmId: number, manual: boolean): Map<number, number> {
  const sources = new Map<number, number[]>();
  for (const p of ctx.world.provinces) {
    if (p.owner !== realmId || p.controller !== realmId) continue;
    const cityId = taxCityId(ctx, p.id, realmId);
    if (cityId < 0) continue;
    const provinceIds = sources.get(cityId) ?? [];
    provinceIds.push(p.id);
    sources.set(cityId, provinceIds);
  }
  const totals = new Map<number, number>();
  for (const [cityId, provinceIds] of sources) {
    let total = 0;
    for (const provinceId of provinceIds) total += collectTax(ctx, realmId, provinceId, manual);
    totals.set(cityId, total);
  }
  return totals;
}

export function collectAll(ctx: SimContext, realmId: number, manual: boolean): number {
  const sum = [...collectTaxByCity(ctx, realmId, manual).values()].reduce((total, value) => total + value, 0);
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
  // Difficulty is read once per pass, not per province; the identity row (normal) keeps balance.
  const diff = DIFFICULTY_PROFILES[w.config.difficulty] ?? DIFFICULTY_PROFILES.normal;
  for (const r of w.realms) {
    const fx = aggregateEdicts(r.edicts);
    // The host player realm and any seated LAN guest realms use the player-side difficulty profile.
    const isPlayer = r.id === w.playerRealm || r.isPlayer;
    const incomeMul = isPlayer ? 1 : diff.aiIncomeMul;
    const manpowerMul = isPlayer ? 1 : diff.aiManpowerMul;
    const upkeepMul = isPlayer ? diff.playerUpkeepMul : 1;
    let mp = 0;
    let n = 0;
    let proj = 0;
    for (const p of w.provinces) {
      if (p.owner !== r.id) continue;
      n++;
      if (p.controller === r.id) {
        mp += p.population * E.manpowerPerPop;
        proj += projectedYield(ctx, p, E.taxFractionAuto) * incomeMul;
      }
    }
    r.provinceCount = n;
    r.manpowerMax = Math.round(mp * CULTURE_PROFILE[r.culture].manpowerMul * (1 + fx.manpowerMul) * w.sandbox.manpowerMul * manpowerMul);
    r.manpowerRate = Math.round(r.manpowerMax * E.manpowerReplenishRate);
    r.income = Math.round(proj - upkeepOf(ctx, r.id) * upkeepMul);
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
    const atWarNow = !!realm && w.diplomacy.wars.some((wr) => wr.attackers.includes(p.owner) || wr.defenders.includes(p.owner));
    const peace = realm && !atWarNow;
    const regen =
      ((E.regenBase + g.fertility * E.regenPerFertility + E.regenPerDevelopment * p.development + E.regenPerIrrigation * p.buildings.irrigation + E.regenPerRoads * p.buildings.roads + E.regenPerTrade * p.tradeFlow) * clamp((cap - p.prosperity) / cap, 0, 1) * (peace ? E.regenPeaceMul : E.regenWarMul) * (occupied || p.siegeId >= 0 ? E.regenOccupiedMul : 1)) / E.regenDivideDays +
      (fx ? fx.prosperityRegen : 0);
    p.prosperity = clamp(p.prosperity + regen - p.devastation * 0.01, 0, cap);
    p.taxHeat = Math.max(0, p.taxHeat - E.heatDailyDecay);
    // Peacetime heals faster than war damages (Phase 3.6) — but only for a bounded window after the
    // war ended, which is what `peaceRecoveryDays` was always meant to mean. Before this the bonus
    // was permanent: a duchy that had been at war in year 3 still healed at the post-war rate in
    // year 60, so the intended "recover, then stand on your own" curve never happened.
    const atWarRealm = !!realm && w.diplomacy.wars.some((wr) => wr.attackers.includes(realm.id) || wr.defenders.includes(realm.id));
    const sinceWar = realm ? w.tick - (realm.lastWarTick ?? -1) : Number.MAX_SAFE_INTEGER;
    // `lastWarTick` is -1 for a realm that never fought: that is not a recovery period.
    const recovering = !!realm && !atWarRealm && (realm.lastWarTick ?? -1) >= 0 && sinceWar <= E.peaceRecoveryDays;
    p.devastation = Math.max(0, p.devastation - (recovering ? E.peaceDevastationDecay : E.devastationDailyDecay));
    if (recovering) {
      p.unrest = Math.max(0, p.unrest - E.peaceUnrestDecay);
      p.prosperity = clamp(p.prosperity + E.peaceProsperityBonus, 0, cap);
    }
    p.tradeFlow = Math.max(0, p.tradeFlow * E.tradeFlowDailyDecay);
    const pc = popCap(ctx, p);
    p.population = Math.max(E.popMin, Math.round(p.population + (pc - p.population) * E.popDrift - p.devastation * E.popDevastationLoss));
  }
}

export function monthlyEconomy(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    if (!r.alive) continue;
    // Assessment only: the yield is parked in each province's heldTax and reaches the treasury via
    // a caravan (TaxSystem). Crediting it here is what made the wagon decorative.
    const assessed = [...collectTaxByCity(ctx, r.id, false).values()].reduce((sum, amount) => sum + amount, 0);
    const upkeep = upkeepOf(ctx, r.id);
    r.gold -= upkeep;
    r.manpower = Math.min(r.manpowerMax, r.manpower + r.manpowerRate);
    if (r.gold < 0) {
      r.stability = Math.max(0, r.stability - E.bankruptStabilityLoss);
      for (const a of w.armies) if (a.owner === r.id) a.morale = Math.max(0.1, a.morale - E.bankruptMoraleLoss);
      r.gold = Math.max(E.bankruptGoldFloor, r.gold);
    }
    // `income` is the realm's *earning rate*, not the treasury delta: with tax in transit the delta
    // would read negative every month the wagons are on the road, which is not what the HUD means.
    // Upkeep is included because the player thinks in net terms.
    r.income = Math.round(assessed - upkeep);
    r.score = 0;
  }
  recalcRealms(ctx);
  for (const r of w.realms) {
    if (!r.alive) continue;
    let total = 0;
    for (const p of w.provinces) if (p.owner === r.id) {
      const st = ctx.geo.provinces[p.id]!.settlement;
      total += E.scoreProvinceBase + (st === 'city' ? E.scorePerCity : st === 'castle' ? E.scorePerCastle : 0) + p.development * E.scorePerDevelopment;
    }
    let troops = 0;
    for (const a of w.armies) if (a.owner === r.id) for (const s of a.slots) troops += s.count;
    r.score = Math.round(total + r.prestige * E.scorePrestigeWeight + Math.max(0, r.gold) / E.scoreGoldDivisor + troops / E.scoreTroopsDivisor + (w.battlesWon[r.id] ?? 0) * E.scorePerBattleWon);
  }
}

/** Autonomous NPC governors reinvest surplus local revenue. */
export function governorInvestments(ctx: SimContext): void {
  const w = ctx.world;
  for (const p of w.provinces) {
    if (p.governor < 0 || p.owner < 0) continue;
    const realm = w.realms[p.owner]!;
    if (p.prosperity < E.govMinProsperity || realm.gold < E.govMinGold || p.controller !== p.owner || !ctx.rng.chance(E.govChance)) continue;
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
