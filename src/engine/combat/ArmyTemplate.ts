/** Unit stats, culture rosters/bonuses and the simplified 4-line battle array presets. */
import type { Army, ArmyOrder, BattleLine, CommanderInfo, PresetId, UnitSlot, UnitType } from '../../types/entities';
import type { CultureId } from '../../types/world';

export interface UnitStats {
  attack: number;
  defense: number;
  speed: number;
  /** gold per 100 men */
  cost: number;
  ranged: boolean;
  mounted: boolean;
  siege: boolean;
  line: BattleLine;
  /** upkeep gold per 100 men per month */
  upkeep: number;
  /** scouting contribution (vanguard/recon rating) */
  recon: number;
}

export const UNIT_STATS: Record<UnitType, UnitStats> = {
  spear: { attack: 7, defense: 12, speed: 0.95, cost: 35, ranged: false, mounted: false, siege: false, line: 'center', upkeep: 1.2, recon: 0.1 },
  infantry: { attack: 12, defense: 8, speed: 1, cost: 55, ranged: false, mounted: false, siege: false, line: 'center', upkeep: 1.8, recon: 0.1 },
  archer: { attack: 10, defense: 3, speed: 1, cost: 50, ranged: true, mounted: false, siege: false, line: 'rear', upkeep: 1.6, recon: 0.2 },
  cavalry: { attack: 16, defense: 6, speed: 1.25, cost: 110, ranged: false, mounted: true, siege: false, line: 'left', upkeep: 3.2, recon: 0.5 },
  horseArcher: { attack: 11, defense: 4, speed: 1.3, cost: 100, ranged: true, mounted: true, siege: false, line: 'vanguard', upkeep: 2.9, recon: 1 },
  siege: { attack: 5, defense: 2, speed: 0.6, cost: 160, ranged: true, mounted: false, siege: true, line: 'rear', upkeep: 3.6, recon: 0 },
};

export interface CultureProfile {
  /** attack multiplier per unit type */
  atk: Partial<Record<UnitType, number>>;
  def: Partial<Record<UnitType, number>>;
  incomeMul: number;
  manpowerMul: number;
  speedMul: number;
  roster: Record<UnitType, number>;
}

export const CULTURE_PROFILE: Record<CultureId, CultureProfile> = {
  feudal: { atk: { cavalry: 1.15, infantry: 1.08 }, def: { infantry: 1.1, spear: 1.05 }, incomeMul: 1, manpowerMul: 1.1, speedMul: 1, roster: { spear: 300, infantry: 320, archer: 140, cavalry: 160, horseArcher: 0, siege: 0 } },
  anatolian: { atk: { archer: 1.15, siege: 1.2 }, def: { spear: 1.08 }, incomeMul: 1.05, manpowerMul: 1, speedMul: 1.02, roster: { spear: 260, infantry: 240, archer: 230, cavalry: 150, horseArcher: 60, siege: 0 } },
  steppe: { atk: { horseArcher: 1.25, cavalry: 1.12, siege: 0.7 }, def: { cavalry: 1.05 }, incomeMul: 0.9, manpowerMul: 1.15, speedMul: 1.1, roster: { spear: 120, infantry: 160, archer: 100, cavalry: 260, horseArcher: 300, siege: 0 } },
  maritime: { atk: { archer: 1.12, siege: 1.15 }, def: { spear: 1.1, archer: 1.05 }, incomeMul: 1.15, manpowerMul: 0.9, speedMul: 1, roster: { spear: 280, infantry: 260, archer: 260, cavalry: 90, horseArcher: 0, siege: 40 } },
  nordic: { atk: { infantry: 1.2, spear: 1.1 }, def: { infantry: 1.15, spear: 1.08 }, incomeMul: 0.95, manpowerMul: 1.12, speedMul: 1.05, roster: { spear: 280, infantry: 380, archer: 140, cavalry: 80, horseArcher: 0, siege: 0 } },
  desert: { atk: { cavalry: 1.16, horseArcher: 1.15, archer: 1.08 }, def: { cavalry: 1.08 }, incomeMul: 1.08, manpowerMul: 0.98, speedMul: 1.08, roster: { spear: 200, infantry: 180, archer: 180, cavalry: 240, horseArcher: 140, siege: 0 } },
  imperial: { atk: { infantry: 1.12, cavalry: 1.1, siege: 1.12 }, def: { spear: 1.15, infantry: 1.12 }, incomeMul: 1.12, manpowerMul: 1.02, speedMul: 0.98, roster: { spear: 320, infantry: 300, archer: 160, cavalry: 160, horseArcher: 0, siege: 40 } },
  eastern: { atk: { archer: 1.2, spear: 1.1, siege: 1.15 }, def: { spear: 1.12, archer: 1.08 }, incomeMul: 1.1, manpowerMul: 1.2, speedMul: 1, roster: { spear: 300, infantry: 240, archer: 280, cavalry: 110, horseArcher: 40, siege: 30 } },
};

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
