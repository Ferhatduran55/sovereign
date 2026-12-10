/** Versioned host/guest game-session frames, separate from the LAN connectivity diagnostic. */
import type { Command, DeltaPacket } from './protocol';
import type { SessionLobbyState } from './worldState';
import { BATTLE_LINES, COURIER_PAYLOADS, ORDER_KINDS, PRESETS, UNIT_TYPES } from './entities';
import type { CourierTask } from './entities';
import { DIPLOMACY_ACTIONS } from './diplomacy';
import type { CouncilSession } from './diplomacy';
import { hashString } from '../util/math';
import { isFullDeltaPacket, isGuestDeltaPacket } from './sessionPacketValidation';
import { WORLD_SIZE } from './world';

export const GAME_SESSION_PROTOCOL_VERSION = 3 as const;
/** Real-time disconnect reservation for a guest seat before AI takeover. */
export const GUEST_RECONNECT_GRACE_MS = 60_000;
export const GUEST_RECONNECT_GRACE_SECONDS = GUEST_RECONNECT_GRACE_MS / 1_000;
export const MAX_GAME_SESSION_FRAME_CHARS = 16_384;
export const GAME_SESSION_CHUNK_CHARS = 6_000;
export const MAX_GAME_SESSION_SNAPSHOT_CHARS = 8 * 1024 * 1024;
export const MAX_GAME_SESSION_SNAPSHOT_CHUNKS = Math.ceil(MAX_GAME_SESSION_SNAPSHOT_CHARS / GAME_SESSION_CHUNK_CHARS);
export const MAX_GAME_SESSION_DELTA_CHARS = 1024 * 1024;
export const MAX_GAME_SESSION_DELTA_CHUNKS = Math.ceil(MAX_GAME_SESSION_DELTA_CHARS / GAME_SESSION_CHUNK_CHARS);
export const MAX_GAME_SESSION_GEOMETRY_CHARS = 12 * 1024 * 1024;
export const MAX_GAME_SESSION_GEOMETRY_CHUNKS = Math.ceil(MAX_GAME_SESSION_GEOMETRY_CHARS / GAME_SESSION_CHUNK_CHARS);

/** Minimal transport contract shared by the app session adapters and UI composition. */
export interface GameSessionPort {
  sendSessionFrame(frame: string): void;
  subscribeSessionFrames(listener: (frame: string) => void): () => void;
}

type SessionFrameBase = {
  version: typeof GAME_SESSION_PROTOCOL_VERSION;
  sessionId: string;
  peerId: string;
};

export type GuestJoinRejectReason = 'session-full' | 'realm-unavailable' | 'roster-locked' | 'authentication-failed';

export type GameSessionFrame =
  | (SessionFrameBase & { type: 'join'; role: 'guest'; resumeToken: string })
  | (SessionFrameBase & { type: 'join-reject'; reason: GuestJoinRejectReason })
  | (SessionFrameBase & { type: 'welcome'; role: 'host'; hostRealm: number; assignedRealm: number; resumeToken: string })
  | (SessionFrameBase & { type: 'lobby-state'; state: SessionLobbyState })
  | (SessionFrameBase & { type: 'realm-select'; realmId: number })
  | (SessionFrameBase & { type: 'set-ready'; ready: boolean })
  | (SessionFrameBase & {
      type: 'snapshot-start';
      snapshotId: string;
      realmId: number;
      tick: number;
      chunkCount: number;
      totalChars: number;
      checksum: string;
    })
  | (SessionFrameBase & { type: 'snapshot-chunk'; snapshotId: string; index: number; data: string })
  | (SessionFrameBase & {
      type: 'delta-start';
      snapshotId: string;
      deltaId: string;
      realmId: number;
      baseSequence: number;
      sequence: number;
      tick: number;
      chunkCount: number;
      totalChars: number;
      checksum: string;
    })
  | (SessionFrameBase & { type: 'delta-chunk'; deltaId: string; index: number; data: string })
  | (SessionFrameBase & { type: 'geometry-start'; geometryId: string; chunkCount: number; totalChars: number; checksum: string })
  | (SessionFrameBase & { type: 'geometry-chunk'; geometryId: string; index: number; data: string })
  | (SessionFrameBase & { type: 'guest-command'; sequence: number; command: GuestGameplayCommand })
  | (SessionFrameBase & { type: 'guest-command-ack'; sequence: number; tick: number })
  | (SessionFrameBase & { type: 'guest-command-reject'; sequence: number; reason: GuestCommandRejectReason })
  | (SessionFrameBase & { type: 'council-session'; session: CouncilSession })
  | (SessionFrameBase & { type: 'guest-save-request'; requestId: number })
  | (SessionFrameBase & { type: 'guest-save-result'; requestId: number; outcome: 'saved' | 'rejected'; reason: GuestSaveResultReason | null })
  | (SessionFrameBase & { type: 'delta-ack'; snapshotId: string; sequence: number; tick: number; checksum: string })
  | (SessionFrameBase & { type: 'snapshot-ack'; snapshotId: string; tick: number; checksum: string });

export type GameSessionParseError =
  | 'too-large'
  | 'invalid-json'
  | 'invalid-shape'
  | 'unsupported-version'
  | 'invalid-session'
  | 'invalid-peer'
  | 'identity-mismatch'
  | 'snapshot-too-large'
  | 'snapshot-integrity'
  | 'snapshot-mismatch'
  | 'delta-integrity'
  | 'delta-too-large'
  | 'delta-mismatch'
  | 'geometry-too-large'
  | 'geometry-integrity'
  | 'geometry-mismatch'
  | 'geometry-unsupported'
  | 'geometry-invalid';

export type GameSessionParseResult<T> = { ok: true; value: T } | { ok: false; error: GameSessionParseError };

export interface GuestResumeCredential {
  peerId: string;
  resumeToken: string;
}

/** Public welcome metadata; unlike GuestResumeCredential, this never exposes the secret to UI events. */
export interface GuestSessionIdentity {
  sessionId: string;
  peerId: string;
  hostRealm: number;
  realmId: number;
}

export interface GuestInitialState {
  sessionId: string;
  peerId: string;
  realmId: number;
  snapshotId: string;
  packet: DeltaPacket;
  checksum: string;
}

export interface GuestDeltaUpdate {
  sessionId: string;
  peerId: string;
  realmId: number;
  snapshotId: string;
  baseSequence: number;
  sequence: number;
  tick: number;
  checksum: string;
  packet: DeltaPacket;
}

/** Gameplay commands are actor-scoped; host-global speed, pause, save, sandbox and lifecycle commands stay host-only. */
export type GuestGameplayCommand = Exclude<Command, { type: 'init' | 'load' | 'setSpeed' | 'setPaused' | 'save' | 'sandbox' }>;
export type GuestCommandRejectReason = 'not-ready' | 'sequence-mismatch' | 'queue-full' | 'not-authorized' | 'match-ended';
export type GuestSaveRequestRejectReason = 'not-ready' | 'sequence-mismatch' | 'busy' | 'not-authorized';
export type GuestSaveResultReason = GuestSaveRequestRejectReason | 'save-failed';

