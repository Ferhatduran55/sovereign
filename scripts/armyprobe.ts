/** Sizes: starting army vs garrison vs siege rate — the core "why no province changes hands" numbers. */
import { defaultNewGame } from '../src/shared/types/config';
import { createWorldState } from '../src/engine/sim/WorldState';
import type { SimContext } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { Rng, hashString } from '../src/shared/util/math';
import { recalcRealms } from '../src/engine/sim/EconomySystem';
import { armyTotal } from '../src/engine/combat/ArmyTemplate';
import { clamp } from '../src/shared/util/math';
const cfg = { ...defaultNewGame(), seed: '123456' };
const seed = hashString(cfg.seed);
const geo = generateWorld({ seed, provinceCount: cfg.provinceCount, cityCount: cfg.cityCount, villagesPerCity: cfg.villagesPerCity, realmCount: cfg.rivals + 1, worldType: cfg.worldType, waterRatio: cfg.waterRatio, riverDensity: cfg.riverDensity, lakeDensity: cfg.lakeDensity, provinceScale: cfg.provinceScale, playerCulture: cfg.culture });
setActiveHeightfield(geo.hf);
const world = createWorldState(cfg, geo, seed);
recalcRealms({ world, geo, rng: new Rng(1), pf: geo.pathfinder, riskCache: new Map() } as SimContext);
console.log('starting armies per realm:');
for (const r of world.realms) {
  const mine = world.armies.filter((a) => a.owner === r.id);
  console.log(`  realm ${r.id}: ${mine.length} armies, sizes=[${mine.map((a) => armyTotal(a)).join(',')}] total=${mine.reduce((s, a) => s + armyTotal(a), 0)} manpowerMax=${r.manpowerMax}`);
}
const garrisons = world.provinces.map((p) => p.garrison).filter((g) => g > 0);
console.log('garrison: avg=' + (garrisons.reduce((a, b) => a + b, 0) / garrisons.length).toFixed(0), 'max=' + Math.max(...garrisons));
// siege model replication
for (const pid of [world.realms[0].capital]) {
  const p = world.provinces[pid];
  const g = geo.provinces[pid];
  const fort = (g.settlement === 'city' ? 3 : g.settlement === 'castle' ? 4 : 1) + p.buildings.walls * 0.8;
  const garrison = p.garrison + p.population * 0.01;
  const baseDays = 20 + fort * 18 + garrison / 25;
  for (const power of [200, 400, 1000, 2000, 4000]) {
    const rate = (100 / baseDays) * clamp(power / (garrison + 400), 0.4, 3);
    console.log(`  capital siege, power=${power}: ${rate.toFixed(2)}%/day -> ${Math.round(100 / rate)} days (baseDays=${baseDays.toFixed(0)})`);
  }
}
// read from balance so the probe never lies after a tuning change
const { AI_BALANCE: AI } = await import('../src/engine/content/balance/ai');
console.log(
  `AI auto-peace triggers: warscore<${AI.peaceWarscoreLow} | exhaustion>${AI.peaceExhaustion} | ` +
    `war age>${AI.peaceMaxWarTicks} ticks (=${AI.peaceMaxWarTicks / 10} days) | ws>${AI.peaceWarscoreHigh}`,
);
