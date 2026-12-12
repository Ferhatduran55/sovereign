/**
 * Connection-quality vocabulary shared by the lobby projection, the host's pacing policy and the
 * session UI. This is telemetry only: it never enters the authoritative Worker state or the save.
 */
import type { PlainKey } from '../i18n';

export const SESSION_QUALITY_BANDS = ['excellent', 'fair', 'poor', 'critical'] as const;
export type SessionQualityBand = (typeof SESSION_QUALITY_BANDS)[number];

/** Round-trip thresholds in milliseconds. They describe a band, not a promise of smoothness. */
export const SESSION_QUALITY_THRESHOLDS_MS = {
  excellent: 120,
  fair: 250,
  poor: 500,
} as const;

/** Highest RTT accepted from a probe; anything larger is treated as a failed sample. */
export const MAX_PLAUSIBLE_RTT_MS = 60_000;

/** Any peer above this RTT caps the whole session at the lowest speed. */
export const SESSION_QUALITY_HARD_CAP_MS = 1_000;

/** How often the host re-measures a seat; only one probe is in flight at a time. */
export const SESSION_QUALITY_POLL_INTERVAL_MS = 5_000;

/** A sample older than this is stale. Staleness is not evidence of recovery. */
export const SESSION_QUALITY_STALE_AFTER_MS = 30_000;

export interface SessionQualitySample {
  peerId: string;
  rttMs: number;
  band: SessionQualityBand;
  /** Wall clock, for staleness checks only. Never used to pace the simulation. */
  sampledAtMs: number;
}

/** Presentation-only view of one seat; no timestamps or raw numbers leave the host. */
export interface PeerQualityView {
  band: SessionQualityBand | null;
  rttMs: number | null;
}

export interface SessionQualitySummary {
  maxRttMs: number | null;
  averageRttMs: number | null;
  /** Peers whose most recent sample is missing, stale, or critical. */
  degradedPeerIds: string[];
}

/**
 * Bands are the only detail shown to players. A bare millisecond figure invites comparisons the
 * measurement cannot support (one probe every few seconds, one path, no loss or jitter statistics).
 */
export const SESSION_QUALITY_LABEL_KEYS: Record<SessionQualityBand, PlainKey> = {
  excellent: 'lanGame.quality.excellent',
  fair: 'lanGame.quality.fair',
  poor: 'lanGame.quality.poor',
  critical: 'lanGame.quality.critical',
};

export const SESSION_QUALITY_UNKNOWN_LABEL_KEY: PlainKey = 'lanGame.quality.unknown';

export function qualityBandFor(rttMs: number): SessionQualityBand {
  if (!Number.isFinite(rttMs) || rttMs < 0) return 'critical';
  if (rttMs <= SESSION_QUALITY_THRESHOLDS_MS.excellent) return 'excellent';
  if (rttMs <= SESSION_QUALITY_THRESHOLDS_MS.fair) return 'fair';
  if (rttMs <= SESSION_QUALITY_THRESHOLDS_MS.poor) return 'poor';
  return 'critical';
}

export function isPlausibleRttMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_PLAUSIBLE_RTT_MS;
}

/** A peer is degraded when it has no sample, an implausible one, or a critical one. */
export function isDegradedQuality(sample: SessionQualitySample | null, nowMs: number, staleAfterMs: number): boolean {
  if (!sample) return true;
  if (!isPlausibleRttMs(sample.rttMs)) return true;
  if (nowMs - sample.sampledAtMs > staleAfterMs) return true;
  return sample.band === 'critical';
}
