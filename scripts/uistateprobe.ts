/**
 * UI store (ui/state/*). 18 checks — the contract the HUD will migrate onto.
 *
 * The failures this guards against are the ones that made the old HUD redraw 4x/second:
 * a store that notifies without a real change, a selector that fires on every tick, and listeners
 * that survive their owner (the StrictMode/remount leak).
 *
 * Run: npx tsx scripts/uistateprobe.ts
 */
import { Store, createStore } from '../src/ui/state/store';
import { UI_INITIAL, createUiStore, debugSnapshot } from '../src/ui/state/uiState';

let fail = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) fail++;
};

console.log('\nui state store');

const s = createStore({ a: 1, b: 'x', c: true });

// --- change detection -----------------------------------------------------------------------
check('set() reports a change', s.set({ a: 2 }) === true);
check('set() to the same value reports no change', s.set({ a: 2 }) === false);
check('identical value keeps the same snapshot object', (() => {
  const before = s.get();
  s.set({ a: 2 });
  return s.get() === before;
})());
check('undefined fields are ignored (no accidental clear)', (() => {
  s.set({ b: undefined });
  return s.get().b === 'x';
})());
check('partial merge keeps the other fields', s.get().c === true);

// --- notification ---------------------------------------------------------------------------
{
  const t = createStore({ n: 0, tag: 'a' });
  let calls = 0;
  let sawPrev = -1;
  t.subscribe((state, prev) => {
    calls++;
    sawPrev = prev.n;
    void state;
  });
  t.set({ n: 1 });
  check('one change → one notification', calls === 1);
  check('listener receives the previous snapshot', sawPrev === 0);
  t.set({ n: 1 });
  check('no-op change → no notification', calls === 1);
  t.set({ tag: 'b' });
  check('any field change notifies', calls === 2);
}

// --- unsubscribe / leaks --------------------------------------------------------------------
{
  const t = createStore({ v: 0 });
  const off = t.subscribe(() => undefined);
  check('listener is counted', t.listenerCount === 1);
  off();
  check('unsubscribe removes the listener', t.listenerCount === 0);
  off();
  check('double unsubscribe is harmless', t.listenerCount === 0);
  const off2 = t.subscribe(() => undefined);
  const off3 = t.subscribe(() => undefined);
  off2();
  off3();
  check('mount/unmount cycle leaks nothing (StrictMode)', t.listenerCount === 0);
}

// --- selectors: the point of the whole exercise ---------------------------------------------
{
  const t = createStore({ gold: 100, day: 1, selection: ['a'] as string[] });
  let goldCalls = 0;
  let dayCalls = 0;
  t.select((x) => x.gold, () => goldCalls++);
  t.select((x) => x.day, () => dayCalls++);
  t.set({ gold: 100 });
  check('selector does not fire on an unrelated no-op', goldCalls === 0);
  for (let i = 0; i < 40; i++) t.set({ day: i + 2 });
  check('selector fires only for its own slice (40 day ticks → 0 gold calls)', goldCalls === 0);
  check('selector fires per change of its slice', dayCalls === 40);
  const selBefore = t.get().selection;
  t.set({ selection: ['b'] });
  check('replaced arrays count as a change (identity)', t.get().selection !== selBefore);
  goldCalls = 0;
  t.select((x) => x.selection, () => goldCalls++);
  t.set({ selection: t.get().selection });
  check('same array identity → no selector call', goldCalls === 0);
  t.set({ selection: ['c'] });
  check('new array identity → selector fires once', goldCalls === 1);
}

// --- the real store -------------------------------------------------------------------------
{
  const ui = createUiStore();
  check('initial phase is menu', ui.get().phase === 'menu');
  check('initial snapshot is stable', debugSnapshot(ui.get()) === debugSnapshot(UI_INITIAL));
  const seen: string[] = [];
  ui.select((x) => x.phase, (p) => seen.push(p));
  ui.set({ phase: 'loading' });
  ui.set({ phase: 'playing' });
  check('phase transitions are delivered in order', seen.join(',') === 'loading,playing');
  ui.set({ selection: { kind: 'armies', armies: [1, 2], province: -1, id: -1 } });
  check('selection round-trips through the snapshot', ui.get().selection.armies.join(',') === '1,2');
}

// --- guard: the store must not be a hidden DOM dependency -----------------------------------
check('store module has no DOM reference', !/document\.|window\./.test(String(Store)));

console.log(fail === 0 ? 'PASS: ui state store' : `FAIL: ${fail} check(s) failed`);
process.exit(fail === 0 ? 0 : 1);
