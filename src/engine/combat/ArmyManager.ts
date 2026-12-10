/** Multi-army management: orders, free-form movement, corps, merge/split, Bannerlord-style assembly & autonomous stances. */
import type { Army, ArmyOrder, BattleLine, OrderKind, PresetId, RouteMode, Stance, UnitType } from '../../shared/types/entities';
import { aggregateEdicts } from '../../data/edicts';
import { TICKS_PER_DAY } from '../../shared/types/world';
import type { Vec2 } from '../../shared/types/world';
import { clamp } from '../../shared/util/math';
import { provinceAt } from '../map/WorldGenerator';
import { riskGridFor } from '../sim/CourierSystem';
import { atWar, emit, isFriendly, makeCharacter, newId, seasonOf } from '../sim/WorldState';
import type { SimContext } from '../sim/WorldState';
import { applyPreset, armyPower, armySpeed, armyTotal, autoBalance, buildArmy, emptyOrder, makeSlots, recruitCost } from './ArmyTemplate';
import { CORPS_BALANCE, DOCTRINE_BALANCE } from '../content/balance/doctrine';

export const BASE_SPEED = 17; // world units per day on open ground
export const SUMMON_SPACING = 9;

export function findArmy(ctx: SimContext, id: number): Army | undefined {
  return ctx.world.armies.find((a) => a.id === id);
}

function usesGuestVision(ctx: SimContext, realmId: number): boolean {
  const world = ctx.world;
  return world.sandbox.fogOfWar && (
    ctx.guestRealmId === realmId || (realmId !== world.playerRealm && world.realms[realmId]?.isPlayer === true)
  );
}

function provinceVisibleTo(ctx: SimContext, realmId: number, provinceId: number): boolean {
  return ctx.world.vision?.[realmId]?.current[provinceId] === true;
}

function planPath(ctx: SimContext, a: Army, x: number, z: number, mode: RouteMode): Vec2[] | null {
  const risk = mode === 'safest' ? riskGridFor(ctx, a.owner) : null;
  return ctx.pf.findPath({ x: a.x, z: a.z }, { x, z }, { mode, season: seasonOf(ctx.world), risk });
}

/** Mid-march redirection: always recomputes the optimal topographic path from the army's live position. */
export function orderMove(ctx: SimContext, owner: number, ids: number[], x: number, z: number, append: boolean, mode: RouteMode): void {
  for (const id of ids) {
    const a = findArmy(ctx, id);
    if (!a || a.owner !== owner || a.battle >= 0) continue;
    const startFrom = append && a.path.length > 0 ? a.path[a.path.length - 1]! : { x: a.x, z: a.z };
    const risk = mode === 'safest' ? riskGridFor(ctx, a.owner) : null;
    const path = ctx.pf.findPath(startFrom, { x, z }, { mode, season: seasonOf(ctx.world), risk });
    if (!path) {
      emit(ctx, 'unreachable', owner, { army: a.name }, 'warn');
      continue;
    }
    a.attachedTo = -1;
    a.summonTo = -1;
    a.routeMode = mode;
    a.path = append ? [...a.path, ...path] : path;
    a.stance = 'march';
    a.order = { ...a.order, kind: append ? a.order.kind : 'none' };
    a.stuckTicks = 0;
  }
}

export function orderStop(ctx: SimContext, owner: number, ids: number[]): void {
  for (const id of ids) {
    const a = findArmy(ctx, id);
    if (!a || a.owner !== owner || a.battle >= 0) continue;
    a.path = [];
    a.stance = 'idle';
    a.order = emptyOrder();
    a.summonTo = -1;
  }
}

export function setStance(ctx: SimContext, owner: number, ids: number[], stance: Stance): void {
  for (const id of ids) {
    const a = findArmy(ctx, id);
    if (!a || a.owner !== owner || a.battle >= 0 || a.stance === 'rout') continue;
    a.path = [];
    a.stance = stance;
  }
}

