/** Authoritative simulation state, shared helpers, world creation, score & victory conditions. */
import { BANNER_COLORS, DEFAULT_SANDBOX, randomBanner } from '../../shared/types/config';
import type { NewGameConfig } from '../../shared/types/config';
import type { Vec2 as Vec2Like } from '../../shared/types/world';
import type { TreatyKind } from '../../shared/types/diplomacy';
import type { EventKind, Severity } from '../../shared/types/events';
import { DAYS_PER_YEAR, SEASONS, TICKS_PER_DAY, WEATHER_GRID } from '../../shared/types/world';
import type { Character, CharacterRole, CultureId, Realm, Season, TraitId } from '../../shared/types/world';
import type { WorldState } from '../../shared/types/worldState';
import { CURRENT_SAVE_VERSION } from '../../shared/save/migrate';
import { CULTURES, TRAITS } from '../../shared/types/world';
import { DIFFICULTY_PROFILES } from '../content/balance/difficulty';
import { VICTORY_BALANCE as V } from '../content/balance/victory';
import { Rng, clamp } from '../../shared/util/math';
import { generateName } from '../../shared/util/names';
import type { Pathfinder } from '../map/Pathfinder';
import type { WorldGeometry } from '../map/WorldGenerator';
import { armyPower, armyTotal, buildArmy, makeSlots } from '../combat/ArmyTemplate';
import { evaluateMultiplayerVictory } from './MultiplayerVictorySystem';

/**
 * Save format version.
 * 3 -> 4 (Phase 2.8): open War Council sessions moved from module scope into `world.councils`.
 * 4 -> 5: `Realm.lastWarTick` (post-war recovery can expire).
 * 5 -> 6 (siege liveness): a siege with no living besieger is dropped on load.
 * 6 -> 7 (river crossings): water is a barrier; stored army routes are dropped and re-planned.
 * 7 -> 8 (tax caravans): held-tax pools and caravan timers are added to saved worlds.
 * 8 -> 9 (battle resume): opening organization for active battles is persisted.
 * 9 -> 10: per-realm current and explored vision, with last-known ownership, is saved.
 */
export const WORLD_VERSION = CURRENT_SAVE_VERSION;

export type { WorldState } from '../../shared/types/worldState';

export interface SimContext {
  world: WorldState;
  geo: WorldGeometry;
  rng: Rng;
  pf: Pathfinder;
  riskCache: Map<number, { tick: number; grid: Float32Array }>;
  /** Set only while applying a host-authorized command on behalf of a remote guest. */
  guestRealmId?: number;
}

export const newId = (w: WorldState): number => w.nextId++;

export function emit(
  ctx: SimContext,
  kind: EventKind,
  realm: number,
  params: Record<string, string | number> = {},
  severity: Severity = 'info',
  extra: { other?: number; province?: number } = {},
): void {
  const w = ctx.world;
  w.log.push({ id: w.nextEventId++, tick: w.tick, kind, realm, other: extra.other ?? -1, province: extra.province ?? -1, severity, params });
  if (w.log.length > 500) w.log.splice(0, w.log.length - 500);
}

/* ---- calendar */
export const dayIndex = (w: WorldState): number => Math.floor(w.tick / TICKS_PER_DAY);
export const seasonOf = (w: WorldState): Season => SEASONS[Math.floor((dayIndex(w) % DAYS_PER_YEAR) / 90)]!;
export const seasonFloat = (w: WorldState): number => (((w.tick / TICKS_PER_DAY) % DAYS_PER_YEAR) / 90) % 4;

