/**
 * Siege pacing (balance). Daily progress = 100 / baseDays × clamp(power/defenders, floor, cap).
 * The current values make a 4k-strong host take ~35 days on a capital while the AI asks for peace
 * after 480 days — Phase 3.2 retunes these (see docs/oyun-iyilestirme-analizi.md P0-2).
 */
export interface SiegeBalance {
  /** flat days before walls are considered */
  readonly baseDays: number;
  /** extra days per fort level */
  readonly fortDays: number;
  /** extra days per defender (garrison + 1% of population) */
  readonly defenderDaysDivisor: number;
  /** defenders added to the ratio so a token garrison still resists */
  readonly defenderFloor: number;
  /** progress multiplier bounds from the power/defender ratio */
  readonly powerFloor: number;
  readonly powerCap: number;
  /** assault mode: progress multiplier and per-day attrition on besiegers/garrison */
  readonly assaultRateMul: number;
  readonly assaultAttrition: number;
  readonly assaultGarrisonAttrition: number;
  /** starve-out doctrine bonus */
  readonly starveDoctrineMul: number;
  /** enemy armies within this radius lift/prevent a siege */
  readonly enemyLiftRadius: number;
  /** garrison restored (fraction of the base garrison) after capture */
  readonly captureGarrisonFraction: number;
}

export const SIEGE_BALANCE: SiegeBalance = {
  baseDays: 20,
  fortDays: 18,
  defenderDaysDivisor: 25,
  defenderFloor: 400,
  powerFloor: 0.4,
  powerCap: 3,
  assaultRateMul: 1.9,
  assaultAttrition: 0.012,
  assaultGarrisonAttrition: 0.02,
  starveDoctrineMul: 1.2,
  enemyLiftRadius: 26,
  captureGarrisonFraction: 0.3,
};
