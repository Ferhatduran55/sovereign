/**
 * Worker entry point: boot/load, deterministic tick loop, delta transport and command routing.
 * Simulation rules live in engine systems; message mechanics live in the bridge layer.
 */
import type { Command, SaveGame, WorkerMessage } from '../../shared/types/protocol';
import { Rng, clamp, hashString } from '../../shared/util/math';
import { generateWorld, toPacket } from '../map/WorldGenerator';
import type { WorldGeometry } from '../map/WorldGenerator';
import { setActiveHeightfield } from '../map/TerrainHeightfield';
import { WORLD_VERSION, createWorldState } from './WorldState';
import { advanceTick } from './advance';
import { migrateSave } from '../../shared/save/migrate';
import type { SimContext, WorldState } from './WorldState';
import { recalcRealms } from './EconomySystem';
import { validateDefinitions } from '../../data/registry';
import '../../data/units';
import '../../data/cultures';
import '../../data/buildings';
import '../../data/edicts';
import '../../data/doctrines';
import { DeltaBuilder } from '../bridge/delta';
import { handleCommand } from '../bridge/commands';

const scope = self as unknown as {
  postMessage: (message: WorkerMessage, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<Command>) => void) | null;
};
const post = (message: WorkerMessage, transfer: Transferable[] = []): void => scope.postMessage(message, transfer);

let ctx: SimContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const deltas = new DeltaBuilder();

function flush(full = false): void {
  if (!ctx) return;
  const packet = deltas.build(ctx.world, full);
  if (packet) post({ type: 'delta', packet });
}

function loop(): void {
  if (!ctx) return;
  const w = ctx.world;
  if (!w.paused && !w.victory) {
    const steps = clamp(Math.round(w.speed), 1, 5);
    for (let i = 0; i < steps; i++) advanceTick(ctx);
  }
  flush();
}

function copyGeometry(geo: WorldGeometry): { packet: ReturnType<typeof toPacket>; transfer: Transferable[] } {
  const packet = toPacket(geo);
  const hf = {
    ...packet.hf,
    heights: packet.hf.heights.slice(),
    moisture: packet.hf.moisture.slice(),
    forest: packet.hf.forest.slice(),
    waterSurface: packet.hf.waterSurface.slice(),
    flowX: packet.hf.flowX.slice(),
    flowZ: packet.hf.flowZ.slice(),
  };
  const raster = packet.raster.slice();
  return {
    packet: { ...packet, hf, raster },
    transfer: [hf.heights.buffer, hf.moisture.buffer, hf.forest.buffer, hf.waterSurface.buffer, hf.flowX.buffer, hf.flowZ.buffer, raster.buffer],
  };
}

function boot(config: SaveGame['config'], save: SaveGame | null): void {
  validateDefinitions(import.meta.env?.DEV ?? false);
  const seed = hashString(config.seed);
  const geo = generateWorld(
    {
      seed,
      provinceCount: config.provinceCount,
      cityCount: config.cityCount,
      villagesPerCity: config.villagesPerCity,
      realmCount: config.rivals + 1,
      worldType: config.worldType,
      waterRatio: config.waterRatio,
      riverDensity: config.riverDensity,
      lakeDensity: config.lakeDensity,
      provinceScale: config.provinceScale,
      playerCulture: config.culture,
    },
    (stage, pct) => post({ type: 'progress', stage, pct }),
  );
  setActiveHeightfield(geo.hf);
  let world: WorldState;
  if (save) {
    if (save.checksum !== geo.checksum) post({ type: 'error', message: 'checksum' });
    world = save.world;
    if (!world.dynamicRoads) world.dynamicRoads = [];
    if (!world.dynamicBridges) world.dynamicBridges = [];
    if (!world.settlementChanges) world.settlementChanges = [];
  } else {
    world = createWorldState(config, geo, seed);
  }
  ctx = { world, geo, rng: new Rng(world.rngState), pf: geo.pathfinder, riskCache: new Map() };
  for (const mod of world.terrainMods) ctx.pf.applyMod(mod);
  for (const road of world.dynamicRoads) ctx.pf.markRoad(road.points, road.major);
  for (const bridge of world.dynamicBridges) ctx.pf.markBridge(bridge.x, bridge.z, bridge.length * 0.5 + 10);
  for (const change of world.settlementChanges) {
    const province = geo.provinces[change.id];
    if (province) {
      province.settlement = change.settlement;
      province.x = change.x;
      province.z = change.z;
      if (change.name) province.name = change.name;
    }
  }
  if (!save) {
    recalcRealms(ctx);
    for (const realm of world.realms) realm.manpower = Math.round(realm.manpowerMax * 0.6);
    world.paused = true;
  }
  deltas.reset();
  const geometry = copyGeometry(geo);
  post({ type: 'geometry', packet: geometry.packet }, geometry.transfer);
  flush(true);
  if (!timer) timer = setInterval(loop, 100);
}

function handle(command: Command): void {
  if (command.type === 'init') {
    boot(command.config, null);
    return;
  }
  if (command.type === 'load') {
    let save = command.save;
    try {
      save = migrateSave(command.save).save;
      if (save.world.version < WORLD_VERSION) save.world.version = WORLD_VERSION;
    } catch {
      post({ type: 'error', message: 'version' });
      return;
    }
    boot(save.config, save);
    return;
  }
  if (!ctx) return;
  handleCommand(ctx, command, post, flush);
}

scope.onmessage = (event: MessageEvent<Command>): void => {
  try {
    handle(event.data);
  } catch (error) {
    post({
      type: 'error',
      message: error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error),
    });
  }
};

export {};
