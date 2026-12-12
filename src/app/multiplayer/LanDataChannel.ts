/** Direct, reliable LAN DataChannel setup using out-of-band offer/answer exchange only. */
import {
  LAN_PROTOCOL_VERSION,
  encodeLanFrame,
  encodeLanSignal,
  parseLanFrame,
  parseLanSignal,
} from '../../shared/types/multiplayer';
import type { IceServerConfig, LanFrame, LanLinkErrorCode, LanLinkEvent, LanLinkState, LanRole, LanSignal, LanTestLink } from '../../shared/types/multiplayer';
import { normalizeIceServers } from './iceServers';
import type { GameSessionPort } from '../../shared/types/session';
import { parseGameSessionFrame } from '../../shared/types/session';

export interface LanHostSetup {
  link: LanDataChannel;
  signal: string;
}

export interface LanGuestSetup {
  link: LanDataChannel;
  signal: string;
}

const CHANNEL_NAME = 'sovereign-lan-test-v1';
const ICE_GATHER_TIMEOUT_MS = 20_000;

export class LanLinkError extends Error {
  constructor(readonly code: LanLinkErrorCode) {
    super(code);
    this.name = 'LanLinkError';
  }
}

/** Owns one peer connection and its session-scoped DataChannel handshake. */
export class LanDataChannel implements LanTestLink, GameSessionPort {
  private channel: RTCDataChannel | null = null;
  private readonly sessionFrameListeners = new Set<(frame: string) => void>();
  private peerHello = false;
  private helloAcknowledged = false;
  private state: LanLinkState = 'negotiating';
  private closed = false;
  private readonly pendingProbes = new Map<string, number>();

  private readonly subscribers = new Set<(event: LanLinkEvent) => void>();

  private constructor(
    private readonly pc: RTCPeerConnection,
    private readonly role: LanRole,
    private readonly sessionId: string,
    private readonly notify: (event: LanLinkEvent) => void,
  ) {
    pc.addEventListener('connectionstatechange', this.onConnectionStateChange);
    pc.addEventListener('datachannel', this.onDataChannel);
  }

  static async createHost(onEvent: (event: LanLinkEvent) => void, sessionId?: string, iceServers?: readonly IceServerConfig[]): Promise<LanHostSetup> {
    assertBrowserSupport();
    const rtcIceServers = validateIceServerConfig(iceServers);
    const link = new LanDataChannel(new RTCPeerConnection({ iceServers: rtcIceServers }), 'host', sessionId ?? crypto.randomUUID(), onEvent);
    try {
      link.attachChannel(link.pc.createDataChannel(CHANNEL_NAME, { ordered: true }));
      const offer = await link.pc.createOffer();
      await link.pc.setLocalDescription(offer);
      await waitForIceGathering(link.pc);
      const description = link.pc.localDescription;
      if (!description?.sdp) throw new LanLinkError('invalid-offer');
      const signal: LanSignal = { version: LAN_PROTOCOL_VERSION, kind: 'offer', sessionId: link.sessionId, sdp: description.sdp };
      return { link, signal: encodeLanSignal(signal) };
    } catch (error) {
      link.close();
      throw normalizeSetupError(error, 'invalid-offer');
    }
  }

  static async createGuest(offerText: string, onEvent: (event: LanLinkEvent) => void, iceServers?: readonly IceServerConfig[]): Promise<LanGuestSetup> {
    assertBrowserSupport();
    const parsed = parseLanSignal(offerText, 'offer');
    if (!parsed.ok) throw new LanLinkError('invalid-offer');
    const offer = parsed.value;
    const rtcIceServers = validateIceServerConfig(iceServers);
    const link = new LanDataChannel(new RTCPeerConnection({ iceServers: rtcIceServers }), 'guest', offer.sessionId, onEvent);
    let remoteOfferApplied = false;
    try {
      await link.pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      remoteOfferApplied = true;
      const answer = await link.pc.createAnswer();
      await link.pc.setLocalDescription(answer);
      await waitForIceGathering(link.pc);
      const description = link.pc.localDescription;
      if (!description?.sdp) throw new LanLinkError('invalid-answer');
      const signal: LanSignal = { version: LAN_PROTOCOL_VERSION, kind: 'answer', sessionId: link.sessionId, sdp: description.sdp };
      return { link, signal: encodeLanSignal(signal) };
    } catch (error) {
      link.close();
      throw normalizeSetupError(error, remoteOfferApplied ? 'invalid-answer' : 'invalid-offer');
    }
  }