const SESSION_ID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const PEER_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const SNAPSHOT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const RESUME_TOKEN_PATTERN = /^[a-zA-Z0-9_-]{16,128}$/;
const CHECKSUM_PATTERN = /^[a-f0-9]{8}$/;
const MAX_GUEST_COMMAND_ARMIES = 64;
const MAX_GUEST_COMMAND_TASKS = 24;
const GUEST_COMMAND_STANCES = new Set(['idle', 'march', 'camp', 'siege', 'ambush', 'patrol', 'defend', 'hunt', 'raid', 'escort']);
const GUEST_COMMAND_ORDERS = new Set(ORDER_KINDS);
const GUEST_COMMAND_BUILDINGS = new Set(['irrigation', 'roads', 'walls', 'watchtower', 'market']);
const GUEST_COMMAND_EDICTS = new Set(['levy', 'drill', 'migration', 'granary', 'tariffs', 'minting', 'amnesty', 'martial']);
const GUEST_COMMAND_DOCTRINES = new Set(['feignedRetreat', 'shieldWall', 'flankCharge', 'ambush', 'nightRaid', 'scorchedEarth', 'starveOut', 'escalade', 'bribeGates', 'forcedMarch']);
const GUEST_COMMAND_CONTEXTS = new Set(['battle', 'siege', 'campaign']);
const GUEST_COMMAND_FOCI = new Set(['balanced', 'economy', 'military', 'defense', 'stability']);
const GUEST_COMMAND_REJECT_REASONS = new Set<GuestCommandRejectReason>([
  'not-ready', 'sequence-mismatch', 'queue-full', 'not-authorized', 'match-ended',
]);
const GUEST_SAVE_RESULT_REASONS = new Set<GuestSaveResultReason>([
  'not-ready', 'sequence-mismatch', 'busy', 'not-authorized', 'save-failed',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function isSafeId(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function isInteger(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number {
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
}

function isNumber(value: unknown, min = -Number.MAX_VALUE, max = Number.MAX_VALUE): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isText(value: unknown, max = 128): value is string {
  return typeof value === 'string' && value.length <= max;
}

function isEnum(value: unknown, values: readonly string[] | Set<string>): value is string {
  return typeof value === 'string' && (values instanceof Set ? values.has(value) : values.includes(value));
}

function isIdList(value: unknown, minCount = 1, maxCount = MAX_GUEST_COMMAND_ARMIES, maxId = Number.MAX_SAFE_INTEGER): value is number[] {
  return Array.isArray(value) && value.length >= minCount && value.length <= maxCount &&
    value.every((id) => isInteger(id, 0, maxId)) && new Set(value).size === value.length;
}

function isProvince(value: unknown, allowNone = false): value is number {
  return isInteger(value, allowNone ? -1 : 0, 4095);
}

function isWorldCoordinate(value: unknown): value is number {
  return isNumber(value, 0, WORLD_SIZE);
}

function isPeaceTerms(value: unknown): boolean {
  return isRecord(value) && hasExactlyKeys(value, ['provinces', 'tribute', 'vassalize']) &&
    isIdList(value.provinces, 0, 64, 4095) && isNumber(value.tribute, -1_000_000, 1_000_000) && typeof value.vassalize === 'boolean';
}

function isSessionLobbyState(value: unknown): value is SessionLobbyState {
  if (!isRecord(value) || !hasExactlyKeys(value, ['hostRealm', 'rosterLocked', 'matchStarted', 'realms', 'seats']) ||
      !isInteger(value.hostRealm, 0, 7) || typeof value.rosterLocked !== 'boolean' || typeof value.matchStarted !== 'boolean' ||
      !Array.isArray(value.realms) || value.realms.length < 1 || value.realms.length > 8 ||
      !Array.isArray(value.seats) || value.seats.length > 5) return false;
  const realms = value.realms;
  const realmIds = new Set<number>();
  for (const realm of realms) {
    if (!isRecord(realm) || !hasExactlyKeys(realm, ['id', 'name', 'color', 'alive']) || !isInteger(realm.id, 0, 7) ||
        !isText(realm.name, 64) || !isInteger(realm.color, 0, 0xffffff) || typeof realm.alive !== 'boolean' || realmIds.has(realm.id)) return false;
    realmIds.add(realm.id);
  }
  if (!realmIds.has(value.hostRealm)) return false;
  const peers = new Set<string>();
  const seats = value.seats;
  for (const seat of seats) {
    if (!isRecord(seat) || !hasExactlyKeys(seat, ['peerId', 'realmId', 'connected', 'ready', 'reclaimPending', 'aiControlled']) ||
        !isSafeId(seat.peerId, PEER_ID_PATTERN) || seat.peerId === 'host' || !isInteger(seat.realmId, 0, 7) ||
        seat.realmId === value.hostRealm || !realmIds.has(seat.realmId) || typeof seat.connected !== 'boolean' ||
        typeof seat.ready !== 'boolean' || typeof seat.reclaimPending !== 'boolean' || typeof seat.aiControlled !== 'boolean' ||
        peers.has(seat.peerId)) return false;
    peers.add(seat.peerId);
  }
  return new Set(seats.map((seat) => (seat as Record<string, unknown>).realmId)).size === seats.length;
}

function isGuestCourierInvestment(kind: unknown, investment: unknown): boolean {
  if (typeof investment !== 'string') return false;
  if (kind === 'gold') return investment === '' || isEnum(investment, GUEST_COMMAND_BUILDINGS);
  if (kind === 'order') return isEnum(investment, GUEST_COMMAND_ORDERS);
  return investment === '';
}

function isCourierTask(value: unknown): value is CourierTask {
  if (!isRecord(value) || typeof value.kind !== 'string') return false;
  switch (value.kind) {
    case 'collectTax': case 'holdCourt': case 'governor': case 'raiseArmy': case 'moveDivan':
      return hasExactlyKeys(value, ['kind']);
    case 'invest':
      return hasExactlyKeys(value, ['kind', 'building']) && isEnum(value.building, GUEST_COMMAND_BUILDINGS);
    case 'recruit':
      return hasExactlyKeys(value, ['kind', 'unit', 'count']) && isEnum(value.unit, UNIT_TYPES) && isInteger(value.count, 50, 100_000);
    case 'armyOrder':
      return hasExactlyKeys(value, ['kind', 'armyId', 'order']) && isInteger(value.armyId) && isEnum(value.order, GUEST_COMMAND_ORDERS);
    case 'divanDirective':
      return hasExactlyKeys(value, ['kind', 'focus', 'autoTax', 'autoBuild', 'autoRecruit', 'budgetReserve']) &&
        isEnum(value.focus, GUEST_COMMAND_FOCI) && typeof value.autoTax === 'boolean' && typeof value.autoBuild === 'boolean' &&
        typeof value.autoRecruit === 'boolean' && isNumber(value.budgetReserve, 0, 1_000_000);
    case 'migrateVillage': case 'buildRoad':
      return hasExactlyKeys(value, ['kind', 'to']) && isProvince(value.to);
    case 'buildBridge':
      return hasExactlyKeys(value, ['kind', 'x', 'z']) && isWorldCoordinate(value.x) && isWorldCoordinate(value.z);
    case 'buildRoadAt':
      return hasExactlyKeys(value, ['kind', 'ax', 'az', 'bx', 'bz']) &&
        isWorldCoordinate(value.ax) && isWorldCoordinate(value.az) && isWorldCoordinate(value.bx) && isWorldCoordinate(value.bz);
    default:
      return false;
  }
}

function parseGuestGameplayCommand(value: unknown): GuestGameplayCommand | null {
  if (!isRecord(value) || typeof value.type !== 'string') return null;
  switch (value.type) {
    case 'move':
      return hasExactlyKeys(value, ['type', 'ids', 'x', 'z', 'append', 'mode']) && isIdList(value.ids) &&
        isWorldCoordinate(value.x) && isWorldCoordinate(value.z) && typeof value.append === 'boolean' &&
        (value.mode === 'fastest' || value.mode === 'safest') ? value as unknown as GuestGameplayCommand : null;
    case 'stop': case 'merge': case 'detach':
      return hasExactlyKeys(value, ['type', 'ids']) && isIdList(value.ids) ? value as unknown as GuestGameplayCommand : null;
    case 'stance':
      return hasExactlyKeys(value, ['type', 'ids', 'stance']) && isIdList(value.ids) && isEnum(value.stance, GUEST_COMMAND_STANCES)
        ? value as unknown as GuestGameplayCommand : null;
    case 'order':
      return hasExactlyKeys(value, ['type', 'ids', 'kind', 'province', 'entity']) && isIdList(value.ids) &&
        isEnum(value.kind, GUEST_COMMAND_ORDERS) && isProvince(value.province, true) && isInteger(value.entity, -1)
        ? value as unknown as GuestGameplayCommand : null;
    case 'split':
      // An empty list is the existing UI's "split every stack in half" operation.
      return hasExactlyKeys(value, ['type', 'id', 'slotIds']) && isInteger(value.id) && isIdList(value.slotIds, 0, 128)
        ? value as unknown as GuestGameplayCommand : null;
    case 'preset':
      return hasExactlyKeys(value, ['type', 'id', 'preset']) && isInteger(value.id) && isEnum(value.preset, PRESETS)
        ? value as unknown as GuestGameplayCommand : null;
    case 'autoBalance':
      return hasExactlyKeys(value, ['type', 'id']) && isInteger(value.id) ? value as unknown as GuestGameplayCommand : null;
    case 'moveSlot':
      return hasExactlyKeys(value, ['type', 'id', 'slotId', 'line']) && isInteger(value.id) && isInteger(value.slotId) && isEnum(value.line, BATTLE_LINES)
        ? value as unknown as GuestGameplayCommand : null;
    case 'lock':
      return hasExactlyKeys(value, ['type', 'ids', 'locked']) && isIdList(value.ids) && typeof value.locked === 'boolean'
        ? value as unknown as GuestGameplayCommand : null;
    case 'corps':
      return hasExactlyKeys(value, ['type', 'key', 'ids']) && isInteger(value.key, 0, 9) && isIdList(value.ids)
        ? value as unknown as GuestGameplayCommand : null;
    case 'recruit':
      return hasExactlyKeys(value, ['type', 'province', 'unit', 'count']) && isProvince(value.province) &&
        isEnum(value.unit, UNIT_TYPES) && isInteger(value.count, 50, 100_000)
        ? value as unknown as GuestGameplayCommand : null;
    case 'raiseArmy': case 'establishDivan': case 'governor': case 'holdCourt': case 'collectTax':
      return hasExactlyKeys(value, ['type', 'province']) && isProvince(value.province, value.type === 'collectTax')
        ? value as unknown as GuestGameplayCommand : null;
    case 'summon':
      // Empty IDs means the UI's "summon nearby armies" action; the host expands this only to the
      // authenticated realm's own eligible armies before invoking the shared handler.
      return hasExactlyKeys(value, ['type', 'leadId', 'ids']) && isInteger(value.leadId) && isIdList(value.ids, 0)
        ? value as unknown as GuestGameplayCommand : null;
    case 'courier':
      if (!hasExactlyKeys(value, ['type', 'kind', 'from', 'to', 'gold', 'manpower', 'armyId', 'mode', 'invest']) ||
          !isEnum(value.kind, COURIER_PAYLOADS) || !isProvince(value.from) || !isProvince(value.to) ||
          !isNumber(value.gold, 0, 1_000_000) || !isNumber(value.manpower, 0, 1_000_000) || !isInteger(value.armyId, -1) ||
          (value.mode !== 'fastest' && value.mode !== 'safest') || !isText(value.invest, 128) ||
          !isGuestCourierInvestment(value.kind, value.invest)) return null;
      if ((value.kind !== 'gold' && value.gold !== 0) || (value.kind !== 'reinforce' && value.manpower !== 0)) return null;
      if (value.kind !== 'order' && value.kind !== 'reinforce' && value.armyId !== -1) return null;
      return value as unknown as GuestGameplayCommand;
    case 'courierBundle':
      return hasExactlyKeys(value, ['type', 'from', 'to', 'mode', 'tasks']) && isProvince(value.from) && isProvince(value.to) &&
        (value.mode === 'fastest' || value.mode === 'safest') && Array.isArray(value.tasks) && value.tasks.length > 0 &&
        value.tasks.length <= MAX_GUEST_COMMAND_TASKS && value.tasks.every(isCourierTask)
        ? value as unknown as GuestGameplayCommand : null;
    case 'setDivanDirective':
      return hasExactlyKeys(value, ['type', 'focus', 'autoTax', 'autoBuild', 'autoRecruit', 'budgetReserve']) &&
        isEnum(value.focus, GUEST_COMMAND_FOCI) && typeof value.autoTax === 'boolean' && typeof value.autoBuild === 'boolean' &&
        typeof value.autoRecruit === 'boolean' && isNumber(value.budgetReserve, 0, 1_000_000)
        ? value as unknown as GuestGameplayCommand : null;
    case 'migrateVillage': case 'buildRoad':
      return hasExactlyKeys(value, ['type', 'from', 'to']) && isProvince(value.from) && isProvince(value.to)
        ? value as unknown as GuestGameplayCommand : null;
    case 'buildRoadAt':
      return hasExactlyKeys(value, ['type', 'province', 'ax', 'az', 'bx', 'bz']) && isProvince(value.province) &&
        isWorldCoordinate(value.ax) && isWorldCoordinate(value.az) && isWorldCoordinate(value.bx) && isWorldCoordinate(value.bz)
        ? value as unknown as GuestGameplayCommand : null;
    case 'buildBridge':
      return hasExactlyKeys(value, ['type', 'province', 'x', 'z']) && isProvince(value.province) &&
        isWorldCoordinate(value.x) && isWorldCoordinate(value.z) ? value as unknown as GuestGameplayCommand : null;
    case 'invest':
      return hasExactlyKeys(value, ['type', 'province', 'building', 'via', 'mode']) && isProvince(value.province) &&
        isEnum(value.building, GUEST_COMMAND_BUILDINGS) && (value.via === 'hero' || value.via === 'courier') &&
        (value.mode === 'fastest' || value.mode === 'safest') ? value as unknown as GuestGameplayCommand : null;
    case 'sendTaxCaravan':
      return hasExactlyKeys(value, ['type', 'expedite']) && typeof value.expedite === 'boolean'
        ? value as unknown as GuestGameplayCommand : null;
    case 'diplomacy':
      if (!hasExactlyKeys(value, 'terms' in value ? ['type', 'action', 'target', 'terms'] : ['type', 'action', 'target']) ||
          !isEnum(value.action, DIPLOMACY_ACTIONS) || !isInteger(value.target, 0, 7) ||
          ('terms' in value && !isPeaceTerms(value.terms))) return null;
      return value as unknown as GuestGameplayCommand;
    case 'answerOffer':
      return hasExactlyKeys(value, ['type', 'id', 'accept']) && isInteger(value.id) && typeof value.accept === 'boolean'
        ? value as unknown as GuestGameplayCommand : null;
    case 'edict':
      return hasExactlyKeys(value, ['type', 'id', 'enable']) && isEnum(value.id, GUEST_COMMAND_EDICTS) && typeof value.enable === 'boolean'
        ? value as unknown as GuestGameplayCommand : null;
    case 'councilOpen':
      return hasExactlyKeys(value, ['type', 'context', 'armyId', 'targetId']) && isEnum(value.context, GUEST_COMMAND_CONTEXTS) &&
        isInteger(value.armyId) && isInteger(value.targetId, -1) ? value as unknown as GuestGameplayCommand : null;
    case 'councilChoose':
      return hasExactlyKeys(value, ['type', 'sessionId', 'doctrine']) && isInteger(value.sessionId) &&
        isEnum(value.doctrine, GUEST_COMMAND_DOCTRINES) ? value as unknown as GuestGameplayCommand : null;
    case 'siegeMode':
      return hasExactlyKeys(value, ['type', 'id', 'mode']) && isInteger(value.id) &&
        (value.mode === 'starve' || value.mode === 'assault') ? value as unknown as GuestGameplayCommand : null;
    default:
      return null;
  }
}

function isCouncilSession(value: unknown): value is CouncilSession {
  if (!isRecord(value) || !hasExactlyKeys(value, ['id', 'context', 'armyId', 'targetId', 'uncertainty', 'options', 'armyName', 'targetName']) ||
      !isInteger(value.id) || !isEnum(value.context, GUEST_COMMAND_CONTEXTS) || !isInteger(value.armyId) || !isInteger(value.targetId, -1) ||
      !isNumber(value.uncertainty, 0, 1) || !Array.isArray(value.options) || value.options.length > 10 ||
      !isText(value.armyName, 128) || !isText(value.targetName, 128)) return false;
  return value.options.every((option) => {
    if (!isRecord(option) || !hasExactlyKeys(option, ['doctrine', 'success', 'risk', 'rewardLo', 'rewardHi', 'modifiers', 'proposer', 'proposerTitle', 'loyal', 'cost']) ||
        !isEnum(option.doctrine, GUEST_COMMAND_DOCTRINES) || !isNumber(option.success, 0, 1) || !isNumber(option.risk, 0, 1) ||
        !isNumber(option.rewardLo, 0, 1_000_000) || !isNumber(option.rewardHi, 0, 1_000_000) ||
        !Array.isArray(option.modifiers) || option.modifiers.length > 16 || !isText(option.proposer, 128) ||
        !isText(option.proposerTitle, 64) || typeof option.loyal !== 'boolean' || !isNumber(option.cost, 0, 1_000_000)) return false;
    return option.modifiers.every((modifier) => isRecord(modifier) && hasExactlyKeys(modifier, ['key', 'value']) &&
      isText(modifier.key, 64) && isNumber(modifier.value, -10, 10));
  });
}

export function encodeGameSessionFrame(frame: GameSessionFrame): string {
  return JSON.stringify(frame);
}

/** Parses one bounded game-session frame; payload chunks are deliberately small for SCTP portability. */
export function parseGameSessionFrame(text: unknown): GameSessionParseResult<GameSessionFrame> {
  if (typeof text !== 'string') return { ok: false, error: 'invalid-shape' };
  if (text.length > MAX_GAME_SESSION_FRAME_CHARS) return { ok: false, error: 'too-large' };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: 'invalid-json' };
  }
  if (!isRecord(value)) return { ok: false, error: 'invalid-shape' };
  if (value.version !== GAME_SESSION_PROTOCOL_VERSION) return { ok: false, error: 'unsupported-version' };
  if (!isSafeId(value.sessionId, SESSION_ID_PATTERN)) return { ok: false, error: 'invalid-session' };
  if (!isSafeId(value.peerId, PEER_ID_PATTERN)) return { ok: false, error: 'invalid-peer' };
  const base: SessionFrameBase = { version: GAME_SESSION_PROTOCOL_VERSION, sessionId: value.sessionId, peerId: value.peerId };

  if (value.type === 'join' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'role', 'resumeToken']) &&
      value.role === 'guest' && isSafeId(value.resumeToken, RESUME_TOKEN_PATTERN)) {
    return { ok: true, value: { ...base, type: 'join', role: 'guest', resumeToken: value.resumeToken } };
  }
  if (value.type === 'join-reject' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'reason'])) {
    if (!['session-full', 'realm-unavailable', 'roster-locked', 'authentication-failed'].includes(String(value.reason))) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'join-reject', reason: value.reason as GuestJoinRejectReason } };
  }
  if (value.type === 'welcome' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'role', 'hostRealm', 'assignedRealm', 'resumeToken'])) {
    if (value.role !== 'host' || !isInteger(value.hostRealm, 0, 7) || !isInteger(value.assignedRealm, 0, 7) || value.hostRealm === value.assignedRealm ||
        !isSafeId(value.resumeToken, RESUME_TOKEN_PATTERN)) {
      return { ok: false, error: 'invalid-shape' };
    }
    return { ok: true, value: { ...base, type: 'welcome', role: 'host', hostRealm: value.hostRealm, assignedRealm: value.assignedRealm, resumeToken: value.resumeToken } };
  }
  if (value.type === 'lobby-state' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'state'])) {
    if (!isSessionLobbyState(value.state)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'lobby-state', state: value.state } };
  }
  if (value.type === 'realm-select' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'realmId'])) {
    if (!isInteger(value.realmId, 0, 7)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'realm-select', realmId: value.realmId } };
  }
  if (value.type === 'set-ready' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'ready'])) {
    if (typeof value.ready !== 'boolean') return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'set-ready', ready: value.ready } };
  }
  if (value.type === 'snapshot-start' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'snapshotId', 'realmId', 'tick', 'chunkCount', 'totalChars', 'checksum'])) {
    if (!isSafeId(value.snapshotId, SNAPSHOT_ID_PATTERN) || !isInteger(value.realmId, 0, 7) || !isInteger(value.tick)) return { ok: false, error: 'invalid-shape' };
    if (!isInteger(value.chunkCount, 1, MAX_GAME_SESSION_SNAPSHOT_CHUNKS) || !isInteger(value.totalChars, 1, MAX_GAME_SESSION_SNAPSHOT_CHARS)) return { ok: false, error: 'snapshot-too-large' };
    if (typeof value.checksum !== 'string' || !CHECKSUM_PATTERN.test(value.checksum)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'snapshot-start', snapshotId: value.snapshotId, realmId: value.realmId, tick: value.tick, chunkCount: value.chunkCount, totalChars: value.totalChars, checksum: value.checksum } };
  }
  if (value.type === 'snapshot-chunk' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'snapshotId', 'index', 'data'])) {
    if (!isSafeId(value.snapshotId, SNAPSHOT_ID_PATTERN) || !isInteger(value.index, 0, MAX_GAME_SESSION_SNAPSHOT_CHUNKS - 1)) return { ok: false, error: 'invalid-shape' };
    if (typeof value.data !== 'string' || value.data.length === 0 || value.data.length > GAME_SESSION_CHUNK_CHARS) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'snapshot-chunk', snapshotId: value.snapshotId, index: value.index, data: value.data } };
  }
  if (value.type === 'delta-start' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'snapshotId', 'deltaId', 'realmId', 'baseSequence', 'sequence', 'tick', 'chunkCount', 'totalChars', 'checksum'])) {
    if (!isSafeId(value.snapshotId, SNAPSHOT_ID_PATTERN) || !isSafeId(value.deltaId, SNAPSHOT_ID_PATTERN) || !isInteger(value.realmId, 0, 7) || !isInteger(value.tick)) return { ok: false, error: 'invalid-shape' };
    if (!isInteger(value.baseSequence) || !isInteger(value.sequence, 1) || value.sequence !== value.baseSequence + 1) return { ok: false, error: 'delta-mismatch' };
    if (!isInteger(value.chunkCount, 1, MAX_GAME_SESSION_DELTA_CHUNKS) || !isInteger(value.totalChars, 1, MAX_GAME_SESSION_DELTA_CHARS)) return { ok: false, error: 'delta-too-large' };
    if (typeof value.checksum !== 'string' || !CHECKSUM_PATTERN.test(value.checksum)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'delta-start', snapshotId: value.snapshotId, deltaId: value.deltaId, realmId: value.realmId, baseSequence: value.baseSequence, sequence: value.sequence, tick: value.tick, chunkCount: value.chunkCount, totalChars: value.totalChars, checksum: value.checksum } };
  }
  if (value.type === 'delta-chunk' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'deltaId', 'index', 'data'])) {
    if (!isSafeId(value.deltaId, SNAPSHOT_ID_PATTERN) || !isInteger(value.index, 0, MAX_GAME_SESSION_DELTA_CHUNKS - 1)) return { ok: false, error: 'invalid-shape' };
    if (typeof value.data !== 'string' || value.data.length === 0 || value.data.length > GAME_SESSION_CHUNK_CHARS) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'delta-chunk', deltaId: value.deltaId, index: value.index, data: value.data } };
  }
  if (value.type === 'geometry-start' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'geometryId', 'chunkCount', 'totalChars', 'checksum'])) {
    if (!isSafeId(value.geometryId, SNAPSHOT_ID_PATTERN)) return { ok: false, error: 'invalid-shape' };
    if (!isInteger(value.chunkCount, 1, MAX_GAME_SESSION_GEOMETRY_CHUNKS) || !isInteger(value.totalChars, 1, MAX_GAME_SESSION_GEOMETRY_CHARS)) return { ok: false, error: 'geometry-too-large' };
    if (value.chunkCount !== Math.ceil(value.totalChars / GAME_SESSION_CHUNK_CHARS)) return { ok: false, error: 'geometry-mismatch' };
    if (typeof value.checksum !== 'string' || !CHECKSUM_PATTERN.test(value.checksum)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'geometry-start', geometryId: value.geometryId, chunkCount: value.chunkCount, totalChars: value.totalChars, checksum: value.checksum } };
  }
  if (value.type === 'geometry-chunk' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'geometryId', 'index', 'data'])) {
    if (!isSafeId(value.geometryId, SNAPSHOT_ID_PATTERN) || !isInteger(value.index, 0, MAX_GAME_SESSION_GEOMETRY_CHUNKS - 1)) return { ok: false, error: 'invalid-shape' };
    if (typeof value.data !== 'string' || value.data.length === 0 || value.data.length > GAME_SESSION_CHUNK_CHARS) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'geometry-chunk', geometryId: value.geometryId, index: value.index, data: value.data } };
  }
  if (value.type === 'guest-command' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'sequence', 'command'])) {
    const command = parseGuestGameplayCommand(value.command);
    if (!command || !isInteger(value.sequence, 1)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'guest-command', sequence: value.sequence, command } };
  }
  if (value.type === 'guest-command-ack' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'sequence', 'tick'])) {
    if (!isInteger(value.sequence, 1) || !isInteger(value.tick)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'guest-command-ack', sequence: value.sequence, tick: value.tick } };
  }
  if (value.type === 'guest-command-reject' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'sequence', 'reason'])) {
    if (!isInteger(value.sequence, 1) || typeof value.reason !== 'string' || !GUEST_COMMAND_REJECT_REASONS.has(value.reason as GuestCommandRejectReason)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'guest-command-reject', sequence: value.sequence, reason: value.reason as GuestCommandRejectReason } };
  }
  if (value.type === 'council-session' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'session'])) {
    if (!isCouncilSession(value.session)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'council-session', session: value.session } };
  }
  if (value.type === 'guest-save-request' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'requestId'])) {
    if (!isInteger(value.requestId, 1)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'guest-save-request', requestId: value.requestId } };
  }
  if (value.type === 'guest-save-result' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'requestId', 'outcome', 'reason'])) {
    if (!isInteger(value.requestId, 1) || (value.outcome !== 'saved' && value.outcome !== 'rejected')) return { ok: false, error: 'invalid-shape' };
    if (value.outcome === 'saved' && value.reason !== null) return { ok: false, error: 'invalid-shape' };
    if (value.outcome === 'rejected' && (typeof value.reason !== 'string' || !GUEST_SAVE_RESULT_REASONS.has(value.reason as GuestSaveResultReason))) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'guest-save-result', requestId: value.requestId, outcome: value.outcome, reason: value.reason as GuestSaveResultReason | null } };
  }
  if (value.type === 'delta-ack' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'snapshotId', 'sequence', 'tick', 'checksum'])) {
    if (!isSafeId(value.snapshotId, SNAPSHOT_ID_PATTERN) || !isInteger(value.sequence, 1) || !isInteger(value.tick) || typeof value.checksum !== 'string' || !CHECKSUM_PATTERN.test(value.checksum)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'delta-ack', snapshotId: value.snapshotId, sequence: value.sequence, tick: value.tick, checksum: value.checksum } };
  }
  if (value.type === 'snapshot-ack' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'snapshotId', 'tick', 'checksum'])) {
    if (!isSafeId(value.snapshotId, SNAPSHOT_ID_PATTERN) || !isInteger(value.tick) || typeof value.checksum !== 'string' || !CHECKSUM_PATTERN.test(value.checksum)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'snapshot-ack', snapshotId: value.snapshotId, tick: value.tick, checksum: value.checksum } };
  }
  return { ok: false, error: 'invalid-shape' };
}

