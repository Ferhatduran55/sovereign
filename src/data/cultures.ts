/**
 * Culture profiles (data): per-culture combat modifiers, economy multipliers and recruitment roster.
 * Values moved verbatim from engine/combat/ArmyTemplate.ts (ADR-0003).
 */
import type { UnitType } from '../shared/types/entities';
import type { CultureId } from '../shared/types/world';
import { createRegistry, register } from './registry';
import type { Def } from './registry';

export interface CultureDef extends Def {
  readonly id: CultureId;
  /** attack multiplier per unit type */
  readonly atk: Partial<Record<UnitType, number>>;
  /** defense multiplier per unit type */
  readonly def: Partial<Record<UnitType, number>>;
  readonly incomeMul: number;
  readonly manpowerMul: number;
  readonly speedMul: number;
  /** men of each type available when raising a full-strength army */
  readonly roster: Record<UnitType, number>;
}

export const CULTURE_DEFS: readonly CultureDef[] = [
  { id: 'feudal', atk: { cavalry: 1.15, infantry: 1.08 }, def: { infantry: 1.1, spear: 1.05 }, incomeMul: 1, manpowerMul: 1.1, speedMul: 1, roster: { spear: 300, infantry: 320, archer: 140, cavalry: 160, horseArcher: 0, siege: 0 } },
  { id: 'anatolian', atk: { archer: 1.15, siege: 1.2 }, def: { spear: 1.08 }, incomeMul: 1.05, manpowerMul: 1, speedMul: 1.02, roster: { spear: 260, infantry: 240, archer: 230, cavalry: 150, horseArcher: 60, siege: 0 } },
  { id: 'steppe', atk: { horseArcher: 1.25, cavalry: 1.12, siege: 0.7 }, def: { cavalry: 1.05 }, incomeMul: 0.9, manpowerMul: 1.15, speedMul: 1.1, roster: { spear: 120, infantry: 160, archer: 100, cavalry: 260, horseArcher: 300, siege: 0 } },
  { id: 'maritime', atk: { archer: 1.12, siege: 1.15 }, def: { spear: 1.1, archer: 1.05 }, incomeMul: 1.15, manpowerMul: 0.9, speedMul: 1, roster: { spear: 280, infantry: 260, archer: 260, cavalry: 90, horseArcher: 0, siege: 40 } },
  { id: 'nordic', atk: { infantry: 1.2, spear: 1.1 }, def: { infantry: 1.15, spear: 1.08 }, incomeMul: 0.95, manpowerMul: 1.12, speedMul: 1.05, roster: { spear: 280, infantry: 380, archer: 140, cavalry: 80, horseArcher: 0, siege: 0 } },
  { id: 'desert', atk: { cavalry: 1.16, horseArcher: 1.15, archer: 1.08 }, def: { cavalry: 1.08 }, incomeMul: 1.08, manpowerMul: 0.98, speedMul: 1.08, roster: { spear: 200, infantry: 180, archer: 180, cavalry: 240, horseArcher: 140, siege: 0 } },
  { id: 'imperial', atk: { infantry: 1.12, cavalry: 1.1, siege: 1.12 }, def: { spear: 1.15, infantry: 1.12 }, incomeMul: 1.12, manpowerMul: 1.02, speedMul: 0.98, roster: { spear: 320, infantry: 300, archer: 160, cavalry: 160, horseArcher: 0, siege: 40 } },
  { id: 'eastern', atk: { archer: 1.2, spear: 1.1, siege: 1.15 }, def: { spear: 1.12, archer: 1.08 }, incomeMul: 1.1, manpowerMul: 1.2, speedMul: 1, roster: { spear: 300, infantry: 240, archer: 280, cavalry: 110, horseArcher: 40, siege: 30 } },
];

export const cultures = register(createRegistry(CULTURE_DEFS, 'cultures'));

/** Convenience index mirroring the old `CULTURE_PROFILE[culture]` shape. */
export const CULTURE_BY_ID: Readonly<Record<CultureId, CultureDef>> = Object.fromEntries(
  CULTURE_DEFS.map((d) => [d.id, d]),
) as Record<CultureId, CultureDef>;
