/**
 * Supply and attrition curves (balance). Mirrors SupplySystem.ts literals from before Phase 1.
 * Units: fractions of army strength per day unless noted.
 */
export interface SupplyBalance {
  /** friendly territory: supplies consumed from the realm pool per soldier per day */
  readonly homeNeedPerMan: number;
  /** friendly territory: daily supply recovery (camping / marching) */
  readonly homeRecoverCamp: number;
  readonly homeRecoverMarch: number;
  /** friendly territory without pool: trickle recovery */
  readonly homeTrickle: number;
  /** roads bonus per building level */
  readonly roadRecoverPerLevel: number;
  /** hostile territory: base consumption, per-man term, forage from prosperity, camping relief */
  readonly foreignConsumptionBase: number;
  readonly foreignConsumptionPerMan: number;
  readonly foreignForageFromProsperity: number;
  readonly foreignCampRelief: number;
  /** attrition: low supplies, winter in the field, snow */
  readonly attritionLowSupply: number;
  readonly attritionWinterBase: number;
  readonly attritionWinterPerHeight: number;
  readonly attritionSnow: number;
  /** organization/morale recovery */
  readonly orgRecoverHomeCamp: number;
  readonly orgRecoverHomeMarch: number;
  readonly orgRecoverForeignCamp: number;
  readonly orgRecoverForeignMarch: number;
  readonly orgSuppliesHealtyThreshold: number;
  readonly moraleRecover: number;
  readonly moraleStarveLoss: number;
  /** province supply pool monthly refill */
  readonly provinceSupplyBase: number;
  readonly provinceSupplyPerProsperity: number;
  readonly provinceSupplyPerRoads: number;
  readonly provinceSupplyPerIrrigation: number;
  /** realm supply gain from provinces, and cap */
  readonly realmGainPerProvinceSupply: number;
  readonly realmSupplyCap: number;
}

export const SUPPLY_BALANCE: SupplyBalance = {
  homeNeedPerMan: 0.0006,
  homeRecoverCamp: 0.16,
  homeRecoverMarch: 0.08,
  homeTrickle: 0.02,
  roadRecoverPerLevel: 0.02,
  foreignConsumptionBase: 0.026,
  foreignConsumptionPerMan: 1 / 90000,
  foreignForageFromProsperity: 0.012,
  foreignCampRelief: 0.008,
  attritionLowSupply: 0.005,
  attritionWinterBase: 0.0016,
  attritionWinterPerHeight: 1 / 60,
  attritionSnow: 0.0012,
  orgRecoverHomeCamp: 0.02,
  orgRecoverHomeMarch: 0.008,
  orgRecoverForeignCamp: 0.008,
  orgRecoverForeignMarch: -0.002,
  orgSuppliesHealtyThreshold: 0.3,
  moraleRecover: 0.004,
  moraleStarveLoss: -0.01,
  provinceSupplyBase: 20,
  provinceSupplyPerProsperity: 0.4,
  provinceSupplyPerRoads: 12,
  provinceSupplyPerIrrigation: 8,
  realmGainPerProvinceSupply: 0.35,
  realmSupplyCap: 3000,
};
