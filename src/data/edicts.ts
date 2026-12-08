/**
 * Realm edicts (Kararname) — data. Effects are additive modifiers aggregated per realm.
 * Values moved verbatim from types/diplomacy.ts (ADR-0003); tuning of edict *strength* is a
 * balance concern kept here because each edict's identity is inseparable from its effect bundle.
 */
import type { EdictId, EdictPillar } from '../shared/types/world';
import { createRegistry, register } from './registry';
import type { Def } from './registry';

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

export interface EdictDef extends Def {
  readonly id: EdictId;
  readonly pillar: EdictPillar;
  readonly cost: number;
  /** days, -1 = toggled until revoked */
  readonly duration: number;
  readonly effects: Partial<EdictEffects>;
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

export const edicts = register(createRegistry(EDICT_DEFS, 'edicts'));

/** Sum of the effects of every active edict (order-independent). */
export function aggregateEdicts(active: readonly { id: EdictId }[]): EdictEffects {
  const out: EdictEffects = { ...ZERO_EFFECTS };
  for (const e of active) {
    const def = EDICT_DEFS.find((d) => d.id === e.id);
    if (!def) continue;
    (Object.keys(def.effects) as (keyof EdictEffects)[]).forEach((k) => {
      out[k] += def.effects[k] ?? 0;
    });
  }
  return out;
}
