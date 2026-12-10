/** Smart couriers & caravans: fastest/safest routing, dynamic rerouting and contextual interception. */
import type { BuildingId } from '../../shared/types/world';
import type { Courier, CourierPayload, CourierTask, OrderKind, RouteMode, UnitType } from '../../shared/types/entities';
import { TICKS_PER_DAY } from '../../shared/types/world';
import { aggregateEdicts } from '../../data/edicts';
import { clamp } from '../../shared/util/math';
import { armyRecon, armyTotal } from '../combat/ArmyTemplate';
import { raiseArmy, recruitUnits } from '../combat/ArmyManager';
import { provinceAt } from '../map/WorldGenerator';
import { collectTax, recalcRealms, tryInvest } from './EconomySystem';
import { arriveTax } from './TaxSystem';
import { constructBridge, constructRoad, migrateVillage } from './SettlementSystem';
import { appointGovernor, establishDivan, setDivanDirective } from './VassalGovernance';
import { atWar, emit, isFriendly, newId, seasonOf, stepAlong } from './WorldState';
import type { SimContext } from './WorldState';

export interface CourierRequest {
  kind: CourierPayload;
  from: number;
  to: number;
  gold: number;
  manpower: number;
  armyId: number;
  mode: RouteMode;
  invest: string;
  tasks?: CourierTask[];
}

/** True when this calculation represents a remote guest with fog still enabled. */
function usesGuestVision(ctx: SimContext, realmId: number): boolean {
  const world = ctx.world;
  return world.sandbox.fogOfWar && (
    ctx.guestRealmId === realmId || (realmId !== world.playerRealm && world.realms[realmId]?.isPlayer === true)
  );
}

function provinceIsVisibleTo(ctx: SimContext, realmId: number, provinceId: number): boolean {
  return ctx.world.vision?.[realmId]?.current[provinceId] === true;
}

/** Per-province danger map. Guest-safe routes use only current or last-known public intel. */
export function riskGridFor(ctx: SimContext, realm: number): Float32Array {
  const w = ctx.world;
  const guestLimited = usesGuestVision(ctx, realm);
  // A remote seat can be AI-controlled before join and human-controlled later in the same tick;
  // never reuse a full-information AI grid for the guest-scoped route calculation.
  const cacheKey = realm + (guestLimited ? 8 : 0);
  const hit = ctx.riskCache.get(cacheKey);
  if (hit && w.tick - hit.tick < 30) return hit.grid;
  const memory = guestLimited ? w.vision?.[realm] : undefined;
  const prov = new Float32Array(w.provinces.length);
  for (const p of w.provinces) {
    if (guestLimited && memory?.current[p.id] !== true) {
      if (memory?.explored[p.id] !== true) continue;
      const knownOwner = memory.lastKnownOwner[p.id] ?? -2;
      if (knownOwner === -2 || (knownOwner >= 0 && isFriendly(w, realm, knownOwner))) continue;
      // No current controller/building details are available for explored-but-unseen land.
      prov[p.id] = knownOwner < 0 ? 0.7 : atWar(w, realm, knownOwner) ? 0.35 : 0.05;
      continue;
    }
    const owner = p.controller;
    if (owner >= 0 && isFriendly(w, realm, owner)) continue;
    prov[p.id] = owner < 0 ? 0.7 : atWar(w, realm, owner) ? 0.35 + 0.02 * p.development + 0.08 * p.buildings.watchtower : 0.05;
  }
  for (const a of w.armies) {
    if (a.owner === realm || !atWar(w, realm, a.owner) || (guestLimited && !provinceIsVisibleTo(ctx, realm, a.lastProvince))) continue;
    for (const g of ctx.geo.provinces) {
      const d = Math.hypot(g.x - a.x, g.z - a.z);
      if (d < 95) prov[g.id] = Math.min(1, prov[g.id]! + (1 - d / 95) * 0.6 * a.organization);
    }
  }
  for (const b of w.battles) {
    if (guestLimited && !provinceIsVisibleTo(ctx, realm, b.province)) continue;
    prov[b.province] = Math.min(1, (prov[b.province] ?? 0) + 0.6);
  }
  const grid = ctx.pf.buildRiskGrid(prov, hit?.grid);
  ctx.riskCache.set(cacheKey, { tick: w.tick, grid });
  return grid;
}

