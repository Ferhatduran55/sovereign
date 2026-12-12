import { nextAdaptiveSpeed, type AdaptivePacingOptions, type AdaptivePacingState, type PacingDecision } from './adaptivePacing';
import type { SessionQualitySummary } from '../../shared/types/sessionControl';

/**
 * Host-side bridge between measured quality and the existing host-only
 * `setSpeed` command. It never mutates guest state directly: a speed change
 * travels through the Worker like every other command, so every peer sees the
 * same tick cadence.
 */
export class AdaptivePacingController {
  private state: AdaptivePacingState = { degradeStreak: 0, recoverStreak: 0, lastChangeAtMs: null };
  private enabled = false;

  constructor(private readonly options: AdaptivePacingOptions = {}) {}

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.reset();
  }

  reset(): void {
    this.state = { degradeStreak: 0, recoverStreak: 0, lastChangeAtMs: null };
  }

  /** Returns null while pacing is off; otherwise the next speed decision. */
  evaluate(currentSpeed: number, summary: SessionQualitySummary, nowMs: number): PacingDecision | null {
    if (!this.enabled) return null;
    return nextAdaptiveSpeed(currentSpeed, summary, this.state, nowMs, this.options);
  }
}
