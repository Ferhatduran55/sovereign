/** Unit stats, culture rosters/bonuses and the simplified 4-line battle array presets. */
import type { Army, ArmyOrder, BattleLine, CommanderInfo, PresetId, UnitSlot, UnitType } from '../../shared/types/entities';
import type { CultureId } from '../../shared/types/world';

import { CULTURE_BY_ID } from '../../data/cultures';
import { UNIT_BY_ID } from '../../data/units';
import type { UnitDef } from '../../data/units';
import type { CultureDef } from '../../data/cultures';

/**
 * @deprecated Use `UnitDef` from `data/units.ts`. Kept as a shim until Phase 2.9 (ADR-0003).
 */
export type UnitStats = UnitDef;
/** @deprecated Use `CultureDef` from `data/cultures.ts`. Shim until Phase 2.9. */
export type CultureProfile = CultureDef;

/** @deprecated Import from `data/units.ts` (`UNIT_BY_ID`). Shim until Phase 2.9. */
export const UNIT_STATS: Record<UnitType, UnitDef> = UNIT_BY_ID;
/** @deprecated Import from `data/cultures.ts` (`CULTURE_BY_ID`). Shim until Phase 2.9. */
export const CULTURE_PROFILE: Record<CultureId, CultureDef> = CULTURE_BY_ID;

export function emptyOrder(): ArmyOrder {
  return { kind: 'none', province: -1, entity: -1, ax: 0, az: 0 };
}

export function recruitCost(type: UnitType, count: number): { gold: number; manpower: number } {
  return { gold: Math.ceil((UNIT_STATS[type].cost * count) / 100), manpower: count };
}

export function armyTotal(a: Pick<Army, 'slots'>): number {
  let n = 0;
  for (const s of a.slots) n += s.count;
  return n;
}

export function armyPower(a: Pick<Army, 'slots'>): number {
  let n = 0;
  for (const s of a.slots) n += s.count * ((UNIT_STATS[s.type].attack + UNIT_STATS[s.type].defense) / 2) * (1 + s.xp * 0.3);
  return n;
}

export function armyRecon(a: Pick<Army, 'slots'>): number {
  let r = 0;
  let n = 0;
  for (const s of a.slots) {
    n += s.count;
    r += s.count * UNIT_STATS[s.type].recon * (s.line === 'vanguard' ? 2 : 1);
  }
  return n > 0 ? Math.min(1.5, r / n) : 0;
}

export function armySpeed(a: Pick<Army, 'slots'>, culture: CultureId): number {
  let slow = 9;
  for (const s of a.slots) if (s.count > 0) slow = Math.min(slow, UNIT_STATS[s.type].speed);
  return (slow === 9 ? 1 : slow) * CULTURE_PROFILE[culture].speedMul;
}

export function dominantUnit(a: Pick<Army, 'slots'>): UnitType {
  const sums: Record<string, number> = {};
  for (const s of a.slots) sums[s.type] = (sums[s.type] ?? 0) + s.count;
  let best: UnitType = 'spear';
  let bv = -1;
  for (const k of Object.keys(sums)) {
    const v = sums[k]!;
    if (v > bv) {
      bv = v;
      best = k as UnitType;
    }
  }
  return best;
}

export function lineTotals(slots: UnitSlot[]): Record<BattleLine, number> {
  const r: Record<BattleLine, number> = { vanguard: 0, left: 0, center: 0, right: 0, rear: 0 };
  for (const s of slots) r[s.line] += s.count;
  return r;
}

export function applyPreset(slots: UnitSlot[], preset: PresetId): void {
  let flip = 0;
  for (const s of slots) {
    const t = s.type;
    switch (preset) {
      case 'phalanx':
        s.line = t === 'archer' || t === 'siege' ? 'rear' : t === 'cavalry' ? (flip++ % 2 ? 'left' : 'right') : t === 'horseArcher' ? 'vanguard' : 'center';
        break;
      case 'crescent':
        s.line = t === 'horseArcher' ? (flip++ % 2 ? 'left' : 'right') : t === 'cavalry' ? (flip++ % 2 ? 'left' : 'right') : t === 'archer' ? 'vanguard' : t === 'siege' ? 'rear' : 'center';
        break;
      case 'siegeTrain':
        s.line = t === 'siege' || t === 'archer' ? 'rear' : t === 'spear' ? (flip++ % 2 ? 'left' : 'right') : t === 'cavalry' || t === 'horseArcher' ? 'vanguard' : 'center';
        break;
      default:
        s.line = UNIT_STATS[t].line === 'left' ? (flip++ % 2 ? 'left' : 'right') : UNIT_STATS[t].line;
    }
  }
}

/** One-click auto-balance: ~40% center, flanks >= 18% each, rear for ranged. */
export function autoBalance(slots: UnitSlot[]): void {
  applyPreset(slots, 'balanced');
  const front = slots.filter((s) => s.line !== 'rear' && s.line !== 'vanguard' && !UNIT_STATS[s.type].siege);
  const total = Math.max(1, front.reduce((a, s) => a + s.count, 0));
  const sum = (line: BattleLine): number => slots.filter((s) => s.line === line).reduce((a, s) => a + s.count, 0);
  for (let guard = 0; guard < 12; guard++) {
    const l = sum('left');
    const r = sum('right');
    const c = sum('center');
    const weak: BattleLine = l <= r ? 'left' : 'right';
    const wv = Math.min(l, r);
    if (wv >= total * 0.18 || c < total * 0.3) break;
    const movable = slots.filter((s) => s.line === 'center' && s.count > 0).sort((a, b) => a.count - b.count)[0];
    if (!movable) break;
    movable.line = weak;
  }
}

export function makeSlots(culture: CultureId, scale: number, nextId: () => number, only?: UnitType[]): UnitSlot[] {
  const prof = CULTURE_PROFILE[culture];
  const out: UnitSlot[] = [];
  (Object.keys(prof.roster) as UnitType[]).forEach((type) => {
    if (only && !only.includes(type)) return;
    const n = Math.round(prof.roster[type] * scale);
    if (n <= 0) return;
    out.push({ id: nextId(), type, count: n, maxCount: n, line: UNIT_STATS[type].line, xp: 0.1 });
  });
  applyPreset(out, 'balanced');
  return out;
}

export function buildArmy(id: number, owner: number, name: string, x: number, z: number, slots: UnitSlot[], commander: CommanderInfo): Army {
  return {
    id,
    name,
    owner,
    commander,
    x,
    z,
    heading: 0,
    slots,
    organization: 1,
    morale: 0.9,
    supplies: 1,
    stance: 'idle',
    order: emptyOrder(),
    path: [],
    routeMode: 'fastest',
    corps: -1,
    attachedTo: -1,
    summonTo: -1,
    battle: -1,
    siege: -1,
    isHero: false,
    isRebel: false,
    rebelProvince: -1,
    locked: false,
    routUntil: 0,
    immuneUntil: 0,
    retreatTarget: -1,
    baggage: 1,
    lastProvince: -1,
    doctrine: '',
    doctrineUntil: 0,
    patrolPhase: 0,
    stuckTicks: 0,
  };
}
