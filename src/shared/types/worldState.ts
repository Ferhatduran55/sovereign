/**
 * Authoritative simulation state shape (shared, ADR-0002).
 *
 * This is the *type* only — creation, mutation and rules live in `engine/sim/state/world.ts`.
 * Moving it here breaks the `types → engine` dependency cycle: `shared` must never import `engine`.
 */
import type { NewGameConfig, SandboxState } from './config';
import type { Army, Battle, Corps, Courier, Siege } from './entities';
import type { DiplomacyState } from './diplomacy';
import type { EventLogEntry, TimelapseFrame, VictoryState } from './events';
import type {
  BridgeSite, ProvinceState, Realm, RegionWeather, RoadPath, SettlementKind, TerrainMod,
} from './world';

export interface WorldState {
  version: number;
  config: NewGameConfig;
  seed: number;
  rngState: number;
  tick: number;
  speed: number;
  paused: boolean;
  nextId: number;
  nextEventId: number;
  playerRealm: number;
  realms: Realm[];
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

