/**
 * The binding manifest: which UI text quotes which engine value.
 *
 * Why this file exists
 * --------------------
 * Before it, a price lived twice — `ROAD_COST = 60` in the engine and "Build road (60)" in the
 * locale file — and nothing connected them. Changing the price left the button lying. The rule the
 * design now enforces is: **text never contains a game number**; it contains `{cost}`, and this
 * manifest says where `cost` comes from.
 *
 * Binding here rather than at each call site has one reason: there are eleven UI files, and a
 * `{ cost: X }` literal at each of them would be eleven places to forget. The manifest is the single
 * answer to "what feeds this string", and `scripts/i18nprobe.ts` proves it resolves.
 *
 * How to add a bound string
 * -------------------------
 *   1. write the locale value with placeholders: 'Build road ({cost})'
 *   2. add an entry below with the same key and a resolver that reads the data or the balance file
 *   3. call `bound('settlement.buildRoad')` from the UI
 * If the key's placeholders and the resolver's output disagree, the probe fails.
 */
import { ECONOMY_BALANCE } from '../engine/content/balance/economy';
import { DOCTRINE_BALANCE } from '../engine/content/balance/doctrine';
import { CULTURE_DEFS } from '../data/cultures';
import { EDICT_DEFS } from '../data/edicts';
import type { EdictEffects } from '../data/edicts';
import type { EdictId } from '../shared/types/world';
import { MULTIPLAYER_VICTORY_PRESETS } from '../shared/types/config';
import type { VictoryTargetPreset } from '../shared/types/config';
import { GUEST_RECONNECT_GRACE_SECONDS } from '../shared/types/session';
import { hasKey, t, tt } from '../shared/i18n';
import type { TKey } from '../shared/i18n';

/**
 * A resolver returns the params a key needs. It takes no arguments because the values are all
 * static data or balance constants — the moment a binding needs live world state, it belongs at the
 * call site instead (see the note at the bottom).
 */
type Resolver = () => Record<string, string | number>;

/**
 * The bound keys. The type says the key must be a real one; the comment says what feeds it.
 */
export const BINDINGS = {
  // --- prices charged by the engine ---------------------------------------------------------
  /** SettlementSystem.constructRoad charges ECONOMY_BALANCE.roadCost */
  'settlement.buildRoad': () => ({ cost: ECONOMY_BALANCE.roadCost }),
  /** SettlementSystem.constructBridge */
  'settlement.buildBridge': () => ({ cost: ECONOMY_BALANCE.bridgeCost }),
  /** SettlementSystem.migrateVillage */
  'settlement.migrateBtn': () => ({ cost: ECONOMY_BALANCE.migrateCost }),
  /** VassalGovernance.appointGovernor */
  'info.appoint': () => ({ cost: ECONOMY_BALANCE.baliffCost }),
  /** the same charge, quoted a second time in the courier task list */
  'task.governor': () => ({ cost: ECONOMY_BALANCE.baliffCost }),
  /** the same charge, quoted in the court hint */
  'court.noBailiffs': () => ({ cost: ECONOMY_BALANCE.baliffCost }),
  /** the diplomacy gift action gates on this amount */
  'action.gift': () => ({ cost: ECONOMY_BALANCE.giftCost }),

  // --- multiplayer session and victory settings ----------------------------------------------
  /** Host seat reservation duration, enforced by the session boundary. */
  'lanGame.disconnected': () => ({ seconds: GUEST_RECONNECT_GRACE_SECONDS }),
  /** Suggested targets shared by the new-game wizard and multiplayer scoring system. */
  'new.victoryPreset.short': () => ({ target: MULTIPLAYER_VICTORY_PRESETS.short }),
  'new.victoryPreset.standard': () => ({ target: MULTIPLAYER_VICTORY_PRESETS.standard }),
  'new.victoryPreset.long': () => ({ target: MULTIPLAYER_VICTORY_PRESETS.long }),

  // --- doctrine durations and multipliers ---------------------------------------------------
  /** CombatResolver: def *= shieldWallDefMul, atk *= shieldWallAtkMul while the wall holds */
  'doctrine.shieldWall.pro': () => ({ def: Math.round((DOCTRINE_BALANCE.shieldWallDefMul - 1) * 100) }),
  'doctrine.shieldWall.con': () => ({ atk: Math.round((1 - DOCTRINE_BALANCE.shieldWallAtkMul) * 100) }),
  /** WarCouncil.chooseDoctrine → days(DOCTRINE_BALANCE.marchDays) */
  'doctrine.forcedMarch.pro': () => ({
    pct: pct(DOCTRINE_BALANCE.marchSpeedMul - 1),
    d: DOCTRINE_BALANCE.marchDays,
  }),
} as const satisfies Partial<Record<TKey, Resolver>>;

/**
 * Edict pro/con strings are generated from `EDICT_DEFS[i].effects`, not written per edict.
 *
 * There are eight edicts with up to four effects each. Hand-writing "‑6% gold income" next to
 * `goldMul: -0.06` is the exact duplication this whole exercise is about, so the benefit and cost
 * lines are derived: whichever effects are positive become the benefit, the negative ones the cost.
 */