export function acceptGuestWelcome(
  message: unknown,
  expected: Pick<GuestSessionIdentity, 'sessionId' | 'peerId'> & { resumeToken?: string },
): GameSessionParseResult<GuestSessionIdentity> {
  if (!isSafeId(expected.sessionId, SESSION_ID_PATTERN)) return { ok: false, error: 'invalid-session' };
  if (!isSafeId(expected.peerId, PEER_ID_PATTERN)) return { ok: false, error: 'invalid-peer' };
  if (expected.resumeToken !== undefined && !isSafeId(expected.resumeToken, RESUME_TOKEN_PATTERN)) return { ok: false, error: 'invalid-shape' };
  const parsed = parseGameSessionFrame(message);
  if (!parsed.ok) return parsed;
  const welcome = parsed.value;
  if (welcome.type !== 'welcome' || welcome.sessionId !== expected.sessionId || welcome.peerId !== expected.peerId ||
      (expected.resumeToken !== undefined && welcome.resumeToken !== expected.resumeToken)) {
    return { ok: false, error: 'identity-mismatch' };
  }
  return {
    ok: true,
    value: { sessionId: welcome.sessionId, peerId: welcome.peerId, hostRealm: welcome.hostRealm, realmId: welcome.assignedRealm },
  };
}

export interface InitialSnapshotIdentity {
  sessionId: string;
  peerId: string;
  realmId: number;
}

