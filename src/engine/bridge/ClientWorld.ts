/** Main-thread mirror of the authoritative simulation, rebuilt from worker delta packets. */
import { DEFAULT_SANDBOX } from '../../shared/types/config';
import type { NewGameConfig, SandboxState } from '../../shared/types/config';
import type { Army, Battle, Corps, Courier, Siege } from '../../shared/types/entities';
import type { DiplomacyState } from '../../shared/types/diplomacy';
import type { EventLogEntry, TimelapseFrame, VictoryState } from '../../shared/types/events';
import type { DeltaPacket, GuestVisibilityPacket } from '../../shared/types/protocol';
import type { MultiplayerMatchView } from '../../shared/types/worldState';
import type { ProvinceState, Realm, RegionWeather } from '../../shared/types/world';

export class ClientWorld {
  tick = 0;
  speed = 1;
  paused = true;
  playerRealm = 0;
  throneProvince = -1;
  config: NewGameConfig | null = null;
  realms = new Map<number, Realm>();
  provinces: ProvinceState[] = [];
  armies = new Map<number, Army>();
  couriers = new Map<number, Courier>();
  sieges = new Map<number, Siege>();
  battles = new Map<number, Battle>();
  corps = new Map<number, Corps>();
  weather: RegionWeather[] = [];
  diplomacy: DiplomacyState | null = null;
  events: EventLogEntry[] = [];
  dynamicRoads: NonNullable<DeltaPacket['dynamicRoads']> = [];
  dynamicBridges: NonNullable<DeltaPacket['dynamicBridges']> = [];
  settlementChanges: NonNullable<DeltaPacket['settlementChanges']> = [];
  victory: VictoryState | null = null;
  match: MultiplayerMatchView = { enabled: false, started: false, startedTick: -1, preparationYears: 0, targetScore: 0, allianceCooldownYears: 0, scores: [], battleScores: [] };
  /** Non-null only for host-authoritative guest views. */
  visibility: GuestVisibilityPacket | null = null;
  sandbox: SandboxState = { ...DEFAULT_SANDBOX };
  snapshots: TimelapseFrame[] = [];
  version = 0;
  ownersVersion = 0;
  ready = false;

  reset(): void {
    this.realms.clear();
    this.provinces = [];
    this.armies.clear();
    this.couriers.clear();
    this.sieges.clear();
    this.battles.clear();
    this.corps.clear();
    this.events = [];
    this.dynamicRoads = [];
    this.dynamicBridges = [];
    this.settlementChanges = [];
    this.victory = null;
    this.match = { enabled: false, started: false, startedTick: -1, preparationYears: 0, targetScore: 0, allianceCooldownYears: 0, scores: [], battleScores: [] };
    this.visibility = null;
    this.snapshots = [];
    this.diplomacy = null;
    this.ready = false;
  }

  get player(): Realm | undefined {
    return this.realms.get(this.playerRealm);
  }
  get day(): number {
    return Math.floor(this.tick / 10);
  }
  get seasonFloat(): number {
    return (((this.tick / 10) % 360) / 90) % 4;
  }

  owners(): number[] {
    return this.provinces.map((p) => p.owner);
  }

  realmColor(id: number): number {
    return id < 0 ? 0x444444 : this.realms.get(id)?.color ?? 0x888888;
  }

  /** Applies a delta; returns the newly received events. */
  apply(p: DeltaPacket): EventLogEntry[] {
    if (p.full) this.reset();
    this.tick = p.tick;
    this.speed = p.speed;
    this.paused = p.paused;
    this.playerRealm = p.playerRealm;
    this.throneProvince = p.throneProvince;
    if (p.config) this.config = p.config;
    for (const r of p.realms) this.realms.set(r.id, r);
    let ownersChanged = p.full;
    for (const pr of p.provinces) {
      const old = this.provinces[pr.id];
      if (!old || old.owner !== pr.owner || old.controller !== pr.controller) ownersChanged = true;
      this.provinces[pr.id] = pr;
    }
    for (const a of p.armies) this.armies.set(a.id, a);
    for (const id of p.armiesRemoved) this.armies.delete(id);
    for (const c of p.couriers) this.couriers.set(c.id, c);
    for (const id of p.couriersRemoved) this.couriers.delete(id);
    for (const s of p.sieges) this.sieges.set(s.id, s);
    for (const id of p.siegesRemoved) this.sieges.delete(id);
    for (const b of p.battles) this.battles.set(b.id, b);
    for (const id of p.battlesRemoved) this.battles.delete(id);
    for (const c of p.corps) this.corps.set(c.id, c);
    for (const id of p.corpsRemoved) this.corps.delete(id);
    if (p.weather) this.weather = p.weather;
    if (p.dynamicRoads !== null && p.dynamicRoads !== undefined) this.dynamicRoads = p.dynamicRoads;
    if (p.dynamicBridges !== null && p.dynamicBridges !== undefined) this.dynamicBridges = p.dynamicBridges;
    if (p.settlementChanges !== null && p.settlementChanges !== undefined) this.settlementChanges = p.settlementChanges;
    if (p.diplomacy) this.diplomacy = p.diplomacy;
    if (p.victory !== null || p.full) this.victory = p.victory;
    this.match = p.match;
    if (p.visibility) this.visibility = p.visibility;
    if (p.sandbox) this.sandbox = p.sandbox;
    if (p.snapshots) this.snapshots = p.snapshots;
    if (p.events.length) {
      this.events.push(...p.events);
      if (this.events.length > 400) this.events.splice(0, this.events.length - 400);
    }
    if (ownersChanged) this.ownersVersion++;
    this.version++;
    if (p.full) this.ready = true;
    return p.events;
  }
}