/* ---- relations */
export const relIdx = (w: WorldState, a: number, b: number): number => a * w.realms.length + b;
export function getRel(w: WorldState, a: number, b: number): number {
  return w.diplomacy.relations[relIdx(w, a, b)] ?? 0;
}
export function addRel(w: WorldState, a: number, b: number, d: number): void {
  const i = relIdx(w, a, b);
  const j = relIdx(w, b, a);
  w.diplomacy.relations[i] = clamp((w.diplomacy.relations[i] ?? 0) + d, -100, 100);
  w.diplomacy.relations[j] = clamp((w.diplomacy.relations[j] ?? 0) + d, -100, 100);
}
export function atWar(w: WorldState, a: number, b: number): boolean {
  if (a === b) return false;
  if (a < 0 || b < 0) return true;
  for (const war of w.diplomacy.wars) {
    if ((war.attackers.includes(a) && war.defenders.includes(b)) || (war.attackers.includes(b) && war.defenders.includes(a))) return true;
  }
  return false;
}
export function hasTreaty(w: WorldState, kind: TreatyKind, a: number, b: number): boolean {
  return w.diplomacy.treaties.some((t) => t.kind === kind && ((t.a === a && t.b === b) || (t.a === b && t.b === a)));
}
export function overlordOf(w: WorldState, id: number): number {
  const t = w.diplomacy.treaties.find((tr) => tr.kind === 'vassal' && tr.b === id);
  return t ? t.a : -1;
}
/** friendly = same realm, allied, or vassal bond */
export function isFriendly(w: WorldState, a: number, b: number): boolean {
  return a === b || hasTreaty(w, 'alliance', a, b) || hasTreaty(w, 'vassal', a, b);
}

export function realmProvinceIds(w: WorldState, realm: number): number[] {
  const out: number[] = [];
  for (const p of w.provinces) if (p.owner === realm) out.push(p.id);
  return out;
}

/** straight-line move along a waypoint path; returns true when path is exhausted */
export function stepAlong(e: { x: number; z: number; heading: number; path: Vec2Like[] }, dist: number): boolean {
  let left = dist;
  while (left > 0 && e.path.length > 0) {
    const t = e.path[0]!;
    const dx = t.x - e.x;
    const dz = t.z - e.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.0001) {
      e.path.shift();
      continue;
    }
    e.heading = Math.atan2(dz, dx);
    if (d <= left) {
      e.x = t.x;
      e.z = t.z;
      left -= d;
      e.path.shift();
    } else {
      e.x += (dx / d) * left;
      e.z += (dz / d) * left;
      left = 0;
    }
  }
  return e.path.length === 0;
}

export function makeCharacter(w: WorldState, rng: Rng, role: CharacterRole, culture: CultureId, age?: number, name?: string): Character {
  const traits: TraitId[] = [];
  const nt = rng.int(1, 2);
  while (traits.length < nt) {
    const t = rng.pick(TRAITS);
    if (!traits.includes(t)) traits.push(t);
  }
  return {
    id: newId(w),
    name: name ?? generateName(culture, 'person', rng),
    role,
    age: age ?? (role === 'heir' ? rng.int(8, 24) : rng.int(24, 58)),
    traits,
    loyalty: rng.int(45, 90),
    authority: rng.int(35, 85),
    martial: rng.int(2, 9),
    stewardship: rng.int(2, 9),
    diplomacy: rng.int(2, 9),
    province: -1,
  };
}

// Difficulty profiles live in engine/content/balance/difficulty.ts (ADR-0003).

