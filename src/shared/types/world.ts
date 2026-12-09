/** World-level types: heightfield, provinces, realms, weather, seasons, cultures. */

export const WORLD_SIZE = 1600;
export const HF_N = 321;
export const HF_CELL = WORLD_SIZE / (HF_N - 1);
export const NAV_N = 161;
export const NAV_CELL = WORLD_SIZE / (NAV_N - 1);
export const SEA_LEVEL = 0;
/**
 * Army movement limits. One source of truth: the pathfinder blocks a step above these and the world
 * generator refuses to put a seat above them, because a province seat inside a peak is a province no
 * army can ever stand in. `MAX_FORD_*` is the slope a river bank must stay under to be a usable ford.
 */
export const MARCH_MAX_SLOPE = 1.05;
export const MARCH_MAX_HEIGHT = 70;
export const RASTER_N = 1024;
export const TICKS_PER_DAY = 10;
export const DAYS_PER_MONTH = 30;
export const DAYS_PER_SEASON = 90;
export const DAYS_PER_YEAR = 360;
export const START_YEAR = 1200;
export const MAX_REALMS = 8;

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASONS: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];
export type WeatherKind = 'clear' | 'overcast' | 'rain' | 'storm' | 'snow';
export const WEATHER_KINDS: readonly WeatherKind[] = ['clear', 'overcast', 'rain', 'storm', 'snow'];
export type CultureId = 'feudal' | 'anatolian' | 'steppe' | 'maritime' | 'nordic' | 'desert' | 'imperial' | 'eastern';
export const CULTURES: readonly CultureId[] = ['feudal', 'anatolian', 'steppe', 'maritime', 'nordic', 'desert', 'imperial', 'eastern'];
export type Biome = 'plains' | 'forest' | 'hills' | 'mountain' | 'steppe' | 'marsh' | 'coast';
export const BIOMES: readonly Biome[] = ['plains', 'forest', 'hills', 'mountain', 'steppe', 'marsh', 'coast'];

export type WorldType = 'continent' | 'pangaea' | 'archipelago' | 'twin' | 'inland_sea' | 'highlands';
export type ProvinceScale = 'small' | 'standard' | 'large' | 'grand';

export type BannerPattern = 'solid' | 'vertical' | 'horizontal' | 'quarterly' | 'diagonal' | 'cross' | 'saltire' | 'chevron' | 'fimbriated';
export type BannerBorder = 'none' | 'plain' | 'checkered' | 'ornate';

export interface BannerDesign {
  primary: number;
  secondary: number;
  emblemColor: number;
  pattern: BannerPattern;
  emblem: number;
  border: BannerBorder;
}

export type DivanFocus = 'balanced' | 'economy' | 'military' | 'defense' | 'stability';

export interface DivanState {
  province: number;
  /**
   * Founding progress on unsettled land, 0..1. A Divan pitched on empty ground is not useless: it
   * grows a settlement from the ground up, and at 1 the province becomes a village. Resets to 0 once
   * the settlement exists. `undefined` in saves older than v8.
   */
  founding?: number;
  vizier: Character | null;
  focus: DivanFocus;
  autoTax: boolean;
  autoBuild: boolean;
  autoRecruit: boolean;
  budgetReserve: number;
}

export interface Vec2 {
  x: number;
  z: number;
}

/** Raw continuous heightfield layers (all HF_N x HF_N, row-major, z-major). */
export interface HeightfieldData {
  n: number;
  size: number;
  heights: Float32Array;
  moisture: Float32Array;
  forest: Float32Array;
  /** Water surface height per vertex (NaN = dry). */
  waterSurface: Float32Array;
  /** River flow direction per vertex (unit-ish vectors, 0 for still water/land). */
  flowX: Float32Array;
  flowZ: Float32Array;
}

export type SettlementKind = 'city' | 'castle' | 'village' | 'none';

/** Immutable geometry of a province (the logic polygon — never rendered as a facet). */
export interface ProvinceGeo {
  id: number;
  name: string;
  /** Settlement seat (flattened platform) */
  x: number;
  z: number;
  polygon: number[];
  neighbors: number[];
  area: number;
  biome: Biome;
  avgHeight: number;
  maxHeight: number;
  fertility: number;
  forest: number;
  coastal: boolean;
  riverAdj: boolean;
  settlement: SettlementKind;
  hubCity: number;
  seatHeight: number;
}

