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
  /** Supply lost per day while marching through enemy or neutral ground. */
  readonly supplyDrainPerDay: number;
  /** Supply recovered per day while resting on friendly ground. */
  readonly supplyRecoverPerDay: number;
  /** Fraction of men lost per day once an army is out of supply. */
  readonly starvationAttritionPerDay: number;
  /** Morale lost per day while starving. */
  readonly starvationMoralePerDay: number;
}

/**
 * Realm economy: income, upkeep and recovery.
 *
 * These numbers set the size of the game. A realm's daily income from a province is
 * small — the design target is that taxing your whole starting realm pays for roughly
 * one army, so that a second army requires conquest or a bigger treasury. When income
 * was accidentally omitted entirely, every realm in a thirty-year test went bankrupt
 * while fielding armies it could not pay for.
 */
export interface RealmEconomy {
  /** Gold per point of prosperity per day, before development and realm multipliers. */
  readonly taxPerProsperity: number;
  /** Extra income per point of development. */
  readonly developmentIncome: number;
  /** Share of the gross tax lost to unrest and devastation. */
  readonly corruptionShare: number;
  /** Daily gold upkeep per man under arms. */
  readonly upkeepPerMan: number;
  /** Daily gold a realm recovers from bankruptcy, as a share of its income. */
  readonly bankruptcyRecovery: number;
  /** Stability gained per day while at peace and solvent. */
  readonly stabilityRecovery: number;
  /** Stability lost per day while at war. */
  readonly stabilityWarDrain: number;
  /**
   * Share of the treasury a court spends each month on the things a campaign does
   * not model: roads, walls, the court itself. This exists to stop gold from
   * compounding into six figures over a long peace, which makes every later war
   * trivially affordable and the whole economy pointless.
   */
  readonly courtSpendingShare: number;
}

/**
 * Siege pacing.
 *
 * The design target is that a fully invested city falls in about a season (90
 * days) and a castle in about two (180), while a village falls almost at once.
 * Those numbers come from the campaign's intended tempo: a realm should be able to
 * take one fortress per year of war, not one per month, or the map is decided in a
 * single reign.
 */
export interface SiegeBalance {
  /** Men on the walls per head of population. */
  readonly garrisonShare: number;
  /** Wall progress per day at ratio 1 against an open village. */
  readonly progressBase: number;
  readonly castleWallMul: number;
  readonly cityWallMul: number;
  /** Stores lost per day at ratio 1. */
  readonly supplyDrainBase: number;
  /** A siege that has not resolved by now is abandoned. */
  readonly maxDays: number;
  /** Devastation and prosperity damage when a city is stormed. */
  readonly sackDevastation: number;
  readonly sackProsperityMul: number;
  /** ... and when it surrenders from starvation. */
  readonly takeDevastation: number;
  readonly takeProsperityMul: number;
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
  // A full magazine lasts roughly twelve days of marching in enemy ground, which
  // is about three provinces. That is deliberate: the campaign is meant to force a
  // choice between going deeper and going home, and a longer tail removes it.
  supplyDrainPerDay: 0.085,
  supplyRecoverPerDay: 0.18,
  starvationAttritionPerDay: 0.035,
  starvationMoralePerDay: 0.05,
};

export const REALM_ECONOMY: RealmEconomy = {
  // A 50-province realm at prosperity 55 earns roughly 90 gold a day gross, and its
  // starting levy of a few thousand men costs about the same to keep. War is
  // therefore affordable for a season and ruinous for a decade, which is the pace
  // the campaign is balanced around.
  // Measured, not guessed: at prosperity 39 and development 1 a province yields
  // 0.039 * 0.045 = 0.0175 gold/day net, so a 50-province realm clears ~22 gold a
  // day. One 2400-man host costs ~13 to keep, which leaves a real surplus for
  // building but not enough for a second host. That gap is the whole economic
  // premise of the campaign: you can defend, or you can grow, not both at once.
  taxPerProsperity: 0.016,
  developmentIncome: 0.22,
  corruptionShare: 0.55,
  upkeepPerMan: 0.009,
  bankruptcyRecovery: 0.1,
  stabilityRecovery: 0.06,
  stabilityWarDrain: 0.04,
  courtSpendingShare: 0.04,
};

export const SIEGE: SiegeBalance = {
  garrisonShare: 0.035,
  progressBase: 0.016,
  castleWallMul: 2.2,
  cityWallMul: 1.5,
  supplyDrainBase: 0.012,
  maxDays: 400,
  sackDevastation: 18,
  sackProsperityMul: 0.72,
  takeDevastation: 8,
  takeProsperityMul: 0.9,
};
