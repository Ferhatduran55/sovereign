/**
 * Selection rules (Phase 2.6): which entity the player's click selects, and how a selection is
 * pruned when the world changes underneath it.
 *
 * Extracted from `Game` so the *rules* are testable without a renderer, a DOM or a worker — the
 * three bugs this file prevents all came from mixing policy into click handling:
 *   · selecting an enemy army silently deselected everything (the `mine.length ? mine : [valid[0]]`
 *     fallback returned the first *valid* id even when it was hostile),
 *   · additive (shift) selection of a stale id cleared the whole selection,
 *   · a destroyed army/battle/siege/courier kept its id in `sel` until the next prune pass.
 *
 * The functions here are pure: they take an immutable snapshot of what exists and return the next
 * selection. `Game` applies the result (scene highlight, audio, refresh).
 */
import type { Selection } from '../../ui/GameApi';

/** Everything the selection rules need to know about the client mirror. */
export interface SelectionWorld {
  readonly playerRealm: number;
  readonly armies: ReadonlyMap<number, { readonly owner: number }>;
  readonly battles: ReadonlyMap<number, unknown>;
  readonly sieges: ReadonlyMap<number, unknown>;
  readonly couriers: ReadonlyMap<number, unknown>;
}

export interface SelectionKindRef {
  readonly kind: Selection['kind'];
  readonly armies: readonly number[];
  readonly id: number;
}

export const NO_SELECTION: Selection = { kind: 'none', armies: [], province: -1, id: -1 };

/** Prefer the rendered courier's interpolated position; the simulation point is only a fallback. */
export function courierFocusPoint(
  courier: { readonly x: number; readonly z: number },
  rendered?: { readonly x: number; readonly z: number } | null,
): { x: number; z: number } {
  return rendered ? { x: rendered.x, z: rendered.z } : { x: courier.x, z: courier.z };
}

/**
 * Resolve a (possibly additive) army click.
 *
 * Rules, in order:
 *  1. Unknown ids are dropped — a click on a stale pick entry selects nothing.
 *  2. Additive: union with the current army selection (only when armies are already selected).
 *  3. Your own armies win: if the click contains any of your armies, the hostiles are ignored.
 *  4. With no own army in the click, the **first clicked** army is selected for inspection —
 *     including enemy ones, which the old code could only reach through a fragile fallback.
 *  5. An empty result clears the selection.
 */
export function resolveArmySelection(world: SelectionWorld, current: SelectionKindRef, ids: readonly number[], additive: boolean): Selection {
  const base = additive && current.kind === 'armies' ? [...current.armies, ...ids] : [...ids];
  const valid = [...new Set(base)].filter((id) => world.armies.has(id));
  if (valid.length === 0) return NO_SELECTION;
  const own = valid.filter((id) => world.armies.get(id)!.owner === world.playerRealm);
  return { kind: 'armies', armies: own.length > 0 ? own : [valid[0]!], province: -1, id: -1 };
}

/** A province click. `id < 0` clears. */
export function resolveProvinceSelection(id: number): Selection {
  return id < 0 ? NO_SELECTION : { kind: 'province', armies: [], province: id, id: -1 };
}

/** A siege / battle / courier click. */
export function resolveEntitySelection(kind: 'siege' | 'battle' | 'courier', id: number): Selection {
  return id < 0 ? NO_SELECTION : { kind, armies: [], province: -1, id };
}

/**
 * Drop ids that no longer exist. Returns the *same shape* when nothing changed, so callers can skip
 * work with a reference check (`next === current`) instead of deep-comparing.
 */
export function pruneSelection(world: SelectionWorld, current: Selection): Selection {
  switch (current.kind) {
    case 'armies': {
      const alive = current.armies.filter((id) => world.armies.has(id));
      if (alive.length === current.armies.length) return current;
      return alive.length === 0 ? NO_SELECTION : { ...current, armies: alive };
    }
    case 'battle':
      return world.battles.has(current.id) ? current : NO_SELECTION;
    case 'siege':
      return world.sieges.has(current.id) ? current : NO_SELECTION;
    case 'courier':
      return world.couriers.has(current.id) ? current : NO_SELECTION;
    default:
      return current;
  }
}

/** Does this selection contain at least one of the player's armies? */
export function hasOwnArmy(world: SelectionWorld, current: Selection): boolean {
  return current.kind === 'armies' && current.armies.some((id) => world.armies.get(id)?.owner === world.playerRealm);
}

/** Selected army ids that belong to the player — the only ones a move order may send. */
export function ownArmyIds(world: SelectionWorld, current: Selection): number[] {
  if (current.kind !== 'armies') return [];
  return current.armies.filter((id) => world.armies.get(id)?.owner === world.playerRealm);
}