export interface RiverPoint {
  x: number;
  z: number;
  w: number;
  /** water surface height */
  h: number;
}
export interface RiverPath {
  id: number;
  points: RiverPoint[];
  flow: number;
  major: boolean;
  mouth: 'sea' | 'lake' | 'edge' | 'river';
}
export interface LakeInfo {
  id: number;
  x: number;
  z: number;
  level: number;
  radius: number;
}
export interface RoadPath {
  id: number;
  a: number;
  b: number;
  points: Vec2[];
  major: boolean;
}
export interface BridgeSite {
  id: number;
  x: number;
  z: number;
  angle: number;
  length: number;
  kind: 'stone' | 'timber';
  roadId: number;
}

/** Transferable world geometry shipped from the simulation worker to the renderer. */
export interface GeometryPacket {
  seed: number;
  checksum: number;
  hf: HeightfieldData;
  provinces: ProvinceGeo[];
  sites: number[];
  rivers: RiverPath[];
  lakes: LakeInfo[];
  roads: RoadPath[];
  bridges: BridgeSite[];
  raster: Uint16Array;
  realmStarts: number[];
  startOwners: number[];
  throneProvince: number;
}

export type BuildingId = 'irrigation' | 'roads' | 'walls' | 'watchtower' | 'market';
export const MAX_BUILDING_LEVEL = 3;

export interface ProvinceState {
  id: number;
  owner: number;
  controller: number;
  population: number;
  /** Prosperity / Local Wealth Pool 0..100 */
  prosperity: number;
  prosperityCap: number;
  development: number;
  loyalty: number;
  unrest: number;
  /** Repeated taxation heat 0..100 — lowers yield */
  taxHeat: number;
  /**
   * Tax assessed but not yet delivered.
   *
   * Bounded by the ledger, not by the treasury: a province cannot hand its yield over from across
   * the map. It sits here until a tax caravan carries it to the capital (see `taxDestination`), so
   * the player sees money in the province and money in the treasury as two different numbers —
   * which is the point. Cannot be spent; `realm.gold` still can.
   */
  heldTax: number;
  buildings: Record<BuildingId, number>;
  garrison: number;
  governor: number;
  siegeId: number;
  devastation: number;
  tradeFlow: number;
  supply: number;
  rebelTimer: number;
}

export type CharacterRole = 'king' | 'heir' | 'marshal' | 'bailiff';
export type TraitId = 'brave' | 'cautious' | 'greedy' | 'just' | 'cruel' | 'wise' | 'ambitious' | 'loyal' | 'schemer' | 'pious';
export const TRAITS: readonly TraitId[] = ['brave', 'cautious', 'greedy', 'just', 'cruel', 'wise', 'ambitious', 'loyal', 'schemer', 'pious'];

export interface Character {
  id: number;
  name: string;
  role: CharacterRole;
  age: number;
  traits: TraitId[];
  loyalty: number;
  authority: number;
  martial: number;
  stewardship: number;
  diplomacy: number;
  /** province governed (bailiff) or -1 */
  province: number;
}

export type EdictId = 'levy' | 'drill' | 'migration' | 'granary' | 'tariffs' | 'minting' | 'amnesty' | 'martial';
export type EdictPillar = 'military' | 'population' | 'economy' | 'order';
export interface ActiveEdict {
  id: EdictId;
  since: number;
  /** end tick, -1 = toggled (until revoked) */
  until: number;
}

export type AIPersonality = 'expansionist' | 'defensive' | 'merchant';
export interface AIState {
  personality: AIPersonality;
  nextThink: number;
  targetRealm: number;
  aggression: number;
}

export interface Realm {
  id: number;
  name: string;
  dynasty: string;
  color: number;
  emblem: number;
  banner: BannerDesign;
  culture: CultureId;
  capital: number;
  isPlayer: boolean;
  alive: boolean;
  gold: number;
  manpower: number;
  manpowerMax: number;
  supplies: number;
  stability: number;
  prestige: number;
  warExhaustion: number;
  ruler: Character;
  heir: Character | null;
  bailiffs: Character[];
  edicts: ActiveEdict[];
  income: number;
  manpowerRate: number;
  score: number;
  heroArmyId: number;
  ai: AIState;
  provinceCount: number;
  vassalOf: number;
  lastCollect: number;
  /** months since the last automatic treasury run (see TaxSystem.monthlyTax) */
  taxCaravanTimer: number;
  divan: DivanState;
  /**
   * Tick of the last war this realm fought in; -1 = never. `undefined` in saves older than v5.
   *
   * Exists so post-war recovery can actually end: `peaceRecoveryDays` was declared in the balance
   * file since Phase 1 but nothing knew *when* the war stopped, so provinces healed in peacetime
   * forever instead of for a bounded period.
   */
  lastWarTick?: number;
}

export interface RegionWeather {
  kind: WeatherKind;
  until: number;
}
export const WEATHER_GRID = 4;

export interface TerrainMod {
  kind: 'bridge' | 'road' | 'ford';
  x: number;
  z: number;
  by: number;
  tick: number;
}
