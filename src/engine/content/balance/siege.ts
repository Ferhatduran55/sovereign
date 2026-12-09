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
  /**
   * Enemy armies within this radius lift/prevent a siege.
   * Phase 3.3: 12 (was 26) — provinces are ~30 units apart and battles start inside ~8, so a 26-unit
   * bubble blocked every siege whenever an enemy army was merely *passing through* a neighbour
   * province (89% of besiege-ordered armies sat within 15 units and could never start).
   */
  readonly enemyLiftRadius: number;
  /**
   * An army must be this close to a province's *seat* for a siege to start.
   *
   * Was 16, which is barely half a province: two provinces are ~30 units apart, so an army marching
   * past a hostile castle — even one crossing a river 25+ units away — was close enough to be pulled
   * into a siege. `startSieges` then zeroed its path, i.e. the march the player ordered was cancelled
   * mid-stride and the army stood at the walls. This radius must stay well below the inter-seat
   * distance (see `provinceSeatMinDistance` in the terrain generator's sanity checks).
   */
  readonly siegeProximity: number;
  /** …but an army explicitly ordered to besiege it may start from this far out */
  readonly orderedSiegeRadius: number;
  /**
   * Grace period after the besiegers step away (or die), in days — NOT ticks. 10 ticks = 1 day.
   *
   * Was `graceTicks: 300` and documented as ticks, i.e. 30 days. The bug it caused is the reason the
   * unit is now in the name: when nobody came back, the siege was not cancelled — it was held for the
   * grace period, re-armed for another 30 days, forever. A province could stay "under siege" for a
   * thousand days with no army in sight, its garrison never recovering and its unrest/refugee output
   * frozen. Measured over 30 years: 14,417 province-days, worst province 1,131 days.
   */
  readonly graceDays: number;
  /** besiegers this close to the province are still considered to be besieging it on paper */
  readonly siegeHoldRadius: number;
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
  enemyLiftRadius: 12,
  siegeProximity: 11,
  orderedSiegeRadius: 30,
  graceDays: 3,
  siegeHoldRadius: 40,
  captureGarrisonFraction: 0.3,
};
