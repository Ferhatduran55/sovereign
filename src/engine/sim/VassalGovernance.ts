/** Bailiffs/governors, Realm Edicts (Kararname), loyalty, unrest and rebellions. */
import { EDICT_DEFS, aggregateEdicts } from '../../data/edicts';
import type { BuildingId, DivanFocus, EdictId } from '../../shared/types/world';
import { MAX_BUILDING_LEVEL } from '../../shared/types/world';
import { clamp } from '../../shared/util/math';
import { armyTotal, buildArmy } from '../combat/ArmyTemplate';
import { recruitUnits } from '../combat/ArmyManager';
import { buildingCost, collectTax, tryInvest } from './EconomySystem';
import { ECONOMY_BALANCE as E } from '../content/balance/economy';
import { emit, makeCharacter, newId, seasonOf } from './WorldState';
import type { SimContext } from './WorldState';
import { generateName } from '../../shared/util/names';

export function toggleEdict(ctx: SimContext, realmId: number, id: EdictId, enable: boolean): boolean {
  const w = ctx.world;
  const r = w.realms[realmId];
  const def = EDICT_DEFS.find((d) => d.id === id);
  if (!r || !def) return false;
  const idx = r.edicts.findIndex((e) => e.id === id);
  if (!enable) {
    if (idx >= 0) r.edicts.splice(idx, 1);
    return true;
  }
  if (idx >= 0) return false;
  if (r.gold < def.cost) return false;
  if ((id === 'martial' && r.edicts.some((e) => e.id === 'amnesty')) || (id === 'amnesty' && r.edicts.some((e) => e.id === 'martial'))) return false;
  r.gold -= def.cost;
  r.edicts.push({ id, since: w.tick, until: def.duration < 0 ? -1 : w.tick + def.duration * 10 });
  emit(ctx, 'edict', realmId, { edict: id }, 'info');
  return true;
}

export function appointGovernor(ctx: SimContext, realmId: number, provId: number): boolean {
  const w = ctx.world;
  const r = w.realms[realmId];
  const p = w.provinces[provId];
  const cost = E.baliffCost;
  if (!r || !p || p.owner !== realmId || p.governor >= 0 || r.gold < cost) return false;
  r.gold -= cost;
  const c = makeCharacter(w, ctx.rng, 'bailiff', r.culture);
  c.province = provId;
  p.governor = c.id;
  r.bailiffs.push(c);
  p.loyalty = Math.min(100, p.loyalty + 4);
  return true;
}

export function spawnRebels(ctx: SimContext, provId: number, scale: number): void {
  const w = ctx.world;
  const p = w.provinces[provId]!;
  const g = ctx.geo.provinces[provId]!;
  const total = clamp(Math.round(p.population * 0.09 * scale), 160, 1100);
  const slots = [
    { id: newId(w), type: 'spear' as const, count: Math.round(total * 0.5), maxCount: Math.round(total * 0.5), line: 'center' as const, xp: 0.05 },
    { id: newId(w), type: 'infantry' as const, count: Math.round(total * 0.3), maxCount: Math.round(total * 0.3), line: 'center' as const, xp: 0.05 },
    { id: newId(w), type: 'archer' as const, count: Math.round(total * 0.2), maxCount: Math.round(total * 0.2), line: 'rear' as const, xp: 0.05 },
  ];
  const a = buildArmy(newId(w), -1, '', g.x + 12, g.z + 9, slots, { name: '', title: 'bailiff', skill: 3 });
  a.isRebel = true;
  a.rebelProvince = provId;
  a.order = { kind: 'besiege', province: provId, entity: -1, ax: g.x, az: g.z };
  a.morale = 0.7;
  w.armies.push(a);
  emit(ctx, 'rebel', p.owner, { province: g.name }, 'bad', { province: provId });
  p.unrest = 55;
  p.rebelTimer = 0;
}

export function dailyGovernance(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    for (let i = r.edicts.length - 1; i >= 0; i--) {
      const e = r.edicts[i]!;
      if (e.until >= 0 && w.tick >= e.until) {
        r.edicts.splice(i, 1);
        emit(ctx, 'edict', r.id, { edict: e.id, expired: 1 }, 'info');
      }
    }
  }
  const winter = seasonOf(w) === 'winter';
  for (const p of w.provinces) {
    if (p.owner < 0) continue;
    const r = w.realms[p.owner]!;
    const fx = aggregateEdicts(r.edicts);
    const gov = p.governor >= 0 ? r.bailiffs.find((b) => b.id === p.governor) : undefined;
    let d = -0.15;
    d += p.taxHeat > 40 ? (p.taxHeat - 40) * 0.004 : 0;
    d += r.warExhaustion * 0.003;
    d += r.stability < 50 ? (50 - r.stability) * 0.004 : 0;
    d += fx.unrest + p.devastation * 0.008 + (p.controller !== p.owner ? 0.3 : 0) + (winter && r.supplies < 50 ? 0.05 : 0);
    if (gov) d -= gov.traits.includes('just') ? 0.07 : 0.03;
    p.unrest = clamp(p.unrest + d, 0, 100);
    const loyTarget = 72 - p.unrest * 0.35 + (gov ? (gov.loyalty - 50) * 0.05 : 0) + (r.stability - 50) * 0.1;
    p.loyalty = clamp(p.loyalty + (loyTarget - p.loyalty) * 0.012, 0, 100);
    if (p.unrest >= 85 && p.controller === p.owner) p.rebelTimer++;
    else if (p.unrest < 70) p.rebelTimer = 0;
    if (p.rebelTimer >= 20 && !w.armies.some((a) => a.isRebel && a.rebelProvince === p.id)) spawnRebels(ctx, p.id, 1);
  }
}

