/**
 * War Council (Kurultay) doctrines — data. Which doctrines are offered per context.
 * The risk/reward maths lives in engine/combat/WarCouncil.ts; the *list* is content.
 */
import type { CouncilContext, DoctrineId } from '../shared/types/diplomacy';
import { createRegistry, register } from './registry';
import type { Def } from './registry';

export interface DoctrineDef extends Def {
  readonly id: DoctrineId;
  /** contexts where the council may propose it */
  readonly contexts: readonly CouncilContext[];
}

export const DOCTRINE_DEFS: readonly DoctrineDef[] = [
  { id: 'feignedRetreat', contexts: ['battle', 'campaign'] },
  { id: 'shieldWall', contexts: ['battle'] },
  { id: 'flankCharge', contexts: ['battle'] },
  { id: 'ambush', contexts: ['battle', 'campaign'] },
  { id: 'nightRaid', contexts: ['siege', 'campaign'] },
  { id: 'scorchedEarth', contexts: ['campaign'] },
  { id: 'starveOut', contexts: ['siege'] },
  { id: 'escalade', contexts: ['siege'] },
  { id: 'bribeGates', contexts: ['siege'] },
  { id: 'forcedMarch', contexts: ['campaign'] },
];

export const doctrines = register(createRegistry(DOCTRINE_DEFS, 'doctrines'));

/** Derived per-context lists, preserving the original ordering used by WarCouncil. */
export const DOCTRINES_BY_CONTEXT: Record<CouncilContext, DoctrineId[]> = {
  battle: DOCTRINE_DEFS.filter((d) => d.contexts.includes('battle')).map((d) => d.id),
  siege: DOCTRINE_DEFS.filter((d) => d.contexts.includes('siege')).map((d) => d.id),
  campaign: DOCTRINE_DEFS.filter((d) => d.contexts.includes('campaign')).map((d) => d.id),
};
