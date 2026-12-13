/**
 * Economy constants, carried over from the browser build unchanged.
 *
 * One object rather than forty exported numbers: a designer tuning the game opens
 * this file, changes a value, and the change is visible in one diff. The browser
 * build learned this the hard way — its balance values were inline literals
 * scattered through the systems for two phases, which is how a button caption
 * ended up saying 60 while the engine charged 70.
 *
 * Every field is documented where it is read, not here; this file is the value.
 */

export interface EconomyBalance {
  readonly buildingCostBase: number;
  readonly buildingCostExponent: number;
  readonly capBase: number;
  readonly capPerDevelopment: number;
  readonly capPerFertility: number;
  readonly capPerIrrigation: number;
  readonly capPerRoads: number;
  readonly capPerMarket: number;
  readonly capMin: number;
  readonly capMax: number;
  readonly popBase: number;
  readonly popPerFertility: number;
  readonly popPerDevelopment: number;
  readonly popPerIrrigation: number;
  readonly popKindCity: number;
  readonly popKindCastle: number;
  readonly popKindVillage: number;
  readonly popKindNone: number;
  readonly taxFractionAuto: number;
  readonly taxFractionManual: number;
  readonly taxPoolDrainMul: number;
  readonly heatPerAuto: number;
  readonly heatPerManual: number;
  readonly heatDailyCooling: number;
  readonly heatYieldDivisor: number;
  readonly manualUnrest: number;
  readonly manualLoyaltyLoss: number;
  readonly yieldDevMul: number;
  readonly yieldMarketMul: number;
  readonly yieldPopDivisor: number;
  readonly yieldScalar: number;
  readonly yieldGovernorBonus: number;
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
  readonly heatDailyDecay: number;
  readonly devastationDailyDecay: number;
  readonly peaceDevastationDecay: number;
  readonly peaceUnrestDecay: number;
  readonly peaceProsperityBonus: number;
  readonly peaceManpowerRegen: number;
  readonly peaceRecoveryDays: number;
  readonly tradeFlowDailyDecay: number;
  readonly popDrift: number;
  readonly popDevastationLoss: number;
  readonly popMin: number;
  readonly manpowerPerPop: number;
  readonly manpowerReplenishRate: number;
  readonly bankruptStabilityLoss: number;
  readonly bankruptMoraleLoss: number;
  readonly bankruptGoldFloor: number;
  readonly scoreProvinceBase: number;
  readonly scorePerCity: number;
  readonly scorePerCastle: number;
  readonly scorePerDevelopment: number;
  readonly scorePrestigeWeight: number;
  readonly scoreGoldDivisor: number;
  readonly scoreTroopsDivisor: number;
  readonly scorePerBattleWon: number;
  readonly govMinProsperity: number;
  readonly govMinGold: number;
  readonly govChance: number;
  readonly baliffCost: number;
  readonly giftCost: number;
  readonly roadCost: number;
  readonly bridgeCost: number;
  readonly migrateCost: number;
  readonly taxCaravanIntervalDays: number;
  readonly taxCaravanMinLoad: number;
  readonly taxCaravanSpeed: number;
  readonly taxCaravanExpediteMul: number;
  readonly taxCaravanEscortBonus: number;
  readonly divanRecruitSize: number;
  readonly divanRecruitMinIncome: number;
  readonly divanRecruitMaxTroopShare: number;
}

export const ECONOMY: EconomyBalance = {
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