export function setOrder(ctx: SimContext, owner: number, ids: number[], kind: OrderKind, province: number, entity: number): void {
  // If the player commanded a grouped army, the corps takes the order: that is what makes a corps a
  // formation. Write it to the corps record first, then to every member it still has.
  // Snapshot the ids first: expanding a list while iterating it is how a formation order turns into
  // an infinite loop on a corps whose members point at each other.
  const commanded = [...ids];
  const touched = new Set<number>();
  for (const id of commanded) {
    const a = findArmy(ctx, id);
    if (a && a.owner === owner && a.battle < 0 && a.corps >= 0) touched.add(a.corps);
  }
  for (const cid of touched) {
    const corps = ctx.world.corps.find((c) => c.id === cid);
    if (!corps) continue;
    // The corps remembers the order: that is what lets a detached member fall back into the
    // formation instead of standing there wondering.
    const g = province >= 0 ? ctx.geo.provinces[province] : undefined;
    corps.order = { kind, province, entity, ax: g ? g.x : 0, az: g ? g.z : 0 };
    // Only the *leader* inherits it, because the leader is the one who executes a formation order.
    // Handing it to every member armed distant armies with the same `besiege` target they were not
    // standing at, and a siege stayed "held" by a corps riding towards it from across the map.
    // Members follow the leader instead — `applyCorpsOrder` paths them there.
    const leader = corps.armyIds.find((id) => {
      const army = findArmy(ctx, id);
      return army?.owner === owner && army.battle < 0;
    });
    if (leader !== undefined && !ids.includes(leader)) ids.push(leader);
  }

  for (const id of ids) {
    const a = findArmy(ctx, id);
    if (!a || a.owner !== owner || a.battle >= 0 || a.stance === 'rout') continue;
    const g = province >= 0 ? ctx.geo.provinces[province] : undefined;
    const prov = g ? province : provinceAt(ctx.geo, a.x, a.z, 0);
    const pg = ctx.geo.provinces[Math.max(0, prov)]!;
    a.order = { kind, province: prov, entity, ax: g ? g.x : a.x, az: g ? g.z : a.z };
    if (kind === 'none') continue;
    a.path = [];
    a.stance = kind === 'patrol' ? 'patrol' : kind === 'defend' ? 'defend' : kind === 'hunt' ? 'hunt' : kind === 'raid' ? 'raid' : kind === 'escort' ? 'escort' : 'march';
    if (kind === 'defend' || kind === 'patrol') {
      a.order.ax = g ? g.x : pg.x;
      a.order.az = g ? g.z : pg.z;
    }
  }
}

export function mergeArmies(ctx: SimContext, owner: number, ids: number[]): boolean {
  const list = ids.map((i) => findArmy(ctx, i)).filter((a): a is Army => !!a && a.owner === owner && a.battle < 0);
  if (list.length < 2) return false;
  list.sort((a, b) => armyTotal(b) - armyTotal(a));
  const main = list[0]!;
  for (const o of list.slice(1)) {
    if (Math.hypot(o.x - main.x, o.z - main.z) > 45) continue;
    for (const s of o.slots) {
      const same = main.slots.find((m) => m.type === s.type && m.line === s.line);
      if (same) {
        same.xp = (same.xp * same.count + s.xp * s.count) / Math.max(1, same.count + s.count);
        same.count += s.count;
        same.maxCount += s.maxCount;
      } else main.slots.push(s);
    }
    main.organization = Math.min(main.organization, o.organization);
    if (o.isHero) {
      main.isHero = true;
      main.commander = o.commander;
      const r = ctx.world.realms[owner];
      if (r) r.heroArmyId = main.id;
    }
    removeArmy(ctx, o.id);
  }
  return true;
}

