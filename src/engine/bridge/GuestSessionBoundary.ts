/** Guest-side state gate: validate session identity and complete snapshots/deltas before ClientWorld can apply them. */
import type {
  GameSessionFrame,
  GameSessionParseError,
  GuestInitialState,
  GuestSessionIdentity,
} from '../../shared/types/session';
import {
  GAME_SESSION_CHUNK_CHARS,
  acceptGuestWelcome,
  decodeGuestDeltaUpdate,
  decodeGuestInitialState,
  encodeGuestDeltaAck,
  encodeGuestSnapshotAck,
  parseGameSessionFrame,
} from '../../shared/types/session';
import type { DeltaPacket } from '../../shared/types/protocol';
import { ClientWorld } from './ClientWorld';

export type GuestSessionReceiveResult =
  | { ok: true; type: 'welcome'; identity: GuestSessionIdentity }
  | { ok: true; type: 'snapshot-progress'; receivedChunks: number; totalChunks: number }
  | { ok: true; type: 'snapshot-applied'; snapshotId: string; tick: number; ack: string }
  | { ok: true; type: 'delta-progress'; sequence: number; receivedChunks: number; totalChunks: number }
  | { ok: true; type: 'delta-applied'; snapshotId: string; sequence: number; tick: number; packet: DeltaPacket; ack: string }
  | { ok: false; error: GameSessionParseError };

type SnapshotStart = Extract<GameSessionFrame, { type: 'snapshot-start' }>;
type SnapshotChunk = Extract<GameSessionFrame, { type: 'snapshot-chunk' }>;
type DeltaStart = Extract<GameSessionFrame, { type: 'delta-start' }>;
type DeltaChunk = Extract<GameSessionFrame, { type: 'delta-chunk' }>;

interface SnapshotTransfer {
  start: SnapshotStart;
  frames: string[];
  nextIndex: number;
}

interface DeltaTransfer {
  start: DeltaStart;
  frames: string[];
  nextIndex: number;
}

/**
 * Application boundary for the guest snapshot path. The DataChannel adapter can pass each text frame
 * here and send the returned ACK; malformed, incomplete or foreign snapshots never reach ClientWorld.
 */
export class GuestSessionBoundary {
  private identity: GuestSessionIdentity | null = null;
  private transfer: SnapshotTransfer | null = null;
  private deltaTransfer: DeltaTransfer | null = null;
  private activeSnapshotId: string | null = null;
  private lastDeltaSequence = 0;
  private readonly expected: { readonly sessionId: string; readonly peerId: string; readonly resumeToken: string };

  constructor(
    private readonly clientWorld: ClientWorld,
    expected: { readonly sessionId: string; readonly peerId: string; readonly resumeToken: string },
  ) {
    this.expected = Object.freeze({ ...expected });
  }

  receive(message: unknown): GuestSessionReceiveResult {
    const parsed = parseGameSessionFrame(message);
    if (!parsed.ok) {
      this.transfer = null;
      this.deltaTransfer = null;
      return parsed;
    }

    const frame = parsed.value;
    if (frame.type === 'welcome') return this.acceptWelcome(message);
    const identity = this.identity;
    if (!identity) return { ok: false, error: 'identity-mismatch' };
    if (frame.sessionId !== identity.sessionId || frame.peerId !== identity.peerId) {
      this.transfer = null;
      this.deltaTransfer = null;
      return { ok: false, error: 'identity-mismatch' };
    }

    if (frame.type === 'snapshot-start') return this.startSnapshot(message, frame, identity);
    if (frame.type === 'snapshot-chunk') return this.receiveSnapshotChunk(message, frame, identity);
    if (frame.type === 'delta-start') return this.startDelta(message, frame, identity);
    if (frame.type === 'delta-chunk') return this.receiveDeltaChunk(message, frame, identity);
    return { ok: false, error: 'invalid-shape' };
  }

  reset(): void {
    this.identity = null;
    this.transfer = null;
    this.deltaTransfer = null;
    this.activeSnapshotId = null;
    this.lastDeltaSequence = 0;
  }

  get sessionIdentity(): GuestSessionIdentity | null {
    return this.identity ? { ...this.identity } : null;
  }

  get ready(): boolean {
    return this.identity !== null && this.activeSnapshotId !== null;
  }

  private acceptWelcome(message: unknown): GuestSessionReceiveResult {
    const accepted = acceptGuestWelcome(message, this.expected);
    if (!accepted.ok) return accepted;
    if (this.identity && (
      this.identity.sessionId !== accepted.value.sessionId || this.identity.peerId !== accepted.value.peerId ||
      this.identity.hostRealm !== accepted.value.hostRealm ||
      (this.identity.realmId !== accepted.value.realmId && (this.activeSnapshotId !== null || this.transfer !== null))
    )) {
      this.transfer = null;
      return { ok: false, error: 'identity-mismatch' };
    }
    this.identity = Object.freeze({ ...accepted.value });
    return { ok: true, type: 'welcome', identity: { ...this.identity } };
  }

