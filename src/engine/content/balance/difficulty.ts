/**
 * Difficulty profiles (balance). Before Phase 1 difficulty was a single AI treasury multiplier
 * (`DIFF_AI`), which is why easy/normal/brutal produced identical province maps —
 * see docs/oyun-iyilestirme-analizi.md P0-6. Phase 3.1 extends these profiles into AI economy and
 * aggression; Phase 1 only preserves the existing behaviour (all fields except `aiGoldStart`
 * and `aiAggression` are 1.0 = no-op).
 */
import type { Difficulty } from '../../../shared/types/config';

export interface DifficultyProfile {
  /** multiplier on AI starting treasury */
  readonly aiGoldStart: number;
  /** multiplier on AI aggression roll (war declarations) */
  readonly aiAggression: number;
  /** multiplier on AI monthly income (Phase 3) */
  readonly aiIncomeMul: number;
  /** multiplier on AI manpower regeneration (Phase 3) */
  readonly aiManpowerMul: number;
  /** multiplier on player army upkeep (Phase 3) */
  readonly playerUpkeepMul: number;
  /** days before AI may attack the player (Phase 3) */
  readonly playerGraceDays: number;
  /** extra AI armies while at war (Phase 3) */
  readonly aiWarArmyBonus: number;
}

export const DIFFICULTY_PROFILES: Record<Difficulty, DifficultyProfile> = {
  easy: { aiGoldStart: 0.8, aiAggression: 1, aiIncomeMul: 1, aiManpowerMul: 1, playerUpkeepMul: 1, playerGraceDays: 0, aiWarArmyBonus: 0 },
  normal: { aiGoldStart: 1, aiAggression: 1, aiIncomeMul: 1, aiManpowerMul: 1, playerUpkeepMul: 1, playerGraceDays: 0, aiWarArmyBonus: 0 },
  hard: { aiGoldStart: 1.2, aiAggression: 1, aiIncomeMul: 1, aiManpowerMul: 1, playerUpkeepMul: 1, playerGraceDays: 0, aiWarArmyBonus: 0 },
  brutal: { aiGoldStart: 1.5, aiAggression: 1, aiIncomeMul: 1, aiManpowerMul: 1, playerUpkeepMul: 1, playerGraceDays: 0, aiWarArmyBonus: 0 },
};
