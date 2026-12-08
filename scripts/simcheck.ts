/**
 * Headless balance harness: boots the real simulation (no renderer / no worker) and ticks it
 * for N in-game years with the player realm driven by a trivial "AI" so balance can be measured.
 *
 * Usage: npx tsx scripts/simcheck.ts [years] [seed] [difficulty] [rivals]
 */
import { defaultNewGame } from '../src/shared/types/config';
import type { Difficulty } from '../src/shared/types/config';
import { createWorldState } from '../src/engine/sim/WorldState';
import type { SimContext } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { Rng, hashString } from '../src/shared/util/math';
import { monthlyEconomy, dailyEconomy, governorInvestments, recalcRealms } from '../src/engine/sim/EconomySystem';
import { dailySupply, monthlySupply } from '../src/engine/sim/SupplySystem';
import { dailyGovernance, monthlyGovernance, monthlyDivan } from '../src/engine/sim/VassalGovernance';
import { dailyDiplomacy, monthlyDiplomacy, checkRealmDeath } from '../src/engine/sim/DiplomacySystem';
import { monthlyDynasty, seasonTransition, updateWeather } from '../src/engine/sim/DynastySystem';
import { tickAI } from '../src/engine/sim/AISystem';
import { dailyArmies, monthlyArmies, tickArmies } from '../src/engine/combat/ArmyManager';
import { tickCombat } from '../src/engine/combat/CombatResolver';
import { tickCouriers } from '../src/engine/sim/CourierSystem';
import { checkVictory } from '../src/engine/sim/WorldState';
import { TICKS_PER_DAY, DAYS_PER_YEAR } from '../src/shared/types/world';

const years = Number(process.argv[2] ?? 60);
const seedStr = process.argv[3] ?? '123456';
const difficulty = (process.argv[4] ?? 'normal') as Difficulty;
const rivals = Number(process.argv[5] ?? 5);

const cfg = { ...defaultNewGame(), seed: seedStr, difficulty, rivals, victory: 'endless' as const, sandbox: false };
const seed = hashString(cfg.seed);
const geo = generateWorld({
  seed,
  provinceCount: cfg.provinceCount,
  cityCount: cfg.cityCount,
  villagesPerCity: cfg.villagesPerCity,
  realmCount: cfg.rivals + 1,
  worldType: cfg.worldType,
  waterRatio: cfg.waterRatio,
  riverDensity: cfg.riverDensity,
  lakeDensity: cfg.lakeDensity,
  provinceScale: cfg.provinceScale,
  playerCulture: cfg.culture,
});
setActiveHeightfield(geo.hf);
const world = createWorldState(cfg, geo, seed);
world.paused = false;
world.playerRealm = 0;
// make the player a normal AI so the world plays out without a human
world.realms[0]!.isPlayer = false;
for (const r of world.realms) r.manpower = Math.round(r.manpowerMax * 0.6);
const rng = new Rng(world.rngState);
const ctx: SimContext = { world, geo, rng, pf: geo.pathfinder, riskCache: new Map() };
recalcRealms(ctx);

const timeline: string[] = [];
let peakArmies = 0;
let peakProvinces = 0;
const daily = (c: SimContext): void => {
  const w = c.world;
  updateWeather(c);
  seasonTransition(c);
  dailyEconomy(c);
  dailySupply(c);
  dailyGovernance(c);
  dailyDiplomacy(c);
  dailyArmies(c);
  tickAI(c);
  checkVictory(c);
  const day = Math.floor(w.tick / 10);
  if (day % 30 === 0) {
    monthlyEconomy(c);
    governorInvestments(c);
    monthlySupply(c);
    monthlyGovernance(c);
    monthlyDivan(c);
    monthlyDynasty(c);
    monthlyDiplomacy(c);
    monthlyArmies(c);
    recalcRealms(c);
    checkRealmDeath(c);
    peakArmies = Math.max(peakArmies, w.armies.length);
    for (const r of w.realms) if (r.alive) peakProvinces = Math.max(peakProvinces, r.provinceCount);
    const alive = w.realms.filter((r) => r.alive);
    const wars = w.diplomacy.wars.length;
    const golds = alive.map((r) => Math.round(r.gold));
    const troops = alive.map((r) => w.armies.filter((a) => a.owner === r.id).reduce((s, a) => s + a.slots.reduce((x, sl) => x + sl.count, 0), 0));
    timeline.push(
      `y${(day / DAYS_PER_YEAR).toFixed(1).padStart(5)} realms=${alive.length} wars=${wars} armies=${w.armies.length} gold=[${golds.join(',')}] troops=[${troops.join(',')}] provs=[${alive.map((r) => r.provinceCount).join(',')}]`,
    );
  }
};