/** Split a projected full packet into small, checksummed DataChannel frames. */
export function encodeGuestInitialState(identity: InitialSnapshotIdentity, packet: DeltaPacket): GameSessionParseResult<string[]> {
  if (!isSafeId(identity.sessionId, SESSION_ID_PATTERN) || !isSafeId(identity.peerId, PEER_ID_PATTERN) || !isInteger(identity.realmId, 0, 7)) {
    return { ok: false, error: 'invalid-shape' };
  }
  if (!isFullDeltaPacket(packet, identity.realmId)) return { ok: false, error: 'snapshot-mismatch' };
  const payload = JSON.stringify(packet);
  if (payload.length > MAX_GAME_SESSION_SNAPSHOT_CHARS) return { ok: false, error: 'snapshot-too-large' };
  const checksum = hashString(payload).toString(16).padStart(8, '0');
  const snapshotId = `i_${hashString(`${identity.sessionId}|${identity.peerId}|${packet.tick}|${checksum}`).toString(16).padStart(8, '0')}`;
  const chunkCount = Math.ceil(payload.length / GAME_SESSION_CHUNK_CHARS);
  const frames: GameSessionFrame[] = [
    {
      version: GAME_SESSION_PROTOCOL_VERSION,
      type: 'snapshot-start',
      sessionId: identity.sessionId,
      peerId: identity.peerId,
      snapshotId,
      realmId: identity.realmId,
      tick: packet.tick,
      chunkCount,
      totalChars: payload.length,
      checksum,
    },
  ];
  for (let index = 0; index < chunkCount; index++) {
    frames.push({
      version: GAME_SESSION_PROTOCOL_VERSION,
      type: 'snapshot-chunk',
      sessionId: identity.sessionId,
      peerId: identity.peerId,
      snapshotId,
      index,
      data: payload.slice(index * GAME_SESSION_CHUNK_CHARS, (index + 1) * GAME_SESSION_CHUNK_CHARS),
    });
  }
  const encoded = frames.map(encodeGameSessionFrame);
  if (encoded.some((frame) => frame.length > MAX_GAME_SESSION_FRAME_CHARS)) return { ok: false, error: 'snapshot-too-large' };
  return { ok: true, value: encoded };
}

