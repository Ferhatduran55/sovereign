/**
 * Economy curves (balance). Every literal here was inline in EconomySystem.ts before Phase 1
 * (ADR-0003). Changing a number here must be validated with `npm run simcheck` + 3 seeds.
 *
 * Vocabulary: a province's *prosperity pool* (0..cap) is taxed; extraction has diminishing returns
 * and heat, which suppresses the next extraction. See docs/oyun-iyilestirme-analizi.md P1-3.
 */
export interface EconomyBalance {
  /** building cost = base * (level+1)^exponent  (gold) */
  readonly buildingCostBase: number;
  readonly buildingCostExponent: number;
  /** prosperity cap = base + development*dev + fertility*fert + buildings… */
  readonly capBase: number;
  readonly capPerDevelopment: number;
  readonly capPerFertility: number;
  readonly capPerIrrigation: number;
  readonly capPerRoads: number;
  readonly capPerMarket: number;
  readonly capMin: number;
  readonly capMax: number;
  /** population cap = (base + fertility*fert) * settlementKind * (1 + dev*devMul + irrigation*irr) */
  readonly popBase: number;
  readonly popPerFertility: number;
  readonly popPerDevelopment: number;
  readonly popPerIrrigation: number;
  /** settlement kind multipliers for population */
  readonly popKindCity: number;
  readonly popKindCastle: number;
  readonly popKindVillage: number;
  readonly popKindNone: number;
  /** tax extraction: share of the pool taken per collection (manual = player click) */
  readonly taxFractionAuto: number;
  readonly taxFractionManual: number;
  /** prosperity removed per unit of tax extracted (diminishing returns) */
  readonly taxPoolDrainMul: number;
  /** heat added per collection, and daily cooling */
  readonly heatPerAuto: number;
  readonly heatPerManual: number;
  readonly heatDailyCooling: number;
  /** yield suppression divisor: yield = 1 / (1 + heat/divisor) */
  readonly heatYieldDivisor: number;
  /** manual extraction side effects */
  readonly manualUnrest: number;
  readonly manualLoyaltyLoss: number;
  /** yield multipliers */
  readonly yieldDevMul: number;
  readonly yieldMarketMul: number;
  readonly yieldPopDivisor: number;
  readonly yieldScalar: number;
  readonly yieldGovernorBonus: number;
  /** daily prosperity regeneration */
  readonly regenBase: number;
  readonly regenPerFertility: number;
  readonly regenPerDevelopment: number;
  readonly regenPerIrrigation: number;
  readonly regenPerRoads: number;
  readonly regenPerTrade: number;
  readonly regenDivideDays: number;
  readonly regenPeaceMul: number;
  readonly regenWarMul: number;
  readonly regenOccupiedMul: number;
  /** daily decay */
  readonly heatDailyDecay: number;
  readonly devastationDailyDecay: number;
  /**
   * Post-war recovery (Phase 3.6). Long wars left unrest and devastation that decayed slower than
   * they were created, so the world drifted into a permanently ruined state (prosperity 55 -> 37
   * over 30 years). Peace now heals faster and standing armies stop draining manpower.
   */
  readonly peaceDevastationDecay: number;
  readonly peaceUnrestDecay: number;
  readonly peaceProsperityBonus: number;
  /** manpower regains this share of its max per day while at peace */
  readonly peaceManpowerRegen: number;
  /** how long after a war ends the realm still counts as "recovering" (days) */
  readonly peaceRecoveryDays: number;
  readonly tradeFlowDailyDecay: number;
  /** population daily drift towards cap */
  readonly popDrift: number;
  readonly popDevastationLoss: number;
  readonly popMin: number;
  /** realm level: manpower and upkeep */
  readonly manpowerPerPop: number;
  readonly manpowerReplenishRate: number;
  readonly bankruptStabilityLoss: number;
  readonly bankruptMoraleLoss: number;
  readonly bankruptGoldFloor: number;
  /** score weights */
  readonly scoreProvinceBase: number;
  readonly scorePerCity: number;
  readonly scorePerCastle: number;
  readonly scorePerDevelopment: number;
  readonly scorePrestigeWeight: number;
  readonly scoreGoldDivisor: number;
  readonly scoreTroopsDivisor: number;
  readonly scorePerBattleWon: number;
  /** governor auto-investment gate */
  readonly govMinProsperity: number;
  readonly govMinGold: number;
  readonly govChance: number;
  /**
   * One-off action prices.
   *
   * These were literals buried in the systems that charge them (50 in VassalGovernance, 60/70/80 in
   * SettlementSystem), which meant the UI caption could not reference them and drifted: the button
   * said "Build road (60🔥)" while the engine said ROAD_COST. A price the player is shown must be a
   * name in here, so the caption and the charge are the same number.
   */
  readonly baliffCost: number;
  readonly giftCost: number;
  readonly roadCost: number;
  readonly bridgeCost: number;
  readonly migrateCost: number;
  /** days between automatic treasury runs; the wagon carries the interval's accumulation */
  readonly taxCaravanIntervalDays: number;
  /** below this, a wagon is not worth hitching — the tax stays in the province */
  readonly taxCaravanMinLoad: number;
  /** base travel speed of a tax caravan, world units per day */
  readonly taxCaravanSpeed: number;
  /** "send now" costs a premium for the express run */
  readonly taxCaravanExpediteMul: number;
  /** share of a caravan's cargo the escort keeps it safe from */
  readonly taxCaravanEscortBonus: number;
  /**
   * Divan auto-recruit (Phase 3.5). The Divan used to spawn a fresh 100-man army every month,
   * which by year 20 had one realm at 39k troops with 3.5k manpower. Recruits now reinforce an
   * existing host instead (report: army supply must be tied to manpower).
   */
  readonly divanRecruitSize: number;
  /** the Divan will not recruit while the realm is in the red */
  readonly divanRecruitMinIncome: number;
  /** …nor when field troops already exceed this share of manpowerMax */
  readonly divanRecruitMaxTroopShare: number;
}