export function monthlyGovernance(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    if (!r.alive) continue;
    const fx = aggregateEdicts(r.edicts);
    r.stability = clamp(r.stability + (65 - r.stability) * 0.06 + fx.stability * 20 - r.warExhaustion * 0.015, 0, 100);
    const atWarNow = w.diplomacy.wars.some((wr) => wr.attackers.includes(r.id) || wr.defenders.includes(r.id));
    r.warExhaustion = clamp(r.warExhaustion + (atWarNow ? 1.6 : -3), 0, 100);
    for (const p of w.provinces) if (p.owner === r.id && fx.loyalty !== 0) p.loyalty = clamp(p.loyalty + fx.loyalty, 0, 100);
    for (const b of r.bailiffs) {
      b.loyalty = clamp(b.loyalty + (b.traits.includes('ambitious') ? -2 : 0) + (b.traits.includes('loyal') ? 1.5 : 0) + (b.traits.includes('greedy') ? -0.8 : 0) + (r.stability - 55) * 0.03, 0, 100);
      if (b.loyalty < 12 && b.traits.includes('ambitious') && ctx.rng.chance(0.25) && b.province >= 0) {
        const p = w.provinces[b.province]!;
        if (p.owner === r.id) {
          emit(ctx, 'revolt', r.id, { name: b.name }, 'bad', { province: p.id });
          spawnRebels(ctx, p.id, 1.4);
          p.governor = -1;
          r.bailiffs = r.bailiffs.filter((x) => x.id !== b.id);
          break;
        }
      }
    }
  }
}

export function establishDivan(ctx: SimContext, realmId: number, provId: number): boolean {
  const w = ctx.world;
  const r = w.realms[realmId];
  const p = w.provinces[provId];
  const g = ctx.geo.provinces[provId];
  if (!r || !p || !g || p.owner !== realmId || p.controller !== realmId) return false;
  // Unsettled land is allowed on purpose: a Divan there *prepares* a settlement instead of hosting
  // one, which is the whole point of pitching one on the frontier. `monthlyDivan` grows it.
  const buildable = g.settlement === 'none' || g.settlement === 'village';
  r.divan.founding = buildable ? (r.divan.founding ?? 0) : undefined;
  r.divan.province = provId;
  if (!r.divan.vizier) {
    r.divan.vizier = makeCharacter(w, ctx.rng, 'bailiff', r.culture);
  }
  r.divan.vizier.province = provId;
  emit(ctx, 'divan', realmId, { province: g.name }, 'good', { province: provId });
  return true;
}

export function setDivanDirective(
  ctx: SimContext,
  realmId: number,
  focus: DivanFocus,
  autoTax: boolean,
  autoBuild: boolean,
  autoRecruit: boolean,
  budgetReserve: number,
): boolean {
  const r = ctx.world.realms[realmId];
  if (!r) return false;
  r.divan.focus = focus;
  r.divan.autoTax = autoTax;
  r.divan.autoBuild = autoBuild;
  r.divan.autoRecruit = autoRecruit;
  r.divan.budgetReserve = clamp(Math.round(budgetReserve), 0, 2000);
  return true;
}

/**
 * Founding pace of a Divan on unsettled land.
 *
 * At this rate a village stands after roughly a year of settled administration — long enough that
 * the player must actually protect the site, short enough to be a plan rather than a curiosity.
 */
const DIVAN_FOUND_RATE = 1 / 12;
/** Ground that cannot hold a settlement erodes progress instead of growing it. */
const DIVAN_FOUND_DECAY = 1 / 24;
const DIVAN_FOUND_POP = 40;
const DIVAN_FOUND_PROSPERITY = 1.5;

const DIVAN_BUILD_PRIORITY: Record<DivanFocus, BuildingId[]> = {
  balanced: ['market', 'irrigation', 'walls', 'roads', 'watchtower'],
  economy: ['market', 'irrigation', 'roads', 'walls', 'watchtower'],
  military: ['roads', 'walls', 'watchtower', 'irrigation', 'market'],
  defense: ['walls', 'watchtower', 'irrigation', 'roads', 'market'],
  stability: ['irrigation', 'market', 'watchtower', 'roads', 'walls'],
};

