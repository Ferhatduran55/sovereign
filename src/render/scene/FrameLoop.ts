/**
 * A self-contained requestAnimationFrame loop that cannot take the page down.
 *
 * Why this exists: the render loop used to be three lines inline in `SceneManager`. When the GPU
 * disappeared mid-session (driver reset, lost context) every frame threw out of the rAF callback,
 * the loop kept rescheduling itself, and the browser printed the same error thousands of times while
 * the player saw a frozen map. Here the loop:
 *   · contains exceptions from `step`,
 *   · reports the first one and stops after N consecutive failures,
 *   · is stoppable and restartable, and
 *   · takes its scheduler by injection, so it can be tested without a browser.
 * Keep it free of Three.js and of game state: it only knows how to call `step` on time.
 */
import { FailureGuard } from '../../shared/util/resilience';

export interface FrameLoopOptions {
  /** One frame; `nowMs` is the timestamp the scheduler provided. */
  step(nowMs: number): void;
  /** Called on the first failure and again when the loop gives up. */
  onError(err: unknown): void;
  /** Consecutive failures tolerated before the loop stops itself (default 3). */
  maxConsecutiveFailures?: number;
  /** Defaults to `requestAnimationFrame`; injectable for tests. */
  schedule?: (cb: (t: number) => void) => number;
  cancel?: (handle: number) => void;
}

export class FrameLoop {
  private handle = 0;
  private running = false;
  private readonly failures: FailureGuard;
  private readonly maxFails: number;
  private readonly schedule: (cb: (t: number) => void) => number;
  private readonly cancel: (handle: number) => void;

  constructor(private readonly opts: FrameLoopOptions) {
    this.maxFails = opts.maxConsecutiveFailures ?? 3;
    this.schedule = opts.schedule ?? ((cb) => requestAnimationFrame(cb));
    this.cancel = opts.cancel ?? ((h) => cancelAnimationFrame(h));
    this.failures = new FailureGuard((e) => opts.onError(e));
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.handle = this.schedule((t) => this.frame(t));
  }

  stop(): void {
    this.running = false;
    if (this.handle) this.cancel(this.handle);
    this.handle = 0;
  }

  private frame(nowMs: number): void {
    if (!this.running) return;
    this.handle = this.schedule((t) => this.frame(t));
    try {
      this.opts.step(nowMs);
      this.failures.ok();
    } catch (e) {
      this.failures.fail(e);
      if (this.failures.failures >= this.maxFails) {
        this.stop();
        this.opts.onError(new Error(`render loop stopped after ${this.maxFails} consecutive failed frames`));
      }
    }
  }
}
