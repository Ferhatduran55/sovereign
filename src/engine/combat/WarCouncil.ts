/** War Council (Kurultay): contextual doctrines with live modifiers, uncertainty ranges and risk rolls. */
import { DOCTRINES_BY_CONTEXT } from '../../data/doctrines';
import type { CouncilContext, CouncilModifier, CouncilOption, CouncilSession, DoctrineId } from '../../shared/types/diplomacy';
import { clamp } from '../../shared/util/math';
import { regionIndex } from '../sim/SupplySystem';
import { atWar, emit, newId, seasonOf } from '../sim/WorldState';
import type { SimContext } from '../sim/WorldState';
import { realmCanSeePoint } from '../sim/VisionSystem';
import { armyRecon, armyTotal } from './ArmyTemplate';
import { findArmy } from './ArmyManager';
import { DOCTRINE_BALANCE } from '../content/balance/doctrine';

function share(a: { slots: { type: string; count: number }[] }, ...types: string[]): number {
  let n = 0;
  let t = 0;
  for (const s of a.slots) {
    t += s.count;
    if (types.includes(s.type)) n += s.count;
  }
  return t > 0 ? n / t : 0;
}

interface Intel {
  rain: boolean;
  winter: boolean;
  spring: boolean;
  forest: number;
  hills: boolean;
  walls: number;
  garrisonLow: boolean;
  enemyCav: number;
  enemyRanged: number;
  supplies: number;
  recon: number;
}

function option(_ctx: SimContext, id: DoctrineId, i: Intel, a: NonNullable<ReturnType<typeof findArmy>>, uncertainty: number): { success: number; risk: number; reward: number; mods: CouncilModifier[]; cost: number } {
  const mods: CouncilModifier[] = [];
  const add = (key: string, v: number): number => {
    if (Math.abs(v) > 0.001) mods.push({ key, value: Math.round(v * 100) / 100 });
    return v;
  };
  const cav = share(a, 'cavalry', 'horseArcher');
  const spear = share(a, 'spear', 'infantry');
  const siege = share(a, 'siege');
  let s = 0;
  let r = 0;
  let reward = 0;
  let cost = 0;
  switch (id) {
    case 'feignedRetreat':
      s = 0.42 + add('cavalry', cav * 0.35) + add('rain', i.rain ? -0.18 : 0) + add('mud', i.spring ? -0.06 : 0) + add('enemyLight', i.enemyCav < 0.15 ? 0.1 : -0.04);
      r = 0.22 + (i.rain ? 0.2 : 0);
      reward = 0.45;
      break;
    case 'shieldWall':
      s = 0.58 + add('infantry', spear * 0.3) + add('hills', i.hills ? 0.1 : 0) + add('enemyRanged', -i.enemyRanged * 0.2);
      r = 0.1;
      reward = 0.3;
      break;
    case 'flankCharge':
      s = 0.38 + add('cavalry', cav * 0.6) + add('forest', -i.forest * 0.25) + add('rain', i.rain ? -0.15 : 0) + add('enemyLight', i.enemyCav < 0.12 ? 0.18 : 0);
      r = 0.3 + (i.rain ? 0.12 : 0);
      reward = 0.65;
      break;
    case 'ambush':
      s = 0.33 + add('forest', i.forest * 0.35) + add('hills', i.hills ? 0.1 : 0) + add('scouting', i.recon * 0.2) + add('fog', -uncertainty * 0.2);
      r = 0.25;
      reward = 0.6;
      break;
    case 'nightRaid':
      s = 0.4 + add('scouting', i.recon * 0.2) + add('overcast', i.rain ? 0.08 : 0) + add('winter', i.winter ? -0.06 : 0);
      r = 0.22;
      reward = 0.45;
      cost = 20;
      break;
    case 'scorchedEarth':
      s = 0.8 + add('supplies', i.supplies < 0.3 ? -0.1 : 0);
      r = 0.2;
      reward = 0.4;
      break;
    case 'starveOut':
      s = 0.72 + add('supplies', (i.supplies - 0.5) * 0.3) + add('winter', i.winter ? -0.1 : 0) + add('walls', -i.walls * 0.02);
      r = 0.08 + (i.winter ? 0.12 : 0);
      reward = 0.5;
      break;
    case 'escalade':
      s = 0.28 + add('siegeTrain', siege * 1.2) + add('infantry', spear * 0.25) + add('walls', -i.walls * 0.1) + add('rain', i.rain ? -0.08 : 0);
      r = 0.42 + i.walls * 0.04;
      reward = 0.8;
      break;
    case 'bribeGates':
      s = 0.24 + add('garrisonLow', i.garrisonLow ? 0.22 : 0) + add('fog', -uncertainty * 0.1);
      r = 0.35;
      reward = 1;
      cost = 120;
      break;
    case 'forcedMarch':
      s = 0.7 + add('winter', i.winter ? -0.2 : 0) + add('supplies', i.supplies < 0.35 ? -0.2 : 0) + add('rain', i.rain ? -0.06 : 0);
      r = 0.15 + (i.winter ? 0.1 : 0);
      reward = 0.35;
      break;
  }
  return { success: clamp(s, 0.05, 0.95), risk: clamp(r, 0.02, 0.8), reward, mods, cost };
}