export function interceptionRisk(ctx: SimContext, c: Courier, x: number, z: number): number {
  const w = ctx.world;
  const pid = provinceAt(ctx.geo, x, z, Math.max(0, c.dest));
  const p = pid >= 0 ? w.provinces[pid] : undefined;
  if (!p) return 0;
  const g = ctx.geo.provinces[pid]!;
  const guestLimited = usesGuestVision(ctx, c.owner);
  const currentlyVisible = provinceIsVisibleTo(ctx, c.owner, pid);
  const privatelyKnownHome = p.owner === c.owner && p.controller === c.owner;
  const hiddenState = guestLimited && !currentlyVisible && !privatelyKnownHome;
  const knownOwner = hiddenState
    ? ctx.world.vision?.[c.owner]?.explored[pid]
      ? ctx.world.vision[c.owner]!.lastKnownOwner[pid] ?? -2
      : -2
    : p.controller;
  const development = hiddenState ? 0 : p.development;
  const watchtower = hiddenState ? 0 : p.buildings.watchtower;
  let war = 0;
  if (knownOwner === -2) war = 0.12;
  else if (knownOwner < 0) war = 1;
  else if (isFriendly(w, c.owner, knownOwner)) war = 0;
  else if (atWar(w, c.owner, knownOwner)) war = 1;
  else war = 0.12;
  let risk = 0.01 + war * (0.03 + 0.012 * development + 0.05 * watchtower);
  for (const a of w.armies) {
    if (a.owner === c.owner || !atWar(w, c.owner, a.owner) ||
        (guestLimited && !provinceIsVisibleTo(ctx, c.owner, a.lastProvince))) continue;
    const d = Math.hypot(a.x - x, a.z - z);
    if (d > 55) continue;
    risk += (1 - d / 55) * 0.28 * a.organization * (1 + armyRecon(a) * 1.3);
  }
  risk *= 1 - 0.35 * g.forest - (g.biome === 'hills' || g.biome === 'mountain' ? 0.12 : 0);
  risk *= 1 - c.escort / (c.escort + 300);
  return clamp(risk, 0, 0.9);
}

export function sendCourier(ctx: SimContext, owner: number, req: CourierRequest, caravan = false): Courier | null {
  const w = ctx.world;
  const A = ctx.geo.provinces[req.from];
  const B = ctx.geo.provinces[req.to];
  const realm = w.realms[owner];
  if (!A || !B || !realm) return null;
  if (req.gold > realm.gold || req.manpower > realm.manpower) return null;
  const season = seasonOf(w);
  const risk = req.mode === 'safest' ? riskGridFor(ctx, owner) : null;
  const path = ctx.pf.findPath({ x: A.x, z: A.z }, { x: B.x, z: B.z }, { mode: req.mode, season, risk });
  if (!path) {
    emit(ctx, 'unreachable', owner, {}, 'warn');
    return null;
  }
  realm.gold -= req.gold;
  realm.manpower -= req.manpower;
  const speed = caravan ? 24 : 40;
  const c: Courier = {
    id: newId(w), type: caravan ? 'caravan' : 'courier', owner, payload: req.kind, x: A.x, z: A.z, heading: 0, path, origin: req.from, dest: req.to,
    gold: req.gold, manpower: req.manpower, invest: req.invest, armyId: req.armyId, mode: req.mode, speed, eta: 0, risk: 0, escort: caravan ? 40 : 0, reroutes: 0,
    trade: false, tradePartner: -1, startTick: w.tick, tasks: req.tasks ?? [],
  };
  c.eta = ctx.pf.estimateDays({ x: c.x, z: c.z }, path, speed, season);
  w.couriers.push(c);
  return c;
}

export function spawnTradeCaravan(ctx: SimContext, from: number, to: number): void {
  const w = ctx.world;
  const pick = (realm: number): number => {
    let best = -1;
    let bv = -1;
    for (const p of w.provinces) if (p.owner === realm && p.controller === realm && ctx.geo.provinces[p.id]!.settlement === 'city' && p.prosperity > bv) {
      bv = p.prosperity;
      best = p.id;
    }
    return best;
  };
  const a = pick(from);
  const b = pick(to);
  if (a < 0 || b < 0) return;
  const c = sendCourier(ctx, from, { kind: 'gold', from: a, to: b, gold: 0, manpower: 0, armyId: -1, mode: 'safest', invest: '' }, true);
  if (c) {
    c.trade = true;
    c.tradePartner = to;
  }
}

