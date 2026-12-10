/** Drives guest state and static-geometry bootstrap over a reliable LAN session-frame port. */
import type { GameSessionFrame, GameSessionParseError, GuestCommandRejectReason, GuestGameplayCommand, GuestJoinRejectReason, GuestSessionIdentity } from '../../shared/types/session';
import type { SessionLobbyState } from '../../shared/types/worldState';
import type { CouncilSession } from '../../shared/types/diplomacy';
import { GAME_SESSION_CHUNK_CHARS, GAME_SESSION_PROTOCOL_VERSION, encodeGameSessionFrame, parseGameSessionFrame } from '../../shared/types/session';
import type { DeltaPacket } from '../../shared/types/protocol';
import type { GeometryPacket } from '../../shared/types/world';
import type { ClientWorld } from '../../engine/bridge/ClientWorld';
import { GuestSessionBoundary } from '../../engine/bridge/GuestSessionBoundary';
import { decodeGuestGeometryPacket } from './geometryTransfer';
import type { GameSessionPort } from '../../shared/types/session';

export const MAX_PENDING_GUEST_CLIENT_COMMANDS = 32;

export type GuestGameSessionEvent =
  | { type: 'welcome'; identity: GuestSessionIdentity }
  | { type: 'join-rejected'; reason: GuestJoinRejectReason }
  | { type: 'lobby'; state: SessionLobbyState }
  | { type: 'snapshot-progress'; receivedChunks: number; totalChunks: number }
  | { type: 'ready'; snapshotId: string; tick: number }
  | { type: 'delta-progress'; sequence: number; receivedChunks: number; totalChunks: number }
  | { type: 'delta-applied'; snapshotId: string; sequence: number; tick: number; packet: DeltaPacket }
  | { type: 'geometry-ready'; packet: GeometryPacket }
  | { type: 'command-ack'; sequence: number; tick: number }
  | { type: 'command-rejected'; sequence: number; reason: GuestCommandRejectReason }
  | { type: 'council'; session: CouncilSession }
  | { type: 'save-result'; saved: boolean; reason: string | null }
  | { type: 'error'; error: GameSessionParseError | 'transport-error' };

type GeometryStart = Extract<GameSessionFrame, { type: 'geometry-start' }>;
type GeometryChunk = Extract<GameSessionFrame, { type: 'geometry-chunk' }>;

interface GeometryTransfer {
  start: GeometryStart;
  frames: string[];
  nextIndex: number;
}

/** Small app-side adapter; the caller owns offer/answer setup and decides when the channel is ready. */
export class GuestGameSessionClient {
  private readonly expected: { readonly sessionId: string; readonly peerId: string; readonly resumeToken: string };
  private lobbyState: SessionLobbyState | null = null;
  private readonly boundary: GuestSessionBoundary;
  private readonly unsubscribe: () => void;
  private started = false;
  private disposed = false;
  private geometryTransfer: GeometryTransfer | null = null;
  private geometryLoading = false;
  private geometryReady = false;
  private nextGuestCommandSequence = 1;
  private lastGuestCommandResult = 0;
  private nextSaveRequestId = 1;
  private pendingSaveRequestId: number | null = null;
  private commandInFlight = false;
  private readonly pendingGuestCommands: GuestGameplayCommand[] = [];

  constructor(
    private readonly port: GameSessionPort,
    clientWorld: ClientWorld,
    expected: { readonly sessionId: string; readonly peerId: string; readonly resumeToken: string },
    private readonly onEvent: (event: GuestGameSessionEvent) => void,
  ) {
    this.expected = Object.freeze({ ...expected });
    this.boundary = new GuestSessionBoundary(clientWorld, this.expected);
    this.unsubscribe = port.subscribeSessionFrames((frame) => this.receive(frame));
  }

