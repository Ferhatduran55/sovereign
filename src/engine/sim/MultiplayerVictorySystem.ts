/** Score and tie-break logic used only by a started host-authoritative multiplayer campaign. */
import type { VictoryState } from '../../shared/types/events';
import type { UnitType } from '../../shared/types/entities';
import { DAYS_PER_YEAR, TICKS_PER_DAY } from '../../shared/types/world';
import { MULTIPLAYER_VICTORY_BALANCE as B } from '../content/balance/multiplayerVictory';
import { atWar, isFriendly } from './WorldState';
import type { SimContext } from './WorldState';

const YEAR_TICKS = DAYS_PER_YEAR * TICKS_PER_DAY;

function human(ctx: SimContext, id: number): boolean {
  return id === ctx.world.playerRealm || ctx.world.realms[id]?.isPlayer === true;
}

function addScore(scores: number[], realmId: number, amount: number): void {
  if (!Number.isSafeInteger(realmId) || realmId < 0 || realmId >= scores.length || amount <= 0 || !Number.isFinite(amount)) return;
  // Objective control is awarded daily (1/360 of the annual value), so rounding each increment to
  // cents would erase it. Preserve the fractional sum and cap long-running saves deterministically.
  const current = Number.isFinite(scores[realmId]) ? scores[realmId]! : 0;
  scores[realmId] = Math.min(1_000_000_000, current + amount);
}

/** Award a permanent loss to its hostile captors; routed survivors do not score until destroyed. */
export function awardPermanentLossToOpponents(
  ctx: SimContext,
  victim: { owner: number; slots: readonly { type: UnitType; count: number }[] },
  opponents: readonly number[],
): number {
  const match = ctx.world.multiplayer;
  if (!match?.matchStarted || victim.owner < 0) return 0;
  const captors = [...new Set(opponents)].filter((id) => id >= 0 && id !== victim.owner && human(ctx, id) &&
    atWar(ctx.world, id, victim.owner) && !isFriendly(ctx.world, id, victim.owner));
  if (captors.length === 0) return 0;
  const weighted = victim.slots.reduce((sum, slot) => sum + Math.max(0, slot.count) * B.unitScoreWeight[slot.type], 0);
  const points = Math.round(weighted / 100 * B.battlePointsPerWeightedHundred * 100) / 100;
  const share = points / captors.length;
  for (const captor of captors) {
    addScore(match.scores, captor, share);
    addScore(match.battleScores, captor, share);
  }
  return points;
}

export function awardPermanentLoss(
  ctx: SimContext,
  victim: { owner: number; slots: readonly { type: UnitType; count: number }[] },
  captor: number,
): number {
  return awardPermanentLossToOpponents(ctx, victim, [captor]);
}

function union(parent: number[], a: number, b: number): void {
  let rootA = a;
  let rootB = b;
  while (parent[rootA] !== rootA) rootA = parent[rootA]!;
  while (parent[rootB] !== rootB) rootB = parent[rootB]!;
  if (rootA !== rootB) parent[Math.max(rootA, rootB)] = Math.min(rootA, rootB);
}

function find(parent: number[], id: number): number {
  let root = id;
  while (parent[root] !== root) root = parent[root]!;
  return root;
}

/** Connected human allies and active human coalition members pool their full accumulated score. */
function victoryGroups(ctx: SimContext): number[][] {
  const w = ctx.world;
  const parent = w.realms.map((realm) => realm.id);
  for (const treaty of w.diplomacy.treaties) {
    if (treaty.kind === 'alliance' && human(ctx, treaty.a) && human(ctx, treaty.b)) union(parent, treaty.a, treaty.b);
  }
  for (const coalition of w.diplomacy.coalitions) {
    const members = coalition.members.filter((id) => w.realms[id]?.alive && human(ctx, id)).sort((a, b) => a - b);
    for (let i = 1; i < members.length; i++) union(parent, members[0]!, members[i]!);
  }
  const groups = new Map<number, number[]>();
  for (const realm of w.realms) {
    if (!realm.alive || !human(ctx, realm.id)) continue;
    const key = find(parent, realm.id);
    const members = groups.get(key) ?? [];
    members.push(realm.id);
    groups.set(key, members);
  }
  return [...groups.values()].map((members) => members.sort((a, b) => a - b));
}

function scoreObjectives(ctx: SimContext, days: number): void {
  const world = ctx.world;
  const match = world.multiplayer!;
  const increment = days / DAYS_PER_YEAR * B.objectivePointsPerYear;
  for (const provinceId of match.objectiveProvinces) {
    const province = world.provinces[provinceId];
    if (!province || province.owner < 0 || province.owner !== province.controller || !world.realms[province.owner]?.alive || !human(ctx, province.owner)) continue;
    addScore(match.scores, province.owner, increment);
  }
}

interface Candidate {
  members: number[];
  score: number;
  target: number;
  margin: number;
  objectives: number;
  battleScore: number;
}

function candidates(ctx: SimContext): Candidate[] {
  const world = ctx.world;
  const match = world.multiplayer!;
  return victoryGroups(ctx).map((members) => {
    const score = members.reduce((sum, id) => sum + (match.scores[id] ?? 0), 0);
    const target = match.targetScore * Math.max(1, members.filter((id) => human(ctx, id)).length);
    const objectives = match.objectiveProvinces.filter((provinceId) => {
      const province = world.provinces[provinceId];
      return !!province && province.owner === province.controller && members.includes(province.owner);
    }).length;
    const battleScore = members.reduce((sum, id) => sum + (match.battleScores[id] ?? 0), 0);
    return { members, score, target, margin: score - target, objectives, battleScore };
  }).filter((candidate) => candidate.score >= candidate.target);
}

/** Returns null until a started multiplayer match reaches an eligible result. */
export function evaluateMultiplayerVictory(ctx: SimContext): VictoryState | null {
  const world = ctx.world;
  const match = world.multiplayer;
  if (!match?.matchStarted) return null;

  const scoredDays = Math.max(0, Math.floor((world.tick - match.startedTick) / TICKS_PER_DAY) -
    Math.floor((match.scoredThroughTick - match.startedTick) / TICKS_PER_DAY));
  if (scoredDays > 0) {
    scoreObjectives(ctx, scoredDays);
    match.scoredThroughTick = world.tick;
  }
  const elapsed = world.tick - match.startedTick;
  if (elapsed < match.preparationYears * YEAR_TICKS || elapsed < B.scoreCheckStartYear * YEAR_TICKS) return null;

  const qualified = candidates(ctx).sort((a, b) => b.margin - a.margin || b.objectives - a.objectives || b.battleScore - a.battleScore || a.members[0]! - b.members[0]!);
  const first = qualified[0];
  if (!first) return null;
  const second = qualified[1];
  const tied = second && first.margin === second.margin && first.objectives === second.objectives && first.battleScore === second.battleScore;
  return tied
    ? { kind: 'draw', winner: -1, tick: world.tick, participants: [] }
    : { kind: 'score', winner: first.members[0]!, tick: world.tick, participants: first.members };
}

/** Human alliance members entitled to a winning score event, excluding AI treaty partners. */
export function publicVictoryMembers(ctx: SimContext, winner: number): number[] {
  const group = victoryGroups(ctx).find((members) => members.includes(winner));
  return group ?? (winner >= 0 ? [winner] : []);
}
