/**
 * Difficulty profiles (balance). Before Phase 1 difficulty was a single AI treasury multiplier
 * (`DIFF_AI`), which is why easy/normal/brutal produced identical province maps —
 * see docs/oyun-iyilestirme-analizi.md P0-6.
 *
 * Phase 2.10 finishes what Phase 1 started: `aiIncomeMul`, `aiManpowerMul` and `playerUpkeepMul`
 * were declared but never read, so easy and brutal differed only in the AI's starting treasury.
 * `aiWarArmyBonus` is still pending (it belongs to the AI army-demand work).
 *
 * Multipliers are applied where the value is produced (income projection, manpower ceiling, upkeep),
 * never as a post-hoc adjustment, so a save keeps a consistent economy across difficulties.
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
  // normal is the identity row: every number here is the balance baseline
  easy: { aiGoldStart: 0.8, aiAggression: 0.75, aiIncomeMul: 0.85, aiManpowerMul: 0.85, playerUpkeepMul: 0.9, playerGraceDays: 240, aiWarArmyBonus: 0 },
  normal: { aiGoldStart: 1, aiAggression: 1, aiIncomeMul: 1, aiManpowerMul: 1, playerUpkeepMul: 1, playerGraceDays: 150, aiWarArmyBonus: 0 },
  hard: { aiGoldStart: 1.2, aiAggression: 1.2, aiIncomeMul: 1.15, aiManpowerMul: 1.15, playerUpkeepMul: 1.1, playerGraceDays: 90, aiWarArmyBonus: 1 },
  brutal: { aiGoldStart: 1.5, aiAggression: 1.45, aiIncomeMul: 1.3, aiManpowerMul: 1.3, playerUpkeepMul: 1.2, playerGraceDays: 45, aiWarArmyBonus: 2 },
};