const EFFECT_LABEL: Record<keyof EdictEffects, TKey> = {
  manpowerMul: 'effect.manpower',
  goldMul: 'effect.gold',
  taxMul: 'effect.tax',
  tradeMul: 'effect.trade',
  prosperityRegen: 'effect.prosperity',
  unrest: 'effect.unrest',
  loyalty: 'effect.loyalty',
  moraleBonus: 'effect.morale',
  speedMul: 'effect.speed',
  supplyMul: 'effect.supply',
  upkeepMul: 'effect.upkeep',
  stability: 'effect.stability',
};

/**
 * Which effects are *bad* when they go up.
 *
 * Sign alone does not decide whether an effect is a benefit: `unrest: +0.012` is a positive number
 * and a cost. Without this table, the levy card listed "+1% unrest" under its benefits.
 */
const HIGHER_IS_WORSE: ReadonlySet<keyof EdictEffects> = new Set<keyof EdictEffects>(['unrest', 'upkeepMul']);

/**
 * Signed percentage, for text that has no ＋/－ column to carry the direction
 * ("+40% speed for 6 days").
 */
const pct = (n: number): string => {
  const v = Math.round(n * 100);
  return v > 0 ? `+${v}%` : `${v}%`;
};

/** Magnitude only — the card's ＋/－ column already says which way it cuts. */
const magnitude = (n: number): string => `${Math.abs(Math.round(n * 100))}%`;

const isBenefit = (name: keyof EdictEffects, value: number): boolean =>
  HIGHER_IS_WORSE.has(name) ? value < 0 : value > 0;

/** One "±N% thing" fragment per effect, in declaration order. */
function effectFragments(id: EdictId, sign: 1 | -1): string[] {
  const def = EDICT_DEFS.find((d) => d.id === id);
  if (!def) return [];
  const out: string[] = [];
  for (const [name, value] of Object.entries(def.effects) as [keyof EdictEffects, number][]) {
    // An effect that rounds to zero is not a line a player can act on — drop it rather than print 0%.
    if (Math.round(value * 100) === 0) continue;
    if (sign === 1 ? !isBenefit(name, value) : isBenefit(name, value)) continue;
    out.push(tt(EFFECT_LABEL[name], { v: magnitude(value) }));
  }
  return out;
}

/** The benefit line for an edict, e.g. "+50% manpower". Empty when it has no positive effect. */
export function edictPro(id: EdictId): string {
  return effectFragments(id, 1).join(', ');
}

/** The cost line for an edict. Empty when it is free of drawbacks. */
export function edictCon(id: EdictId): string {
  return effectFragments(id, -1).join(', ');
}

/**
 * Resolve a doctrine pro/con key.
 *
 * Doctrines are looked up dynamically (`doctrine.${id}.pro`), so they cannot use the static
 * manifest. The values still come from `DOCTRINE_BALANCE`; only the key is dynamic. Falls back to a
 * plain `tt()` for doctrines with no numbers in their text.
 */
export function doctrineLine(id: string, which: 'pro' | 'con'): string {
  const key = `doctrine.${id}.${which}`;
  if (key === 'doctrine.forcedMarch.pro') {
    return t(key, { pct: pct(DOCTRINE_BALANCE.marchSpeedMul - 1), d: DOCTRINE_BALANCE.marchDays });
  }
  if (key === 'doctrine.shieldWall.pro') {
    return t(key, { def: Math.round((DOCTRINE_BALANCE.shieldWallDefMul - 1) * 100) });
  }
  if (key === 'doctrine.shieldWall.con') {
    return t(key, { atk: Math.round((1 - DOCTRINE_BALANCE.shieldWallAtkMul) * 100) });
  }
  return tt(key);
}

/**
 * A culture card's description.
 *
 * Only `maritime` states its economy bonus in prose; the rest are pure flavour. Rather than special
 * casing the id, the bonus is read from `CULTURE_DEFS` whenever `incomeMul` differs from 1, and the
 * flavour text is expected to carry `{income}`. A culture with a bonus and no placeholder (or a
 * placeholder and no bonus) is caught by the probe.
 */
export function cultureDesc(id: string): string {
  const c = CULTURE_DEFS.find((x) => x.id === id);
  const key = `culture.${id}.desc`;
  if (!c || !hasKey(key)) return key;
  const bonus = Math.round((c.incomeMul - 1) * 100);
  return bonus === 0 ? tt(key) : tt(key, { income: bonus });
}

/**
 * Resolve a bound key.
 *
 * Returns the translated string with every placeholder filled from the manifest. The UI calls this
 * and never sees the numbers, so it cannot pass the wrong ones.
 */
export function bound(key: keyof typeof BINDINGS): string {
  const resolve = BINDINGS[key] as Resolver;
  return t(key as TKey, resolve() as never);
}

/** Runtime-safe, data-bound label for one of the host's multiplayer target presets. */
export function victoryPresetLabel(preset: VictoryTargetPreset): string {
  return bound(`new.victoryPreset.${preset}` as keyof typeof BINDINGS);
}

/** Keys the manifest owns — used by the probe to know what it must cover. */
export const BOUND_KEYS = Object.keys(BINDINGS) as (keyof typeof BINDINGS)[];

/*
 * Deliberately NOT in the manifest: keys whose values depend on live world state (the siege ratio,
 * remaining edict days, a province's unrest). Those are bound at the call site with the state that
 * is already in hand — the manifest is for facts that are constant, so it stays small enough to read.
 */
