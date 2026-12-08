/** Supply lines, seasonal attrition, forage and encampment recovery. */
import { aggregateEdicts } from '../../types/diplomacy';
import { clamp } from '../util/math';
import { armyTotal } from '../combat/ArmyTemplate';
import { provinceAt } from '../map/WorldGenerator';
import { isFriendly, seasonOf } from './WorldState';
import type { SimContext } from './WorldState';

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
      const need = total * 0.0006;
      if (realm.supplies > need) {
        realm.supplies -= need;
        a.supplies = clamp(a.supplies + (camp ? 0.16 : 0.08), 0, 1);
      } else a.supplies = clamp(a.supplies + 0.02, 0, 1);
      if (p && p.buildings.roads > 0) a.supplies = clamp(a.supplies + 0.02 * p.buildings.roads, 0, 1);
    } else {
      const forage = p ? (p.prosperity / 100) * 0.012 : 0;
      const cons = 0.026 + total / 90000 - forage - (camp ? 0.008 : 0);
      a.supplies = clamp(a.supplies - cons * (fx ? 1 - fx.supplyMul * 0.5 : 1), 0, 1);
    }
    // seasonal attrition
    let attr = 0;
    if (a.supplies < 0.15) attr += 0.005;
    if (!home && season === 'winter') {
      const h = ctx.geo.hf.getHeight(a.x, a.z);
      attr += 0.0016 * (1 + h / 60);
      const rw = ctx.world.weather[regionIndex(a.x, a.z)];
      if (rw && rw.kind === 'snow') attr += 0.0012;
    }
    if (attr > 0 && total > 0) {
      for (const s of a.slots) s.count = Math.max(0, Math.floor(s.count * (1 - attr)));
    }
    // organization recovery
    if (a.battle < 0 && a.stance !== 'rout') {
      const rec = home ? (camp ? 0.02 : 0.008) : camp ? 0.008 : -0.002;
      a.organization = clamp(a.organization + rec * (a.supplies > 0.3 ? 1 : -0.6), 0, 1);
      a.morale = clamp(a.morale + (a.supplies > 0.3 ? 0.004 : -0.01), 0.05, 1);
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
    p.supply = clamp(20 + p.prosperity * 0.4 + p.buildings.roads * 12 + p.buildings.irrigation * 8, 0, 100);
  }
  for (const r of w.realms) {
    if (!r.alive) continue;
    const fx = aggregateEdicts(r.edicts);
    let gain = 0;
    for (const p of w.provinces) if (p.owner === r.id && p.controller === r.id) gain += p.supply * 0.35;
    r.supplies = Math.min(3000, r.supplies + gain * (1 + fx.supplyMul));
  }
}
