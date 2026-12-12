/** Bridges multiple reliable LAN peers to the host simulation Worker and sends guest-safe geometry. */
import type { WorkerMessage, WorkerRequest, WorkerSessionStatus } from '../../shared/types/protocol';
import type { GeometryPacket } from '../../shared/types/world';
import { encodeGuestGeometryPacket } from './geometryTransfer';
import { parseGameSessionFrame } from '../../shared/types/session';
import type { GameSessionPort } from '../../shared/types/session';
import { SessionQualitySampler, type ProbeCapableLink } from './SessionQualitySampler';
import { SessionQualityTracker } from './SessionQualityTracker';
import { SESSION_QUALITY_POLL_INTERVAL_MS, type PeerQualityView, type SessionQualityBand, type SessionQualitySummary } from '../../shared/types/sessionControl';
import type { LanLinkEvent } from '../../shared/types/multiplayer';

export type HostGameSessionEvent =
  | { type: 'status'; status: WorkerSessionStatus }
  | { type: 'save-request'; peerId: string; requestId: number }
  | { type: 'quality'; peerId: string; rttMs: number; band: SessionQualityBand }
  | { type: 'bridge-error'; reason: 'invalid-peer-frame' | 'invalid-worker-frame' | 'transport-error' };

interface HostPeerPortState {
  peerId: string | null;
  unsubscribe: () => void;
  sampler: SessionQualitySampler | null;
}

/** A data channel that can also answer latency probes; the plain test link cannot. */
export interface QualityCapablePort extends GameSessionPort {
  sendProbe?(): void;
  subscribeEvents?(listener: (event: LanLinkEvent) => void): () => void;
}

/**
 * Connects peer DataChannels to worker-owned session state. Every peer is pinned to its own port,
 * realm, ACK cursor and geometry transfer; simulation state never enters the UI.
 */
export class HostGameSessionClient {
  private readonly unsubscribeWorker: () => void;
  private readonly peerPorts = new Map<GameSessionPort, HostPeerPortState>();
  private readonly portsByPeer = new Map<string, GameSessionPort>();
  private readonly geometrySending = new Set<string>();
  private readonly geometrySent = new Set<string>();
  private readonly quality = new SessionQualityTracker();
  private readonly samplers = new Map<GameSessionPort, SessionQualitySampler>();
  private qualityPolling: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  constructor(
    private readonly worker: Worker,
    port: GameSessionPort,
    readonly sessionId: string,
    private readonly guestGeometry: GeometryPacket | null,
    private readonly onEvent: (event: HostGameSessionEvent) => void,
  ) {
    this.addPeerPort(port);
    this.worker.addEventListener('message', this.onWorkerMessage);
    this.unsubscribeWorker = () => this.worker.removeEventListener('message', this.onWorkerMessage);
    this.worker.postMessage({ type: 'sessionStart', sessionId } satisfies WorkerRequest);
  }

  addPeerPort(port: GameSessionPort): boolean {
    if (this.disposed || this.peerPorts.has(port)) return false;
    const state: HostPeerPortState = { peerId: null, unsubscribe: () => undefined, sampler: null };
    state.unsubscribe = port.subscribeSessionFrames((frame) => this.forwardPeerFrame(port, frame));
    this.peerPorts.set(port, state);
    return true;
  }

  removePeerPort(port: GameSessionPort): boolean {
    const state = this.peerPorts.get(port);
    if (!state) return false;
    this.peerPorts.delete(port);
    state.unsubscribe();
    const sampler = this.samplers.get(port);
    if (sampler) {
      sampler.stop();
      this.samplers.delete(port);
    }
    if (state.peerId) {
      if (this.portsByPeer.get(state.peerId) === port) this.portsByPeer.delete(state.peerId);
      this.quality.remove(state.peerId);
      this.geometrySending.delete(state.peerId);
      this.geometrySent.delete(state.peerId);
      try {
        this.worker.postMessage({ type: 'sessionDisconnect', peerId: state.peerId } satisfies WorkerRequest);
      } catch {
        if (!this.disposed) this.onEvent({ type: 'bridge-error', reason: 'transport-error' });
      }
    }
    return true;
  }

  /**
   * Starts sampling one seat's round-trip time. The host learns the peer id from
   * the guest's `join` frame, so sampling cannot begin before that point.
   */
  trackQuality(port: QualityCapablePort, peerId: string): boolean {
    if (this.disposed || this.samplers.has(port) || !port.sendProbe || !port.subscribeEvents) return false;
    const sampler = new SessionQualitySampler(port as ProbeCapableLink, peerId, {
      onSample: (sample) => {
        this.quality.record(sample);
        this.onEvent({ type: 'quality', peerId: sample.peerId, rttMs: sample.rttMs, band: sample.band });
      },
    });
    this.samplers.set(port, sampler);
    return true;
  }

  /** Periodic sampling is host-side only; guests never probe back. */
  startQualityPolling(intervalMs = SESSION_QUALITY_POLL_INTERVAL_MS): void {
    if (this.qualityPolling !== null || intervalMs <= 0) return;
    this.qualityPolling = setInterval(() => {
      for (const sampler of this.samplers.values()) sampler.sampleNow();
    }, intervalMs);
  }

  stopQualityPolling(): void {
    if (this.qualityPolling !== null) {
      clearInterval(this.qualityPolling);
      this.qualityPolling = null;
    }
  }

  qualitySummary(nowMs = Date.now()): SessionQualitySummary {
    return this.quality.summary(nowMs);
  }

