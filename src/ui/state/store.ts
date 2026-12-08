/**
 * A tiny observable store for the UI layer (Phase 2.5, ADR-0001).
 *
 * Why not React: the game loop pushes state 4x per second and the render loop runs at 60 Hz. A React
 * tree re-rendering the whole HUD on every push costs allocations and destroys DOM nodes under the
 * player's cursor. So the UI keeps plain DOM, and this store is the *only* channel through which
 * presentation state changes.
 *
 * Design rules:
 *  - `set` is a shallow merge and returns the same object when nothing actually changed, so
 *    subscribers that compare by reference do no work.
 *  - subscribers are called synchronously, once, with the new snapshot (no batching surprises).
 *  - `select` subscribes to a derived slice and only fires when that slice changes — this is what
 *    keeps the HUD from rebuilding when only, say, the speed changed.
 *  - no DOM access in here; a store that touches the document cannot be unit-tested.
 */

export type Listener<S> = (state: S, prev: S) => void;

export interface ReadonlyStore<S> {
  get(): S;
  subscribe(fn: Listener<S>): () => void;
}

export class Store<S extends object> implements ReadonlyStore<S> {
  private state: S;
  private readonly listeners = new Set<Listener<S>>();

  constructor(initial: S) {
    this.state = initial;
  }

  get(): S {
    return this.state;
  }

  /**
   * Shallow-merge `patch`. Returns true when something changed. Fields explicitly set to
   * `undefined` are ignored, so callers can pass optional values without clearing them.
   */
  set(patch: Partial<S>): boolean {
    let changed = false;
    for (const key of Object.keys(patch) as (keyof S)[]) {
      const next = patch[key];
      if (next === undefined) continue;
      if (this.state[key] !== next) {
        changed = true;
        break;
      }
    }
    if (!changed) return false;
    const prev = this.state;
    this.state = { ...this.state, ...patch };
    for (const fn of [...this.listeners]) fn(this.state, prev);
    return true;
  }

  subscribe(fn: Listener<S>): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /**
   * Subscribe to a derived slice. `pick` is called on every change with the full snapshot; the
   * callback fires only when the picked value differs from the previous one (===).
   *
   * Use it for the expensive parts of the UI: `store.select(s => s.realm, renderHeader)`.
   */
  select<T>(pick: (state: S) => T, fn: (value: T) => void): () => void {
    let last = pick(this.state);
    return this.subscribe((state) => {
      const next = pick(state);
      if (Object.is(next, last)) return;
      last = next;
      fn(next);
    });
  }

  /** Number of live subscribers. Exposed for leak tests (StrictMode double mount). */
  get listenerCount(): number {
    return this.listeners.size;
  }
}

/** Create a store. Sugar so callers do not have to write the generic. */
export function createStore<S extends object>(initial: S): Store<S> {
  return new Store(initial);
}
