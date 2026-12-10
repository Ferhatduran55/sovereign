/** Typed Worker <-> Main thread commands and delta packets. */
import type { NewGameConfig, SandboxState } from './config';
import type { Army, ArmyOrder, BattleLine, Battle, Corps, Courier, CourierPayload, CourierTask, OrderKind, PresetId, RouteMode, Siege, Stance, UnitType } from './entities';
import type { CouncilContext, CouncilSession, DiplomacyAction, DiplomacyState, DoctrineId, PeaceTerms } from './diplomacy';
import type { EventLogEntry, VictoryState } from './events';
import type { BridgeSite, BuildingId, DivanFocus, EdictId, GeometryPacket, ProvinceState, Realm, RegionWeather, RoadPath, Season, SettlementKind, WeatherKind } from './world';
import type { MultiplayerMatchView, SessionLobbyState, WorldState } from './worldState';

export type SandboxOp =
  | { op: 'addGold'; amount: number }
  | { op: 'addManpower'; amount: number }
  | { op: 'spawnArmy'; x: number; z: number; count: number; realm: number; unit: UnitType }
  | { op: 'toggleFog'; value: boolean }
  | { op: 'editProvince'; id: number; prosperity?: number; loyalty?: number; owner?: number }
  | { op: 'buff'; key: 'taxMul' | 'manpowerMul' | 'speedMul' | 'moraleMul'; value: number }
  | { op: 'weather'; region: number; kind: WeatherKind }
  | { op: 'season'; season: Season }
  | { op: 'treaty'; a: number; b: number; kind: 'war' | 'peace' | 'alliance' | 'nap' | 'trade' };

export type Command =
  | { type: 'init'; config: NewGameConfig }
  | { type: 'load'; save: SaveGame }
  | { type: 'setSpeed'; speed: number }
  | { type: 'setPaused'; paused: boolean }
  | { type: 'move'; ids: number[]; x: number; z: number; append: boolean; mode: RouteMode }
  | { type: 'stop'; ids: number[] }
  | { type: 'stance'; ids: number[]; stance: Stance }
  | { type: 'order'; ids: number[]; kind: OrderKind; province: number; entity: number }
  | { type: 'merge'; ids: number[] }
  | { type: 'split'; id: number; slotIds: number[] }
  | { type: 'preset'; id: number; preset: PresetId }
  | { type: 'autoBalance'; id: number }
  | { type: 'moveSlot'; id: number; slotId: number; line: BattleLine }
  | { type: 'lock'; ids: number[]; locked: boolean }
  | { type: 'corps'; key: number; ids: number[] }
  | { type: 'recruit'; province: number; unit: UnitType; count: number }
  | { type: 'raiseArmy'; province: number }
  | { type: 'summon'; leadId: number; ids: number[] }
  | { type: 'detach'; ids: number[] }
  | { type: 'courier'; kind: CourierPayload; from: number; to: number; gold: number; manpower: number; armyId: number; mode: RouteMode; invest: string }
  | { type: 'courierBundle'; from: number; to: number; mode: RouteMode; tasks: CourierTask[] }
  | { type: 'establishDivan'; province: number }
  | { type: 'setDivanDirective'; focus: DivanFocus; autoTax: boolean; autoBuild: boolean; autoRecruit: boolean; budgetReserve: number }
  | { type: 'migrateVillage'; from: number; to: number }
  | { type: 'buildRoad'; from: number; to: number }
  /** Draw a road between two points the player picked, inside a province they own. */
  | { type: 'buildRoadAt'; province: number; ax: number; az: number; bx: number; bz: number }
  | { type: 'buildBridge'; province: number; x: number; z: number }
  | { type: 'invest'; province: number; building: BuildingId; via: 'hero' | 'courier'; mode: RouteMode }
  | { type: 'collectTax'; province: number }
  /** Player-ordered treasury run: faster than the interval, but the express fee is real gold. */
  | { type: 'sendTaxCaravan'; expedite: boolean }
  | { type: 'holdCourt'; province: number }
  | { type: 'diplomacy'; action: DiplomacyAction; target: number; terms?: PeaceTerms }
  | { type: 'answerOffer'; id: number; accept: boolean }
  | { type: 'edict'; id: EdictId; enable: boolean }
  | { type: 'governor'; province: number }
  | { type: 'councilOpen'; context: CouncilContext; armyId: number; targetId: number }
  | { type: 'councilChoose'; sessionId: number; doctrine: DoctrineId }
  | { type: 'siegeMode'; id: number; mode: 'starve' | 'assault' }
  | { type: 'save'; name: string; reqId: number }
  | { type: 'sandbox'; op: SandboxOp };

