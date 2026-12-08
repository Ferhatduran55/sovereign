/**
 * Unit definitions (data, not balance): what a troop type *is*.
 * Values moved verbatim from engine/combat/ArmyTemplate.ts — do not retune here;
 * siege/AI/economy pacing lives in engine/content/balance/ (ADR-0003).
 */
import type { BattleLine, UnitType } from '../shared/types/entities';
import { createRegistry, register } from './registry';
import type { Def } from './registry';

export interface UnitDef extends Def {
  readonly id: UnitType;
  readonly attack: number;
  readonly defense: number;
  /** march speed multiplier (1 = infantry baseline) */
  readonly speed: number;
  /** gold per 100 men to recruit */
  readonly cost: number;
  /** gold per 100 men per month */
  readonly upkeep: number;
  readonly ranged: boolean;
  readonly mounted: boolean;
  readonly siege: boolean;
  readonly line: BattleLine;
  /** scouting contribution (vanguard/recon rating) */
  readonly recon: number;
}

export const UNIT_DEFS: readonly UnitDef[] = [
  { id: 'spear', attack: 7, defense: 12, speed: 0.95, cost: 35, upkeep: 1.2, ranged: false, mounted: false, siege: false, line: 'center', recon: 0.1 },
  { id: 'infantry', attack: 12, defense: 8, speed: 1, cost: 55, upkeep: 1.8, ranged: false, mounted: false, siege: false, line: 'center', recon: 0.1 },
  { id: 'archer', attack: 10, defense: 3, speed: 1, cost: 50, upkeep: 1.6, ranged: true, mounted: false, siege: false, line: 'rear', recon: 0.2 },
  { id: 'cavalry', attack: 16, defense: 6, speed: 1.25, cost: 110, upkeep: 3.2, ranged: false, mounted: true, siege: false, line: 'left', recon: 0.5 },
  { id: 'horseArcher', attack: 11, defense: 4, speed: 1.3, cost: 100, upkeep: 2.9, ranged: true, mounted: true, siege: false, line: 'vanguard', recon: 1 },
  { id: 'siege', attack: 5, defense: 2, speed: 0.6, cost: 160, upkeep: 3.6, ranged: true, mounted: false, siege: true, line: 'rear', recon: 0 },
];

export const units = register(createRegistry(UNIT_DEFS, 'units'));

/** Convenience index mirroring the old `UNIT_STATS[type]` shape. */
export const UNIT_BY_ID: Readonly<Record<UnitType, UnitDef>> = Object.fromEntries(
  UNIT_DEFS.map((d) => [d.id, d]),
) as Record<UnitType, UnitDef>;
