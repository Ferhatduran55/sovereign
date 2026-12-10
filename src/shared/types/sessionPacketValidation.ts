/** Packet-level validation shared by initial snapshots and host-to-guest deltas. */
import type { DeltaPacket } from './protocol';
import { sessionPacketValidators as v } from './sessionValidation';

const {
  isRecord,
  hasKeys,
  isInteger,
  isNumber,
  isArrayOf,
  hasUniqueRecords,
  isIdList,
  isRealm,
  isProvince,
  isArmy,
  isCourier,
  isSiege,
  isBattle,
  isCorps,
  isWeather,
  isDiplomacy,
  isEvent,
  isTimelapse,
  isVictory,
  isMatch,
  isSandbox,
  isConfig,
  isRoad,
  isBridge,
  isSettlementChange,
} = v;

const PACKET_FIELDS = [
  'full', 'tick', 'speed', 'paused', 'realms', 'provinces', 'armies', 'armiesRemoved', 'couriers', 'couriersRemoved',
  'sieges', 'siegesRemoved', 'battles', 'battlesRemoved', 'corps', 'corpsRemoved', 'weather', 'diplomacy', 'events',
  'victory', 'match', 'sandbox', 'playerRealm', 'throneProvince', 'config', 'snapshots', 'terrainMods', 'visibility',
];
const OPTIONAL_PACKET_FIELDS = ['dynamicRoads', 'dynamicBridges', 'settlementChanges'];

function isAnyDiplomacy(value: unknown): boolean {
  if (!isRecord(value) || !Array.isArray(value.relations)) return false;
  const realmCount = Math.sqrt(value.relations.length);
  return Number.isInteger(realmCount) && realmCount >= 1 && realmCount <= 8 && isDiplomacy(value, realmCount);
}

function isOptionalArray(value: unknown, limit: number, check: (entry: unknown) => boolean): boolean {
  return value === null || isArrayOf(value, limit, check);
}

function isVisibility(value: unknown, maxProvinceId: number): boolean {
  if (!isRecord(value) || !hasKeys(value, ['visible', 'explored'])) return false;
  if (!isIdList(value.visible, 4096, 0, maxProvinceId) || !isIdList(value.explored, 4096, 0, maxProvinceId)) return false;
  const explored = new Set(value.explored as number[]);
  return (value.visible as number[]).every((id) => explored.has(id));
}

function isDeltaPacket(value: unknown, realmId: number, full: boolean): value is DeltaPacket {
  if (!isRecord(value) || !hasKeys(value, PACKET_FIELDS, OPTIONAL_PACKET_FIELDS) || !Array.isArray(value.provinces)) return false;
  const provinceCount = value.provinces.length;
  if (value.full !== full || !isInteger(realmId, 0, 7) || !isInteger(value.tick) || !isNumber(value.speed) || typeof value.paused !== 'boolean') return false;
  if (!hasUniqueRecords(value.realms, 8, isRealm, full) || !hasUniqueRecords(value.provinces, 4096, isProvince, full)) return false;
  const realms = value.realms as unknown[];
  if (full && (realms.length === 0 || realmId >= realms.length)) return false;
  if (value.playerRealm !== realmId) return false;
  if (!hasUniqueRecords(value.armies, 20_000, isArmy) || !hasUniqueRecords(value.couriers, 20_000, isCourier) ||
      !hasUniqueRecords(value.sieges, 4096, isSiege) || !hasUniqueRecords(value.battles, 20_000, isBattle) ||
      !hasUniqueRecords(value.corps, 20_000, isCorps)) return false;
  if (!isIdList(value.armiesRemoved, 20_000) || !isIdList(value.couriersRemoved, 20_000) ||
      !isIdList(value.siegesRemoved, 4096) || !isIdList(value.battlesRemoved, 20_000) || !isIdList(value.corpsRemoved, 20_000)) return false;

  const realmCount = realms.length;
  const validWeather = full ? isArrayOf(value.weather, 16, isWeather) : isOptionalArray(value.weather, 16, isWeather);
  const validDiplomacy = full
    ? isDiplomacy(value.diplomacy, realmCount)
    : value.diplomacy === null || isAnyDiplomacy(value.diplomacy);
  const validSnapshots = full ? isArrayOf(value.snapshots, 1000, isTimelapse) : isOptionalArray(value.snapshots, 1000, isTimelapse);
  const validSandbox = full ? isSandbox(value.sandbox) : value.sandbox === null || isSandbox(value.sandbox);
  const validConfig = full ? isConfig(value.config) : value.config === null || isConfig(value.config);
  // Full snapshots contain every sequential province record. Delta province arrays are sparse, so
  // visibility IDs must be checked against the protocol's world-wide cap, not this delta's length.
  const maxVisibilityProvinceId = full ? provinceCount - 1 : 4095;
  const validVisibility = full ? isVisibility(value.visibility, maxVisibilityProvinceId) :
    value.visibility === null || isVisibility(value.visibility, maxVisibilityProvinceId);
  if (!validWeather || !validDiplomacy || !isArrayOf(value.events, 500, isEvent) || !validSnapshots || !validVisibility) return false;
  if (value.victory !== null && !isVictory(value.victory)) return false;
  if (!isMatch(value.match)) return false;
  if (!validSandbox || !validConfig || !isInteger(value.playerRealm, 0, 7) ||
      !isInteger(value.throneProvince, -1, 4095) || !isInteger(value.terrainMods)) return false;
  if (value.dynamicRoads !== undefined && value.dynamicRoads !== null && !isArrayOf(value.dynamicRoads, 20_000, isRoad)) return false;
  if (value.dynamicBridges !== undefined && value.dynamicBridges !== null && !isArrayOf(value.dynamicBridges, 20_000, isBridge)) return false;
  if (value.settlementChanges !== undefined && value.settlementChanges !== null && !isArrayOf(value.settlementChanges, 4096, isSettlementChange)) return false;
  return true;
}

/** The guest mirror receives a structurally usable full packet for its assigned realm. */
export function isFullDeltaPacket(value: unknown, realmId: number): value is DeltaPacket {
  return isDeltaPacket(value, realmId, true);
}

/** Deltas may contain changed entity records only, but still validate every nested runtime shape. */
export function isGuestDeltaPacket(value: unknown, realmId: number): value is DeltaPacket {
  return isDeltaPacket(value, realmId, false);
}