function arrive(ctx: SimContext, c: Courier): void {
  const w = ctx.world;
  const realm = w.realms[c.owner];
  const dest = w.provinces[c.dest]!;
  const destGeo = ctx.geo.provinces[c.dest]!;
  if (!realm) return;
  if (c.trade) {
    const fx = aggregateEdicts(realm.edicts);
    const gain = (12 + Math.hypot(destGeo.x - ctx.geo.provinces[c.origin]!.x, destGeo.z - ctx.geo.provinces[c.origin]!.z) / 18) * (1 + fx.tradeMul);
    realm.gold += gain;
    const partner = w.realms[c.tradePartner];
    if (partner) partner.gold += gain * 0.7;
    dest.tradeFlow = Math.min(10, dest.tradeFlow + 1.5);
    const o = w.provinces[c.origin]!;
    o.tradeFlow = Math.min(10, o.tradeFlow + 1);
    emit(ctx, 'courier', c.owner, { payload: 'trade', gold: Math.round(gain), province: destGeo.name }, 'good', { province: c.dest });
    return;
  }
  if (c.tasks && c.tasks.length > 0) {
    for (const task of c.tasks) {
      switch (task.kind) {
        case 'collectTax': {
          // Assessment: the gold lands in the province's heldTax. A treasury caravan carries it from
          // there — the courier that assessed it is not the courier that delivers it.
          const gold = collectTax(ctx, c.owner, c.dest, true);
          if (gold > 0) emit(ctx, 'tax', c.owner, { gold: Math.round(gold) }, 'good', { province: c.dest });
          break;
        }
        case 'holdCourt': {
          const cost = 30 + dest.unrest * 1.5;
          if (dest.owner === c.owner && realm.gold >= cost) {
            realm.gold -= cost;
            dest.unrest = Math.max(0, dest.unrest - Math.min(14, 4 + dest.unrest * 0.4));
            dest.loyalty = Math.min(100, dest.loyalty + 5);
            realm.prestige += 1;
            emit(ctx, 'court', c.owner, { province: destGeo.name }, 'good', { province: c.dest });
          }
          break;
        }
        case 'governor':
          appointGovernor(ctx, c.owner, c.dest);
          break;
        case 'invest':
          tryInvest(ctx, c.owner, c.dest, task.building, 'courier', false);
          break;
        case 'recruit':
          recruitUnits(ctx, c.owner, c.dest, task.unit, task.count);
          break;
        case 'raiseArmy':
          raiseArmy(ctx, c.owner, c.dest);
          break;
        case 'armyOrder': {
          const a = w.armies.find((x) => x.id === task.armyId);
          if (a && a.owner === c.owner) {
            a.order = { kind: task.order, province: c.dest, entity: -1, ax: destGeo.x, az: destGeo.z };
            if (a.order.kind === 'besiege' || a.order.kind === 'hunt') a.stance = 'march';
          }
          break;
        }
        case 'divanDirective':
          setDivanDirective(ctx, c.owner, task.focus, task.autoTax, task.autoBuild, task.autoRecruit, task.budgetReserve);
          break;
        case 'moveDivan':
          establishDivan(ctx, c.owner, c.dest);
          break;
        case 'migrateVillage':
          migrateVillage(ctx, c.owner, c.dest, task.to);
          break;
        case 'buildRoad':
          constructRoad(ctx, c.owner, c.dest, task.to);
          break;
        case 'buildBridge':
          constructBridge(ctx, c.owner, c.dest, task.x, task.z);
          break;
        case 'buildRoadAt':
          constructRoad(ctx, c.owner, { x: task.ax, z: task.az }, { x: task.bx, z: task.bz });
          break;
      }
    }
    recalcRealms(ctx);
    emit(ctx, 'courier', c.owner, { payload: c.payload, province: destGeo.name, gold: Math.round(c.gold) }, 'info', { province: c.dest });
    return;
  }
  switch (c.payload) {
    case 'tax':
      // The treasury run: this is the only path by which assessed tax becomes spendable gold.
      arriveTax(ctx, c.owner, c.gold, c.dest);
      break;
    case 'gold':
      if (c.invest && tryInvest(ctx, c.owner, c.dest, c.invest as BuildingId, 'courier', true)) break;
      if (dest.owner === c.owner) dest.prosperity = Math.min(dest.prosperityCap, dest.prosperity + c.gold / 25);
      else realm.gold += c.gold;
      break;
    case 'order': {
      if (c.invest.startsWith('cmd:')) {
        const [, cmd, arg1, arg2] = c.invest.split(':');
        if (cmd === 'collectTax') {
          const gold = collectTax(ctx, c.owner, c.dest, true);
          recalcRealms(ctx);
          emit(ctx, 'tax', c.owner, { gold: Math.round(gold) }, 'good', { province: c.dest });
        } else if (cmd === 'holdCourt') {
          const cost = 30 + dest.unrest * 1.5;
          if (dest.owner === c.owner && realm.gold >= cost) {
            realm.gold -= cost;
            dest.unrest = Math.max(0, dest.unrest - Math.min(14, 4 + dest.unrest * 0.4));
            dest.loyalty = Math.min(100, dest.loyalty + 5);
            realm.prestige += 1;
            emit(ctx, 'court', c.owner, { province: destGeo.name }, 'good', { province: c.dest });
          }
        } else if (cmd === 'governor') {
          appointGovernor(ctx, c.owner, c.dest);
        } else if (cmd === 'raiseArmy') {
          raiseArmy(ctx, c.owner, c.dest);
        } else if (cmd === 'recruit' && arg1) {
          recruitUnits(ctx, c.owner, c.dest, arg1 as UnitType, Number(arg2) || 100);
        }
        break;
      }
      const a = w.armies.find((x) => x.id === c.armyId);
      if (a && a.owner === c.owner) {
        a.order = { kind: (c.invest || 'defend') as OrderKind, province: c.dest, entity: -1, ax: destGeo.x, az: destGeo.z };
        if (a.order.kind === 'besiege' || a.order.kind === 'hunt') a.stance = 'march';
      }
      break;
    }
    case 'reinforce': {
      const a = w.armies.find((x) => x.id === c.armyId && Math.hypot(x.x - destGeo.x, x.z - destGeo.z) < 60);
      if (a && a.slots.length) {
        const per = c.manpower / a.slots.length;
        for (const s of a.slots) {
          s.count += Math.round(per);
          s.maxCount = Math.max(s.maxCount, s.count);
        }
      } else dest.garrison += c.manpower;
      break;
    }
    case 'report':
      break;
  }
  emit(ctx, 'courier', c.owner, { payload: c.payload, province: destGeo.name, gold: Math.round(c.gold) }, 'info', { province: c.dest });
}

