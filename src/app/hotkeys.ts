/**
 * Keyboard → intent resolver (app layer, DOM-light: it only reads KeyboardEvent fields).
 *
 * The key handling used to be a 60-line `switch` buried inside `Game.onKey`, mixing three concerns:
 * deciding *what* the user wants, mutating UI (closing panels) and sending worker commands.
 * Resolution is now a pure function, so it can be unit-tested and the game only executes the intent.
 */
import { MAP_MODES } from '../render/scene/TerrainShader';
import type { MapMode } from '../render/scene/TerrainShader';

export type DrawerName = 'log' | 'ledger' | 'couriers' | 'diplomacy' | 'court' | 'edicts';

export interface HotkeyContext {
  /** current selection kind and army ids */
  sel: { kind: 'armies' | 'province' | 'entity' | null; armies: number[] };
  paused: boolean;
  playerRealm: number;
  armies: { id: number; owner: number; x: number; z: number }[];
  corps: { owner: number; key: number; armyIds: number[] }[];
  mapMode: MapMode;
  capital?: { x: number; z: number };
  settingsOpen: boolean;
  disambigOpen: boolean;
  modalOpen?: boolean;
  pauseOpen?: boolean;
}

export type HotkeyAction =
  | { kind: 'closeDisambig' }
  | { kind: 'closeSettings' }
  | { kind: 'togglePauseMenu'; open: boolean }
  | { kind: 'closeModals' }
  | { kind: 'pauseToggle' }
  | { kind: 'speed'; speed: number }
  | { kind: 'corps'; key: number }
  | { kind: 'selectCorps'; armyIds: number[] }
  | { kind: 'cycleArmy'; armyId: number; x: number; z: number }
  | { kind: 'focusCapital'; x: number; z: number }
  | { kind: 'mapMode'; mode: MapMode }
  | { kind: 'drawer'; drawer: DrawerName }
  | { kind: 'selectAllArmies'; ids: number[] };

export interface HotkeyResult {
  action: HotkeyAction;
  preventDefault: boolean;
}

/** Only the fields of KeyboardEvent we care about, so tests can pass a plain object. */
export interface KeyLike {
  code: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

/**
 * Map a key press to a single intent. Returns `null` when the key is not ours (or is swallowed by
 * an open pause menu). Resolution is intentionally side-effect free.
 */
export function resolveHotkey(e: KeyLike, ctx: HotkeyContext): HotkeyResult | null {
  const code = e.code;
  if (code === 'Escape') {
    if (ctx.disambigOpen) return { action: { kind: 'closeDisambig' }, preventDefault: false };
    if (ctx.settingsOpen) return { action: { kind: 'closeSettings' }, preventDefault: false };
    if (ctx.modalOpen) return { action: { kind: 'closeModals' }, preventDefault: false };
    return { action: { kind: 'togglePauseMenu', open: !ctx.pauseOpen }, preventDefault: false };
  }
  if (ctx.pauseOpen) return null;
  if (code === 'Space') return { action: { kind: 'pauseToggle' }, preventDefault: true };
  const digit = /^Digit([1-9])$/.exec(code);
  if (digit) {
    const n = Number(digit[1]);
    if (e.ctrlKey || e.metaKey) return ctx.sel.kind === 'armies' ? { action: { kind: 'corps', key: n }, preventDefault: true } : null;
    if (e.shiftKey) {
      const c = ctx.corps.find((x) => x.owner === ctx.playerRealm && x.key === n);
      return c ? { action: { kind: 'selectCorps', armyIds: c.armyIds }, preventDefault: false } : null;
    }
    return n <= 5 ? { action: { kind: 'speed', speed: n }, preventDefault: false } : null;
  }
  if (code === 'KeyM') {
    const next = MAP_MODES[(MAP_MODES.indexOf(ctx.mapMode) + 1) % MAP_MODES.length]!;
    return { action: { kind: 'mapMode', mode: next }, preventDefault: false };
  }
  if (code === 'Tab') {
    const mine = ctx.armies.filter((a) => a.owner === ctx.playerRealm);
    if (!mine.length) return null;
    const cur = mine.findIndex((a) => a.id === ctx.sel.armies[0]);
    const a = mine[(cur + 1) % mine.length]!;
    return { action: { kind: 'cycleArmy', armyId: a.id, x: a.x, z: a.z }, preventDefault: true };
  }
  if (code === 'KeyH' && ctx.capital) return { action: { kind: 'focusCapital', x: ctx.capital.x, z: ctx.capital.z }, preventDefault: false };
  if (code === 'KeyG') return { action: { kind: 'drawer', drawer: 'ledger' }, preventDefault: false };
  if (code === 'KeyJ') return { action: { kind: 'drawer', drawer: 'couriers' }, preventDefault: false };
  if (code === 'KeyA' && (e.ctrlKey || e.metaKey)) {
    const ids = ctx.armies.filter((a) => a.owner === ctx.playerRealm).map((a) => a.id);
    return ids.length ? { action: { kind: 'selectAllArmies', ids }, preventDefault: true } : null;
  }
  return null;
}
