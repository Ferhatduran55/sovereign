/**
 * AI pacing knobs (balance). Values are the literals that used to live inside AISystem.ts —
 * moved verbatim so tuning never requires touching system logic (ADR-0003).
 * Units: ticks (10 per day), gold, fractions of current treasury.
 */
export interface AiBalance {
  /** AI may not declare war before this many days have passed */
  readonly warGraceDays: number;
  /** base chance per think-tick to declare war, plus aggression scaling */
  readonly warChanceBase: number;
  readonly warChancePerAggression: number;
  /** AI ignores the human player for this many days (grace period) */
  readonly playerGraceDays: number;
  /** target-strength ratio required before attacking (per personality) */
  readonly attackRatioDefault: number;
  readonly attackRatioDefensive: number;
  /** peace: accept when warscore below this (from their perspective) … */
  readonly peaceWarscoreLow: number;
  /** … or when exhaustion passes this */
  readonly peaceExhaustion: number;
  /** … or when the war is older than this many ticks (480 days) */
  readonly peaceMaxWarTicks: number;
  /** … or when winning by more than this */
  readonly peaceWarscoreHigh: number;
  /** share of the warscore budget the AI may spend on demanded provinces */
  readonly peaceBudgetPerScore: number;
  /** losing side pays this share of its treasury as tribute */
  readonly peaceTributeFraction: number;
  /** relations below this make a target more attractive (rivalry) */
  readonly rivalryRelation: number;
  readonly rivalryBonus: number;
  /** how strongly aggression discounts a target's strength score */
  readonly aggressionTargetWeight: number;
  /** field armies wanted = base + provinces/perProvinces (+1 while at war) */
  readonly armyBase: number;
  readonly armyPerProvinces: number;
  readonly armyWarBonus: number;
  /** minimum treasury/manpower to raise a new army */
  readonly raiseMinGold: number;
  readonly raiseMinManpower: number;
  /** new army scale range (fraction of a full roster) */
  readonly raiseScaleMin: number;
  readonly raiseScaleSpread: number;
  /** investments: above this gold and with this chance per think */
  readonly investMinGold: number;
  readonly investChance: number;
  /** diplomacy offers: chance per think */
  readonly offerChance: number;
  /** think interval range in ticks */
  readonly thinkTicksMin: number;
  readonly thinkTicksMax: number;
}

export const AI_BALANCE: AiBalance = {
  warGraceDays: 60,
  warChanceBase: 0.1,
  warChancePerAggression: 0.14,
  playerGraceDays: 150,
  attackRatioDefault: 1,
  attackRatioDefensive: 0.6,
  peaceWarscoreLow: -22,
  peaceExhaustion: 62,
  peaceMaxWarTicks: 4800,
  peaceWarscoreHigh: 35,
  peaceBudgetPerScore: 0.9,
  peaceTributeFraction: 0.25,
  rivalryRelation: -20,
  rivalryBonus: 0.2,
  aggressionTargetWeight: 0.3,
  armyBase: 2,
  armyPerProvinces: 14,
  armyWarBonus: 1,
  raiseMinGold: 260,
  raiseMinManpower: 500,
  raiseScaleMin: 0.5,
  raiseScaleSpread: 0.3,
  investMinGold: 350,
  investChance: 0.4,
  offerChance: 0.12,
  thinkTicksMin: 40,
  thinkTicksMax: 90,
};