export function splitArmy(ctx: SimContext, owner: number, id: number, slotIds: number[]): boolean {
  const a = findArmy(ctx, id);
  if (!a || a.owner !== owner || a.battle >= 0 || armyTotal(a) < 2) return false;
  let moved: typeof a.slots;
  if (slotIds.length === 0 || slotIds.length >= a.slots.length) {
    moved = [];
    for (const s of a.slots) {
      if (s.count < 2) continue;
      const take = Math.floor(s.count / 2);
      s.count -= take;
      s.maxCount = Math.max(s.count, s.maxCount - take);
      moved.push({ ...s, id: newId(ctx.world), count: take, maxCount: take });
    }
    if (moved.length === 0) return false;
  } else {
    moved = a.slots.filter((s) => slotIds.includes(s.id));
    if (moved.length === 0) return false;
    a.slots = a.slots.filter((s) => !slotIds.includes(s.id));
  }
  const realm = ctx.world.realms[owner];
  const m = makeCharacter(ctx.world, ctx.rng, 'marshal', realm ? realm.culture : 'feudal');
  const pos = ctx.pf.nearestWalkablePoint(a.x + 6, a.z + 6, seasonOf(ctx.world)) ?? { x: a.x, z: a.z };
  const n = buildArmy(newId(ctx.world), owner, m.name, pos.x, pos.z, moved, { name: m.name, title: 'marshal', skill: m.martial });
  n.organization = a.organization;
  n.morale = a.morale;
  n.supplies = a.supplies;
  ctx.world.armies.push(n);
  return true;
}

export function setArmyPreset(ctx: SimContext, owner: number, id: number, preset: PresetId): void {
  const a = findArmy(ctx, id);
  if (a && a.owner === owner) applyPreset(a.slots, preset);
}
export function balanceArmy(ctx: SimContext, owner: number, id: number): void {
  const a = findArmy(ctx, id);
  if (a && a.owner === owner) autoBalance(a.slots);
}
export function moveSlot(ctx: SimContext, owner: number, id: number, slotId: number, line: BattleLine): void {
  const a = findArmy(ctx, id);
  const s = a?.slots.find((x) => x.id === slotId);
  if (a && s && a.owner === owner) s.line = line;
}
export function lockArmies(ctx: SimContext, owner: number, ids: number[], locked: boolean): void {
  for (const id of ids) {
    const a = findArmy(ctx, id);
    if (a && a.owner === owner) a.locked = locked;
  }
}

export function assignCorps(ctx: SimContext, owner: number, key: number, ids: number[]): void {
  const w = ctx.world;
  w.corps = w.corps.filter((c) => !(c.owner === owner && c.key === key));
  for (const c of w.corps) c.armyIds = c.armyIds.filter((i) => !ids.includes(i));
  w.corps = w.corps.filter((c) => c.armyIds.length > 0);
  for (const a of w.armies) if (ids.includes(a.id) && a.owner === owner) a.corps = -1;
  const valid = ids.filter((i) => findArmy(ctx, i)?.owner === owner);
  if (valid.length === 0) return;
  const corps = { id: newId(w), owner, name: String(key), key, armyIds: valid, order: emptyOrder() };
  w.corps.push(corps);
  for (const i of valid) findArmy(ctx, i)!.corps = corps.id;
}


/**
 * Drive one army's behaviour as a member of its corps.
 *
 * The leader (the first living member) carries the formation order. Every other member paths to the
 * leader instead of to the order's target, so the formation moves as a body — a member that took a
 * different route converges on the leader rather than fighting its own war. A member that falls past
 * `dropLag` is detached so the corps can never be stalled by one straggler.
 */