  start(): boolean {
    if (this.started || this.disposed) return false;
    this.started = true;
    try {
      this.port.sendSessionFrame(encodeGameSessionFrame({
        version: GAME_SESSION_PROTOCOL_VERSION,
        type: 'join',
        sessionId: this.expected.sessionId,
        peerId: this.expected.peerId,
        role: 'guest',
        resumeToken: this.expected.resumeToken,
      }));
      return true;
    } catch {
      this.started = false;
      this.onEvent({ type: 'error', error: 'transport-error' });
      return false;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    this.geometryTransfer = null;
    this.lobbyState = null;
    this.pendingGuestCommands.length = 0;
    this.commandInFlight = false;
    this.pendingSaveRequestId = null;
    this.boundary.reset();
  }

  get ready(): boolean {
    return this.boundary.ready;
  }

  get matchStarted(): boolean {
    return this.lobbyState?.matchStarted === true;
  }

  get currentLobby(): SessionLobbyState | null {
    return this.lobbyState;
  }

  get peerId(): string {
    return this.expected.peerId;
  }

  selectRealm(realmId: number): boolean {
    if (this.disposed || !this.boundary.sessionIdentity || this.matchStarted || !Number.isSafeInteger(realmId) || realmId < 0 || realmId > 7) return false;
    return this.sendControl({ type: 'realm-select', realmId });
  }

  setReady(ready: boolean): boolean {
    if (this.disposed || !this.boundary.sessionIdentity || this.matchStarted) return false;
    return this.sendControl({ type: 'set-ready', ready });
  }

  sendCommand(command: GuestGameplayCommand): boolean {
    const seat = this.lobbyState?.seats.find((entry) => entry.peerId === this.expected.peerId);
    if (this.disposed || !this.boundary.ready || !this.matchStarted || seat?.aiControlled || seat?.reclaimPending ||
        this.pendingGuestCommands.length >= MAX_PENDING_GUEST_CLIENT_COMMANDS) return false;
    this.pendingGuestCommands.push(structuredClone(command));
    this.flushCommandQueue();
    return true;
  }

  requestHostSave(): boolean {
    if (this.disposed || !this.boundary.ready || !this.matchStarted || this.pendingSaveRequestId !== null) return false;
    const requestId = this.nextSaveRequestId;
    this.pendingSaveRequestId = requestId;
    this.nextSaveRequestId++;
    try {
      this.port.sendSessionFrame(encodeGameSessionFrame({
        version: GAME_SESSION_PROTOCOL_VERSION,
        type: 'guest-save-request',
        sessionId: this.expected.sessionId,
        peerId: this.expected.peerId,
        requestId,
      }));
      return true;
    } catch {
      this.pendingSaveRequestId = null;
      this.nextSaveRequestId = requestId;
      this.onEvent({ type: 'error', error: 'transport-error' });
      return false;
    }
  }

  private sendControl(control: { type: 'realm-select'; realmId: number } | { type: 'set-ready'; ready: boolean }): boolean {
    try {
      this.port.sendSessionFrame(encodeGameSessionFrame({
        version: GAME_SESSION_PROTOCOL_VERSION,
        ...control,
        sessionId: this.expected.sessionId,
        peerId: this.expected.peerId,
      }));
      return true;
    } catch {
      this.onEvent({ type: 'error', error: 'transport-error' });
      return false;
    }
  }

  private flushCommandQueue(): void {
    if (this.disposed || !this.boundary.ready || this.commandInFlight || this.pendingGuestCommands.length === 0) return;
    const command = this.pendingGuestCommands.shift()!;
    const sequence = this.nextGuestCommandSequence++;
    this.commandInFlight = true;
    try {
      this.port.sendSessionFrame(encodeGameSessionFrame({
        version: GAME_SESSION_PROTOCOL_VERSION,
        type: 'guest-command',
        sessionId: this.expected.sessionId,
        peerId: this.expected.peerId,
        sequence,
        command,
      }));
    } catch {
      if (this.lastGuestCommandResult < sequence) {
        this.nextGuestCommandSequence = sequence;
        this.commandInFlight = false;
        this.pendingGuestCommands.unshift(command);
      }
      this.onEvent({ type: 'error', error: 'transport-error' });
    }
  }

  private receive(frame: string): void {
    const parsed = parseGameSessionFrame(frame);
    if (parsed.ok && parsed.value.type === 'welcome' && parsed.value.resumeToken !== this.expected.resumeToken) {
      this.onEvent({ type: 'error', error: 'identity-mismatch' });
      return;
    }
    if (parsed.ok && parsed.value.type === 'lobby-state') {
      if (parsed.value.sessionId !== this.expected.sessionId || parsed.value.peerId !== this.expected.peerId) {
        this.onEvent({ type: 'error', error: 'identity-mismatch' });
      } else {
        this.lobbyState = parsed.value.state;
        this.onEvent({ type: 'lobby', state: parsed.value.state });
      }
      return;
    }
    if (parsed.ok && parsed.value.type === 'join-reject') {
      if (parsed.value.sessionId !== this.expected.sessionId || parsed.value.peerId !== this.expected.peerId) {
        this.onEvent({ type: 'error', error: 'identity-mismatch' });
      } else {
        this.onEvent({ type: 'join-rejected', reason: parsed.value.reason });
      }
      return;
    }
    if (parsed.ok && (parsed.value.type === 'guest-command-ack' || parsed.value.type === 'guest-command-reject')) {
      this.receiveCommandResult(parsed.value);
      return;
    }
    if (parsed.ok && parsed.value.type === 'guest-save-result') {
      this.receiveSaveResult(parsed.value);
      return;
    }
    if (parsed.ok && parsed.value.type === 'council-session') {
      if (parsed.value.sessionId !== this.expected.sessionId || parsed.value.peerId !== this.expected.peerId) {
        this.onEvent({ type: 'error', error: 'identity-mismatch' });
      } else {
        this.onEvent({ type: 'council', session: parsed.value.session });
      }
      return;
    }
    if (parsed.ok && (parsed.value.type === 'geometry-start' || parsed.value.type === 'geometry-chunk')) {
      this.receiveGeometry(frame, parsed.value);
      return;
    }
    const result = this.boundary.receive(frame);
    if (!result.ok) {
      this.onEvent({ type: 'error', error: result.error });
      return;
    }
    if (result.type === 'welcome' || result.type === 'snapshot-progress' || result.type === 'delta-progress') {
      this.onEvent(result);
      return;
    }
    try {
      this.port.sendSessionFrame(result.ack);
      if (result.type === 'snapshot-applied') this.onEvent({ type: 'ready', snapshotId: result.snapshotId, tick: result.tick });
      else this.onEvent({ type: 'delta-applied', snapshotId: result.snapshotId, sequence: result.sequence, tick: result.tick, packet: result.packet });
    } catch {
      this.onEvent({ type: 'error', error: 'transport-error' });
    }
  }

  private receiveSaveResult(frame: Extract<GameSessionFrame, { type: 'guest-save-result' }>): void {
    if (frame.sessionId !== this.expected.sessionId || frame.peerId !== this.expected.peerId) {
      this.onEvent({ type: 'error', error: 'identity-mismatch' });
      return;
    }
    if (this.pendingSaveRequestId === null || frame.requestId !== this.pendingSaveRequestId) {
      this.onEvent({ type: 'error', error: 'invalid-shape' });
      return;
    }
    this.pendingSaveRequestId = null;
    this.onEvent({ type: 'save-result', saved: frame.outcome === 'saved', reason: frame.reason });
  }

  private receiveCommandResult(frame: Extract<GameSessionFrame, { type: 'guest-command-ack' | 'guest-command-reject' }>): void {
    if (frame.sessionId !== this.expected.sessionId || frame.peerId !== this.expected.peerId) {
      this.onEvent({ type: 'error', error: 'identity-mismatch' });
      return;
    }
    if (!this.commandInFlight || frame.sequence !== this.lastGuestCommandResult + 1 || frame.sequence >= this.nextGuestCommandSequence) {
      this.onEvent({ type: 'error', error: 'invalid-shape' });
      return;
    }
    this.lastGuestCommandResult = frame.sequence;
    this.commandInFlight = false;
    if (frame.type === 'guest-command-ack') this.onEvent({ type: 'command-ack', sequence: frame.sequence, tick: frame.tick });
    else this.onEvent({ type: 'command-rejected', sequence: frame.sequence, reason: frame.reason });
    this.flushCommandQueue();
  }

  private receiveGeometry(message: string, frame: GeometryStart | GeometryChunk): void {
    if (this.disposed || this.geometryReady || this.geometryLoading) return;
    if (!this.boundary.ready || frame.sessionId !== this.expected.sessionId || frame.peerId !== this.expected.peerId) {
      this.geometryTransfer = null;
      this.onEvent({ type: 'error', error: 'geometry-mismatch' });
      return;
    }
    if (frame.type === 'geometry-start') {
      if (this.geometryTransfer) {
        this.geometryTransfer = null;
        this.onEvent({ type: 'error', error: 'geometry-mismatch' });
        return;
      }
      this.geometryTransfer = { start: frame, frames: [message], nextIndex: 0 };
      return;
    }

    const transfer = this.geometryTransfer;
    if (!transfer) {
      this.onEvent({ type: 'error', error: 'geometry-mismatch' });
      return;
    }
    const expectedChars = frame.index === transfer.start.chunkCount - 1
      ? transfer.start.totalChars - frame.index * GAME_SESSION_CHUNK_CHARS
      : GAME_SESSION_CHUNK_CHARS;
    if (frame.geometryId !== transfer.start.geometryId || frame.index !== transfer.nextIndex || frame.data.length !== expectedChars) {
      this.geometryTransfer = null;
      this.onEvent({ type: 'error', error: 'geometry-mismatch' });
      return;
    }
    transfer.frames.push(message);
    transfer.nextIndex++;
    if (transfer.nextIndex < transfer.start.chunkCount) return;

    this.geometryTransfer = null;
    this.geometryLoading = true;
    void decodeGuestGeometryPacket(transfer.frames, this.expected).then((decoded) => {
      this.geometryLoading = false;
      if (this.disposed) return;
      if (!decoded.ok) this.onEvent({ type: 'error', error: decoded.error });
      else {
        this.geometryReady = true;
        this.onEvent({ type: 'geometry-ready', packet: decoded.value });
      }
    }).catch(() => {
      this.geometryLoading = false;
      if (!this.disposed) this.onEvent({ type: 'error', error: 'geometry-invalid' });
    });
  }
}
