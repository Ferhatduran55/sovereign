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
  /**
   * Target-strength ratio required before attacking (per personality).
   * Phase 3.2: an aggressive ruler accepts a worse ratio (`aggressionRatioBonus`), so a world of
   * evenly matched realms still goes to war instead of freezing into permanent peace.
   */
  readonly attackRatioDefault: number;
  readonly attackRatioDefensive: number;
  readonly aggressionRatioBonus: number;
  /** merchant realms only strike when the target is this much weaker */
  readonly merchantAttackRatio: number;
  /**
   * Threat assessment radius (world units around our capital). Phase 3.3: enemy power was summed
   * across the whole world, so every realm saw a "threat" and recalled all armies to defend —
   * 62 of 81 armies idling on the capital with zero sieges. Only *nearby* enemies count now.
   */
  readonly threatRadius: number;
  /** keep this share of idle armies on the offensive even when outmatched */
  readonly offensiveShare: number;
  /** how many rebel-held provinces a single army is expected to handle */
  readonly rebelPerArmy: number;
  /**
   * Divan (council) automation. Phase 3.5: the Divan existed but the AI never switched it on, so
   * half of the governance loop (auto-tax, auto-build, auto-recruit, focus auras) was dead.
   */
  readonly divanAutoTax: boolean;
  readonly divanAutoBuild: boolean;
  readonly divanAutoRecruit: boolean;
  /** AI keeps this much gold in reserve before the Divan spends */
  readonly divanBudgetReserve: number;
  /** AI Divan focus by personality */
  readonly divanFocusExpansionist: 'balanced' | 'economy' | 'military' | 'defense' | 'stability';
  readonly divanFocusDefensive: 'balanced' | 'economy' | 'military' | 'defense' | 'stability';
  readonly divanFocusMerchant: 'balanced' | 'economy' | 'military' | 'defense' | 'stability';
  /** share of provinces the AI taxes manually each think (Divan handles the rest) */
  readonly manualTaxShare: number;
  /** peace: accept when warscore below this (from their perspective) … */
  readonly peaceWarscoreLow: number;
  /** … or when exhaustion passes this */
  readonly peaceExhaustion: number;
  /** … or when the war is older than this many ticks (Phase 3.2: 720 days, was 480) */
  readonly peaceMaxWarTicks: number;
  /**
   * … or when winning by more than this.
   * Phase 3.3: a war also has a *minimum* length, so peace cannot cut a siege short before it
   * resolves. Only a decisive warscore (>= peaceWarscoreHigh) ends a war early.
   */
  readonly peaceWarscoreHigh: number;
  readonly peaceMinWarTicks: number;
  /** cost (warscore) of demanding a non-occupied province that borders the winner */
  readonly peaceCostBorderCity: number;
  readonly peaceCostBorderVillage: number;
  /** how many unoccupied border provinces a decisive winner may claim */
  readonly peaceMaxBorderClaims: number;
  /** share of the warscore budget the AI may spend on demanded provinces */
  readonly peaceBudgetPerScore: number;
  /** losing side pays this share of its treasury as tribute */
  readonly peaceTributeFraction: number;
  /** relations below this make a target more attractive (rivalry) */
  readonly rivalryRelation: number;
  readonly rivalryBonus: number;
  /** how strongly aggression discounts a target's strength score */
  readonly aggressionTargetWeight: number;
  /** extra attraction of the realm that holds the throne (everyone wants it) */
  readonly throneRivalryBonus: number;
  /**
   * Field armies wanted = base + provinces/perProvinces (+war bonus).
   * Phase 3.1: war demands a much larger host and wealth above `surplusGoldMonths` months of income
   * buys one extra army, so a rich realm actually converts treasury into troops.
   */
  readonly armyBase: number;
  readonly armyPerProvinces: number;
  readonly armyWarBase: number;
  readonly armyPerProvincesWar: number;
  readonly armyWarBonus: number;
  /** treasury (in months of income) above which an extra field army is demanded */
  readonly surplusGoldMonths: number;
  /** fill existing regiments with recruits when below this fraction of their manpowerMax */
  readonly reinforceBelowRatio: number;
  /** how many men per reinforcement batch */
  readonly reinforceBatch: number;
  /** keep at least this share of manpowerMax in reserve — never recruit the realm dry */
  readonly reinforceManpowerReserve: number;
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
  /** truce length after peace (days) — a short truce keeps the world moving (Phase 3.8) */
  readonly truceDays: number;
}

export const AI_BALANCE: AiBalance = {
  warGraceDays: 45,
  warChanceBase: 0.14,
  warChancePerAggression: 0.14,
  playerGraceDays: 150,
  attackRatioDefault: 1,
  attackRatioDefensive: 0.6,
  aggressionRatioBonus: 0.75,
  merchantAttackRatio: 0.6,
  threatRadius: 140,
  offensiveShare: 0.34,
  rebelPerArmy: 4,
  divanAutoTax: true,
  divanAutoBuild: true,
  divanAutoRecruit: true,
  divanBudgetReserve: 220,
  divanFocusExpansionist: 'military',
  divanFocusDefensive: 'defense',
  divanFocusMerchant: 'economy',
  manualTaxShare: 0.5,
  peaceWarscoreLow: -35,
  peaceExhaustion: 72,
  peaceMaxWarTicks: 7200,
  peaceWarscoreHigh: 45,
  peaceBudgetPerScore: 0.9,
  peaceMinWarTicks: 1800,
  peaceCostBorderCity: 26,
  peaceCostBorderVillage: 16,
  peaceMaxBorderClaims: 3,
  peaceTributeFraction: 0.25,
  rivalryRelation: -20,
  rivalryBonus: 0.2,
  aggressionTargetWeight: 0.3,
  throneRivalryBonus: 0.55,
  armyBase: 2,
  armyPerProvinces: 20,
  armyWarBase: 4,
  armyPerProvincesWar: 10,
  armyWarBonus: 1,
  surplusGoldMonths: 3,
  reinforceBelowRatio: 0.7,
  reinforceBatch: 100,
  reinforceManpowerReserve: 0.5,
  raiseMinGold: 260,
  raiseMinManpower: 500,
  raiseScaleMin: 0.5,
  raiseScaleSpread: 0.3,
  investMinGold: 350,
  investChance: 0.4,
  offerChance: 0.12,
  truceDays: 360,
  thinkTicksMin: 40,
  thinkTicksMax: 90,
};
