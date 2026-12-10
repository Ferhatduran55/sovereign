/** Multiplayer score pacing; single-player victory thresholds remain in victory.ts. */
import type { VictoryTargetPreset } from '../../../shared/types/config';
import type { UnitType } from '../../../shared/types/entities';
import { MULTIPLAYER_VICTORY_PRESETS } from '../../../shared/types/config';

export interface MultiplayerVictoryBalance {
  readonly targetPresets: Readonly<Record<VictoryTargetPreset, number>>;
  readonly objectivePointsPerYear: number;
  readonly battlePointsPerWeightedHundred: number;
  readonly unitScoreWeight: Readonly<Record<UnitType, number>>;
  readonly scoreCheckStartYear: number;
}

export const MULTIPLAYER_VICTORY_BALANCE: MultiplayerVictoryBalance = {
  targetPresets: MULTIPLAYER_VICTORY_PRESETS,
  objectivePointsPerYear: 1,
  battlePointsPerWeightedHundred: 1,
  unitScoreWeight: {
    spear: 0.55,
    infantry: 1,
    archer: 0.8,
    cavalry: 1.35,
    horseArcher: 1.25,
    siege: 2.1,
  },
  scoreCheckStartYear: 0,
};