/** Autonomous governance executed by the Realm's Divan & Grand Vizier on behalf of an absent ruler. */
export function monthlyDivan(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    if (!r.alive || !r.divan || r.divan.province < 0) continue;
    const dp = w.provinces[r.divan.province];
    if (!dp || dp.owner !== r.id || dp.controller !== r.id) continue;
    if (!r.divan.vizier) r.divan.vizier = makeCharacter(w, ctx.rng, 'bailiff', r.culture);
    const v = r.divan.vizier;
    // A Divan on unsettled ground prepares one: it gathers people and capital until a village can
    // stand there. Without this the option was useless exactly where it was most useful — the
    // frontier — because the button silently did nothing.
    if (r.divan.founding !== undefined) {
      const g = ctx.geo.provinces[r.divan.province]!;
      if (g.settlement !== 'none') {
        r.divan.founding = undefined;
      } else {
        // Settlement is only possible on dry, reasonably fertile ground — the same bar a migrated
        // village has to clear, so founding never creates a village in a lake or on a peak.
        const viable = g.fertility >= 0.22 && ctx.geo.hf.getHeight(g.x, g.z) > 1.0 && ctx.geo.hf.waterDepth(g.x, g.z) <= 0.05;
        if (!viable) {
          r.divan.founding = Math.max(0, r.divan.founding - DIVAN_FOUND_DECAY);
        } else {
          r.divan.founding = Math.min(1, r.divan.founding + DIVAN_FOUND_RATE);
          // The Divan's own presence draws settlers: a little population and prosperity each month.
          dp.population = Math.min(Math.round(4500 * g.fertility), dp.population + DIVAN_FOUND_POP);
          dp.prosperity = Math.min(dp.prosperityCap, dp.prosperity + DIVAN_FOUND_PROSPERITY);
          if (r.divan.founding >= 1) {
            g.settlement = 'village';
            g.name = generateName(r.culture, 'village', ctx.rng);
            dp.population = Math.max(120, dp.population);
            dp.garrison = Math.max(dp.garrison, 60);
            w.settlementChanges.push({ id: dp.id, settlement: 'village', x: g.x, z: g.z, name: g.name });
            r.divan.founding = undefined;
            emit(ctx, 'divan', r.id, { province: g.name, kind: 'founded' }, 'good', { province: dp.id });
          } else if (r.isPlayer) {
            emit(ctx, 'divan', r.id, { province: g.name, kind: 'founding' }, 'info', { province: dp.id });
          }
        }
      }
    }

    // Divan stability & loyalty aura in its host city
    dp.loyalty = Math.min(100, dp.loyalty + 1.5);
    dp.unrest = Math.max(0, dp.unrest - 1.2);
    if (r.divan.focus === 'stability') r.stability = Math.min(100, r.stability + 0.6);

    // 1. Auto-tax prosperous, calm provinces
    if (r.divan.autoTax) {
      let collected = 0;
      for (const p of w.provinces) {
        if (p.owner === r.id && p.controller === r.id && p.taxHeat < 25 && p.unrest < 35 && p.prosperity > 45) {
          collected += collectTax(ctx, r.id, p.id, false);
        }
      }
      if (collected > 0 && r.isPlayer) emit(ctx, 'tax', r.id, { gold: Math.round(collected) }, 'info', { province: r.divan.province });
    }

    // 2. Auto-invest above budget reserve
    if (r.divan.autoBuild && r.gold > r.divan.budgetReserve) {
      const order = DIVAN_BUILD_PRIORITY[r.divan.focus];
      const owned = w.provinces.filter((p) => p.owner === r.id && p.controller === r.id).sort((a, b) => b.prosperity - a.prosperity);
      const target = [dp, ...owned.filter((p) => p.id !== dp.id)].slice(0, 6);
      let invested = false;
      for (const p of target) {
        for (const b of order) {
          if (p.buildings[b] >= MAX_BUILDING_LEVEL) continue;
          const cost = Math.round(buildingCost(p.buildings[b]) * 0.8);
          if (r.gold - cost >= r.divan.budgetReserve) {
            if (tryInvest(ctx, r.id, p.id, b, 'vassal', false)) {
              invested = true;
              break;
            }
          }
        }
        if (invested) break;
      }
    }

    // 3. Auto-recruit: reinforce an existing host at the Divan seat (never spawn a new army),
    //    and only while the realm can actually sustain the men it already fields.
    if (r.divan.autoRecruit && r.gold > r.divan.budgetReserve + 80 && r.manpower >= 120 && r.income >= E.divanRecruitMinIncome) {
      const field = w.armies.filter((a) => a.owner === r.id && !a.isHero && a.battle < 0);
      const troops = field.reduce((n, a) => n + armyTotal(a), 0);
      if (troops <= r.manpowerMax * E.divanRecruitMaxTroopShare) {
        const unit = r.divan.focus === 'military' ? 'cavalry' : r.divan.focus === 'defense' ? 'archer' : 'spear';
        const seat = ctx.geo.provinces[r.divan.province]!;
        const host = field
          .filter((a) => Math.hypot(a.x - seat.x, a.z - seat.z) < 60)
          .sort((a, b) => armyTotal(b) - armyTotal(a))[0];
        if (host) recruitUnits(ctx, r.id, r.divan.province, unit, E.divanRecruitSize, host.id);
        else if (w.provinces[r.divan.province]!.owner === r.id) recruitUnits(ctx, r.id, r.divan.province, unit, E.divanRecruitSize);
      }
    }
    void v;
  }
}