export function openCouncil(ctx: SimContext, realmId: number, context: CouncilContext, armyId: number, targetId: number): CouncilSession | null {
  const w = ctx.world;
  const a = findArmy(ctx, armyId);
  const realm = w.realms[realmId];
  if (!a || !realm || a.owner !== realmId) return null;
  // Siege target IDs are province IDs, not army IDs. Never interpret them as an explicit enemy
  // army selector; doing so can attach unrelated (and potentially hidden) army composition to the
  // returned council preview.
  const enemyVisible = (candidate: (typeof w.armies)[number] | undefined): candidate is (typeof w.armies)[number] =>
    !!candidate && candidate.owner !== realmId && realmCanSeePoint(ctx, realmId, candidate.x, candidate.z);
  const explicitEnemy = context === 'siege'
    ? undefined
    : w.armies.find((candidate) => candidate.id === targetId && enemyVisible(candidate));
  // Do not reject a council request just because a hidden enemy is nearby: that creates an existence
  // side channel. Only visible forces may influence the preview; otherwise the guest gets baseline intel.
  const enemy = explicitEnemy ?? w.armies.find((candidate) => candidate.owner !== realmId &&
    atWar(w, realmId, candidate.owner) && Math.hypot(candidate.x - a.x, candidate.z - a.z) < 200 && enemyVisible(candidate));
  const g = ctx.geo.provinces[Math.max(0, a.lastProvince)]!;
  const tp = context === 'siege' ? w.provinces[Math.max(0, targetId)] ?? w.provinces[a.lastProvince] : w.provinces[a.lastProvince];
  const targetGeo = tp ? ctx.geo.provinces[tp.id] : undefined;
  // Province state is only current intel when its center is visible. A siege/campaign reference can
  // be valid while the target's center is outside vision, so keep the public name but use baseline
  // walls, garrison and watchtower values until the province is actually seen.
  const visibleTarget = tp && targetGeo && realmCanSeePoint(ctx, realmId, targetGeo.x, targetGeo.z) ? tp : undefined;
  const rw = w.weather[regionIndex(a.x, a.z)];
  const season = seasonOf(w);
  const recon = armyRecon(a);
  const uncertainty = clamp(0.55 - recon * 0.4 - (visibleTarget ? visibleTarget.buildings.watchtower * 0.05 : 0) + (rw && (rw.kind === 'rain' || rw.kind === 'storm' || rw.kind === 'snow') ? 0.1 : 0), 0.08, 0.7);
  const intel: Intel = {
    rain: !!rw && (rw.kind === 'rain' || rw.kind === 'storm'),
    winter: season === 'winter',
    spring: season === 'spring',
    forest: g.forest,
    hills: g.biome === 'hills' || g.biome === 'mountain',
    walls: visibleTarget ? visibleTarget.buildings.walls : 0,
    garrisonLow: !!visibleTarget && visibleTarget.garrison < 150,
    enemyCav: enemy ? share(enemy, 'cavalry', 'horseArcher') : 0.15,
    enemyRanged: enemy ? share(enemy, 'archer', 'horseArcher') : 0.2,
    supplies: a.supplies,
    recon,
  };
  const options: CouncilOption[] = [];
  const advisers = [realm.ruler, realm.heir, ...realm.bailiffs].filter((c): c is NonNullable<typeof c> => !!c);
  DOCTRINES_BY_CONTEXT[context].forEach((d, idx) => {
    const o = option(ctx, d, intel, a, uncertainty);
    const adv = idx === 0 ? { name: a.commander.name, title: a.commander.title, loyalty: 70 } : advisers[idx % Math.max(1, advisers.length)] ?? realm.ruler;
    const loyal = ('loyalty' in adv ? adv.loyalty : 70) > 45;
    const title = 'role' in adv ? adv.role : 'title' in adv ? adv.title : 'king';
    const success = clamp(o.success + (loyal ? 0 : -0.08), 0.03, 0.95);
    options.push({
      doctrine: d,
      success,
      risk: o.risk,
      rewardLo: Math.max(0, o.reward * (1 - uncertainty)),
      rewardHi: o.reward * (1 + uncertainty),
      modifiers: o.mods,
      proposer: adv.name,
      proposerTitle: title,
      loyal,
      cost: o.cost,
    });
  });
  const session: CouncilSession = {
    id: newId(w),
    context,
    armyId,
    targetId,
    uncertainty,
    options,
    armyName: a.commander.name,
    targetName: tp ? ctx.geo.provinces[tp.id]!.name : g.name,
  };
  const registry = w.councils ?? (w.councils = {});
  registry[session.id] = session;
  const ids = Object.keys(registry).map(Number);
  if (ids.length > 20) delete registry[ids.sort((a, b) => a - b)[0]!];
  return session;
}

