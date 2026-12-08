/** Focused probe: do sieges ever complete and do provinces ever change owner? */
import { defaultNewGame } from '../src/shared/types/config';
import { createWorldState, checkVictory } from '../src/engine/sim/WorldState';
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

const years = Number(process.argv[2] ?? 15);
const cfg = { ...defaultNewGame(), seed: '123456', victory: 'endless' as const };
const seed = hashString(cfg.seed);
const geo = generateWorld({ seed, provinceCount: cfg.provinceCount, cityCount: cfg.cityCount, villagesPerCity: cfg.villagesPerCity, realmCount: cfg.rivals + 1, worldType: cfg.worldType, waterRatio: cfg.waterRatio, riverDensity: cfg.riverDensity, lakeDensity: cfg.lakeDensity, provinceScale: cfg.provinceScale, playerCulture: cfg.culture });
setActiveHeightfield(geo.hf);
const world = createWorldState(cfg, geo, seed);
world.paused = false;
world.realms[0]!.isPlayer = false;
for (const r of world.realms) r.manpower = Math.round(r.manpowerMax * 0.6);
const rng = new Rng(world.rngState);
const ctx: SimContext = { world, geo, rng, pf: geo.pathfinder, riskCache: new Map() };
recalcRealms(ctx);

let ownersSig = world.provinces.map((p) => p.owner).join(',');
let ownerChanges = 0;
let maxSiegeProgress = 0;
let completedSieges = 0;
const siegeEvents: string[] = [];
const daily = (c: SimContext): void => {
  const w = c.world;
  updateWeather(c); seasonTransition(c); dailyEconomy(c); dailySupply(c); dailyGovernance(c); dailyDiplomacy(c); dailyArmies(c); tickAI(c); checkVictory(c);
  const day = Math.floor(w.tick / 10);
  for (const s of w.sieges) if (s.progress > maxSiegeProgress) maxSiegeProgress = s.progress;
  if (day % 30 === 0) {
    monthlyEconomy(c); governorInvestments(c); monthlySupply(c); monthlyGovernance(c); monthlyDivan(c); monthlyDynasty(c); monthlyDiplomacy(c); monthlyArmies(c); recalcRealms(c); checkRealmDeath(c);
    const sig = w.provinces.map((p) => p.owner).join(',');
    if (sig !== ownersSig) { ownerChanges++; ownersSig = sig; }
    const occupied = w.provinces.filter((p) => p.controller !== p.owner).length;
    const sieges = w.sieges.map((s) => `prov${s.province}:${Math.round(s.progress)}%`).join(' ');
    siegeEvents.push(`y${(day / 360).toFixed(1)} wars=${w.diplomacy.wars.length} sieges=${w.sieges.length} occupied=${occupied} ${sieges}`);
  }
};
while (world.tick < years * 360 * 10) {
  world.tick++;
  tickArmies(ctx); tickCombat(ctx); tickCouriers(ctx);
  if (world.tick % 10 === 0) daily(ctx);
}
console.log(siegeEvents.filter((_, i) => i % 6 === 0).join('\n'));
console.log('ownerChanges(monthly)=', ownerChanges, 'maxSiegeProgress=', maxSiegeProgress.toFixed(1), 'completedSieges=', completedSieges);
console.log('siegeEnd events:', world.log.filter((e) => e.kind === 'siegeEnd').length, 'siegeStart:', world.log.filter((e) => e.kind === 'siegeStart').length, 'battle:', world.log.filter((e) => e.kind === 'battle').length, 'rout:', world.log.filter((e) => e.kind === 'rout').length, 'overrun:', world.log.filter((e) => e.kind === 'overrun').length);
