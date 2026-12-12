/** Versioned LAN signaling and connection-test frames shared by browser clients. */
import type { GameSessionPort } from './session';
export const LAN_PROTOCOL_VERSION = 1 as const;
export const MAX_LAN_SIGNAL_CHARS = 65_536;
export const MAX_LAN_FRAME_CHARS = 2_048;

export type LanSignalKind = 'offer' | 'answer';
export type LanRole = 'host' | 'guest';

/** Serializable ICE configuration sent by trusted signaling; TURN credentials must be short-lived. */
export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}
export type LanLinkState = 'negotiating' | 'waiting' | 'connected' | 'failed' | 'closed';
export type LanLinkErrorCode =
  | 'insecure-origin'
  | 'unsupported-browser'
  | 'invalid-ice-config'
  | 'invalid-offer'
  | 'invalid-answer'
  | 'wrong-session'
  | 'ice-timeout'
  | 'connection-failed'
  | 'protocol-error'
  | 'not-connected';

export type LanLinkEvent =
  | { type: 'state'; state: LanLinkState }
  | { type: 'probe-sent' }
  | { type: 'probe-received' }
  | { type: 'probe-returned'; roundTripMs: number }
  | { type: 'error'; code: LanLinkErrorCode };

export interface LanTestLink {
  readonly currentState: LanLinkState;
  acceptAnswer(answerText: string): Promise<void>;
  sendProbe(): void;
  close(): void;
  /** Optional observer channel for probe events; `LanDataChannel` implements it. */
  subscribeEvents?(listener: (event: LanLinkEvent) => void): () => void;
}

export interface LanConnectionFactory {
  createHost(onEvent: (event: LanLinkEvent) => void, iceServers?: readonly IceServerConfig[]): Promise<{ link: LanTestLink; signal: string }>;
  createGuest(offerText: string, onEvent: (event: LanLinkEvent) => void, iceServers?: readonly IceServerConfig[]): Promise<{ link: LanTestLink; signal: string }>;
}

/** App-side runtime contract; the test factory intentionally remains transport-only. */
export interface LanGameSessionLink extends LanTestLink, GameSessionPort {
  readonly currentSessionId: string;
}

export interface LanGameConnectionFactory {
  createHost(onEvent: (event: LanLinkEvent) => void, sessionId?: string, iceServers?: readonly IceServerConfig[]): Promise<{ link: LanGameSessionLink; signal: string }>;
  createGuest(offerText: string, onEvent: (event: LanLinkEvent) => void, iceServers?: readonly IceServerConfig[]): Promise<{ link: LanGameSessionLink; signal: string }>;
}

export interface LanSignal {
  version: typeof LAN_PROTOCOL_VERSION;
  kind: LanSignalKind;
  sessionId: string;
  sdp: string;
}

interface LanFrameBase {
  version: typeof LAN_PROTOCOL_VERSION;
  sessionId: string;
}

export type LanFrame =
  | (LanFrameBase & { type: 'hello'; role: LanRole })
  | (LanFrameBase & { type: 'hello-ack' })
  | (LanFrameBase & { type: 'ping'; id: string })
  | (LanFrameBase & { type: 'pong'; id: string });

export type LanParseError =
  | 'too-large'
  | 'invalid-json'
  | 'invalid-shape'
  | 'unsupported-version'
  | 'wrong-kind'
  | 'invalid-session'
  | 'invalid-sdp';

export type LanParseResult<T> = { ok: true; value: T } | { ok: false; error: LanParseError };

const SESSION_ID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MESSAGE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function validSessionId(value: unknown): value is string {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value);
}

export function encodeLanSignal(signal: LanSignal): string {
  return JSON.stringify(signal);
}

/** Validates clipboard input before it reaches WebRTC's SDP parser. */
export function parseLanSignal(text: string, expectedKind?: LanSignalKind): LanParseResult<LanSignal> {
  if (text.length > MAX_LAN_SIGNAL_CHARS) return { ok: false, error: 'too-large' };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: 'invalid-json' };
  }
  if (!isRecord(value)) return { ok: false, error: 'invalid-shape' };
  if (value.version !== LAN_PROTOCOL_VERSION) return { ok: false, error: 'unsupported-version' };
  if (!hasExactlyKeys(value, ['version', 'kind', 'sessionId', 'sdp'])) return { ok: false, error: 'invalid-shape' };
  if (value.kind !== 'offer' && value.kind !== 'answer') return { ok: false, error: 'invalid-shape' };
  if (expectedKind && value.kind !== expectedKind) return { ok: false, error: 'wrong-kind' };
  if (!validSessionId(value.sessionId)) return { ok: false, error: 'invalid-session' };
  if (typeof value.sdp !== 'string' || value.sdp.length === 0 || value.sdp.length > MAX_LAN_SIGNAL_CHARS - 128 || !value.sdp.startsWith('v=0')) {
    return { ok: false, error: 'invalid-sdp' };
  }
  return { ok: true, value: value as unknown as LanSignal };
}

export function encodeLanFrame(frame: LanFrame): string {
  return JSON.stringify(frame);
}

/** Parses bounded text messages received from a peer DataChannel. */
export function parseLanFrame(text: unknown): LanParseResult<LanFrame> {
  if (typeof text !== 'string') return { ok: false, error: 'invalid-shape' };
  if (text.length > MAX_LAN_FRAME_CHARS) return { ok: false, error: 'too-large' };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: 'invalid-json' };
  }
  if (!isRecord(value)) return { ok: false, error: 'invalid-shape' };
  if (value.version !== LAN_PROTOCOL_VERSION) return { ok: false, error: 'unsupported-version' };
  if (!validSessionId(value.sessionId)) return { ok: false, error: 'invalid-session' };
  const base = { version: LAN_PROTOCOL_VERSION, sessionId: value.sessionId } as const;
  if (value.type === 'hello' && hasExactlyKeys(value, ['version', 'type', 'sessionId', 'role'])) {
    if (value.role !== 'host' && value.role !== 'guest') return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: 'hello', role: value.role } };
  }
  if (value.type === 'hello-ack' && hasExactlyKeys(value, ['version', 'type', 'sessionId'])) {
    return { ok: true, value: { ...base, type: 'hello-ack' } };
  }
  if ((value.type === 'ping' || value.type === 'pong') && hasExactlyKeys(value, ['version', 'type', 'sessionId', 'id'])) {
    if (typeof value.id !== 'string' || !MESSAGE_ID_PATTERN.test(value.id)) return { ok: false, error: 'invalid-shape' };
    return { ok: true, value: { ...base, type: value.type, id: value.id } };
  }
  return { ok: false, error: 'invalid-shape' };
}
