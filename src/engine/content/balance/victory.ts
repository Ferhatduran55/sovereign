/**
 * Victory thresholds (balance). Values mirror checkVictory() before Phase 1 (ADR-0003).
 *
 * Known issues this config exists to fix in Phase 3.4 (see analysis P0-3/P0-4):
 *  - throne: the throne province currently spawns on a realm capital, so the 5-year hold is free
 *  - sovereignty: 60% of the score map is reachable without ever fighting
 */
export interface VictoryBalance {
  /** 'throne': years the same realm must hold the throne province */
  readonly throneHoldYears: number;
  /** 'sovereignty': share of total province score needed to win */
  readonly sovereigntyScoreShare: number;
  /** 'sovereignty': hard year limit, highest score wins */
  readonly sovereigntyYearLimit: number;
  /** score weights used by the settlement kind (mirrors economy score weights) */
  readonly scoreProvinceBase: number;
  readonly scorePerCity: number;
  readonly scorePerCastle: number;
}

export const VICTORY_BALANCE: VictoryBalance = {
  throneHoldYears: 5,
  sovereigntyScoreShare: 0.6,
  sovereigntyYearLimit: 150,
  scoreProvinceBase: 10,
  scorePerCity: 40,
  scorePerCastle: 15,
};