export function createWorldState(cfg: NewGameConfig, geo: WorldGeometry, seed: number): WorldState {
  const rng = new Rng(seed ^ 0x51ed270b);
  const R = geo.realmStarts.length;
  const w: WorldState = {
    version: WORLD_VERSION,
    config: cfg,
    seed,
    rngState: rng.state,
    tick: 0,
    speed: 1,
    paused: true,
    nextId: 1,
    councils: {},
    battleStartOrg: {},
    nextEventId: 1,
    playerRealm: 0,
    multiplayer: null,
    realms: [],
    vision: [],
    provinces: [],
    armies: [],
    corps: [],
    couriers: [],
    sieges: [],
    battles: [],
    diplomacy: { relations: new Array<number>(R * R).fill(0), treaties: [], wars: [], coalitions: [], offers: [], infamy: new Array<number>(R).fill(0), nextId: 1 },
    weather: Array.from({ length: WEATHER_GRID * WEATHER_GRID }, () => ({ kind: 'clear' as const, until: 400 })),
    terrainMods: [],
    dynamicRoads: [],
    dynamicBridges: [],
    settlementChanges: [],
    log: [],
    snapshots: [],
    sandbox: { ...DEFAULT_SANDBOX, enabled: cfg.sandbox },
    victory: null,
    throneProvince: geo.throneProvince,
    throneHolder: -1,
    throneSince: 0,
    battlesWon: new Array<number>(R).fill(0),
  };
  const prof = DIFFICULTY_PROFILES[cfg.difficulty] ?? DIFFICULTY_PROFILES.normal;
  const mul = prof.aiGoldStart;
  const usedColors = new Set<number>([cfg.banner?.primary ?? cfg.bannerColor]);
  const palette = BANNER_COLORS.filter((c) => c !== (cfg.banner?.primary ?? cfg.bannerColor));
  let pi = 0;
  const aiCultureStart = rng.int(0, CULTURES.length - 1);
  for (let r = 0; r < R; r++) {
    const isPlayer = r === 0;
    const culture: CultureId = isPlayer ? cfg.culture : CULTURES[(aiCultureStart + r) % CULTURES.length]!;
    let color = cfg.banner?.primary ?? cfg.bannerColor;
    if (!isPlayer) {
      color = palette[pi++ % palette.length]!;
      while (usedColors.has(color)) color = (color + 0x131313) & 0xffffff;
      usedColors.add(color);
    }
    const banner = isPlayer
      ? { ...(cfg.banner ?? { primary: cfg.bannerColor, secondary: BANNER_COLORS[3]!, emblemColor: 0xf3e7c4, pattern: 'solid' as const, emblem: cfg.emblem, border: 'plain' as const }) }
      : { ...randomBanner(() => rng.next()), primary: color };
    const ruler = makeCharacter(w, rng, 'king', culture, undefined, isPlayer ? cfg.rulerName : undefined);
    const heir = makeCharacter(w, rng, 'heir', culture);
    const vizier = makeCharacter(w, rng, 'bailiff', culture);
    const capId = geo.realmStarts[r]!;
    if (isPlayer && cfg.capitalName.trim() && geo.provinces[capId]) {
      geo.provinces[capId]!.name = cfg.capitalName.trim();
    }
    vizier.province = capId;
    const realm: Realm = {
      id: r,
      name: isPlayer ? cfg.kingdomName : generateName(culture, 'realm', rng),
      dynasty: isPlayer ? cfg.dynastyName : generateName(culture, 'dynasty', rng),
      color,
      emblem: banner.emblem,
      banner,
      culture,
      capital: capId,
      isPlayer,
      alive: true,
      gold: Math.round(cfg.startingWealth * (isPlayer ? 1 : mul)),
      manpower: 1500,
      manpowerMax: 3000,
      supplies: 600,
      stability: 70,
      prestige: 50,
      warExhaustion: 0,
      ruler,
      heir,
      bailiffs: [],
      edicts: [],
      income: 0,
      manpowerRate: 0,
      score: 0,
      heroArmyId: -1,
      ai: { personality: rng.pick(['expansionist', 'defensive', 'merchant'] as const), nextThink: rng.int(10, 120), targetRealm: -1, aggression: rng.range(0.3, 1) * (isPlayer ? 0 : mul) },
      provinceCount: 0,
      vassalOf: -1,
      lastCollect: 0,
      taxCaravanTimer: 0,
      divan: { province: capId, vizier, focus: 'balanced', autoTax: false, autoBuild: true, autoRecruit: false, budgetReserve: 150 },
    };
    w.realms.push(realm);
  }
  const dev0 = cfg.startingDevelopment;
  for (const g of geo.provinces) {
    const kindMul = g.settlement === 'city' ? 3 : g.settlement === 'castle' ? 1.5 : g.settlement === 'village' ? 1 : 0.35;
    const dev = clamp(dev0 + (g.settlement === 'city' ? 2 : g.settlement === 'castle' ? 1 : 0), 1, 10);
    const cap = clamp(55 + dev * 4 + g.fertility * 14, 40, 100);
    // -1 = independent free city (the throne province); every other province belongs to a realm
    const owner = geo.startOwners[g.id] ?? 0;
    w.provinces.push({
      id: g.id,
      owner,
      controller: owner,
      population: Math.round((700 + g.fertility * 2400) * kindMul * (0.85 + rng.next() * 0.3)),
      prosperity: Math.round(cap * (0.6 + rng.next() * 0.15)),
      prosperityCap: Math.round(cap),
      development: dev,
      loyalty: 68 + rng.int(0, 10) + (owner >= 0 && g.id === w.realms[owner]!.capital ? 15 : 0),
      unrest: 0,
      taxHeat: 0,
      heldTax: 0,
      buildings: { irrigation: 0, roads: 0, walls: g.settlement === 'city' ? 1 : g.settlement === 'castle' ? 2 : 0, watchtower: g.settlement === 'castle' ? 1 : 0, market: g.settlement === 'city' ? 1 : 0 },
      garrison: g.settlement === 'city' ? 300 : g.settlement === 'castle' ? 400 : g.settlement === 'village' ? 80 : 0,
      governor: -1,
      siegeId: -1,
      devastation: 0,
      tradeFlow: 0,
      supply: 50,
      rebelTimer: 0,
    });
  }
  // starting armies: hero retinue + field armies
  for (const realm of w.realms) {
    const cap = geo.provinces[realm.capital]!;
    const hero = buildArmy(newId(w), realm.id, realm.name, cap.x + 4, cap.z + 4, makeSlots(realm.culture, 0.35, () => newId(w), ['cavalry', 'spear', 'horseArcher']), { name: realm.ruler.name, title: 'king', skill: realm.ruler.martial });
    hero.isHero = true;
    hero.name = realm.ruler.name;
    w.armies.push(hero);
    realm.heroArmyId = hero.id;
    const fields = realm.isPlayer ? 2 : mul > 1.4 ? 3 : 2;
    const cities = geo.provinces.filter((g) => w.provinces[g.id]!.owner === realm.id && g.settlement !== 'none').sort((a, b) => Math.hypot(a.x - cap.x, a.z - cap.z) - Math.hypot(b.x - cap.x, b.z - cap.z));
    for (let i = 0; i < fields; i++) {
      const home = cities[i % Math.max(1, cities.length)] ?? cap;
      const m = makeCharacter(w, rng, 'marshal', realm.culture);
      const a = buildArmy(newId(w), realm.id, m.name, home.x + 6 + i * 4, home.z - 6, makeSlots(realm.culture, 0.9 + i * 0.1, () => newId(w)), { name: m.name, title: 'marshal', skill: m.martial });
      a.supplies = 1;
      w.armies.push(a);
    }
  }
  w.vision = w.realms.map((realm) => ({
    realmId: realm.id,
    current: new Array<boolean>(w.provinces.length).fill(false),
    explored: new Array<boolean>(w.provinces.length).fill(false),
    lastKnownOwner: new Array<number>(w.provinces.length).fill(-2),
    lastSeenTick: new Array<number>(w.provinces.length).fill(-1),
  }));
  w.throneHolder = w.provinces[w.throneProvince]!.owner;
  w.snapshots.push({ tick: 0, owners: encodeOwners(w) });
  w.rngState = rng.state;
  return w;
}

