import type { Stance, UnitType } from '../shared/types/entities';
import type { IconName } from './design/icons';

/** Distinct engraved symbols used by map counters; visual families must not collapse to one crest. */
export const ARMY_UNIT_MARK: Readonly<Record<UnitType, IconName>> = {
  spear: 'spear', infantry: 'sword', archer: 'archer', cavalry: 'cavalry', horseArcher: 'horseArcher', siege: 'siege',
};

export const COMMANDER_TITLE_MARK: Readonly<Record<string, IconName>> = {
  king: 'crown', heir: 'crown', marshal: 'seal', bailiff: 'scroll',
};

export const ARMY_STANCE_MARK: Readonly<Record<Stance, IconName>> = {
  idle: 'clock', march: 'march', camp: 'army', siege: 'siege', ambush: 'forest', patrol: 'speed', rout: 'rout',
  battle: 'sword', defend: 'shield', hunt: 'alert', raid: 'alert', escort: 'manpower',
};

/** Rival-only stacks are visible for information, but never receive player command controls. */
export function playerArmyIdsInStack(armies: readonly { id: number; owner: number }[], playerRealm: number): number[] {
  return armies.filter((army) => army.owner === playerRealm).map((army) => army.id);
}
