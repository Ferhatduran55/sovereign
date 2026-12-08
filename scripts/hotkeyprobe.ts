/**
 * Hotkey resolver probe: the keyboard contract is now a pure function, so it can be asserted.
 * Guards against regressions in pause/menu interaction (Escape priority) and modifier handling.
 */
import { resolveHotkey } from '../src/app/hotkeys';
import type { HotkeyContext } from '../src/app/hotkeys';

const base: HotkeyContext = {
  sel: { kind: 'armies', armies: [7] },
  paused: false,
  playerRealm: 0,
  armies: [
    { id: 7, owner: 0, x: 10, z: 20 },
    { id: 9, owner: 0, x: 30, z: 40 },
    { id: 11, owner: 3, x: 50, z: 60 },
  ],
  corps: [{ owner: 0, key: 2, armyIds: [7, 9] }],
  mapMode: 'terrain',
  capital: { x: 5, z: 5 },
  settingsOpen: false,
  disambigOpen: false,
};

let failures = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};
const run = (code: string, ctx: Partial<HotkeyContext> = {}, mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}) =>
  resolveHotkey({ code, ...mods }, { ...base, ...ctx });

check('Space toggles pause', run('Space')?.action.kind === 'pauseToggle');
check('Digit3 sets speed 3', JSON.stringify(run('Digit3')?.action) === JSON.stringify({ kind: 'speed', speed: 3 }));
check('Digit7 is ignored (only 1-5 are speeds)', run('Digit7') === null);
check('Ctrl+Digit2 assigns corps', JSON.stringify(run('Digit2', {}, { ctrlKey: true })?.action) === JSON.stringify({ kind: 'corps', key: 2 }));
check('Shift+Digit2 selects the corps', JSON.stringify(run('Digit2', {}, { shiftKey: true })?.action) === JSON.stringify({ kind: 'selectCorps', armyIds: [7, 9] }));
check('Shift+Digit5 with no such corps does nothing', run('Digit5', {}, { shiftKey: true }) === null);
check('Tab cycles to the next own army', (run('Tab')?.action as { armyId?: number })?.armyId === 9);
check('Tab never selects an enemy army', (run('Tab')?.action as { armyId?: number })?.armyId !== 11);
check('KeyM cycles the map mode', run('KeyM')?.action.kind === 'mapMode');
check('KeyH focuses the capital', JSON.stringify(run('KeyH')?.action) === JSON.stringify({ kind: 'focusCapital', x: 5, z: 5 }));
check('KeyG opens the ledger', JSON.stringify(run('KeyG')?.action) === JSON.stringify({ kind: 'drawer', drawer: 'ledger' }));

// Escape priority: disambiguation > settings > modal > pause menu
check('Escape closes dialog first', run('Escape', { disambigOpen: true })?.action.kind === 'closeDisambig');
check('Escape closes settings second', run('Escape', { settingsOpen: true, modalOpen: true })?.action.kind === 'closeSettings');
check('Escape closes a modal third', run('Escape', { modalOpen: true })?.action.kind === 'closeModals');
check('Escape opens the pause menu last', JSON.stringify(run('Escape')?.action) === JSON.stringify({ kind: 'togglePauseMenu', open: true }));
check('Escape closes an open pause menu', JSON.stringify(run('Escape', { pauseOpen: true })?.action) === JSON.stringify({ kind: 'togglePauseMenu', open: false }));
check('pause menu swallows other keys', run('Space', { pauseOpen: true }) === null);
check('Ctrl+A selects every own army', JSON.stringify(run('KeyA', {}, { ctrlKey: true })?.action) === JSON.stringify({ kind: 'selectAllArmies', ids: [7, 9] }));
check('unmapped keys are ignored', run('KeyZ') === null);

console.log(failures === 0 ? 'PASS: hotkey resolver verified' : `FAIL: ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