function applyCorpsOrder(ctx: SimContext, a: Army): void {
  const w = ctx.world;
  const corps = w.corps.find((c) => c.id === a.corps);
  if (!corps) {
    a.corps = -1;
    return;
  }
  if (!corps.armyIds.includes(a.id)) {
    a.corps = -1;
    return;
  }
  if (corps.order.kind === 'none') return;

  // The leader is the first member still in the field; if that is us, the order is already ours.
  const lead = corps.armyIds.map((id) => findArmy(ctx, id)).find((m) => m && m.owner === a.owner);
  if (!lead) return;
  if (lead.id === a.id) {
    // The leader executes the order; the members converge on the leader. `runOrder` is what turns a
    // kind+target into a path, and it is throttled like any autonomous order.
    if ((w.tick + a.id) % 10 === 0 && a.stance !== 'rout' && a.siege < 0) runOrder(ctx, a);
    return;
  }

  const gap = Math.hypot(a.x - lead.x, a.z - lead.z);
  if (gap > CORPS_BALANCE.dropLag) {
    // Cut loose rather than stall the corps for ever. It keeps its own order and rejoins on regroup.
    a.corps = -1;
    corps.armyIds = corps.armyIds.filter((id) => id !== a.id);
    return;
  }
  if (gap <= CORPS_BALANCE.maxLag) return;
  // Too far behind: head for the leader. This re-plans every tick on purpose — the leader is moving,
  // and a per-army `(tick + id) % 10` throttle would leave a follower standing still for up to ten
  // ticks while the gap grew. The corpus stays a formation only if it closes the gap immediately.
  const p = planPath(ctx, a, lead.x, lead.z, 'fastest');
  if (p) a.path = p;
  a.stance = a.stance === 'camp' || a.stance === 'ambush' ? a.stance : 'march';
}

export function removeArmy(ctx: SimContext, id: number): void {
  const w = ctx.world;
  delete w.battleStartOrg[id];
  w.armies = w.armies.filter((a) => a.id !== id);
  for (const a of w.armies) {
    if (a.attachedTo === id) a.attachedTo = -1;
    if (a.summonTo === id) a.summonTo = -1;
  }
  for (const c of w.corps) c.armyIds = c.armyIds.filter((i) => i !== id);
  w.corps = w.corps.filter((c) => c.armyIds.length > 0);
  for (const s of w.sieges) s.armyIds = s.armyIds.filter((i) => i !== id);
}

/**
 * Recruit `count` men of `unit` at a province.
 * `hostId` (optional) forces the recruits into an existing army — used by the AI to reinforce its
 * field armies instead of spawning a new one army per batch (Phase 3.1).
 */
export function recruitUnits(ctx: SimContext, owner: number, provId: number, unit: UnitType, count: number, hostId = -1): boolean {
  const w = ctx.world;
  const p = w.provinces[provId];
  const g = ctx.geo.provinces[provId];
  const r = w.realms[owner];
  if (!p || !g || !r || p.owner !== owner || p.controller !== owner) return false;
  const cost = recruitCost(unit, count);
  if (r.gold < cost.gold || r.manpower < cost.manpower) return false;
  r.gold -= cost.gold;
  r.manpower -= cost.manpower;
  const host =
    (hostId >= 0 ? w.armies.find((a) => a.id === hostId && a.owner === owner && a.battle < 0) : undefined) ??
    w.armies.find((a) => a.owner === owner && a.battle < 0 && Math.hypot(a.x - g.x, a.z - g.z) < 24 && !a.isHero);
  if (host) {
    const s = host.slots.find((x) => x.type === unit);
    if (s) {
      s.count += count;
      s.maxCount = Math.max(s.maxCount, s.count);
    } else host.slots.push({ id: newId(w), type: unit, count, maxCount: count, line: unit === 'archer' || unit === 'siege' ? 'rear' : unit === 'horseArcher' ? 'vanguard' : unit === 'cavalry' ? 'left' : 'center', xp: 0 });
  } else {
    const m = makeCharacter(w, ctx.rng, 'marshal', r.culture);
    const a = buildArmy(newId(w), owner, m.name, g.x + 8, g.z + 5, [{ id: newId(w), type: unit, count, maxCount: count, line: unit === 'archer' || unit === 'siege' ? 'rear' : 'center', xp: 0 }], { name: m.name, title: 'marshal', skill: m.martial });
    w.armies.push(a);
  }
  emit(ctx, 'recruit', owner, { unit, count, province: g.name }, 'good', { province: provId });
  return true;
}

