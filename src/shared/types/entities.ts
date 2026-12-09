/** Dynamic simulation entities: armies, corps, couriers/caravans, sieges, battles. */
import type { BuildingId, DivanFocus, Vec2 } from './world';

export type UnitType = 'spear' | 'infantry' | 'archer' | 'cavalry' | 'horseArcher' | 'siege';
export const UNIT_TYPES: readonly UnitType[] = ['spear', 'infantry', 'archer', 'cavalry', 'horseArcher', 'siege'];
export type BattleLine = 'center' | 'left' | 'right' | 'rear' | 'vanguard';
export const BATTLE_LINES: readonly BattleLine[] = ['vanguard', 'left', 'center', 'right', 'rear'];

export interface UnitSlot {
  id: number;
  type: UnitType;
  count: number;
  maxCount: number;
  line: BattleLine;
  /** veterancy 0..1 */
  xp: number;
}

export type Stance = 'idle' | 'march' | 'camp' | 'siege' | 'ambush' | 'patrol' | 'rout' | 'battle' | 'defend' | 'hunt' | 'raid' | 'escort';
export type OrderKind = 'none' | 'patrol' | 'defend' | 'hunt' | 'raid' | 'besiege' | 'escort';
export const ORDER_KINDS: readonly OrderKind[] = ['none', 'patrol', 'defend', 'hunt', 'raid', 'besiege', 'escort'];
export type RouteMode = 'fastest' | 'safest';
export type PresetId = 'phalanx' | 'crescent' | 'siegeTrain' | 'balanced';
export const PRESETS: readonly PresetId[] = ['balanced', 'phalanx', 'crescent', 'siegeTrain'];

export interface ArmyOrder {
  kind: OrderKind;
  province: number;
  entity: number;
  /** anchor position for patrol/defend */
  ax: number;
  az: number;
}

export interface CommanderInfo {
  name: string;
  title: 'king' | 'heir' | 'marshal' | 'bailiff';
  skill: number;
}

export interface Army {
  id: number;
  name: string;
  owner: number;
  commander: CommanderInfo;
  x: number;
  z: number;
  heading: number;
  slots: UnitSlot[];
  organization: number;
  morale: number;
  supplies: number;
  stance: Stance;
  order: ArmyOrder;
  /** remaining waypoints (continuous coordinates) */
  path: Vec2[];
  routeMode: RouteMode;
  corps: number;
  /** Bannerlord-style assembly: id of lead army this one follows (-1 none) */
  attachedTo: number;
  /** army id being summoned to (marching to join) */
  summonTo: number;
  battle: number;
  siege: number;
  isHero: boolean;
  isRebel: boolean;
  rebelProvince: number;
  locked: boolean;
  /** routing state */
  routUntil: number;
  immuneUntil: number;
  retreatTarget: number;
  baggage: number;
  lastProvince: number;
  doctrine: string;
  doctrineUntil: number;
  patrolPhase: number;
  stuckTicks: number;
}

export interface Corps {
  id: number;
  owner: number;
  name: string;
  /** Ctrl+1..9 control group key, 0 = none */
  key: number;
  armyIds: number[];
  order: ArmyOrder;
}

/**
 * What a courier is carrying.
 *
 * `tax` is the treasury run: it loads `heldTax` out of provinces and only pays into `realm.gold` on
 * arrival. The others are player-ordered shipments and reports.
 */
export type CourierPayload = 'order' | 'report' | 'gold' | 'reinforce' | 'tax';
export const COURIER_PAYLOADS: readonly CourierPayload[] = ['order', 'report', 'gold', 'reinforce'];

export type CourierTask =
  | { kind: 'collectTax' }
  | { kind: 'holdCourt' }
  | { kind: 'governor' }
  | { kind: 'invest'; building: BuildingId }
  | { kind: 'recruit'; unit: UnitType; count: number }
  | { kind: 'raiseArmy' }
  | { kind: 'armyOrder'; armyId: number; order: OrderKind }
  | { kind: 'divanDirective'; focus: DivanFocus; autoTax: boolean; autoBuild: boolean; autoRecruit: boolean; budgetReserve: number }
  | { kind: 'moveDivan' }
  | { kind: 'migrateVillage'; to: number }
  | { kind: 'buildRoad'; to: number }
  | { kind: 'buildBridge'; x: number; z: number }
  | { kind: 'buildRoadAt'; ax: number; az: number; bx: number; bz: number };

export interface Courier {
  id: number;
  type: 'courier' | 'caravan';
  owner: number;
  payload: CourierPayload;
  x: number;
  z: number;
  heading: number;
  path: Vec2[];
  origin: number;
  dest: number;
  gold: number;
  /**
   * Province ids whose tax this caravan is carrying. Empty for every payload except `tax`. Tracked
   * so a lost caravan can report which provinces it never paid.
   */
  taxFrom?: readonly number[];
  manpower: number;
  /** investment building to commission on arrival ('' none) */
  invest: string;
  /** target army for orders */
  armyId: number;
  mode: RouteMode;
  speed: number;
  /** estimated days to arrival */
  eta: number;
  /** live interception risk 0..1 */
  risk: number;
  escort: number;
  reroutes: number;
  trade: boolean;
  /** destination realm for cross-border trade caravans */
  tradePartner: number;
  startTick: number;
  tasks: CourierTask[];
}
export type Caravan = Courier & { type: 'caravan' };

export interface Siege {
  id: number;
  province: number;
  attacker: number;
  armyIds: number[];
  /** 0..100 */
  progress: number;
  wallHP: number;
  startTick: number;
  mode: 'starve' | 'assault';
  breached: boolean;
  /**
   * Tick when the besieging army last left. A siege can be re-manned within `siegeGraceDays`
   * without losing progress — without this, an enemy passing by reset months of work to zero
   * (Phase 3.3: 665 sieges started, 6 completed).
   */
  graceUntil: number;
}

export interface BattleSide {
  armyIds: number[];
  strength: number;
  startStrength: number;
  /** per-sector org 0..1 [left, center, right] */
  sectors: number[];
  casualties: number;
}

export interface Battle {
  id: number;
  x: number;
  z: number;
  province: number;
  attacker: BattleSide;
  defender: BattleSide;
  round: number;
  /** -1..1 (negative: defender winning) */
  momentum: number;
  startTick: number;
  terrainMod: number;
  weatherMod: number;
  siegeProvince: number;
}
