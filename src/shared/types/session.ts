/** Versioned host/guest game-session frames, separate from the LAN connectivity diagnostic. */
import type { Command, DeltaPacket } from './protocol';
import { hashString } from '../util/math';
import { isFullDeltaPacket, isGuestDeltaPacket } from './sessionPacketValidation';
import { WORLD_SIZE } from './world';

export const GAME_SESSION_PROTOCOL_VERSION = 1 as const;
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

export type GuestJoinRejectReason = 'session-full' | 'realm-unavailable';

export type GameSessionFrame =
  | (SessionFrameBase & { type: 'join'; role: 'guest' })
  | (SessionFrameBase & { type: 'join-reject'; reason: GuestJoinRejectReason })
  | (SessionFrameBase & { type: 'welcome'; role: 'host'; hostRealm: number; assignedRealm: number })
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

/** The first guest command slice is deliberately limited to army movement and orders. */
export type GuestGameplayCommand = Extract<Command, { type: 'move' | 'stop' | 'stance' | 'order' }>;
export type GuestCommandRejectReason = 'not-ready' | 'sequence-mismatch' | 'queue-full' | 'not-authorized' | 'match-ended';
export type GuestSaveRequestRejectReason = 'not-ready' | 'sequence-mismatch' | 'busy' | 'not-authorized';
export type GuestSaveResultReason = GuestSaveRequestRejectReason | 'save-failed';

const SESSION_ID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const PEER_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const SNAPSHOT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const CHECKSUM_PATTERN = /^[a-f0-9]{8}$/;
const MAX_GUEST_COMMAND_ARMIES = 64;
const GUEST_COMMAND_STANCES = new Set(['idle', 'camp', 'ambush']);
const GUEST_COMMAND_ORDERS = new Set(['none', 'patrol', 'defend', 'hunt', 'raid', 'besiege', 'escort']);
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

function parseGuestGameplayCommand(value: unknown): GuestGameplayCommand | null {
  if (!isRecord(value) || typeof value.type !== 'string') return null;
  if (!Array.isArray(value.ids) || value.ids.length < 1 || value.ids.length > MAX_GUEST_COMMAND_ARMIES ||
      !value.ids.every((id) => isInteger(id)) || new Set(value.ids).size !== value.ids.length) return null;
  if (value.type === 'move' && hasExactlyKeys(value, ['type', 'ids', 'x', 'z', 'append', 'mode'])) {
    if (typeof value.x !== 'number' || !Number.isFinite(value.x) || value.x < 0 || value.x > WORLD_SIZE ||
        typeof value.z !== 'number' || !Number.isFinite(value.z) || value.z < 0 || value.z > WORLD_SIZE) return null;
    if (typeof value.append !== 'boolean' || (value.mode !== 'fastest' && value.mode !== 'safest')) return null;
    return value as unknown as GuestGameplayCommand;
  }
  if (value.type === 'stop' && hasExactlyKeys(value, ['type', 'ids'])) return value as unknown as GuestGameplayCommand;
  if (value.type === 'stance' && hasExactlyKeys(value, ['type', 'ids', 'stance']) && typeof value.stance === 'string' && GUEST_COMMAND_STANCES.has(value.stance)) {
    return value as unknown as GuestGameplayCommand;
  }
  if (value.type === 'order' && hasExactlyKeys(value, ['type', 'ids', 'kind', 'province', 'entity'])) {
    if (typeof value.kind !== 'string' || !GUEST_COMMAND_ORDERS.has(value.kind) ||
        !isInteger(value.province, -1, 4095) || !isInteger(value.entity, -1)) return null;
    return value as unknown as GuestGameplayCommand;
  }
  return null;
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

  if (value.type === 'join' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'role']) && value.role === 'guest') {
    return { ok: true, value: { ...base, type: 'join', role: 'guest' } };
  }
  if (value.type === 'join-reject' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'reason'])) {
    if (value.reason !== 'session-full' && value.reason !== 'realm-unavailable') return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'join-reject', reason: value.reason } };
  }
  if (value.type === 'welcome' && hasExactlyKeys(value, ['version', 'sessionId', 'peerId', 'type', 'role', 'hostRealm', 'assignedRealm'])) {
    if (value.role !== 'host' || !isInteger(value.hostRealm, 0, 7) || !isInteger(value.assignedRealm, 0, 7) || value.hostRealm === value.assignedRealm) {
      return { ok: false, error: 'invalid-shape' };
    }
    return { ok: true, value: { ...base, type: 'welcome', role: 'host', hostRealm: value.hostRealm, assignedRealm: value.assignedRealm } };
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
  expected: Pick<GuestSessionIdentity, 'sessionId' | 'peerId'>,
): GameSessionParseResult<GuestSessionIdentity> {
  if (!isSafeId(expected.sessionId, SESSION_ID_PATTERN)) return { ok: false, error: 'invalid-session' };
  if (!isSafeId(expected.peerId, PEER_ID_PATTERN)) return { ok: false, error: 'invalid-peer' };
  const parsed = parseGameSessionFrame(message);
  if (!parsed.ok) return parsed;
  const welcome = parsed.value;
  if (welcome.type !== 'welcome' || welcome.sessionId !== expected.sessionId || welcome.peerId !== expected.peerId) {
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