export function raiseArmy(ctx: SimContext, owner: number, provId: number, scale = 0.45): Army | null {
  const w = ctx.world;
  const r = w.realms[owner];
  const g = ctx.geo.provinces[provId];
  const p = w.provinces[provId];
  if (!r || !g || !p || p.owner !== owner || p.controller !== owner) return null;
  const slots = makeSlots(r.culture, scale, () => newId(w), ['spear', 'infantry', 'archer', 'cavalry']);
  const total = slots.reduce((s, x) => s + x.count, 0);
  const gold = slots.reduce((s, x) => s + recruitCost(x.type, x.count).gold, 0);
  if (r.gold < gold || r.manpower < total) return null;
  r.gold -= gold;
  r.manpower -= total;
  const m = makeCharacter(w, ctx.rng, 'marshal', r.culture);
  const a = buildArmy(newId(w), owner, m.name, g.x + 7, g.z - 5, slots, { name: m.name, title: 'marshal', skill: m.martial });
  w.armies.push(a);
  emit(ctx, 'recruit', owner, { unit: 'army', count: total, province: g.name }, 'good', { province: provId });
  return a;
}

/** Bannerlord-style grand army assembly: summoned lords march to the lead and trail in a column. */
export function summonArmies(ctx: SimContext, owner: number, leadId: number, ids: number[]): void {
  const lead = findArmy(ctx, leadId);
  if (!lead || lead.owner !== owner) return;
  const w = ctx.world;
  const list = ids.length
    ? ids.map((i) => findArmy(ctx, i)).filter((a): a is Army => !!a)
    : w.armies.filter((a) => a.owner !== -1 && a.id !== leadId && isFriendly(w, owner, a.owner) && !a.isHero && a.battle < 0 && Math.hypot(a.x - lead.x, a.z - lead.z) < 700);
  for (const a of list) {
    if (a.id === leadId || a.battle >= 0 || !isFriendly(w, owner, a.owner) || a.attachedTo === leadId) continue;
    a.summonTo = leadId;
    a.order = emptyOrder();
    const path = planPath(ctx, a, lead.x, lead.z, 'fastest');
    if (path) {
      a.path = path;
      a.stance = 'march';
    }
  }
}

export function detachArmies(ctx: SimContext, owner: number, ids: number[]): void {
  for (const id of ids) {
    const a = findArmy(ctx, id);
    if (a && a.owner === owner) {
      a.attachedTo = -1;
      a.summonTo = -1;
      if (a.stance !== 'battle') a.stance = 'idle';
    }
  }
}

export function groupOf(ctx: SimContext, a: Army): Army[] {
  const leadId = a.attachedTo >= 0 ? a.attachedTo : a.id;
  return ctx.world.armies.filter((x) => x.id === leadId || x.attachedTo === leadId);
}

function nearestEnemy(ctx: SimContext, a: Army, maxD: number): Army | null {
  let best: Army | null = null;
  let bd = maxD;
  const guestLimited = usesGuestVision(ctx, a.owner);
  for (const b of ctx.world.armies) {
    if (b.id === a.id || !atWar(ctx.world, a.owner, b.owner) || b.immuneUntil > ctx.world.tick ||
        (guestLimited && !provinceVisibleTo(ctx, a.owner, b.lastProvince))) continue;
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d < bd) {
      bd = d;
      best = b;
    }
  }
  return best;
}

function randomNear(ctx: SimContext, x: number, z: number, r: number): Vec2 {
  for (let i = 0; i < 6; i++) {
    const ang = ctx.rng.range(0, Math.PI * 2);
    const d = ctx.rng.range(r * 0.3, r);
    const px = x + Math.cos(ang) * d;
    const pz = z + Math.sin(ang) * d;
    if (ctx.pf.isWalkable(px, pz)) return { x: px, z: pz };
  }
  return { x, z };
}

