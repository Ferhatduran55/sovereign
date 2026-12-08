/**
 * Browser-side resilience helpers: teardown that survives a dead GPU, and failure hooks that fire once.
 * Shared layer, so both the render layer (SceneManager) and the host (Game) can use it.
 */

/**
 * Run `f`, swallowing any error. Use for teardown steps: disposing a geometry or an audio node once
 * the WebGL context is gone throws, and one throw used to abort the remaining teardown — leaking the
 * scene graph, the worker and the DOM while the player stared at a frozen page.
 */
export function attempt(f: () => void): void {
  try {
    f();
  } catch {
    /* teardown must never throw; a lost context has nothing left to free */
  }
}

/**
 * Report the *first* failure and then stay quiet, but keep counting, so a caller can react to a
 * threshold (e.g. "stop the render loop after three bad frames") without spamming the console once
 * per frame — the old behaviour on a lost GPU context.
 */
export class FailureGuard {
  private count = 0;
  private reported = false;

  constructor(private readonly report: (e: unknown, count: number) => void) {}

  /** Feed a failure. `true` when the reporter was invoked (first failure only). */
  fail(e: unknown): boolean {
    this.count++;
    if (this.reported) return false;
    this.reported = true;
    this.report(e, this.count);
    return true;
  }

  /** Feed a healthy step. */
  ok(): void {
    this.count = 0;
  }

  get failures(): number {
    return this.count;
  }
}
