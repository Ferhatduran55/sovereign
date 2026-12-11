/**
 * Selection rules (app/input/selection.ts). 21 checks.
 *
 * These are the rules that used to live inside Game's click handlers. Two of them were wrong, and
 * both bugs were invisible without a renderer: clicking an enemy army silently cleared your
 * selection, and shift-clicking a stale (destroyed) army wiped the whole selection.
 *
 * Run: npx tsx scripts/selectionprobe.ts
 */
import { courierFocusPoint, NO_SELECTION, ownArmyIds, pruneSelection, resolveArmySelection, resolveEntitySelection, resolveProvinceSelection } from '../src/app/input/selection';
import type { SelectionWorld } from '../src/app/input/selection';

const ME = 0;
const world = (armies: { id: number; owner: number }[], extra: { battles?: number[]; sieges?: number[]; couriers?: number[] } = {}): SelectionWorld => ({
  playerRealm: ME,
  armies: new Map(armies.map((a) => [a.id, { owner: a.owner }])),
  battles: new Map((extra.battles ?? []).map((i) => [i, {}])),
  sieges: new Map((extra.sieges ?? []).map((i) => [i, {}])),
  couriers: new Map((extra.couriers ?? []).map((i) => [i, {}])),
});

let fail = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) fail++;
};
const eq = <T,>(a: T, b: T): boolean => JSON.stringify(a) === JSON.stringify(b);

console.log('\nselection rules');

const w = world([{ id: 1, owner: ME }, { id: 2, owner: ME }, { id: 3, owner: 5 }, { id: 4, owner: 5 }]);
const none = { kind: 'none' as const, armies: [], id: -1 };

// --- army selection -------------------------------------------------------------------------
check('own army is selected', eq(resolveArmySelection(w, none, [1], false), { kind: 'armies', armies: [1], province: -1, id: -1 }));
check('two own armies are both selected', eq(resolveArmySelection(w, none, [1, 2], false).armies, [1, 2]));
check('enemy army is inspectable (did not use to be)', eq(resolveArmySelection(w, none, [3], false).armies, [3]));
check('own + enemy click keeps only own', eq(resolveArmySelection(w, none, [1, 3], false).armies, [1]));
check('all-enemy click selects the first clicked', eq(resolveArmySelection(w, none, [4, 3], false).armies, [4]));
check('unknown id selects nothing', eq(resolveArmySelection(w, none, [99], false), NO_SELECTION));
check('additive unions with the current selection', eq(resolveArmySelection(w, { kind: 'armies', armies: [1], id: -1 }, [2], true).armies, [1, 2]));
check('additive keeps army kind when current is a province', eq(resolveArmySelection(w, { kind: 'province', armies: [], id: -1 }, [2], true).kind, 'armies'));
check('stale additive id does not wipe the selection', eq(resolveArmySelection(w, { kind: 'armies', armies: [1], id: -1 }, [99], true).armies, [1]));
check('stale additive id that vanished keeps the survivors', eq(resolveArmySelection(world([{ id: 1, owner: ME }]), { kind: 'armies', armies: [1, 7], id: -1 }, [], true).armies, [1]));
check('additive dedupes', eq(resolveArmySelection(w, { kind: 'armies', armies: [1], id: -1 }, [1, 2], true).armies, [1, 2]));

// --- province / entity ----------------------------------------------------------------------
check('province click sets kind + id', eq(resolveProvinceSelection(7), { kind: 'province', armies: [], province: 7, id: -1 }));
check('province -1 clears', eq(resolveProvinceSelection(-1), NO_SELECTION));
check('siege entity click', eq(resolveEntitySelection('siege', 3), { kind: 'siege', armies: [], province: -1, id: 3 }));
check('entity -1 clears', eq(resolveEntitySelection('courier', -1), NO_SELECTION));

// --- pruning --------------------------------------------------------------------------------
const sel1 = { kind: 'armies' as const, armies: [1, 2], province: -1, id: -1 };
check('living selection is returned by reference (no needless work)', pruneSelection(w, sel1) === sel1);
check('destroyed army is pruned', eq(pruneSelection(world([{ id: 1, owner: ME }]), sel1), { kind: 'armies', armies: [1], province: -1, id: -1 }));
check('all armies destroyed clears', eq(pruneSelection(world([]), sel1), NO_SELECTION));
check('destroyed battle clears', eq(pruneSelection(w, { kind: 'battle', armies: [], province: -1, id: 9 }), NO_SELECTION));
check('living courier is kept', eq(pruneSelection(world([], { couriers: [9] }), { kind: 'courier', armies: [], province: -1, id: 9 }).kind, 'courier'));
check('courier focus prefers its interpolated live map position over its origin',
  eq(courierFocusPoint({ x: 10, z: 20 }, { x: 75, z: 95 }), { x: 75, z: 95 }));
check('courier focus falls back to its current simulation position only when no render point exists',
  eq(courierFocusPoint({ x: 30, z: 40 }, null), { x: 30, z: 40 }));
check('province selection is never pruned', eq(pruneSelection(w, { kind: 'province', armies: [], province: 3, id: -1 }).province, 3));

// --- order targets --------------------------------------------------------------------------
check('ownArmyIds filters hostiles', eq(ownArmyIds(w, { kind: 'armies', armies: [1, 3, 4], province: -1, id: -1 }), [1]));
check('ownArmyIds on a province click is empty', eq(ownArmyIds(w, { kind: 'province', armies: [], province: 1, id: -1 }), []));

console.log(fail === 0 ? 'PASS: selection rules' : `FAIL: ${fail} check(s) failed`);
process.exit(fail === 0 ? 0 : 1);