function runOrder(ctx: SimContext, a: Army): void {
  const w = ctx.world;
  const o = a.order;
  const mine = armyPower(a);
  const repath = (x: number, z: number): void => {
    const p = planPath(ctx, a, x, z, a.routeMode);
    if (p) a.path = p;
  };
  switch (o.kind) {
    case 'patrol': {
      const foe = nearestEnemy(ctx, a, 80);
      if (foe && armyPower(foe) < mine * 1.1) {
        repath(foe.x, foe.z);
        a.stance = 'hunt';
      } else if (a.path.length === 0) {
        const t = randomNear(ctx, o.ax, o.az, 70);
        repath(t.x, t.z);
        a.stance = 'patrol';
      }
      break;
    }
    case 'defend': {
      const foe = nearestEnemy(ctx, a, 70);
      if (foe && armyPower(foe) < mine * 1.05) {
        repath(foe.x, foe.z);
        a.stance = 'defend';
      } else if (Math.hypot(a.x - o.ax, a.z - o.az) > 20 && a.path.length === 0) repath(o.ax, o.az);
      break;
    }
    case 'hunt': {
      const foe = nearestEnemy(ctx, a, 420);
      if (foe && armyPower(foe) < mine * 1.25) repath(foe.x, foe.z);
      else if (!foe && a.path.length === 0 && Math.hypot(a.x - o.ax, a.z - o.az) > 30) repath(o.ax, o.az);
      a.stance = 'hunt';
      break;
    }
    case 'raid': {
      let tp = o.province >= 0 ? w.provinces[o.province] : undefined;
      if (!tp || !atWar(w, a.owner, tp.owner)) {
        tp = undefined;
        let bd = 1e9;
        const guestLimited = usesGuestVision(ctx, a.owner);
        for (const p of w.provinces) {
          if (p.owner < 0 || !atWar(w, a.owner, p.owner) || p.controller !== p.owner ||
              (guestLimited && !provinceVisibleTo(ctx, a.owner, p.id))) continue;
          const g = ctx.geo.provinces[p.id]!;
          const d = Math.hypot(g.x - a.x, g.z - a.z);
          if (d < bd) {
            bd = d;
            tp = p;
          }
        }
        if (tp) o.province = tp.id;
      }
      if (!tp) break;
      const g = ctx.geo.provinces[tp.id]!;
      if (Math.hypot(g.x - a.x, g.z - a.z) > 22) {
        if (a.path.length === 0) repath(g.x, g.z);
        a.stance = 'march';
      } else {
        a.stance = 'raid';
        tp.devastation = Math.min(60, tp.devastation + 0.5);
        tp.prosperity = Math.max(0, tp.prosperity - 0.9);
        const r = w.realms[a.owner];
        if (r) r.gold += tp.prosperity * 0.02;
      }
      break;
    }
    case 'besiege': {
      const target = w.provinces[o.province];
      // Phase 3.3: the order is complete once the province is ours (or the war with its holder is
      // over). Without this the army idles on the tile forever — 89% of besiege orders got stuck
      // this way, mostly on settlement 'none' wilderness that flips controller instantly.
      const settlement = target ? ctx.geo.provinces[target.id]!.settlement : 'none';
      const ours = !!target && target.owner === a.owner && target.controller === a.owner;
      // wilderness needs no siege: occupying it is enough (ownership changes at peace)
      const occupiedWild = !!target && settlement === 'none' && target.controller === a.owner;
      // an ally/overlord holding it for us also completes the order
      const alliedHold =
        !!target &&
        target.controller >= 0 &&
        target.controller !== a.owner &&
        isFriendly(w, a.owner, target.controller) &&
        !atWar(w, a.owner, target.owner);
      // a province of ours in open rebellion stays a valid target — never abandon that siege
      const done = !target || ours || occupiedWild || alliedHold;
      if (done) {
        a.order = { ...o, kind: 'none' };
        if (a.stance === 'march') a.stance = 'idle';
        break;
      }
      const g = ctx.geo.provinces[o.province];
      if (g && Math.hypot(g.x - a.x, g.z - a.z) > 15 && a.path.length === 0 && a.siege < 0) repath(g.x, g.z);
      break;
    }
    case 'escort': {
      const lead = findArmy(ctx, o.entity);
      if (lead && Math.hypot(lead.x - a.x, lead.z - a.z) > 28 && (a.path.length === 0 || w.tick % 30 === 0)) repath(lead.x, lead.z);
      a.stance = 'escort';
      break;
    }
    default:
  }
}

