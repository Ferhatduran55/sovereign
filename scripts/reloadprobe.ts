/**
 * Reload-equivalence probe: does continuing a saved game behave like continuing without a reload?
 *
 * Phase 1 (`--write`) runs N years and dumps the world to /tmp. Phase 2 (`--continue <file>`) loads
 * that dump in a *fresh process* (module-level state empty, exactly like a browser reload) and runs
 * M more years, printing a hash. Running phase 2 twice and comparing isolates "module state leaked
 * into the simulation" from "the world itself is non-deterministic".
 *
 * Usage:
 *   npx tsx scripts/reloadprobe.ts --write 2 123456 /tmp/rel-a.json
 *   npx tsx scripts/reloadprobe.ts --continue 2 /tmp/rel-a.json     # twice, compare hashes
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { defaultNewGame } from '../src/shared/types/config';
import { createWorldState, checkVictory } from '../src/engine/sim/WorldState';
import type { SimContext, WorldState } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { Rng, hashString } from '../src/shared/util/math';
import { migrateSave } from '../src/shared/save/migrate';
import { dailyEconomy, governorInvestments, monthlyEconomy, recalcRealms } from '../src/engine/sim/EconomySystem';
import { dailySupply, monthlySupply } from '../src/engine/sim/SupplySystem';
import { dailyGovernance, monthlyDivan, monthlyGovernance } from '../src/engine/sim/VassalGovernance';
import { checkRealmDeath, dailyDiplomacy, monthlyDiplomacy } from '../src/engine/sim/DiplomacySystem';
import { monthlyDynasty, seasonTransition, updateWeather } from '../src/engine/sim/DynastySystem';
import { tickAI } from '../src/engine/sim/AISystem';
import { dailyArmies, monthlyArmies, tickArmies } from '../src/engine/combat/ArmyManager';
import { tickCombat } from '../src/engine/combat/CombatResolver';
import { tickCouriers } from '../src/engine/sim/CourierSystem';

type Cfg = ReturnType<typeof defaultNewGame>;

function daily(c: SimContext): void {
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
  }
}

function advance(world: WorldState, geo: ReturnType<typeof generateWorld>, years: number): void {
  const ctx: SimContext = { world, geo, rng: new Rng(world.rngState), pf: geo.pathfinder, riskCache: new Map() };
  const endTick = world.tick + years * 360 * 10;
  while (world.tick < endTick && !world.victory) {
    world.tick++;
    tickArmies(ctx);
    tickCombat(ctx);
    tickCouriers(ctx);
    if (world.tick % 10 === 0) daily(ctx);
  }
  world.rngState = ctx.rng.state;
}

function geometryFor(cfg: Cfg): ReturnType<typeof generateWorld> {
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
  return geo;
}

const hashOf = (w: WorldState): string => createHash('sha256').update(JSON.stringify(w)).digest('hex').slice(0, 16);

const mode = process.argv[2];
if (mode === '--write') {
  const years = Number(process.argv[3] ?? 2);
  const cfg = { ...defaultNewGame(), seed: process.argv[4] ?? '123456', victory: 'endless' as const };
  const geo = geometryFor(cfg);
  const world = createWorldState(cfg, geo, hashString(cfg.seed));
  world.paused = false;
  world.realms[0]!.isPlayer = false;
  for (const r of world.realms) r.manpower = Math.round(r.manpowerMax * 0.6);
  advance(world, geo, years);
  const out = process.argv[5] ?? '/tmp/rel.json';
  writeFileSync(out, JSON.stringify({ geoSeed: hashString(cfg.seed), world }));
  console.log(`wrote ${out} at tick=${world.tick} hash=${hashOf(world)} armies=${world.armies.length}`);
} else if (mode === '--continue') {
  const years = Number(process.argv[3] ?? 2);
  const parsed = JSON.parse(readFileSync(process.argv[4] ?? '/tmp/rel.json', 'utf8')) as {
    geoSeed: number;
    world: WorldState;
    save?: unknown;
  };
  const geoSeed = parsed.geoSeed;
  let raw = parsed.world;
  // v3 dumps predate `world.councils`; migrate them exactly like the worker does so the probe
  // checks the same upgrade path a real save takes
  if (parsed.save) {
    raw = migrateSave(parsed.save as never).save.world as typeof raw;
  } else if (!raw.councils) {
    console.log('note: pre-v4 dump, applying empty war-council registry');
    raw.councils = {};
  }
  const cfg = raw.config;
  const geo = geometryFor(cfg);
  if (geo.checksum !== undefined && geoSeed !== hashString(cfg.seed)) console.error('seed mismatch');
  advance(raw, geo, years);
  console.log(`continued to tick=${raw.tick} hash=${hashOf(raw)} armies=${raw.armies.length} sieges=${raw.sieges.length}`);
} else {
  console.error('usage: --write <years> <seed> <file> | --continue <years> <file>');
  process.exit(2);
}