export function chooseDoctrine(ctx: SimContext, realmId: number, sessionId: number, doctrine: DoctrineId): boolean {
  const w = ctx.world;
  const s = w.councils?.[sessionId];
  const realm = w.realms[realmId];
  const a = s ? findArmy(ctx, s.armyId) : undefined;
  if (!s || !a || !realm || a.owner !== realmId) return false;
  const opt = s.options.find((o) => o.doctrine === doctrine);
  if (!opt || realm.gold < opt.cost) return false;
  realm.gold -= opt.cost;
  delete w.councils[sessionId];
  const success = ctx.rng.chance(opt.success);
  const disaster = !success && ctx.rng.chance(opt.risk);
  const days = (n: number): number => w.tick + n * 10;
  const siege = w.sieges.find((x) => x.armyIds.includes(a.id));
  const tp = siege ? w.provinces[siege.province] : undefined;
  if (success) {
    switch (doctrine) {
      case 'feignedRetreat': case 'shieldWall': case 'flankCharge': case 'ambush':
        a.doctrine = doctrine;
        a.doctrineUntil = days(DOCTRINE_BALANCE.battleDoctrineDays);
        break;
      case 'nightRaid':
        if (siege) {
          siege.progress = Math.min(99, siege.progress + 18);
          if (tp) tp.garrison = Math.floor(tp.garrison * 0.85);
        } else a.supplies = Math.min(1, a.supplies + 0.1);
        break;
      case 'escalade':
        if (siege) {
          siege.mode = 'assault';
          siege.progress = Math.min(99, siege.progress + 45);
          for (const sl of a.slots) sl.count = Math.floor(sl.count * 0.92);
        }
        break;
      case 'bribeGates':
        if (siege) siege.progress = 100;
        break;
      case 'starveOut':
        if (siege) siege.mode = 'starve';
        a.doctrine = doctrine;
        a.doctrineUntil = days(DOCTRINE_BALANCE.starveDays);
        break;
      case 'scorchedEarth': {
        const p = w.provinces[a.lastProvince];
        if (p) {
          p.devastation = Math.min(60, p.devastation + 25);
          p.unrest = Math.min(100, p.unrest + 8);
        }
        for (const e of w.armies) if (e.owner !== a.owner && atWar(w, a.owner, e.owner) && Math.hypot(e.x - a.x, e.z - a.z) < 120) e.supplies = Math.max(0, e.supplies - 0.4);
        break;
      }
      case 'forcedMarch':
        a.doctrine = doctrine;
        a.doctrineUntil = days(DOCTRINE_BALANCE.marchDays);
        a.organization = Math.max(0.2, a.organization - 0.12);
        break;
    }
  } else {
    a.organization = Math.max(0.1, a.organization - 0.08);
    if (disaster) {
      for (const sl of a.slots) sl.count = Math.floor(sl.count * (doctrine === 'escalade' ? 0.82 : 0.9));
      a.morale = Math.max(0.1, a.morale - 0.15);
      if (doctrine === 'bribeGates') realm.prestige = Math.max(0, realm.prestige - 5);
      if (doctrine === 'escalade' && siege) siege.progress = Math.max(0, siege.progress - 10);
    }
  }
  emit(ctx, 'council', realmId, { doctrine, result: success ? 'success' : disaster ? 'disaster' : 'failure', army: a.commander.name }, success ? 'good' : disaster ? 'bad' : 'warn');
  return true;
}

/** AI picks the doctrine with the best expected value. */
export function aiCouncil(ctx: SimContext, realmId: number, armyId: number, context: CouncilContext, targetId: number): void {
  const s = openCouncil(ctx, realmId, context, armyId, targetId);
  if (!s) return;
  let best: CouncilOption | undefined;
  let bv = -1;
  for (const o of s.options) {
    const v = o.success * (o.rewardLo + o.rewardHi) * 0.5 - o.risk * 0.35 - o.cost / 400;
    if (v > bv && ctx.rng.chance(0.85)) {
      bv = v;
      best = o;
    }
  }
  if (best) chooseDoctrine(ctx, realmId, s.id, best.doctrine);
  // the AI never leaves a session open — otherwise they accumulate in the saved world
  else delete ctx.world.councils[s.id];
}

export function sessionTotal(ctx: SimContext, armyId: number): number {
  const a = findArmy(ctx, armyId);
  return a ? armyTotal(a) : 0;
}