export function tickCouriers(ctx: SimContext): void {
  const w = ctx.world;
  const season = seasonOf(w);
  for (let i = w.couriers.length - 1; i >= 0; i--) {
    const c = w.couriers[i]!;
    const factor = 1 / ctx.pf.costAt(c.x, c.z, season);
    const done = stepAlong(c, (c.speed * factor) / TICKS_PER_DAY);
    if (done) {
      w.couriers.splice(i, 1);
      arrive(ctx, c);
      continue;
    }
    if ((w.tick + c.id) % TICKS_PER_DAY === 0) {
      c.risk = interceptionRisk(ctx, c, c.x, c.z);
      let ahead = 0;
      let px = c.x;
      let pz = c.z;
      let blocked = false;
      const guestLimited = usesGuestVision(ctx, c.owner);
      for (const p of c.path) {
        ahead += Math.hypot(p.x - px, p.z - pz);
        px = p.x;
        pz = p.z;
        for (const a of w.armies) {
          if (atWar(w, c.owner, a.owner) && (!guestLimited || provinceIsVisibleTo(ctx, c.owner, a.lastProvince)) &&
              Math.hypot(a.x - p.x, a.z - p.z) < 28) blocked = true;
        }
        if (blocked || ahead > 90) break;
      }
      if (blocked && c.reroutes < 4) {
        const dest = ctx.geo.provinces[c.dest]!;
        const np = ctx.pf.findPath({ x: c.x, z: c.z }, { x: dest.x, z: dest.z }, { mode: 'safest', season, risk: riskGridFor(ctx, c.owner) });
        if (np) {
          c.path = np;
          c.mode = 'safest';
          c.reroutes++;
        }
      }
      c.eta = ctx.pf.estimateDays({ x: c.x, z: c.z }, c.path, c.speed, season);
      if (ctx.rng.chance(interceptionRisk(ctx, c, c.x, c.z) * 0.5)) {
        let thief = -1;
        let bd = 80;
        for (const a of w.armies) {
          if (a.owner === c.owner || !atWar(w, c.owner, a.owner) || armyTotal(a) === 0) continue;
          const d = Math.hypot(a.x - c.x, a.z - c.z);
          if (d < bd) {
            bd = d;
            thief = a.owner;
          }
        }
        if (thief >= 0 && c.gold > 0) w.realms[thief]!.gold += c.gold;
        emit(ctx, c.type === 'caravan' ? 'caravanLost' : 'courierLost', c.owner, { payload: c.payload, gold: Math.round(c.gold) }, 'bad', { other: thief });
        w.couriers.splice(i, 1);
      }
    }
  }
}
