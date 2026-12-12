import {
  SESSION_QUALITY_HARD_CAP_MS,
  SESSION_QUALITY_THRESHOLDS_MS,
  type SessionQualityBand,
  type SessionQualitySummary,
} from '../../shared/types/sessionControl';

export const SPEED_MIN = 1;
export const SPEED_MAX = 5;

/**
 * Highest speed the host may keep at a given worst-case quality tier.
 * A lower speed means fewer simulation ticks per animation frame, which lowers
 * delta production and therefore the ACK pressure a slow peer is under.
 */
const SPEED_CAP_BY_BAND: Record<SessionQualityBand, number> = {
  excellent: SPEED_MAX,
  fair: 4,
  poor: 2,
  critical: 1,
};

export interface AdaptivePacingOptions {
  /** Samples of sustained degradation required before dropping a speed step. */
  degradeSamples?: number;
  /** Samples of sustained improvement required before raising a speed step. */
  recoverSamples?: number;
  /** Minimum gap between two automatic changes. */
  changeCooldownMs?: number;
  /** A peer above this RTT caps the whole session at SPEED_MIN. */
  hardCapRttMs?: number;
}

export interface AdaptivePacingState {
  degradeStreak: number;
  recoverStreak: number;
  lastChangeAtMs: number | null;
}

export interface PacingDecision {
  speed: number;
  changed: boolean;
  reason: 'no-peers' | 'degraded' | 'recovering' | 'cooldown' | 'unchanged';
  band: SessionQualityBand;
}

/** How often the host re-evaluates pacing; not a simulation clock. */
export const ADAPTIVE_PACING_EVALUATION_INTERVAL_MS = 2_000;

export const ADAPTIVE_PACING_CHANGE_COOLDOWN_MS = 30_000;

export const DEFAULT_ADAPTIVE_PACING: Required<AdaptivePacingOptions> = {
  degradeSamples: 1,
  recoverSamples: 8,
  changeCooldownMs: ADAPTIVE_PACING_CHANGE_COOLDOWN_MS,
  hardCapRttMs: SESSION_QUALITY_HARD_CAP_MS,
};

/**
 * Turns a quality summary into a host-side speed choice.
 *
 * Deliberately conservative: it steps down promptly, steps up slowly, and never
 * jumps more than one level at a time. Speed is a global, host-only command, so
 * this decision must stay a single value shared by every guest; there is no
 * per-guest pacing path without breaking the "one simulation" model.
 */
export function nextAdaptiveSpeed(
  currentSpeed: number,
  summary: SessionQualitySummary,
  state: AdaptivePacingState,
  nowMs: number,
  options: AdaptivePacingOptions = DEFAULT_ADAPTIVE_PACING,
): PacingDecision {
  const degradedCount = summary.degradedPeerIds.length;
  if (summary.averageRttMs === null && degradedCount === 0) {
    return { speed: currentSpeed, changed: false, reason: 'no-peers', band: 'excellent' };
  }

  const average = summary.averageRttMs ?? SESSION_QUALITY_THRESHOLDS_MS.poor;
  let band: SessionQualityBand = 'excellent';
  if (average <= SESSION_QUALITY_THRESHOLDS_MS.excellent) band = 'excellent';
  else if (average <= SESSION_QUALITY_THRESHOLDS_MS.fair) band = 'fair';
  else if (average <= SESSION_QUALITY_THRESHOLDS_MS.poor) band = 'poor';
  else band = 'critical';

  if (summary.maxRttMs !== null && summary.maxRttMs > (options.hardCapRttMs ?? DEFAULT_ADAPTIVE_PACING.hardCapRttMs)) {
    band = 'critical';
  }
  if (degradedCount > 0 && band === 'excellent') band = 'fair';

  const cap = Math.max(SPEED_MIN, Math.min(SPEED_MAX, SPEED_CAP_BY_BAND[band]));
  const current = Math.max(SPEED_MIN, Math.min(SPEED_MAX, Math.round(currentSpeed)));
  const cooldownMs = options.changeCooldownMs ?? DEFAULT_ADAPTIVE_PACING.changeCooldownMs;
  const degradeSamples = options.degradeSamples ?? DEFAULT_ADAPTIVE_PACING.degradeSamples;
  const recoverSamples = options.recoverSamples ?? DEFAULT_ADAPTIVE_PACING.recoverSamples;

  if (cap < current) {
    state.degradeStreak += 1;
    state.recoverStreak = 0;
    if (state.degradeStreak < degradeSamples) {
      return { speed: current, changed: false, reason: 'unchanged', band };
    }
    state.degradeStreak = 0;
    state.lastChangeAtMs = nowMs;
    return { speed: cap, changed: true, reason: 'degraded', band };
  }

  if (cap === current) {
    state.degradeStreak = 0;
    state.recoverStreak = 0;
    return { speed: current, changed: false, reason: 'unchanged', band };
  }

  state.degradeStreak = 0;
  state.recoverStreak += 1;
  const lastChange = state.lastChangeAtMs;
  if (state.recoverStreak < recoverSamples) {
    return { speed: current, changed: false, reason: 'recovering', band };
  }
  if (lastChange !== null && nowMs - lastChange < cooldownMs) {
    return { speed: current, changed: false, reason: 'cooldown', band };
  }
  state.recoverStreak = 0;
  state.lastChangeAtMs = nowMs;
  return { speed: Math.min(cap, current + 1), changed: true, reason: 'recovering', band };
}
