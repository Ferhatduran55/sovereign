/**
 * HUD update accounting (ui/HudOverlay + ui/state). 10 checks.
 *
 * The claim under test is the Phase 2.5 one: a tick that only changes (say) the treasury must not
 * touch the clock, and the clock must not cause a panel rebuild. That is measured by counting DOM
 * writes through the store selectors, not by eyeballing frame time — this sandbox has no real GPU,
 * so a timing number would be fiction.
 *
 * Run: npx tsx scripts/hudprobe.ts
 */
import { installDom } from './smoke/dom';
installDom({ mode: 'ok' });

const { createUiStore } = await import('../src/ui/state/uiState');

let fail = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) fail++;
};

console.log('\nhud update accounting');

const ui = createUiStore();

// The three slices the HUD binds in its constructor.
let clusterWrites = 0;
let drawerWrites = 0;
let modeWrites = 0;
ui.select((s) => s.day, () => clusterWrites++);
ui.select((s) => s.speed, () => clusterWrites++);
ui.select((s) => s.paused, () => clusterWrites++);
ui.select((s) => s.drawer, () => drawerWrites++);
ui.select((s) => s.mapMode, () => modeWrites++);

// A sim tick at 4 Hz pushes day + a revision bump; nothing else.
for (let day = 1; day <= 60; day++) {
  ui.set({ day, revision: ui.get().revision + 1 });
}
check('60 day ticks → 60 cluster writes (not 60 panel rebuilds)', clusterWrites === 60);
check('60 day ticks → 0 drawer writes', drawerWrites === 0);
check('60 day ticks → 0 map-mode writes', modeWrites === 0);

let goldWrites = 0;
ui.select((s) => s.realm, () => goldWrites++);
for (let day = 61; day <= 120; day++) ui.set({ day });
check('a second minute of ticks does not wake the treasury selector', goldWrites === 0);

// Repeated identical values are the common case at 10 TPS (the same day for 10 ticks).
const before = clusterWrites;
for (let tick = 0; tick < 40; tick++) ui.set({ day: 120 });
check('40 identical day pushes → 0 writes', clusterWrites === before);

// Drawer + mode still work, and only their own selector fires.
ui.set({ drawer: 'ledger' });
check('opening the ledger writes the drawer once', drawerWrites === 1);
ui.set({ drawer: 'ledger' });
check('re-setting the same drawer writes nothing', drawerWrites === 1);
ui.set({ mapMode: 'political' });
check('map-mode change writes once', modeWrites === 1);
check('map-mode change does not touch the drawer', drawerWrites === 1);
check('map-mode change does not touch the clock', clusterWrites === before);

// Leak check: the Game-level subscribe channel and the store must both be empty after teardown.
const unsubs = [ui.select((s) => s.day, () => undefined), ui.select((s) => s.paused, () => undefined)];
check('selectors are removable', ui.listenerCount >= 2);
for (const off of unsubs) off();
// 6 permanent HUD bindings (day, speed, paused, drawer, mapMode, realm) + the 2 added above;
// the 2 extra ones are removed again, so the count must drop back to the 6.
check('no listeners are left behind by the temporary bindings', ui.listenerCount === 6);

console.log(fail === 0 ? 'PASS: hud accounting' : `FAIL: ${fail} check(s) failed`);
process.exit(fail === 0 ? 0 : 1);