/** Verify an ordered initial-state transfer before applying it to the guest's ClientWorld. */
export function decodeGuestInitialState(frames: readonly unknown[], expected: InitialSnapshotIdentity): GameSessionParseResult<GuestInitialState> {
  if (frames.length === 0 || frames.length > MAX_GAME_SESSION_SNAPSHOT_CHUNKS + 1) return { ok: false, error: 'snapshot-mismatch' };
  if (!isSafeId(expected.sessionId, SESSION_ID_PATTERN) || !isSafeId(expected.peerId, PEER_ID_PATTERN) || !isInteger(expected.realmId, 0, 7)) {
    return { ok: false, error: 'invalid-shape' };
  }
  const parsed = frames.map(parseGameSessionFrame);
  const failure = parsed.find((result) => !result.ok);
  if (failure && !failure.ok) return failure;
  const decoded = parsed.map((result) => (result as { ok: true; value: GameSessionFrame }).value);
  const start = decoded[0];
  if (!start || start.type !== 'snapshot-start' || decoded.length !== start.chunkCount + 1) return { ok: false, error: 'snapshot-mismatch' };
  if (start.sessionId !== expected.sessionId || start.peerId !== expected.peerId || start.realmId !== expected.realmId) return { ok: false, error: 'snapshot-mismatch' };
  if (start.chunkCount !== Math.ceil(start.totalChars / GAME_SESSION_CHUNK_CHARS)) return { ok: false, error: 'snapshot-mismatch' };

  const chunks: string[] = [];
  for (let index = 0; index < start.chunkCount; index++) {
    const chunk = decoded[index + 1];
    if (!chunk || chunk.type !== 'snapshot-chunk' || chunk.sessionId !== start.sessionId || chunk.peerId !== start.peerId || chunk.snapshotId !== start.snapshotId || chunk.index !== index) {
      return { ok: false, error: 'snapshot-mismatch' };
    }
    const expectedChars = index === start.chunkCount - 1 ? start.totalChars - index * GAME_SESSION_CHUNK_CHARS : GAME_SESSION_CHUNK_CHARS;
    if (chunk.data.length !== expectedChars) return { ok: false, error: 'snapshot-mismatch' };
    chunks.push(chunk.data);
  }
  const payload = chunks.join('');
  if (payload.length !== start.totalChars || hashString(payload).toString(16).padStart(8, '0') !== start.checksum) {
    return { ok: false, error: 'snapshot-integrity' };
  }
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return { ok: false, error: 'invalid-json' };
  }
  if (!isFullDeltaPacket(value, start.realmId) || value.tick !== start.tick) return { ok: false, error: 'snapshot-mismatch' };
  return {
    ok: true,
    value: { sessionId: start.sessionId, peerId: start.peerId, realmId: start.realmId, snapshotId: start.snapshotId, packet: value, checksum: start.checksum },
  };
}