  private startSnapshot(
    message: unknown,
    frame: SnapshotStart,
    identity: GuestSessionIdentity,
  ): GuestSessionReceiveResult {
    if (this.transfer || frame.realmId !== identity.realmId || frame.chunkCount !== Math.ceil(frame.totalChars / GAME_SESSION_CHUNK_CHARS)) {
      this.transfer = null;
      this.deltaTransfer = null;
      return { ok: false, error: 'snapshot-mismatch' };
    }
    if (typeof message !== 'string') return { ok: false, error: 'invalid-shape' };
    this.deltaTransfer = null;
    this.activeSnapshotId = null;
    this.lastDeltaSequence = 0;
    this.transfer = { start: frame, frames: [message], nextIndex: 0 };
    return { ok: true, type: 'snapshot-progress', receivedChunks: 0, totalChunks: frame.chunkCount };
  }

  private receiveSnapshotChunk(
    message: unknown,
    frame: SnapshotChunk,
    identity: GuestSessionIdentity,
  ): GuestSessionReceiveResult {
    const transfer = this.transfer;
    if (!transfer || typeof message !== 'string') {
      this.transfer = null;
      return { ok: false, error: 'snapshot-mismatch' };
    }
    const { start } = transfer;
    const expectedChars = frame.index === start.chunkCount - 1
      ? start.totalChars - frame.index * GAME_SESSION_CHUNK_CHARS
      : GAME_SESSION_CHUNK_CHARS;
    if (
      frame.sessionId !== identity.sessionId || frame.peerId !== identity.peerId || frame.snapshotId !== start.snapshotId ||
      frame.index !== transfer.nextIndex || frame.data.length !== expectedChars
    ) {
      this.transfer = null;
      return { ok: false, error: 'snapshot-mismatch' };
    }

    transfer.frames.push(message);
    transfer.nextIndex++;
    if (transfer.nextIndex < start.chunkCount) {
      return { ok: true, type: 'snapshot-progress', receivedChunks: transfer.nextIndex, totalChunks: start.chunkCount };
    }

    const decoded = decodeGuestInitialState(transfer.frames, {
      sessionId: identity.sessionId,
      peerId: identity.peerId,
      realmId: identity.realmId,
    });
    this.transfer = null;
    if (!decoded.ok) return decoded;

    const snapshot: GuestInitialState = decoded.value;
    this.clientWorld.apply(snapshot.packet);
    this.activeSnapshotId = snapshot.snapshotId;
    this.lastDeltaSequence = 0;
    this.deltaTransfer = null;
    return {
      ok: true,
      type: 'snapshot-applied',
      snapshotId: snapshot.snapshotId,
      tick: snapshot.packet.tick,
      ack: encodeGuestSnapshotAck(snapshot),
    };
  }

  private startDelta(
    message: unknown,
    frame: DeltaStart,
    identity: GuestSessionIdentity,
  ): GuestSessionReceiveResult {
    if (
      !this.activeSnapshotId || this.transfer || this.deltaTransfer || frame.realmId !== identity.realmId ||
      frame.snapshotId !== this.activeSnapshotId || frame.baseSequence !== this.lastDeltaSequence ||
      frame.sequence !== this.lastDeltaSequence + 1 || frame.tick < this.clientWorld.tick ||
      frame.chunkCount !== Math.ceil(frame.totalChars / GAME_SESSION_CHUNK_CHARS)
    ) {
      this.deltaTransfer = null;
      return { ok: false, error: 'delta-mismatch' };
    }
    if (typeof message !== 'string') return { ok: false, error: 'invalid-shape' };
    this.deltaTransfer = { start: frame, frames: [message], nextIndex: 0 };
    return { ok: true, type: 'delta-progress', sequence: frame.sequence, receivedChunks: 0, totalChunks: frame.chunkCount };
  }

  private receiveDeltaChunk(
    message: unknown,
    frame: DeltaChunk,
    identity: GuestSessionIdentity,
  ): GuestSessionReceiveResult {
    const transfer = this.deltaTransfer;
    if (!transfer || typeof message !== 'string') {
      this.deltaTransfer = null;
      return { ok: false, error: 'delta-mismatch' };
    }
    const { start } = transfer;
    const expectedChars = frame.index === start.chunkCount - 1
      ? start.totalChars - frame.index * GAME_SESSION_CHUNK_CHARS
      : GAME_SESSION_CHUNK_CHARS;
    if (
      frame.sessionId !== identity.sessionId || frame.peerId !== identity.peerId || frame.deltaId !== start.deltaId ||
      frame.index !== transfer.nextIndex || frame.data.length !== expectedChars
    ) {
      this.deltaTransfer = null;
      return { ok: false, error: 'delta-mismatch' };
    }

    transfer.frames.push(message);
    transfer.nextIndex++;
    if (transfer.nextIndex < start.chunkCount) {
      return { ok: true, type: 'delta-progress', sequence: start.sequence, receivedChunks: transfer.nextIndex, totalChunks: start.chunkCount };
    }

    const decoded = decodeGuestDeltaUpdate(transfer.frames, {
      sessionId: identity.sessionId,
      peerId: identity.peerId,
      realmId: identity.realmId,
      snapshotId: start.snapshotId,
      lastSequence: this.lastDeltaSequence,
    });
    this.deltaTransfer = null;
    if (!decoded.ok) return decoded;

    const delta = decoded.value;
    this.clientWorld.apply(delta.packet);
    this.lastDeltaSequence = delta.sequence;
    return {
      ok: true,
      type: 'delta-applied',
      snapshotId: delta.snapshotId,
      sequence: delta.sequence,
      tick: delta.tick,
      packet: delta.packet,
      ack: encodeGuestDeltaAck(delta),
    };
  }
}
