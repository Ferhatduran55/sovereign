import {
  isDegradedQuality,
  isPlausibleRttMs,
  qualityBandFor,
  SESSION_QUALITY_STALE_AFTER_MS,
  type SessionQualityBand,
  type SessionQualitySample,
  type SessionQualitySummary,
} from '../../shared/types/sessionControl';

export interface PeerQualityState {
  peerId: string;
  /** Most recent plausible sample, or null before the first one arrives. */
  rttMs: number | null;
  band: SessionQualityBand | null;
  sampledAtMs: number | null;
}

export interface SessionQualityTrackerOptions {
  /** A sample older than this is stale; staleness is not evidence of recovery. */
  staleAfterMs?: number;
}

/**
 * Host-side rollup of per-seat samples.
 *
 * Samples are recorded from the host's own probe responses, so the tracker
 * never trusts a number supplied by a guest. Removing a seat clears its entry:
 * a departed peer must not keep dragging the aggregate down.
 */
export class SessionQualityTracker {
  private readonly peers = new Map<string, PeerQualityState>();
  private readonly staleAfterMs: number;

  constructor(options: SessionQualityTrackerOptions = {}) {
    this.staleAfterMs = options.staleAfterMs ?? SESSION_QUALITY_STALE_AFTER_MS;
  }

  record(sample: SessionQualitySample): PeerQualityState {
    if (!isPlausibleRttMs(sample.rttMs)) return this.peers.get(sample.peerId) ?? this.empty(sample.peerId);
    const state: PeerQualityState = {
      peerId: sample.peerId,
      rttMs: sample.rttMs,
      band: qualityBandFor(sample.rttMs),
      sampledAtMs: sample.sampledAtMs,
    };
    this.peers.set(sample.peerId, state);
    return state;
  }

  get(peerId: string): PeerQualityState | null {
    return this.peers.get(peerId) ?? null;
  }

  remove(peerId: string): void {
    this.peers.delete(peerId);
  }

  peerIds(): string[] {
    return [...this.peers.keys()];
  }

  /** Averages only peers that currently have a plausible, fresh sample. */
  summary(nowMs: number): SessionQualitySummary {
    const usable: number[] = [];
    const degradedPeerIds: string[] = [];
    for (const state of this.peers.values()) {
      const sample: SessionQualitySample | null = state.rttMs === null || state.sampledAtMs === null
        ? null
        : {
            peerId: state.peerId,
            rttMs: state.rttMs,
            band: state.band ?? qualityBandFor(state.rttMs),
            sampledAtMs: state.sampledAtMs,
          };
      if (sample && isPlausibleRttMs(sample.rttMs) && nowMs - sample.sampledAtMs <= this.staleAfterMs) {
        usable.push(sample.rttMs);
      }
      if (isDegradedQuality(sample, nowMs, this.staleAfterMs)) degradedPeerIds.push(state.peerId);
    }
    const sum = usable.reduce((total, value) => total + value, 0);
    return {
      maxRttMs: usable.length > 0 ? Math.max(...usable) : null,
      averageRttMs: usable.length > 0 ? sum / usable.length : null,
      degradedPeerIds,
    };
  }

  private empty(peerId: string): PeerQualityState {
    return { peerId, rttMs: null, band: null, sampledAtMs: null };
  }
}
