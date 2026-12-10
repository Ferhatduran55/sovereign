/**
 * Authoritative simulation state shape (shared, ADR-0002).
 *
 * This is the *type* only — creation, mutation and rules live in `engine/sim/state/world.ts`.
 * Moving it here breaks the `types → engine` dependency cycle: `shared` must never import `engine`.
 */
import type { NewGameConfig, SandboxState } from './config';
import type { Army, Battle, Corps, Courier, Siege } from './entities';
import type { CouncilSession, DiplomacyState } from './diplomacy';
import type { EventLogEntry, TimelapseFrame, VictoryState } from './events';
import type {
  BridgeSite, ProvinceState, Realm, RegionWeather, RoadPath, SettlementKind, TerrainMod,
} from './world';

export interface MultiplayerRosterSeat {
  peerId: string;
  realmId: number;
  /** Opaque guest-held resume secret; host stores it here, while only that peer's join/welcome frames carry it. */
  resumeToken: string;
  connected: boolean;
  ready: boolean;
  aiControlled: boolean;
  reclaimPending: boolean;
  disconnectedAtMs: number | null;
}

/** Host-only persistent campaign metadata; never included in guest DeltaPackets. */
export interface MultiplayerCampaignState {
  sessionId: string;
  roster: MultiplayerRosterSeat[];
  rosterLocked: boolean;
  matchStarted: boolean;
  startedTick: number;
  preparationYears: number;
  targetScore: number;
  allianceCooldownYears: number;
  objectiveProvinces: number[];
  scoredThroughTick: number;
  scores: number[];
  battleScores: number[];
  allianceCooldownUntil: number[];
}

export interface SessionLobbyRealm {
  id: number;
  name: string;
  color: number;
  alive: boolean;
}

export interface SessionLobbySeat {
  peerId: string;
  realmId: number;
  connected: boolean;
  ready: boolean;
  reclaimPending: boolean;
  aiControlled: boolean;
}

export interface SessionLobbyState {
  hostRealm: number;
  rosterLocked: boolean;
  matchStarted: boolean;
  realms: SessionLobbyRealm[];
  seats: SessionLobbySeat[];
}

export interface MultiplayerMatchView {
  enabled: boolean;
  started: boolean;
  startedTick: number;
  preparationYears: number;
  targetScore: number;
  allianceCooldownYears: number;
  scores: number[];
  battleScores: number[];
}

export interface WorldState {
  version: number;
  config: NewGameConfig;
  seed: number;
  rngState: number;
  tick: number;
  speed: number;
  paused: boolean;
  nextId: number;
  /**
   * Open War Council (Kurultay) sessions, keyed by session id.
   * Phase 2.8: these used to live in a module-level Map inside WarCouncil.ts, which meant the same
   * seed could produce different doctrine picks in a reloaded process and a saved game lost its
   * open councils. They are part of the world now.
   */
  councils: Record<number, CouncilSession>;
  /** Opening organization for every army in an active battle, keyed by army id. */
  battleStartOrg: Record<number, number>;
  nextEventId: number;
  playerRealm: number;
  /** Null in ordinary campaigns; host credentials stay in its save/Worker and guests keep only their own token locally. */
  multiplayer: MultiplayerCampaignState | null;
  realms: Realm[];
  /** Host-authoritative, per-realm fog memory persisted with the campaign save. */
  vision: RealmVisionState[];
  provinces: ProvinceState[];
  armies: Army[];
  corps: Corps[];
  couriers: Courier[];
  sieges: Siege[];
  battles: Battle[];
  diplomacy: DiplomacyState;
  weather: RegionWeather[];
  terrainMods: TerrainMod[];
  dynamicRoads: RoadPath[];
  dynamicBridges: BridgeSite[];
  settlementChanges: { id: number; settlement: SettlementKind; x: number; z: number; name?: string }[];
  log: EventLogEntry[];
  snapshots: TimelapseFrame[];
  sandbox: SandboxState;
  victory: VictoryState | null;
  throneProvince: number;
  throneHolder: number;
  throneSince: number;
  battlesWon: number[];
}

/** Per-realm province visibility and stale ownership memory. -2 means never explored; -1 is known neutral. */
export interface RealmVisionState {
  realmId: number;
  current: boolean[];
  explored: boolean[];
  lastKnownOwner: number[];
  lastSeenTick: number[];
}

