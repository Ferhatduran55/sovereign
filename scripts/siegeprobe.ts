/**
 * Siege throughput (engine/combat): do sieges start, progress and *finish*?
 *
 * The probe used to keep its counters inside a `daily()` helper that nothing ever called, so every
 * number it printed was zero — it could not have caught the stuck-siege bug even while provinces sat
 * frozen for a thousand days. It now measures from `advanceTick` directly.
 *
 * Reported: sieges started/finished/lifted, peak progress, how many provinces changed hands, and the
 * longest a siege sat without progress while an army was holding it (a stuck siege in disguise).
 *
 * Run: npx tsx scripts/siegeprobe.ts [years]
 */
import { defaultNewGame } from '../src/shared/types/config';
import { advanceTick } from '../src/engine/sim/advance';
import { createWorldState } from '../src/engine/sim/WorldState';
import type { SimContext } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { Rng, hashString } from '../src/shared/util/math';
import { recalcRealms } from '../src/engine/sim/EconomySystem';

const years = Number(process.argv[2] ?? 15);
const cfg = { ...defaultNewGame(), seed: '123456', victory: 'endless' as const };
const seed = hashString(cfg.seed);
const geo = generateWorld({ seed, provinceCount: cfg.provinceCount, cityCount: cfg.cityCount, villagesPerCity: cfg.villagesPerCity, realmCount: cfg.rivals + 1, worldType: cfg.worldType, waterRatio: cfg.waterRatio, riverDensity: cfg.riverDensity, lakeDensity: cfg.lakeDensity, provinceScale: cfg.provinceScale, playerCulture: cfg.culture });
setActiveHeightfield(geo.hf);
const world = createWorldState(cfg, geo, seed);
world.paused = false;
world.realms[0]!.isPlayer = false;
for (const r of world.realms) r.manpower = Math.round(r.manpowerMax * 0.6);
const ctx: SimContext = { world, geo, rng: new Rng(world.rngState), pf: geo.pathfinder, riskCache: new Map() };
recalcRealms(ctx);

let lastEvent = -1;
let start = 0;
let end = 0;
let lift = 0;
const liftReasons = new Map<string, number>();
let maxProgress = 0;
let captured = 0;
const controllerBefore = world.provinces.map((p) => p.controller);
const progress = new Map<number, number>();
const frozenFor = new Map<number, number>();
let worstFrozen = 0;

for (let t = 0; t < years * 360 * 10; t++) {
  advanceTick(ctx);
  for (const e of world.log) {
    if (e.id <= lastEvent) continue;
    lastEvent = e.id;
    if (e.kind === 'siegeStart') start++;
    else if (e.kind === 'siegeEnd') end++;
    else if (e.kind === 'siegeLift') {
      lift++;
      const r = String(e.params.reason ?? 'unknown');
      liftReasons.set(r, (liftReasons.get(r) ?? 0) + 1);
    }
  }
  // progress that stops while an army is standing on the walls is a stuck siege
  for (const s of world.sieges) {
    const prev = progress.get(s.id);
    progress.set(s.id, s.progress);
    if (s.progress > maxProgress) maxProgress = s.progress;
    if (prev !== undefined && s.progress === prev) {
      const n = (frozenFor.get(s.id) ?? 0) + 1;
      frozenFor.set(s.id, n);
      if (n > worstFrozen) worstFrozen = n;
    } else frozenFor.set(s.id, 0);
  }
  for (const p of world.provinces) {
    if (p.controller !== controllerBefore[p.id]) {
      captured++;
      controllerBefore[p.id] = p.controller;
    }
  }
}

console.log(`sieges over ${years}y: started=${start} completed=${end} lifted=${lift}`);
console.log('lift reasons:', [...liftReasons.entries()].map(([k, v]) => `${k}:${v}`).join(' | ') || 'none');
console.log(`peak progress=${maxProgress.toFixed(0)}% provinces changed controller=${captured}`);
console.log(`longest siege without progress: ${(worstFrozen / 10).toFixed(1)} days`);
const ok = start > 0 && end > 0 && maxProgress > 50 && worstFrozen / 10 <= 60;
console.log(ok ? 'PASS: sieges start, progress and complete' : 'FAIL: sieges are not making progress');
process.exit(ok ? 0 : 1);