  /** Lobby projection input: one entry per seat the host has heard from. */
  qualitySnapshot(): Record<string, PeerQualityView> {
    const snapshot: Record<string, PeerQualityView> = {};
    for (const peerId of this.quality.peerIds()) {
      const state = this.quality.get(peerId);
      if (state) snapshot[peerId] = { band: state.band, rttMs: state.rttMs };
    }
    return snapshot;
  }

  peerQuality(peerId: string): {
    rttMs: number | null;
    band: SessionQualityBand | null;
    /** Wall clock of the last accepted sample; null means "never measured". */
    sampledAtMs: number | null;
  } | null {
    const state = this.quality.get(peerId);
    return state ? { rttMs: state.rttMs, band: state.band, sampledAtMs: state.sampledAtMs } : null;
  }

  completeGuestSaveRequest(peerId: string, requestId: number, saved: boolean): boolean {
    if (this.disposed || !this.portsByPeer.has(peerId) || !Number.isSafeInteger(requestId) || requestId < 1) return false;
    try {
      this.worker.postMessage({ type: 'sessionSaveResult', peerId, requestId, saved } satisfies WorkerRequest);
      return true;
    } catch {
      this.onEvent({ type: 'bridge-error', reason: 'transport-error' });
      return false;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const state of this.peerPorts.values()) state.unsubscribe();
    this.peerPorts.clear();
    this.portsByPeer.clear();
    this.geometrySending.clear();
    this.geometrySent.clear();
    this.stopQualityPolling();
    for (const sampler of this.samplers.values()) sampler.stop();
    this.samplers.clear();
    this.unsubscribeWorker();
    try {
      this.worker.postMessage({ type: 'sessionStop' } satisfies WorkerRequest);
    } catch {
      // Worker teardown may race this best-effort session stop.
    }
  }

  private forwardPeerFrame(port: GameSessionPort, frame: string): void {
    if (this.disposed) return;
    const state = this.peerPorts.get(port);
    const parsed = parseGameSessionFrame(frame);
    if (!state || !parsed.ok || parsed.value.sessionId !== this.sessionId) {
      this.onEvent({ type: 'bridge-error', reason: 'invalid-peer-frame' });
      return;
    }
    if (parsed.value.type === 'join') {
      const currentPort = this.portsByPeer.get(parsed.value.peerId);
      if ((state.peerId && state.peerId !== parsed.value.peerId) || (currentPort && currentPort !== port)) {
        this.onEvent({ type: 'bridge-error', reason: 'invalid-peer-frame' });
        return;
      }
      state.peerId = parsed.value.peerId;
      this.portsByPeer.set(parsed.value.peerId, port);
      this.trackQuality(port as QualityCapablePort, parsed.value.peerId);
    } else if (!state.peerId || state.peerId !== parsed.value.peerId || this.portsByPeer.get(state.peerId) !== port) {
      this.onEvent({ type: 'bridge-error', reason: 'invalid-peer-frame' });
      return;
    }
    try {
      this.worker.postMessage({ type: 'sessionFrame', frame } satisfies WorkerRequest);
    } catch {
      this.onEvent({ type: 'bridge-error', reason: 'transport-error' });
    }
  }

  private async sendGuestGeometry(peerId: string): Promise<void> {
    const port = this.portsByPeer.get(peerId);
    if (!port || !this.guestGeometry || this.disposed || this.geometrySending.has(peerId) || this.geometrySent.has(peerId)) return;
    this.geometrySending.add(peerId);
    try {
      const encoded = await encodeGuestGeometryPacket({ sessionId: this.sessionId, peerId }, this.guestGeometry);
      if (!encoded.ok) {
        this.onEvent({ type: 'bridge-error', reason: 'transport-error' });
        return;
      }
      for (const frame of encoded.value) {
        if (this.disposed || this.portsByPeer.get(peerId) !== port) return;
        port.sendSessionFrame(frame);
      }
      this.geometrySent.add(peerId);
    } catch {
      if (!this.disposed) this.onEvent({ type: 'bridge-error', reason: 'transport-error' });
    } finally {
      this.geometrySending.delete(peerId);
    }
  }

  private readonly onWorkerMessage = (event: MessageEvent<WorkerMessage>): void => {
    if (this.disposed) return;
    const message = event.data;
    if (message.type === 'session-status') {
      if ('peerId' in message && message.peerId !== undefined && !this.portsByPeer.has(message.peerId)) {
        this.onEvent({ type: 'bridge-error', reason: 'invalid-worker-frame' });
        return;
      }
      this.onEvent({ type: 'status', status: message });
      if (message.state === 'guest-ready') void this.sendGuestGeometry(message.peerId);
      return;
    }
    if (message.type === 'session-save-request') {
      if (!this.portsByPeer.has(message.peerId) || !Number.isSafeInteger(message.requestId) || message.requestId < 1) {
        this.onEvent({ type: 'bridge-error', reason: 'invalid-worker-frame' });
      } else {
        this.onEvent({ type: 'save-request', peerId: message.peerId, requestId: message.requestId });
      }
      return;
    }
    if (message.type !== 'session-frame') return;

    const parsed = parseGameSessionFrame(message.frame);
    const port = this.portsByPeer.get(message.peerId);
    if (!parsed.ok || parsed.value.sessionId !== this.sessionId || parsed.value.peerId !== message.peerId || !port) {
      this.onEvent({ type: 'bridge-error', reason: 'invalid-worker-frame' });
      return;
    }
    try {
      port.sendSessionFrame(message.frame);
    } catch {
      this.onEvent({ type: 'bridge-error', reason: 'transport-error' });
    }
  };
}