/** Split one validated host tick update into bounded frames tied to its acknowledged bootstrap. */
export function encodeGuestDeltaUpdate(
  identity: InitialSnapshotIdentity & { snapshotId: string; baseSequence: number; sequence: number },
  packet: DeltaPacket,
): GameSessionParseResult<string[]> {
  if (!isSafeId(identity.sessionId, SESSION_ID_PATTERN) || !isSafeId(identity.peerId, PEER_ID_PATTERN) ||
      !isSafeId(identity.snapshotId, SNAPSHOT_ID_PATTERN) || !isInteger(identity.realmId, 0, 7) ||
      !isInteger(identity.baseSequence) || !isInteger(identity.sequence, 1) || identity.sequence !== identity.baseSequence + 1) {
    return { ok: false, error: 'invalid-shape' };
  }
  if (!isGuestDeltaPacket(packet, identity.realmId)) return { ok: false, error: 'delta-mismatch' };
  const payload = JSON.stringify(packet);
  if (payload.length > MAX_GAME_SESSION_DELTA_CHARS) return { ok: false, error: 'delta-too-large' };
  const checksum = hashString(payload).toString(16).padStart(8, '0');
  const deltaId = `d_${hashString(`${identity.sessionId}|${identity.peerId}|${identity.snapshotId}|${identity.sequence}|${packet.tick}|${checksum}`).toString(16).padStart(8, '0')}`;
  const chunkCount = Math.ceil(payload.length / GAME_SESSION_CHUNK_CHARS);
  const frames: GameSessionFrame[] = [
    {
      version: GAME_SESSION_PROTOCOL_VERSION,
      type: 'delta-start',
      sessionId: identity.sessionId,
      peerId: identity.peerId,
      snapshotId: identity.snapshotId,
      deltaId,
      realmId: identity.realmId,
      baseSequence: identity.baseSequence,
      sequence: identity.sequence,
      tick: packet.tick,
      chunkCount,
      totalChars: payload.length,
      checksum,
    },
  ];
  for (let index = 0; index < chunkCount; index++) {
    frames.push({
      version: GAME_SESSION_PROTOCOL_VERSION,
      type: 'delta-chunk',
      sessionId: identity.sessionId,
      peerId: identity.peerId,
      deltaId,
      index,
      data: payload.slice(index * GAME_SESSION_CHUNK_CHARS, (index + 1) * GAME_SESSION_CHUNK_CHARS),
    });
  }
  const encoded = frames.map(encodeGameSessionFrame);
  if (encoded.some((frame) => frame.length > MAX_GAME_SESSION_FRAME_CHARS)) return { ok: false, error: 'delta-too-large' };
  return { ok: true, value: encoded };
}

