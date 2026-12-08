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

for (const vk of ['sovereignty', 'throne', 'conquest'] as const) {
  const cfg = { ...defaultNewGame(), seed: '123456', victory: vk };
  const seed = hashString(cfg.seed);
  const geo = generateWorld({ seed, provinceCount: cfg.provinceCount, cityCount: cfg.cityCount, villagesPerCity: cfg.villagesPerCity, realmCount: cfg.rivals + 1, worldType: cfg.worldType, waterRatio: cfg.waterRatio, riverDensity: cfg.riverDensity, lakeDensity: cfg.lakeDensity, provinceScale: cfg.provinceScale, playerCulture: cfg.culture });
  setActiveHeightfield(geo.hf);
  const world = createWorldState(cfg, geo, seed);
  world.paused = false;
  world.realms[0].isPlayer = false;
  for (const r of world.realms) r.manpower = Math.round(r.manpowerMax * 0.6);
  const rng = new Rng(world.rngState);
  const ctx: SimContext = { world, geo, rng, pf: geo.pathfinder, riskCache: new Map() };
  recalcRealms(ctx);
  const daily = (c: SimContext): void => {
    const w = c.world;
    updateWeather(c); seasonTransition(c); dailyEconomy(c); dailySupply(c); dailyGovernance(c); dailyDiplomacy(c); dailyArmies(c); tickAI(c); checkVictory(c);
    const day = Math.floor(w.tick / 10);
    if (day % 30 === 0) { monthlyEconomy(c); governorInvestments(c); monthlySupply(c); monthlyGovernance(c); monthlyDivan(c); monthlyDynasty(c); monthlyDiplomacy(c); monthlyArmies(c); recalcRealms(c); checkRealmDeath(c); }
  };
  while (world.tick < 150 * 360 * 10 && !world.victory) {
    world.tick++;
    tickArmies(ctx); tickCombat(ctx); tickCouriers(ctx);
    if (world.tick % 10 === 0) daily(ctx);
  }
  const sizes = world.realms.map((r) => world.provinces.filter((p) => p.owner === r.id).length);
  const lead = Math.max(...sizes);
  const largest = sizes.filter((n) => n === lead).length;
  console.log(vk, '->', world.victory ? `year ${(world.tick / 3600).toFixed(1)} winner=${world.victory.winner} kind=${world.victory.kind}` : 'no victory in 150y');
  // probe detail: how close was the map to a single-realm conquest?
  console.log(`   provinces leading=${lead}/${world.provinces.length} (${((lead / world.provinces.length) * 100).toFixed(0)}%) realmsAtLead=${largest} alive=${world.realms.filter((r) => r.alive).length}`);
}