export function tickArmies(ctx: SimContext): void {
  const w = ctx.world;
  const season = seasonOf(w);
  for (const a of w.armies) {
    a.lastProvince = Math.max(0, provinceAt(ctx.geo, a.x, a.z, Math.max(0, a.lastProvince)));
    if (a.battle >= 0) continue;
    const realm = a.owner >= 0 ? w.realms[a.owner] : undefined;
    const fx = realm ? aggregateEdicts(realm.edicts) : null;
    const speedBase = BASE_SPEED * armySpeed(a, realm ? realm.culture : 'feudal') * (fx ? 1 + fx.speedMul : 1) * w.sandbox.speedMul * (0.65 + 0.35 * a.organization) * (a.doctrine === 'forcedMarch' && a.doctrineUntil > w.tick ? DOCTRINE_BALANCE.marchSpeedMul : 1);
    // assembly: attached armies trail in column behind the lead
    if (a.attachedTo >= 0) {
      const lead = findArmy(ctx, a.attachedTo);
      if (!lead) {
        a.attachedTo = -1;
        continue;
      }
      const sibs = w.armies.filter((x) => x.attachedTo === lead.id).sort((p, q) => p.id - q.id);
      const rank = sibs.findIndex((x) => x.id === a.id) + 1;
      const tx = lead.x - Math.cos(lead.heading) * rank * SUMMON_SPACING;
      const tz = lead.z - Math.sin(lead.heading) * rank * SUMMON_SPACING;
      const dx = tx - a.x;
      const dz = tz - a.z;
      const d = Math.hypot(dx, dz);
      const step = Math.min(d, (speedBase * 1.25) / TICKS_PER_DAY);
      if (d > 0.01) {
        const nx = a.x + (dx / d) * step;
        const nz = a.z + (dz / d) * step;
        if (ctx.pf.isWalkable(nx, nz, season)) {
          a.x = nx;
          a.z = nz;
        } else {
          a.x = lead.x;
          a.z = lead.z;
        }
        a.heading = Math.atan2(dz, dx);
      }
      a.stance = lead.stance === 'battle' ? 'idle' : lead.stance;
      // Keep the province index aligned with the current coordinates before projection; otherwise
      // the guest fog filter can retain a just-moved army under its previous visible province.
      a.lastProvince = Math.max(0, provinceAt(ctx.geo, a.x, a.z, Math.max(0, a.lastProvince)));
      continue;
    }
    if (a.summonTo >= 0 && a.path.length === 0) {
      const lead = findArmy(ctx, a.summonTo);
      if (lead && Math.hypot(lead.x - a.x, lead.z - a.z) < 30) {
        a.attachedTo = lead.id;
        a.summonTo = -1;
        a.path = [];
      } else if (lead) {
        const p = planPath(ctx, a, lead.x, lead.z, 'fastest');
        if (p) a.path = p;
      } else a.summonTo = -1;
    }
    if (a.summonTo >= 0 && w.tick % 40 === 0) {
      const lead = findArmy(ctx, a.summonTo);
      if (lead) {
        const p = planPath(ctx, a, lead.x, lead.z, 'fastest');
        if (p) a.path = p;
      }
    }
    // Corps orders: a corps is a formation, so one order drives every member. The leader's order is
    // the formation's order; the others path to the leader and are held back only when they would
    // straggle for ever. Nothing read `corps.order` before this, which is why grouping armies felt
    // like bookkeeping rather than command.
    if (a.corps >= 0) applyCorpsOrder(ctx, a);
    // autonomous orders
    if (a.order.kind !== 'none' && (w.tick + a.id) % 10 === 0 && a.stance !== 'rout' && a.siege < 0) runOrder(ctx, a);
    if (a.path.length > 0 && a.stance !== 'camp' && a.stance !== 'ambush') {
      const cost = ctx.pf.costAt(a.x, a.z, season);
      const riverSlow = ctx.pf.isUnbridgedRiver(a.x, a.z) ? 0.45 : 1;
      const sp = ((speedBase * riverSlow) / cost) * (a.stance === 'rout' ? 1.3 : 1) / TICKS_PER_DAY;
      const px = a.x;
      const pz = a.z;
      let remain = sp;
      while (remain > 0 && a.path.length > 0) {
        const t = a.path[0]!;
        const dx = t.x - a.x;
        const dz = t.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.001) {
          a.path.shift();
          continue;
        }
        a.heading = Math.atan2(dz, dx);
        if (d <= remain) {
          a.x = t.x;
          a.z = t.z;
          remain -= d;
          a.path.shift();
        } else {
          a.x += (dx / d) * remain;
          a.z += (dz / d) * remain;
          remain = 0;
        }
      }
      if (Math.hypot(a.x - px, a.z - pz) < 0.02) a.stuckTicks++;
      else a.stuckTicks = 0;
      if (a.stuckTicks > 40) {
        a.path = [];
        a.stuckTicks = 0;
      }
      if (a.path.length === 0) {
        if (a.stance === 'rout') {
          a.stance = 'idle';
          a.retreatTarget = -1;
        } else if (a.stance === 'march') a.stance = a.order.kind === 'none' ? 'idle' : a.order.kind === 'besiege' ? 'march' : 'idle';
      }
    } else if (a.path.length === 0 && (a.stance === 'march' || a.stance === 'hunt' || a.stance === 'patrol') && a.order.kind === 'none') a.stance = 'idle';
    if (a.doctrine && a.doctrineUntil <= w.tick) {
      a.doctrine = '';
    }
    a.lastProvince = Math.max(0, provinceAt(ctx.geo, a.x, a.z, Math.max(0, a.lastProvince)));
  }
}