/** Verify a complete tick update against the accepted session, peer, realm, and baseline. */
export function decodeGuestDeltaUpdate(
  frames: readonly unknown[],
  expected: InitialSnapshotIdentity & { snapshotId: string; lastSequence: number },
): GameSessionParseResult<GuestDeltaUpdate> {
  if (frames.length === 0 || frames.length > MAX_GAME_SESSION_DELTA_CHUNKS + 1) return { ok: false, error: 'delta-mismatch' };
  if (!isSafeId(expected.sessionId, SESSION_ID_PATTERN) || !isSafeId(expected.peerId, PEER_ID_PATTERN) ||
      !isSafeId(expected.snapshotId, SNAPSHOT_ID_PATTERN) || !isInteger(expected.realmId, 0, 7) || !isInteger(expected.lastSequence)) {
    return { ok: false, error: 'invalid-shape' };
  }
  const parsed = frames.map(parseGameSessionFrame);
  const failure = parsed.find((result) => !result.ok);
  if (failure && !failure.ok) return failure;
  const decoded = parsed.map((result) => (result as { ok: true; value: GameSessionFrame }).value);
  const start = decoded[0];
  if (!start || start.type !== 'delta-start' || decoded.length !== start.chunkCount + 1) return { ok: false, error: 'delta-mismatch' };
  if (start.sessionId !== expected.sessionId || start.peerId !== expected.peerId || start.realmId !== expected.realmId || start.snapshotId !== expected.snapshotId ||
      start.baseSequence !== expected.lastSequence || start.sequence !== expected.lastSequence + 1) {
    return { ok: false, error: 'delta-mismatch' };
  }
  if (start.chunkCount !== Math.ceil(start.totalChars / GAME_SESSION_CHUNK_CHARS)) return { ok: false, error: 'delta-mismatch' };
  const chunks: string[] = [];
  for (let index = 0; index < start.chunkCount; index++) {
    const chunk = decoded[index + 1];
    if (!chunk || chunk.type !== 'delta-chunk' || chunk.sessionId !== start.sessionId || chunk.peerId !== start.peerId ||
        chunk.deltaId !== start.deltaId || chunk.index !== index) return { ok: false, error: 'delta-mismatch' };
    const expectedChars = index === start.chunkCount - 1 ? start.totalChars - index * GAME_SESSION_CHUNK_CHARS : GAME_SESSION_CHUNK_CHARS;
    if (chunk.data.length !== expectedChars) return { ok: false, error: 'delta-mismatch' };
    chunks.push(chunk.data);
  }
  const payload = chunks.join('');
  if (payload.length !== start.totalChars || hashString(payload).toString(16).padStart(8, '0') !== start.checksum) {
    return { ok: false, error: 'delta-integrity' };
  }
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return { ok: false, error: 'invalid-json' };
  }
  if (!isGuestDeltaPacket(value, start.realmId) || value.tick !== start.tick) return { ok: false, error: 'delta-mismatch' };
  return {
    ok: true,
    value: {
      sessionId: start.sessionId,
      peerId: start.peerId,
      realmId: start.realmId,
      snapshotId: start.snapshotId,
      baseSequence: start.baseSequence,
      sequence: start.sequence,
      tick: start.tick,
      checksum: start.checksum,
      packet: value,
    },
  };
}

