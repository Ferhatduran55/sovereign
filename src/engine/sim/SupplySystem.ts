/** Supply lines, seasonal attrition, forage and encampment recovery. */
import { aggregateEdicts } from '../../shared/types/diplomacy';
import { clamp } from '../../shared/util/math';
import { armyTotal } from '../combat/ArmyTemplate';
import { provinceAt } from '../map/WorldGenerator';
import { isFriendly, seasonOf } from './WorldState';
import type { SimContext } from './WorldState';
import { SUPPLY_BALANCE as SB } from '../content/balance/supply';

export function dailySupply(ctx: SimContext): void {
  const w = ctx.world;
  const season = seasonOf(w);
  for (const a of w.armies) {
    const total = armyTotal(a);
    const pid = provinceAt(ctx.geo, a.x, a.z, Math.max(0, a.lastProvince));
    const p = pid >= 0 ? w.provinces[pid] : undefined;
    const home = !a.isRebel && p !== undefined && p.owner >= 0 && p.controller >= 0 && isFriendly(w, a.owner, p.controller) && isFriendly(w, a.owner, p.owner);
    const realm = a.owner >= 0 ? w.realms[a.owner] : undefined;
    const fx = realm ? aggregateEdicts(realm.edicts) : null;
    const camp = a.stance === 'camp' || a.stance === 'idle' || a.stance === 'siege';
    if (home && realm) {
      const need = total * SB.homeNeedPerMan;
      if (realm.supplies > need) {
        realm.supplies -= need;
        a.supplies = clamp(a.supplies + (camp ? SB.homeRecoverCamp : SB.homeRecoverMarch), 0, 1);
      } else a.supplies = clamp(a.supplies + SB.homeTrickle, 0, 1);
      if (p && p.buildings.roads > 0) a.supplies = clamp(a.supplies + SB.roadRecoverPerLevel * p.buildings.roads, 0, 1);
    } else {
      const forage = p ? (p.prosperity / 100) * SB.foreignForageFromProsperity : 0;
      const cons = SB.foreignConsumptionBase + total * SB.foreignConsumptionPerMan - forage - (camp ? SB.foreignCampRelief : 0);
      a.supplies = clamp(a.supplies - cons * (fx ? 1 - fx.supplyMul * 0.5 : 1), 0, 1);
    }
    // seasonal attrition
    let attr = 0;
    if (a.supplies < 0.15) attr += SB.attritionLowSupply;
    if (!home && season === 'winter') {
      const h = ctx.geo.hf.getHeight(a.x, a.z);
      attr += SB.attritionWinterBase * (1 + h * SB.attritionWinterPerHeight);
      const rw = ctx.world.weather[regionIndex(a.x, a.z)];
      if (rw && rw.kind === 'snow') attr += SB.attritionSnow;
    }
    if (attr > 0 && total > 0) {
      for (const s of a.slots) s.count = Math.max(0, Math.floor(s.count * (1 - attr)));
    }
    // organization recovery
    if (a.battle < 0 && a.stance !== 'rout') {
      const rec = home ? (camp ? SB.orgRecoverHomeCamp : SB.orgRecoverHomeMarch) : camp ? SB.orgRecoverForeignCamp : SB.orgRecoverForeignMarch;
      a.organization = clamp(a.organization + rec * (a.supplies > SB.orgSuppliesHealtyThreshold ? 1 : -0.6), 0, 1);
      a.morale = clamp(a.morale + (a.supplies > SB.orgSuppliesHealtyThreshold ? SB.moraleRecover : SB.moraleStarveLoss), 0.05, 1);
    }
  }
}

export function regionIndex(x: number, z: number): number {
  const gx = clamp(Math.floor((x / 1600) * 4), 0, 3);
  const gz = clamp(Math.floor((z / 1600) * 4), 0, 3);
  return gz * 4 + gx;
}

export function monthlySupply(ctx: SimContext): void {
  const w = ctx.world;
  for (const p of w.provinces) {
    p.supply = clamp(SB.provinceSupplyBase + p.prosperity * SB.provinceSupplyPerProsperity + p.buildings.roads * SB.provinceSupplyPerRoads + p.buildings.irrigation * SB.provinceSupplyPerIrrigation, 0, 100);
  }
  for (const r of w.realms) {
    if (!r.alive) continue;
    const fx = aggregateEdicts(r.edicts);
    let gain = 0;
    for (const p of w.provinces) if (p.owner === r.id && p.controller === r.id) gain += p.supply * SB.realmGainPerProvinceSupply;
    r.supplies = Math.min(SB.realmSupplyCap, r.supplies + gain * (1 + fx.supplyMul));
  }
}