export type WorkerRequest = Command
  | { type: 'sessionStart'; sessionId: string }
  | { type: 'sessionAdmin'; action: 'start-match' }
  | { type: 'sessionAdmin'; action: 'assign-realm'; peerId: string; realmId: number }
  | { type: 'sessionAdmin'; action: 'approve-reclaim'; peerId: string; approve: boolean }
  | { type: 'sessionFrame'; frame: string }
  | { type: 'sessionSaveResult'; peerId: string; requestId: number; saved: boolean }
  | { type: 'sessionDisconnect'; peerId: string }
  | { type: 'sessionStop' };

export type WorkerSessionStatus =
  | { type: 'session-status'; state: 'ready' | 'stopped' }
  | { type: 'session-status'; state: 'snapshot-sent' | 'guest-ready'; peerId: string }
  | { type: 'session-status'; state: 'lobby'; lobby: SessionLobbyState }
  | { type: 'session-status'; state: 'rejected'; reason: string; peerId?: string };

export interface GuestVisibilityPacket {
  visible: number[];
  explored: number[];
}

export interface DeltaPacket {
  full: boolean;
  /** Present only on host-projected guest packets; hidden-state filtering is not client-side policy. */
  visibility: GuestVisibilityPacket | null;
  tick: number;
  speed: number;
  paused: boolean;
  realms: Realm[];
  provinces: ProvinceState[];
  armies: Army[];
  armiesRemoved: number[];
  couriers: Courier[];
  couriersRemoved: number[];
  sieges: Siege[];
  siegesRemoved: number[];
  battles: Battle[];
  battlesRemoved: number[];
  corps: Corps[];
  corpsRemoved: number[];
  weather: RegionWeather[] | null;
  diplomacy: DiplomacyState | null;
  events: EventLogEntry[];
  victory: VictoryState | null;
  /** Public multiplayer scoreboard/timing; no session ID or peer credentials. */
  match: MultiplayerMatchView;
  sandbox: SandboxState | null;
  playerRealm: number;
  throneProvince: number;
  config: NewGameConfig | null;
  snapshots: { tick: number; owners: string }[] | null;
  terrainMods: number;
  dynamicRoads?: RoadPath[] | null;
  dynamicBridges?: BridgeSite[] | null;
  settlementChanges?: { id: number; settlement: SettlementKind; x: number; z: number; name?: string }[] | null;
}

export type WorkerMessage =
  | { type: 'progress'; stage: string; pct: number }
  | { type: 'geometry'; packet: GeometryPacket }
  | { type: 'delta'; packet: DeltaPacket }
  | { type: 'session-frame'; peerId: string; frame: string }
  | { type: 'session-save-request'; peerId: string; requestId: number }
  | WorkerSessionStatus
  | { type: 'saved'; reqId: number; save: SaveGame }
  | { type: 'council'; session: CouncilSession }
  | { type: 'error'; message: string };

export interface ClientSaveExtras {
  explored: string;
  camX: number;
  camZ: number;
  camDist: number;
  camYaw: number;
}

export interface SaveGame {
  version: number;
  name: string;
  savedAt: number;
  checksum: number;
  config: NewGameConfig;
  world: WorldState;
  client: ClientSaveExtras | null;
}

export type { ArmyOrder };
