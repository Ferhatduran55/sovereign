/** Calendar, seasons, regional weather shifts, hero aging & heir succession. */
import { DAYS_PER_YEAR, WEATHER_GRID } from '../../shared/types/world';
import type { Character, Season, WeatherKind } from '../../shared/types/world';
import { emit, makeCharacter, seasonOf } from './WorldState';
import type { SimContext } from './WorldState';

const WEATHER_TABLE: Record<Season, [WeatherKind, number][]> = {
  spring: [['clear', 0.35], ['overcast', 0.3], ['rain', 0.28], ['storm', 0.07]],
  summer: [['clear', 0.55], ['overcast', 0.2], ['rain', 0.15], ['storm', 0.1]],
  autumn: [['clear', 0.28], ['overcast', 0.3], ['rain', 0.32], ['storm', 0.1]],
  winter: [['clear', 0.22], ['overcast', 0.28], ['snow', 0.45], ['storm', 0.05]],
};

export function updateWeather(ctx: SimContext): void {
  const w = ctx.world;
  const season = seasonOf(w);
  for (let i = 0; i < WEATHER_GRID * WEATHER_GRID; i++) {
    const rw = w.weather[i]!;
    if (w.tick < rw.until) continue;
    const table = WEATHER_TABLE[season];
    let roll = ctx.rng.next();
    let pick: WeatherKind = 'clear';
    for (const [k, p] of table) {
      if (roll < p) {
        pick = k;
        break;
      }
      roll -= p;
    }
    rw.kind = pick;
    rw.until = w.tick + ctx.rng.int(8, 28) * 10;
  }
}

export function seasonTransition(ctx: SimContext): void {
  const w = ctx.world;
  const doy = Math.floor(w.tick / 10) % DAYS_PER_YEAR;
  if (doy % 90 === 0 && w.tick % 10 === 0 && w.tick > 0) emit(ctx, 'season', -1, { season: seasonOf(w) }, 'info');
}

function succeed(ctx: SimContext, realmId: number): void {
  const w = ctx.world;
  const r = w.realms[realmId]!;
  const old = r.ruler;
  let crisis = false;
  let next: Character;
  if (r.heir) {
    next = r.heir;
    next.role = 'king';
  } else {
    next = makeCharacter(w, ctx.rng, 'king', r.culture, 30);
    crisis = true;
  }
  r.ruler = next;
  r.heir = makeCharacter(w, ctx.rng, 'heir', r.culture, ctx.rng.int(3, 18));
  r.stability = Math.max(0, r.stability - (crisis ? 25 : 8));
  r.prestige = Math.max(0, r.prestige - 5);
  const regency = next.age < 16;
  for (const p of w.provinces) if (p.owner === realmId) p.unrest = Math.min(100, p.unrest + (crisis ? 15 : regency ? 8 : 3));
  const hero = w.armies.find((a) => a.id === r.heroArmyId);
  if (hero) {
    hero.commander = { name: next.name, title: 'king', skill: next.martial };
    hero.name = next.name;
  }
  emit(ctx, 'succession', realmId, { old: old.name, name: next.name, crisis: crisis ? 1 : 0 }, crisis ? 'bad' : 'warn');
}

export function monthlyDynasty(ctx: SimContext): void {
  const w = ctx.world;
  const monthIdx = Math.floor((w.tick / 10) / 30);
  const newYear = monthIdx % 12 === 0 && monthIdx > 0;
  for (const r of w.realms) {
    if (!r.alive) continue;
    if (newYear) {
      r.ruler.age++;
      if (r.heir) r.heir.age++;
      for (const b of r.bailiffs) b.age++;
    }
    const deathChance = Math.max(0, (r.ruler.age - 52) * 0.0035);
    if (ctx.rng.chance(deathChance)) {
      emit(ctx, 'death', r.id, { name: r.ruler.name, age: r.ruler.age }, 'bad');
      succeed(ctx, r.id);
    }
    if (!r.heir && r.ruler.age < 56 && ctx.rng.chance(0.12)) r.heir = makeCharacter(w, ctx.rng, 'heir', r.culture, 0);
    if (r.heir && ctx.rng.chance(0.0015)) r.heir = null;
    // hero respawn
    if (!w.armies.some((a) => a.id === r.heroArmyId)) r.heroArmyId = -1;
  }
}
