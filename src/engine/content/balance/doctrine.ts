/**
 * War Council doctrine constants.
 *
 * These were literals inside `WarCouncil.ts` (`days(12)`, `days(40)`, `days(6)`) and a bare `1.4` in
 * `ArmyManager.ts`. The UI captions quote them — "for six days", "+40% speed" — so a change here
 * must change the caption, and a caption may not carry its own copy of the number.
 */
export interface DoctrineBalance {
  /** how long a battle doctrine (feignedRetreat, shieldWall, flankCharge, ambush) stays active */
  readonly battleDoctrineDays: number;
  /** how long starveOut keeps the siege in starvation mode */
  readonly starveDays: number;
  /** how long forcedMarch keeps its speed bonus */
  readonly marchDays: number;
  /** the forced-march speed multiplier while the doctrine is active */
  readonly marchSpeedMul: number;
  /** days a doctrine lasts when the doctrine id is unknown (safe default) */
  readonly defaultDays: number;
  /** shieldWall: defence multiplier while the wall holds (CombatResolver applies it per slot) */
  readonly shieldWallDefMul: number;
  /** shieldWall: the offence it costs */
  readonly shieldWallAtkMul: number;
}

export const DOCTRINE_BALANCE: DoctrineBalance = {
  battleDoctrineDays: 12,
  starveDays: 40,
  marchDays: 6,
  marchSpeedMul: 1.4,
  defaultDays: 12,
  shieldWallDefMul: 1.3,
  shieldWallAtkMul: 0.85,
};

/**
 * Corps cohesion.
 *
 * A corps is a formation, not a folder: the leader's order is everyone's order, but members only
 * follow if they can keep up. These numbers decide how far a member may fall behind before the
 * formation waits, and when it is cut loose — the alternative (never dropping a straggler) deadlocks
 * a corps behind one exhausted unit for ever.
 */
export const CORPS_BALANCE = {
  /** How far a member may trail the leader before the formation waits for it, in map units. */
  maxLag: 26,
  /** Beyond this the member is detached instead of stalling the whole corps for ever. */
  dropLag: 90,
  /** Speed bonus a member gets while catching up, so the gap closes instead of oscillating. */
  catchUpMul: 1.35,
} as const;