export function dailyArmies(ctx: SimContext): void {
  const w = ctx.world;
  // disband empty armies, release stale corps
  for (const a of [...w.armies]) if (armyTotal(a) <= 0) removeArmy(ctx, a.id);
  // peace expulsion: armies standing in foreign non-allied land go home once truce is in force
  for (const a of w.armies) {
    if (a.isRebel || a.battle >= 0 || a.stance === 'rout' || a.path.length > 0 || a.attachedTo >= 0 || a.owner < 0) continue;
    const pid = a.lastProvince;
    const p = w.provinces[pid];
    if (!p || p.controller < 0 || isFriendly(w, a.owner, p.controller) || atWar(w, a.owner, p.controller) || atWar(w, a.owner, p.owner)) continue;
    if (w.diplomacy.treaties.some((t) => t.kind === 'truce' && ((t.a === a.owner && t.b === p.controller) || (t.b === a.owner && t.a === p.controller)))) {
      const home = w.provinces.find((q) => q.owner === a.owner && q.controller === a.owner);
      if (home) {
        const g = ctx.geo.provinces[home.id]!;
        const path = planPath(ctx, a, g.x, g.z, 'fastest');
        if (path) {
          a.path = path;
          a.stance = 'march';
        }
      }
    }
  }
}

export function monthlyArmies(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    if (!r.alive || w.armies.some((a) => a.id === r.heroArmyId)) continue;
    const cap = w.provinces[r.capital];
    const g = ctx.geo.provinces[r.capital]!;
    if (!cap || cap.owner !== r.id || cap.controller !== r.id || r.gold < 100) continue;
    r.gold -= 100;
    const hero = buildArmy(newId(w), r.id, r.ruler.name, g.x + 4, g.z + 4, makeSlots(r.culture, 0.2, () => newId(w), ['cavalry', 'spear']), { name: r.ruler.name, title: 'king', skill: r.ruler.martial });
    hero.isHero = true;
    w.armies.push(hero);
    r.heroArmyId = hero.id;
  }
}

export function clampOrg(a: Army): void {
  a.organization = clamp(a.organization, 0, 1);
}
export type { ArmyOrder };
