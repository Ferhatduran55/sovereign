/** Contract between the game shell (main.ts) and the UI modules. */
import type { SettingsConfig } from '../shared/types/config';
import type { Command } from '../shared/types/protocol';
import type { RouteMode } from '../shared/types/entities';
import type { Severity } from '../shared/types/events';
import type { CouncilContext } from '../shared/types/diplomacy';
import type { GeoCore } from '../engine/map/WorldGenerator';
import type { ClientWorld } from '../engine/bridge/ClientWorld';
import type { SceneManager } from '../render/scene/SceneManager';
import type { SfxName } from '../render/audio/SoundEngine';
import type { Store } from './state/store';
import type { UiState } from './state/uiState';

export type SelKind = 'none' | 'province' | 'armies' | 'siege' | 'battle' | 'courier';
export interface Selection {
  kind: SelKind;
  armies: number[];
  province: number;
  id: number;
}
export type ModalName = 'formation' | 'council' | 'diplomacy' | 'sandbox' | 'ledger' | 'couriers' | 'court' | 'edicts';

export interface GameApi {
  cw: ClientWorld;
  scene: SceneManager;
  geo(): GeoCore;
  settings(): SettingsConfig;
  send(cmd: Command): void;
  guestView(): boolean;
  sel: Selection;
  routeMode: RouteMode;
  setRouteMode(m: RouteMode): void;
  selectArmies(ids: number[], additive?: boolean): void;
  selectProvince(id: number): void;
  selectEntity(kind: 'siege' | 'battle' | 'courier', id: number): void;
  clearSelection(): void;
  toast(text: string, sev?: Severity): void;
  sfx(n: SfxName): void;
  openModal(m: ModalName, arg?: number): void;
  closeModal(): void;
  focusOn(x: number, z: number, dist?: number): void;
  subscribe(fn: () => void): () => void;
  /**
   * Presentation state (Phase 2.5). Panels that used to re-render on every `subscribe` tick now
   * watch only the slice they draw, via `api.ui.select(...)`.
   */
  ui: Store<UiState>;
  openCouncil(context: CouncilContext, armyId: number, targetId: number): void;
  setPaused(p: boolean): void;
  openPause(): void;
}