  async acceptAnswer(answerText: string): Promise<void> {
    const parsed = parseLanSignal(answerText, 'answer');
    if (!parsed.ok) throw new LanLinkError('invalid-answer');
    if (parsed.value.sessionId !== this.sessionId) throw new LanLinkError('wrong-session');
    try {
      await this.pc.setRemoteDescription({ type: 'answer', sdp: parsed.value.sdp });
      this.setState('waiting');
    } catch {
      throw new LanLinkError('invalid-answer');
    }
  }

  get currentState(): LanLinkState {
    return this.state;
  }

  get currentSessionId(): string {
    return this.sessionId;
  }

  sendProbe(): void {
    if (this.state !== 'connected' || !this.channel || this.channel.readyState !== 'open') {
      throw new LanLinkError('not-connected');
    }
    const id = crypto.randomUUID();
    this.pendingProbes.set(id, performance.now());
    this.send({ version: LAN_PROTOCOL_VERSION, type: 'ping', sessionId: this.sessionId, id });
    this.emit({ type: 'probe-sent' });
  }

  sendSessionFrame(frame: string): void {
    const parsed = parseGameSessionFrame(frame);
    if (!parsed.ok) throw new LanLinkError('protocol-error');
    if (parsed.value.sessionId !== this.sessionId) throw new LanLinkError('wrong-session');
    if (this.state !== 'connected' || !this.channel || this.channel.readyState !== 'open') {
      throw new LanLinkError('not-connected');
    }
    this.channel.send(frame);
  }

  subscribeSessionFrames(listener: (frame: string) => void): () => void {
    this.sessionFrameListeners.add(listener);
    return () => this.sessionFrameListeners.delete(listener);
  }

  close(): void {
    this.stop('closed');
  }

  private readonly onConnectionStateChange = (): void => {
    if (this.pc.connectionState === 'failed') {
      this.emit({ type: 'error', code: 'connection-failed' });
      this.stop('failed');
    } else if (this.pc.connectionState === 'closed') {
      this.stop('closed');
    } else if (this.pc.connectionState === 'connected' && this.state !== 'connected') {
      this.setState('waiting');
    }
  };

  private readonly onDataChannel = (event: RTCDataChannelEvent): void => {
    if (this.role === 'guest' && event.channel.label === CHANNEL_NAME) this.attachChannel(event.channel);
    else event.channel.close();
  };

  private attachChannel(channel: RTCDataChannel): void {
    if (this.channel) {
      channel.close();
      return;
    }
    this.channel = channel;
    channel.onopen = () => {
      this.send({ version: LAN_PROTOCOL_VERSION, type: 'hello', sessionId: this.sessionId, role: this.role });
      this.setState('waiting');
    };
    channel.onmessage = (event: MessageEvent<unknown>) => this.handleMessage(event.data);
    channel.onclose = () => this.stop('closed');
    channel.onerror = () => {
      this.emit({ type: 'error', code: 'connection-failed' });
      this.stop('failed');
    };
  }

