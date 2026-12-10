/** Builds deterministic worker delta packets without owning or mutating simulation state. */
import type { DeltaPacket } from '../../shared/types/protocol';
import type { WorldState } from '../sim/WorldState';

class Track<T extends { id: number }> {
  private prev = new Map<number, string>();

  diff(items: T[], force: boolean): { changed: T[]; removed: number[] } {
    const seen = new Set<number>();
    const changed: T[] = [];
    for (const item of items) {
      seen.add(item.id);
      const serialized = JSON.stringify(item);
      if (force || this.prev.get(item.id) !== serialized) {
        this.prev.set(item.id, serialized);
        changed.push(item);
      }
    }
    const removed: number[] = [];
    for (const id of [...this.prev.keys()]) {
      if (!seen.has(id)) {
        removed.push(id);
        this.prev.delete(id);
      }
    }
    return { changed, removed };
  }

  reset(): void {
    this.prev.clear();
  }
}

/** Per-worker mirror bookkeeping; reset when a world is initialized or loaded. */
export class DeltaBuilder {
  private readonly realms = new Track<WorldState['realms'][number]>();
  private readonly provinces = new Track<WorldState['provinces'][number]>();
  private readonly armies = new Track<WorldState['armies'][number]>();
  private readonly couriers = new Track<WorldState['couriers'][number]>();
  private readonly sieges = new Track<WorldState['sieges'][number]>();
  private readonly battles = new Track<WorldState['battles'][number]>();
  private readonly corps = new Track<WorldState['corps'][number]>();
  private lastWeather = '';
  private lastDiplo = '';
  private lastEvent = 0;
  private lastSpeed = Number.NaN;
  private lastPaused: boolean | null = null;
  private lastPlayerRealm = -1;
  private lastThroneProvince = -2;
  private lastTick = -1;
  private lastVictory = '';
  private lastSandbox = '';
  private lastSnapLen = 0;
  private lastDynRoads = 0;
  private lastDynBridges = 0;
  private lastSettlementChanges = 0;

  reset(): void {
    [this.realms, this.provinces, this.armies, this.couriers, this.sieges, this.battles, this.corps].forEach((track) => track.reset());
    this.lastWeather = '';
    this.lastDiplo = '';
    this.lastEvent = 0;
    this.lastSpeed = Number.NaN;
    this.lastPaused = null;
    this.lastPlayerRealm = -1;
    this.lastThroneProvince = -2;
    this.lastTick = -1;
    this.lastVictory = '';
    this.lastSandbox = '';
    this.lastSnapLen = 0;
    this.lastDynRoads = 0;
    this.lastDynBridges = 0;
    this.lastSettlementChanges = 0;
  }

  build(world: WorldState, full: boolean): DeltaPacket | null {
    const slow = full || world.tick % 5 === 0 || world.paused;
    const realms = slow ? this.realms.diff(world.realms, full) : { changed: [], removed: [] };
    const provinces = slow ? this.provinces.diff(world.provinces, full) : { changed: [], removed: [] };
    const armies = this.armies.diff(world.armies, full);
    const couriers = this.couriers.diff(world.couriers, full);
    const sieges = this.sieges.diff(world.sieges, full);
    const battles = this.battles.diff(world.battles, full);
    const corps = this.corps.diff(world.corps, full);
    const weatherJson = JSON.stringify(world.weather);
    const weather = full || weatherJson !== this.lastWeather ? world.weather : null;
    this.lastWeather = weatherJson;
    let diplomacy = null;
    if (slow) {
      const diplomacyJson = JSON.stringify(world.diplomacy);
      if (full || diplomacyJson !== this.lastDiplo) diplomacy = world.diplomacy;
      this.lastDiplo = diplomacyJson;
    }
    const events = world.log.filter((event) => event.id > this.lastEvent);
    if (events.length) this.lastEvent = events[events.length - 1]!.id;
    const victoryJson = JSON.stringify(world.victory);
    const victory = full || victoryJson !== this.lastVictory ? world.victory : null;
    this.lastVictory = victoryJson;
    const sandboxJson = JSON.stringify(world.sandbox);
    const sandbox = full || sandboxJson !== this.lastSandbox ? world.sandbox : null;
    this.lastSandbox = sandboxJson;
    const snapshots = full || world.snapshots.length !== this.lastSnapLen ? world.snapshots : null;
    this.lastSnapLen = world.snapshots.length;
    const dynamicRoads = full || world.dynamicRoads.length !== this.lastDynRoads ? world.dynamicRoads : null;
    this.lastDynRoads = world.dynamicRoads.length;
    const dynamicBridges = full || world.dynamicBridges.length !== this.lastDynBridges ? world.dynamicBridges : null;
    this.lastDynBridges = world.dynamicBridges.length;
    const settlementChanges = full || world.settlementChanges.length !== this.lastSettlementChanges ? world.settlementChanges : null;
    this.lastSettlementChanges = world.settlementChanges.length;
    const scalarStateChanged = this.lastTick !== world.tick || this.lastSpeed !== world.speed || this.lastPaused !== world.paused ||
      this.lastPlayerRealm !== world.playerRealm || this.lastThroneProvince !== world.throneProvince;
    this.lastTick = world.tick;
    this.lastSpeed = world.speed;
    this.lastPaused = world.paused;
    this.lastPlayerRealm = world.playerRealm;
    this.lastThroneProvince = world.throneProvince;
    const nothing =
      !full && !scalarStateChanged && !realms.changed.length && !provinces.changed.length && !armies.changed.length && !armies.removed.length && !couriers.changed.length && !couriers.removed.length &&
      !sieges.changed.length && !sieges.removed.length && !battles.changed.length && !battles.removed.length && !corps.changed.length && !corps.removed.length && !weather && !diplomacy &&
      !events.length && !victory && !sandbox && !dynamicRoads && !dynamicBridges && !settlementChanges;
    if (nothing) return null;
    return {
      full,
      tick: world.tick,
      speed: world.speed,
      paused: world.paused,
      realms: realms.changed,
      provinces: provinces.changed,
      armies: armies.changed,
      armiesRemoved: armies.removed,
      couriers: couriers.changed,
      couriersRemoved: couriers.removed,
      sieges: sieges.changed,
      siegesRemoved: sieges.removed,
      battles: battles.changed,
      battlesRemoved: battles.removed,
      corps: corps.changed,
      corpsRemoved: corps.removed,
      weather,
      diplomacy,
      events,
      victory,
      sandbox,
      playerRealm: world.playerRealm,
      throneProvince: world.throneProvince,
      config: full ? world.config : null,
      snapshots,
      terrainMods: world.terrainMods.length,
      dynamicRoads,
      dynamicBridges,
      settlementChanges,
    };
  }
}