const t0 = Date.now();
const endTick = years * DAYS_PER_YEAR * TICKS_PER_DAY;
while (world.tick < endTick) {
  world.tick++;
  tickArmies(ctx);
  tickCombat(ctx);
  tickCouriers(ctx);
  if (world.tick % 10 === 0) daily(ctx);
}
const ms = Date.now() - t0;
console.log(timeline.filter((_, i) => i % 12 === 0 || i > timeline.length - 4).join('\n'));
console.log(`\n--- final ---`);
console.log(`sim ${years}y in ${ms}ms (${((ms / (years * 360))).toFixed(1)} ms/day)`);
console.log(`peak armies=${peakArmies} peak provinces in one realm=${peakProvinces} (of ${geo.provinces.length})`);
console.log(`wars open=${world.diplomacy.wars.length} treaties=${world.diplomacy.treaties.length}`);
for (const r of world.realms) {
  console.log(
    `  realm ${r.id} ${r.name.padEnd(14)} alive=${r.alive} prov=${String(r.provinceCount).padStart(3)} gold=${String(Math.round(r.gold)).padStart(6)} manpower=${String(Math.round(r.manpower)).padStart(6)} stab=${Math.round(r.stability)} prestige=${Math.round(r.prestige)} score=${r.score} vassalOf=${r.vassalOf}`,
  );
}
console.log(`events=${world.log.length} lastEvent=${world.log.at(-1)?.kind}`);
const kinds = new Map<string, number>();
for (const e of world.log) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
console.log('event kinds:', [...kinds.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k}:${v}`).join(' '));

/* ---- final-state distributions (balance audit) ---- */
const provs = world.provinces;
const avg = (f: (p: (typeof provs)[number]) => number): string => (provs.reduce((s, p) => s + f(p), 0) / provs.length).toFixed(1);
console.log('\n--- province audit ---');
console.log(`prosperity avg=${avg((p) => p.prosperity)} cap avg=${avg((p) => p.prosperityCap)} taxHeat avg=${avg((p) => p.taxHeat)} unrest avg=${avg((p) => p.unrest)}`);
console.log(`provinces with unrest>50: ${provs.filter((p) => p.unrest > 50).length}/${provs.length}, occupied: ${provs.filter((p) => p.controller !== p.owner).length}, besieged: ${provs.filter((p) => p.siegeId >= 0).length}`);
console.log('building level totals:', (['irrigation', 'roads', 'walls', 'watchtower', 'market'] as const).map((b) => `${b}=${provs.reduce((s, p) => s + p.buildings[b], 0)}`).join(' '));
console.log('\n--- army audit (armies per realm / troops) ---');
for (const r of world.realms) {
  if (!r.alive) continue;
  const mine = world.armies.filter((a) => a.owner === r.id);
  const troops = mine.reduce((s, a) => s + a.slots.reduce((x, sl) => x + sl.count, 0), 0);
  console.log(`  realm ${r.id} prov=${r.provinceCount} factionArmies=${mine.length} troops=${troops} gold=${Math.round(r.gold)} income=${r.income} manpowerMax=${r.manpowerMax}`);
}
const idleArmies = world.armies.filter((a) => a.path.length === 0 && a.battle < 0 && a.siege < 0).length;
console.log(`idle armies: ${idleArmies}/${world.armies.length}, rebels alive: ${world.armies.filter((a) => a.isRebel).length}`);