  private handleMessage(data: unknown): void {
    const parsed = parseLanFrame(data);
    if (!parsed.ok) {
      const session = parseGameSessionFrame(data);
      if (
        this.state !== 'connected' || typeof data !== 'string' || !session.ok ||
        session.value.sessionId !== this.sessionId || this.sessionFrameListeners.size === 0
      ) {
        this.failProtocol();
        return;
      }
      for (const listener of [...this.sessionFrameListeners]) {
        try {
          listener(data);
        } catch {
          this.failProtocol();
          return;
        }
      }
      return;
    }
    const frame = parsed.value;
    if (frame.sessionId !== this.sessionId) {
      this.failProtocol();
      return;
    }
    if (frame.type === 'hello') {
      if (frame.role === this.role) {
        this.failProtocol();
        return;
      }
      this.peerHello = true;
      this.send({ version: LAN_PROTOCOL_VERSION, type: 'hello-ack', sessionId: this.sessionId });
      this.updateConnected();
      return;
    }
    if (frame.type === 'hello-ack') {
      this.helloAcknowledged = true;
      this.updateConnected();
      return;
    }
    if (frame.type === 'ping') {
      this.send({ version: LAN_PROTOCOL_VERSION, type: 'pong', sessionId: this.sessionId, id: frame.id });
      this.emit({ type: 'probe-received' });
      return;
    }
    const sentAt = this.pendingProbes.get(frame.id);
    if (sentAt !== undefined) {
      this.pendingProbes.delete(frame.id);
      this.emit({ type: 'probe-returned', roundTripMs: Math.max(0, Math.round(performance.now() - sentAt)) });
    }
  }

  /** Additional observers can watch link events without replacing the creator's callback. */
  subscribeEvents(listener: (event: LanLinkEvent) => void): () => void {
    this.subscribers.add(listener);
    return () => { this.subscribers.delete(listener); };
  }

  private emit(event: LanLinkEvent): void {
    this.notify(event);
    for (const listener of [...this.subscribers]) listener(event);
  }

  private updateConnected(): void {
    if (this.channel?.readyState === 'open' && this.peerHello && this.helloAcknowledged) this.setState('connected');
  }

  private send(frame: LanFrame): void {
    if (this.channel?.readyState === 'open') this.channel.send(encodeLanFrame(frame));
  }

  private failProtocol(): void {
    this.emit({ type: 'error', code: 'protocol-error' });
    this.stop('failed');
  }

  private stop(finalState: 'failed' | 'closed'): void {
    if (this.closed) return;
    this.closed = true;
    this.pendingProbes.clear();
    this.sessionFrameListeners.clear();
    if (this.channel) {
      this.channel.onopen = null;
      this.channel.onmessage = null;
      this.channel.onclose = null;
      this.channel.onerror = null;
      this.channel.close();
    }
    this.pc.removeEventListener('connectionstatechange', this.onConnectionStateChange);
    this.pc.removeEventListener('datachannel', this.onDataChannel);
    this.pc.close();
    this.setState(finalState);
  }

  private setState(next: LanLinkState): void {
    if (this.state === next) return;
    this.state = next;
    this.emit({ type: 'state', state: next });
  }
}

function validateIceServerConfig(servers?: readonly IceServerConfig[]): RTCIceServer[] {
  try {
    return normalizeIceServers(servers ?? []);
  } catch {
    throw new LanLinkError('invalid-ice-config');
  }
}

function assertBrowserSupport(): void {
  if (!globalThis.isSecureContext) throw new LanLinkError('insecure-origin');
  if (typeof RTCPeerConnection === 'undefined' || typeof crypto?.randomUUID !== 'function') {
    throw new LanLinkError('unsupported-browser');
  }
}

function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeout = 0;
    const finish = (error?: LanLinkError): void => {
      if (settled) return;
      settled = true;
      if (timeout) window.clearTimeout(timeout);
      pc.removeEventListener('icegatheringstatechange', onStateChange);
      if (error) reject(error);
      else resolve();
    };
    const onStateChange = (): void => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    timeout = window.setTimeout(() => finish(new LanLinkError('ice-timeout')), ICE_GATHER_TIMEOUT_MS);
    pc.addEventListener('icegatheringstatechange', onStateChange);
    if (pc.iceGatheringState === 'complete') finish();
  });
}

function normalizeSetupError(error: unknown, fallback: LanLinkErrorCode): LanLinkError {
  return error instanceof LanLinkError ? error : new LanLinkError(fallback);
}
