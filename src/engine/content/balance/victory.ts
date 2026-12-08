/**
 * Victory thresholds (balance). Values mirror checkVictory() before Phase 1 (ADR-0003).
 *
 * Known issues this config exists to fix in Phase 3.4 (see analysis P0-3/P0-4):
 *  - throne: the throne province currently spawns on a realm capital, so the 5-year hold is free
 *  - sovereignty: 60% of the score map is reachable without ever fighting
 */
export interface VictoryBalance {
  /**
   * 'throne': years the same realm must hold the throne province.
   * Phase 3.4: the throne is now an independent free city (not a capital), so taking it costs a
   * real siege; 15 years gives the rest of the world time to contest the holder.
   */
  readonly throneHoldYears: number;
  /** 'sovereignty': share of total province score needed to win */
  readonly sovereigntyScoreShare: number;
  /** 'sovereignty': hard year limit, highest score wins */
  readonly sovereigntyYearLimit: number;
  /**
   * 'sovereignty': the score target is `maptotal * share + leader.score * chaserShare`.
   * Phase 3.4: against the raw map total, a realm that merely develops in peace reached 60% by
   * year 20 (victory without a single war). Requiring a lead over the *runner-up* as well makes
   * sovereignty a dominance condition, not a growth condition.
   */
  readonly sovereigntyChaserShare: number;
  /** score weights used by the settlement kind (mirrors economy score weights) */
  readonly scoreProvinceBase: number;
  readonly scorePerCity: number;
  readonly scorePerCastle: number;
}

export const VICTORY_BALANCE: VictoryBalance = {
  throneHoldYears: 15,
  sovereigntyScoreShare: 0.6,
  sovereigntyYearLimit: 150,
  sovereigntyChaserShare: 0.7,
  scoreProvinceBase: 10,
  scorePerCity: 40,
  scorePerCastle: 15,
};