export function encodeOwners(w: WorldState): string {
  let s = '';
  for (const p of w.provinces) s += String.fromCharCode(65 + p.owner + 1);
  return s;
}

export function realmStrength(w: WorldState, realm: number): number {
  let s = 0;
  for (const a of w.armies) if (a.owner === realm) s += armyPower(a);
  return s;
}
export function realmTroops(w: WorldState, realm: number): number {
  let s = 0;
  for (const a of w.armies) if (a.owner === realm) s += armyTotal(a);
  return s;
}

export function computeScore(ctx: SimContext, r: Realm): number {
  const w = ctx.world;
  let s = 0;
  let count = 0;
  for (const p of w.provinces) {
    if (p.owner !== r.id) continue;
    count++;
    const st = ctx.geo.provinces[p.id]!.settlement;
    s += 10 + (st === 'city' ? 40 : st === 'castle' ? 15 : 0) + p.development * 1.5;
  }
  r.provinceCount = count;
  s += r.prestige * 0.5 + r.gold / 150 + realmTroops(w, r.id) / 400 + (w.battlesWon[r.id] ?? 0) * 3;
  return Math.round(s);
}

/** Victory/defeat evaluation (called every in-game day). */
export function checkVictory(ctx: SimContext): void {
  const w = ctx.world;
  if (w.victory) return;
  if (w.multiplayer) {
    if (!w.multiplayer.matchStarted) return;
    const result = evaluateMultiplayerVictory(ctx);
    if (!result) return;
    w.victory = result;
    w.snapshots.push({ tick: w.tick, owners: encodeOwners(w) });
    const members = result.participants ?? [];
    emit(ctx, 'victory', result.winner, { kind: result.kind, members: members.join(',') },
      result.kind === 'draw' ? 'info' : members.includes(w.playerRealm) ? 'good' : 'bad');
    return;
  }
  const alive = w.realms.filter((r) => r.alive);
  const player = w.realms[w.playerRealm]!;
  if (!player.alive) {
    w.victory = { kind: 'defeat', winner: -1, tick: w.tick };
    emit(ctx, 'defeat', player.id, {}, 'bad');
    return;
  }
  const holder = w.provinces[w.throneProvince]!;
  const hr = holder.owner === holder.controller ? holder.owner : -1;
  if (hr !== w.throneHolder) {
    w.throneHolder = hr;
    w.throneSince = w.tick;
  }
  const kind = w.config.victory;
  if (kind === 'endless') return;
  if (kind === 'conquest' && alive.length === 1) {
    w.victory = { kind: 'conquest', winner: alive[0]!.id, tick: w.tick };
  } else if (kind === 'throne' && w.throneHolder >= 0 && w.tick - w.throneSince >= V.throneHoldYears * DAYS_PER_YEAR * TICKS_PER_DAY) {
    w.victory = { kind: 'throne', winner: w.throneHolder, tick: w.tick };
  } else if (kind === 'sovereignty') {
    let total = 0;
    for (const g of ctx.geo.provinces) total += V.scoreProvinceBase + (g.settlement === 'city' ? V.scorePerCity : g.settlement === 'castle' ? V.scorePerCastle : 0);
    const ranked = [...alive].sort((a, b) => b.score - a.score);
    const best = ranked[0]!;
    const chaser = ranked[1]?.score ?? 0;
    const target = total * V.sovereigntyScoreShare + chaser * V.sovereigntyChaserShare;
    const years = w.tick / (DAYS_PER_YEAR * TICKS_PER_DAY);
    if (best.score >= target || years >= V.sovereigntyYearLimit) w.victory = { kind: 'sovereignty', winner: best.id, tick: w.tick };
  }
  if (w.victory) {
    w.snapshots.push({ tick: w.tick, owners: encodeOwners(w) });
    emit(ctx, 'victory', w.victory.winner, { kind: w.victory.kind }, w.victory.winner === w.playerRealm ? 'good' : 'bad');
  }
}