/** Frame a compressed, base64 geometry payload for the assigned guest without exceeding SCTP message limits. */
export function encodeGuestGeometryFrames(
  identity: Pick<GuestInitialState, 'sessionId' | 'peerId'>,
  payload: string,
): GameSessionParseResult<string[]> {
  if (!isSafeId(identity.sessionId, SESSION_ID_PATTERN) || !isSafeId(identity.peerId, PEER_ID_PATTERN)) {
    return { ok: false, error: 'invalid-shape' };
  }
  if (payload.length === 0 || payload.length > MAX_GAME_SESSION_GEOMETRY_CHARS) return { ok: false, error: 'geometry-too-large' };
  const checksum = hashString(payload).toString(16).padStart(8, '0');
  const geometryId = `g_${hashString(`${identity.sessionId}|${identity.peerId}|${checksum}`).toString(16).padStart(8, '0')}`;
  const chunkCount = Math.ceil(payload.length / GAME_SESSION_CHUNK_CHARS);
  const frames: GameSessionFrame[] = [{
    version: GAME_SESSION_PROTOCOL_VERSION,
    type: 'geometry-start',
    sessionId: identity.sessionId,
    peerId: identity.peerId,
    geometryId,
    chunkCount,
    totalChars: payload.length,
    checksum,
  }];
  for (let index = 0; index < chunkCount; index++) {
    frames.push({
      version: GAME_SESSION_PROTOCOL_VERSION,
      type: 'geometry-chunk',
      sessionId: identity.sessionId,
      peerId: identity.peerId,
      geometryId,
      index,
      data: payload.slice(index * GAME_SESSION_CHUNK_CHARS, (index + 1) * GAME_SESSION_CHUNK_CHARS),
    });
  }
  const encoded = frames.map(encodeGameSessionFrame);
  if (encoded.some((frame) => frame.length > MAX_GAME_SESSION_FRAME_CHARS)) return { ok: false, error: 'geometry-too-large' };
  return { ok: true, value: encoded };
}

/** Reassemble and verify geometry frames before handing the compressed payload to the app decoder. */
export function decodeGuestGeometryFrames(
  frames: readonly unknown[],
  expected: Pick<GuestInitialState, 'sessionId' | 'peerId'>,
): GameSessionParseResult<string> {
  if (frames.length === 0 || frames.length > MAX_GAME_SESSION_GEOMETRY_CHUNKS + 1) return { ok: false, error: 'geometry-mismatch' };
  if (!isSafeId(expected.sessionId, SESSION_ID_PATTERN) || !isSafeId(expected.peerId, PEER_ID_PATTERN)) return { ok: false, error: 'invalid-shape' };
  const parsed = frames.map(parseGameSessionFrame);
  const failure = parsed.find((result) => !result.ok);
  if (failure && !failure.ok) return failure;
  const decoded = parsed.map((result) => (result as { ok: true; value: GameSessionFrame }).value);
  const start = decoded[0];
  if (!start || start.type !== 'geometry-start' || decoded.length !== start.chunkCount + 1 ||
      start.chunkCount !== Math.ceil(start.totalChars / GAME_SESSION_CHUNK_CHARS)) return { ok: false, error: 'geometry-mismatch' };
  if (start.sessionId !== expected.sessionId || start.peerId !== expected.peerId) return { ok: false, error: 'identity-mismatch' };
  const chunks: string[] = [];
  for (let index = 0; index < start.chunkCount; index++) {
    const chunk = decoded[index + 1];
    if (!chunk || chunk.type !== 'geometry-chunk' || chunk.sessionId !== start.sessionId || chunk.peerId !== start.peerId ||
        chunk.geometryId !== start.geometryId || chunk.index !== index) return { ok: false, error: 'geometry-mismatch' };
    const expectedChars = index === start.chunkCount - 1 ? start.totalChars - index * GAME_SESSION_CHUNK_CHARS : GAME_SESSION_CHUNK_CHARS;
    if (chunk.data.length !== expectedChars) return { ok: false, error: 'geometry-mismatch' };
    chunks.push(chunk.data);
  }
  const payload = chunks.join('');
  if (payload.length !== start.totalChars || hashString(payload).toString(16).padStart(8, '0') !== start.checksum) {
    return { ok: false, error: 'geometry-integrity' };
  }
  return { ok: true, value: payload };
}

/** A guest acknowledges only after a complete, ordered delta has passed integrity and shape checks. */
export function encodeGuestDeltaAck(delta: Omit<GuestDeltaUpdate, 'realmId' | 'baseSequence' | 'packet'>): string {
  return encodeGameSessionFrame({
    version: GAME_SESSION_PROTOCOL_VERSION,
    type: 'delta-ack',
    sessionId: delta.sessionId,
    peerId: delta.peerId,
    snapshotId: delta.snapshotId,
    sequence: delta.sequence,
    tick: delta.tick,
    checksum: delta.checksum,
  });
}

/** A guest sends this only after the full snapshot has passed structural and integrity checks. */
export function encodeGuestSnapshotAck(snapshot: GuestInitialState): string {
  return encodeGameSessionFrame({
    version: GAME_SESSION_PROTOCOL_VERSION,
    type: 'snapshot-ack',
    sessionId: snapshot.sessionId,
    peerId: snapshot.peerId,
    snapshotId: snapshot.snapshotId,
    tick: snapshot.packet.tick,
    checksum: snapshot.checksum,
  });
}

export function encodeGuestCommandAck(
  identity: Pick<GuestInitialState, 'sessionId' | 'peerId'>,
  sequence: number,
  tick: number,
): string {
  return encodeGameSessionFrame({
    version: GAME_SESSION_PROTOCOL_VERSION,
    type: 'guest-command-ack',
    sessionId: identity.sessionId,
    peerId: identity.peerId,
    sequence,
    tick,
  });
}

export function encodeGuestCommandReject(
  identity: Pick<GuestInitialState, 'sessionId' | 'peerId'>,
  sequence: number,
  reason: GuestCommandRejectReason,
): string {
  return encodeGameSessionFrame({
    version: GAME_SESSION_PROTOCOL_VERSION,
    type: 'guest-command-reject',
    sessionId: identity.sessionId,
    peerId: identity.peerId,
    sequence,
    reason,
  });
}