export const ECONOMY_BALANCE: EconomyBalance = {
  buildingCostBase: 90,
  buildingCostExponent: 1.4,
  capBase: 55,
  capPerDevelopment: 4,
  capPerFertility: 14,
  capPerIrrigation: 6,
  capPerRoads: 2,
  capPerMarket: 2,
  capMin: 40,
  capMax: 100,
  popBase: 700,
  popPerFertility: 2400,
  popPerDevelopment: 0.12,
  popPerIrrigation: 0.1,
  popKindCity: 3,
  popKindCastle: 1.5,
  popKindVillage: 1,
  popKindNone: 0.35,
  taxFractionAuto: 0.07,
  taxFractionManual: 0.25,
  taxPoolDrainMul: 0.9,
  heatPerAuto: 6,
  heatPerManual: 35,
  heatDailyCooling: 1.2,
  heatYieldDivisor: 40,
  manualUnrest: 3,
  manualLoyaltyLoss: 1,
  yieldDevMul: 0.15,
  yieldMarketMul: 0.12,
  yieldPopDivisor: 1200,
  yieldScalar: 1.1,
  yieldGovernorBonus: 1.08,
  regenBase: 0.4,
  regenPerFertility: 0.7,
  regenPerDevelopment: 0.06,
  regenPerIrrigation: 0.12,
  regenPerRoads: 0.08,
  regenPerTrade: 0.04,
  regenDivideDays: 5,
  regenPeaceMul: 1.15,
  regenWarMul: 0.7,
  regenOccupiedMul: 0.25,
  heatDailyDecay: 1.2,
  devastationDailyDecay: 0.15,
  peaceDevastationDecay: 0.2,
  peaceUnrestDecay: 0.35,
  peaceProsperityBonus: 0.15,
  peaceManpowerRegen: 0.004,
  peaceRecoveryDays: 365,
  tradeFlowDailyDecay: 0.99,
  popDrift: 0.0015,
  popDevastationLoss: 0.4,
  popMin: 50,
  manpowerPerPop: 0.03,
  // Phase 3.8: 4.5%/month could not refill a realm that fights two wars in a row (manpower sat at
  // 4-8% of max for years). 7% still takes ~14 months to refill from zero.
  manpowerReplenishRate: 0.07,
  bankruptStabilityLoss: 4,
  bankruptMoraleLoss: 0.05,
  bankruptGoldFloor: -600,
  scoreProvinceBase: 10,
  scorePerCity: 40,
  scorePerCastle: 15,
  scorePerDevelopment: 1.5,
  scorePrestigeWeight: 0.5,
  scoreGoldDivisor: 150,
  scoreTroopsDivisor: 400,
  scorePerBattleWon: 3,
  govMinProsperity: 55,
  govMinGold: 250,
  govChance: 0.2,
  baliffCost: 50,
  giftCost: 100,
  roadCost: 60,
  bridgeCost: 70,
  migrateCost: 80,
  taxCaravanIntervalDays: 90,
  taxCaravanMinLoad: 25,
  taxCaravanSpeed: 26,
  taxCaravanExpediteMul: 1.6,
  taxCaravanEscortBonus: 0.5,
  divanRecruitSize: 100,
  divanRecruitMinIncome: 40,
  divanRecruitMaxTroopShare: 0.85,
};
