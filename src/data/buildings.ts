/**
 * Province building definitions (data): the five investable upgrades.
 * The *cost curve* is balance (`engine/content/balance/economy.ts`); this file only defines
 * identity, order and the i18n key convention.
 */
import type { BuildingId } from '../shared/types/world';
import { createRegistry, register } from './registry';
import type { Def } from './registry';

export interface BuildingDef extends Def {
  readonly id: BuildingId;
  /** max level per province */
  readonly maxLevel: number;
  /** what the upgrade is for (drives UI grouping and AI priorities) */
  readonly category: 'growth' | 'logistics' | 'defense' | 'trade';
  /** i18n key suffix: building.<id> lives in shared locales */
}

export const BUILDING_DEFS: readonly BuildingDef[] = [
  { id: 'irrigation', maxLevel: 3, category: 'growth' },
  { id: 'roads', maxLevel: 3, category: 'logistics' },
  { id: 'walls', maxLevel: 3, category: 'defense' },
  { id: 'watchtower', maxLevel: 3, category: 'defense' },
  { id: 'market', maxLevel: 3, category: 'trade' },
];

export const buildings = register(createRegistry(BUILDING_DEFS, 'buildings'));

/** Ordered ids — the UI iterates this, so order here is presentation order. */
export const BUILDING_IDS: readonly BuildingId[] = BUILDING_DEFS.map((b) => b.id);
export const BUILDING_BY_ID: Readonly<Record<BuildingId, BuildingDef>> = Object.fromEntries(
  BUILDING_DEFS.map((b) => [b.id, b]),
) as Record<BuildingId, BuildingDef>;
