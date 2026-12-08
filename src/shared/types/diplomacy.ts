/** Treaties, coalitions, edicts (Kararname) and the War Council (Kurultay). */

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

// Edict data moved to data/edicts.ts (ADR-0003). Re-exported here as a shim until Phase 2.9.
export type { EdictDef, EdictEffects } from '../../data/edicts';
export { EDICT_DEFS, EDICT_PILLARS, ZERO_EFFECTS, aggregateEdicts } from '../../data/edicts';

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
// Doctrine lists moved to data/doctrines.ts (ADR-0003). Re-exported here as a shim until Phase 2.9.
export { DOCTRINES_BY_CONTEXT } from '../../data/doctrines';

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

