/** Treaties, coalitions, edicts (Kararname) and the War Council (Kurultay). */
import type { EdictId, EdictPillar } from './world';

export type TreatyKind = 'alliance' | 'nap' | 'trade' | 'truce' | 'vassal';
export interface Treaty {
  id: number;
  kind: TreatyKind;
  /** for 'vassal': a = overlord, b = vassal */
  a: number;
  b: number;
  since: number;
  until: number;
}

export interface War {
  id: number;
  attackers: number[];
  defenders: number[];
  started: number;
  /** from attackers' perspective, -100..100 */
  warscore: number;
  battleScore: number;
  leaderA: number;
  leaderD: number;
}

export interface Coalition {
  id: number;
  target: number;
  members: number[];
  formed: number;
}

export type DiplomacyAction = 'declareWar' | 'proposePeace' | 'alliance' | 'coalition' | 'trade' | 'nap' | 'vassalize' | 'breakTreaty' | 'gift';
export const DIPLOMACY_ACTIONS: readonly DiplomacyAction[] = ['declareWar', 'proposePeace', 'alliance', 'coalition', 'trade', 'nap', 'vassalize', 'breakTreaty', 'gift'];

export interface PeaceTerms {
  provinces: number[];
  tribute: number;
  vassalize: boolean;
}

export interface DiplomaticOffer {
  id: number;
  from: number;
  to: number;
  action: DiplomacyAction;
  terms: PeaceTerms | null;
  expires: number;
}

export interface DiplomacyState {
  /** flattened opinion matrix [a*R+b], -100..100 */
  relations: number[];
  treaties: Treaty[];
  wars: War[];
  coalitions: Coalition[];
  offers: DiplomaticOffer[];
  infamy: number[];
  nextId: number;
}

export interface EdictEffects {
  manpowerMul: number;
  goldMul: number;
  taxMul: number;
  tradeMul: number;
  prosperityRegen: number;
  unrest: number;
  loyalty: number;
  moraleBonus: number;
  speedMul: number;
  supplyMul: number;
  upkeepMul: number;
  stability: number;
}
export const ZERO_EFFECTS: EdictEffects = {
  manpowerMul: 0,
  goldMul: 0,
  taxMul: 0,
  tradeMul: 0,
  prosperityRegen: 0,
  unrest: 0,
  loyalty: 0,
  moraleBonus: 0,
  speedMul: 0,
  supplyMul: 0,
  upkeepMul: 0,
  stability: 0,
};
export interface EdictDef {
  id: EdictId;
  pillar: EdictPillar;
  cost: number;
  /** days, -1 = toggled until revoked */
  duration: number;
  effects: Partial<EdictEffects>;
}
export const EDICT_PILLARS: readonly EdictPillar[] = ['military', 'population', 'economy', 'order'];
export const EDICT_DEFS: readonly EdictDef[] = [
  { id: 'levy', pillar: 'military', cost: 60, duration: -1, effects: { manpowerMul: 0.5, unrest: 0.012, prosperityRegen: -0.012 } },
  { id: 'drill', pillar: 'military', cost: 90, duration: 360, effects: { moraleBonus: 0.12, upkeepMul: 0.25, loyalty: -0.2 } },
  { id: 'migration', pillar: 'population', cost: 70, duration: 360, effects: { prosperityRegen: 0.03, unrest: 0.004, manpowerMul: 0.1 } },
  { id: 'granary', pillar: 'population', cost: 80, duration: -1, effects: { supplyMul: 0.3, goldMul: -0.06 } },
  { id: 'tariffs', pillar: 'economy', cost: 50, duration: -1, effects: { tradeMul: 0.35, goldMul: 0.08, unrest: 0.003 } },
  { id: 'minting', pillar: 'economy', cost: 40, duration: 180, effects: { taxMul: 0.3, prosperityRegen: -0.03, stability: -0.02 } },
  { id: 'amnesty', pillar: 'order', cost: 100, duration: 180, effects: { unrest: -0.025, loyalty: 0.6, goldMul: -0.08 } },
  { id: 'martial', pillar: 'order', cost: 60, duration: -1, effects: { unrest: -0.045, loyalty: -0.5, prosperityRegen: -0.02, manpowerMul: -0.15 } },
];

export type DoctrineId =
  | 'feignedRetreat'
  | 'shieldWall'
  | 'flankCharge'
  | 'ambush'
  | 'nightRaid'
  | 'scorchedEarth'
  | 'starveOut'
  | 'escalade'
  | 'bribeGates'
  | 'forcedMarch';
export type CouncilContext = 'battle' | 'siege' | 'campaign';
export const DOCTRINES_BY_CONTEXT: Record<CouncilContext, DoctrineId[]> = {
  battle: ['feignedRetreat', 'shieldWall', 'flankCharge', 'ambush'],
  siege: ['starveOut', 'escalade', 'bribeGates', 'nightRaid'],
  campaign: ['scorchedEarth', 'forcedMarch', 'ambush', 'nightRaid'],
};

export interface CouncilModifier {
  /** i18n key suffix: mod.<key> */
  key: string;
  /** signed fraction, e.g. -0.15 = -15% */
  value: number;
}
export interface CouncilOption {
  doctrine: DoctrineId;
  success: number;
  risk: number;
  rewardLo: number;
  rewardHi: number;
  modifiers: CouncilModifier[];
  proposer: string;
  proposerTitle: string;
  loyal: boolean;
  cost: number;
}
export interface CouncilSession {
  id: number;
  context: CouncilContext;
  armyId: number;
  targetId: number;
  /** fog-of-war uncertainty 0..1: how blurry the intel is */
  uncertainty: number;
  options: CouncilOption[];
  armyName: string;
  targetName: string;
}

export function aggregateEdicts(edicts: readonly { id: EdictId }[]): EdictEffects {
  const out: EdictEffects = { ...ZERO_EFFECTS };
  for (const e of edicts) {
    const def = EDICT_DEFS.find((d) => d.id === e.id);
    if (!def) continue;
    (Object.keys(def.effects) as (keyof EdictEffects)[]).forEach((k) => {
      out[k] += def.effects[k] ?? 0;
    });
  }
  return out;
}
