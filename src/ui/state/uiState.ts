/**
 * The presentation state of the running game: what the HUD and the panels need, and nothing else.
 *
 * Deliberately NOT a copy of the simulation. `ClientWorld` owns the authoritative mirror; this store
 * owns the handful of values that several UI modules must agree on (which realm is on screen, what is
 * selected, which map mode is drawn, whether the game is paused). Panels read the rest through
 * `GameApi` at the moment they need it.
 *
 * Keep it flat and serialisable: `debugSnapshot()` is what the leak/jank probe prints.
 */
import type { MapMode } from '../../render/scene/TerrainShader';
import type { Selection } from '../GameApi';
import type { Store } from './store';
import { createStore } from './store';

export interface UiState {
  /** Screen flow. `playing` is the only state where the HUD updates. */
  readonly phase: 'menu' | 'loading' | 'playing';
  /** Player realm id, for selectors that must not reach into the client world. */
  readonly realm: number;
  /** Selected armies / province / entity. Replaced wholesale, never mutated. */
  readonly selection: Selection;
  /** Terrain / political / … overlay currently drawn. */
  readonly mapMode: MapMode;
  /** Sim paused (either by the player or by an open menu). */
  readonly paused: boolean;
  /** Player speed 1..5, mirrors `ClientWorld.speed` for the speed buttons. */
  readonly speed: number;
  /** Current in-game day, for the date line and the autosave indicator. */
  readonly day: number;
  /** Which drawer is open, if any. */
  readonly drawer: 'ledger' | 'couriers' | 'log' | null;
  /** Modal currently mounted (only one at a time). */
  readonly modal: string | null;
  /** Monotonic counter, bumped when the world changes under the UI. */
  readonly revision: number;
}

export const UI_INITIAL: UiState = {
  phase: 'menu',
  realm: -1,
  selection: { kind: 'none', armies: [], province: -1, id: -1 },
  mapMode: 'terrain',
  paused: false,
  speed: 2,
  day: 0,
  drawer: null,
  modal: null,
  revision: 0,
};

export type UiStore = Store<UiState>;

export function createUiStore(): UiStore {
  return createStore<UiState>(UI_INITIAL);
}

/** Compact, stable string for probes and logs: no DOM, no cyclical refs. */
export function debugSnapshot(s: UiState): string {
  return [s.phase, s.realm, s.selection.kind, s.selection.armies.length, s.mapMode, s.paused ? 'paused' : 'running', s.speed, s.day, s.drawer ?? '-', s.modal ?? '-', s.revision].join('|');
}
