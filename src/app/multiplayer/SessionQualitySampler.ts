import type { LanLinkEvent, LanLinkErrorCode } from '../../shared/types/multiplayer';
import {
  qualityBandFor,
  SESSION_QUALITY_POLL_INTERVAL_MS,
  type SessionQualitySample,
} from '../../shared/types/sessionControl';

/** The minimal probe-capable surface; the full LAN link also satisfies it. */
export interface ProbeCapableLink {
  sendProbe(): void;
  subscribeEvents(listener: (event: LanLinkEvent) => void): () => void;
}

function isLinkFailure(error: unknown, code: LanLinkErrorCode): boolean {
  return error instanceof Error && (error as { code?: unknown }).code === code;
}

/**
 * Measures one peer's round-trip time with the existing `ping`/`pong` probes.
 *
 * The probe itself stays inside `LanDataChannel`: it records the send timestamp,
 * emits `probe-returned`, and clears its timer on teardown. This wrapper adds
 * only the peer identity the lobby needs, because the link alone cannot say
 * which seat a latency belongs to.
 */
export class SessionQualitySampler {
  private readonly listener: (sample: SessionQualitySample) => void;
  private readonly unsubscribe: () => void;
  private readonly clock: () => number;
  private current: SessionQualitySample | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private probing = false;

  constructor(
    private readonly link: ProbeCapableLink,
    private readonly peerId: string,
    options: {
      onSample?: (sample: SessionQualitySample) => void;
      clock?: () => number;
    } = {},
  ) {
    this.listener = options.onSample ?? (() => undefined);
    this.clock = options.clock ?? (() => Date.now());
    this.unsubscribe = link.subscribeEvents((event: LanLinkEvent) => this.handleEvent(event));
  }

  get currentSample(): SessionQualitySample | null {
    return this.current;
  }

  /** Takes one sample immediately. Returns false when the channel is not ready. */
  sampleNow(): boolean {
    if (this.probing) return false;
    try {
      this.link.sendProbe();
    } catch (error) {
      if (isLinkFailure(error, 'not-connected')) return false;
      throw error;
    }
    this.probing = true;
    return true;
  }

  /** Starts periodic sampling. One outstanding probe at a time keeps samples attributable. */
  start(intervalMs = SESSION_QUALITY_POLL_INTERVAL_MS): void {
    if (this.timer !== null) return;
    if (intervalMs <= 0) return;
    this.timer = setInterval(() => { this.sampleNow(); }, intervalMs);
  }

  stop(): void {
    this.unsubscribe();
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.probing = false;
  }

  private handleEvent(event: LanLinkEvent): void {
    if (event.type !== 'probe-returned') return;
    this.probing = false;
    const rttMs = Math.max(0, Math.round(event.roundTripMs));
    this.current = {
      peerId: this.peerId,
      rttMs,
      band: qualityBandFor(rttMs),
      sampledAtMs: this.clock(),
    };
    this.listener(this.current);
  }
}
