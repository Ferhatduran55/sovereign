/**
 * Fog of war: what a realm actually knows.
 *
 * The browser build sends each client a filtered projection of the world, and this is
 * the filter. It exists for two reasons that point the same way:
 *
 * - **It is the game.** A strategy game where you can see the enemy's whole army
 *   across the map is a game of arithmetic, not of scouting. A player who cannot see
 *   where the enemy host is has to hold a reserve, which is the decision the campaign
 *   is built around.
 * - **It is the anticheat.** Roblox replicates what the server sends. Sending a
 *   province the player cannot see and relying on the client to hide it is not hiding
 *   it: any explorer or script reads it immediately. Fog that is enforced at *send*
 *   time cannot be bypassed by a modified client, because there is nothing to bypass.
 *
 * Visibility rules, in order of how much they matter:
 *
 *   1. You always see your own provinces.
 *   2. You see the provinces bordering yours — that is what a border garrison patrols.
 *   3. You see any province where one of your armies is standing, and the province it
 *      is marching to. An army reports what it can see.
 *   4. You see a province where a battle involving you is being fought.
 *   5. You see nothing else. Not enemy interiors, not enemy armies in the fog.
 *
 * `visibleTo` on each province is the cached answer, recomputed when armies move
 * rather than per frame: the frame goes out four times a second and the answer changes
 * a few times a day.
 */

import { WorldState, provinceOf } from "shared/types/world";
import { atWar } from "engine/ai/campaign";

/**
 * Recomputes every province's visibility from the current state of the world.
 *
 * Cost is O(provinces + edges + armies) — a few thousand operations on this map — and
 * it runs once per day, not per tick. The first version of this recomputed on every
 * replication frame, which is four times a second, which is four times a second more
 * than the answer changes.
 */
export function recomputeVisibility(w: WorldState): void {
  for (const p of w.provinces) {
    // Clearing by walking the array rather than assigning a new table keeps the
    // province record stable, so a save diff and the replication hash do not see churn.
    while (p.visibleTo.size() > 0) p.visibleTo.pop();
  }

  // 1 and 2: own ground and its border.
  for (const p of w.provinces) {
    if (p.realm < 0) continue;
    mark(p, p.realm);
    const neighbours = neighboursOfProvince(w, p);
    for (const nb of neighbours) {
      const q = provinceOf(w, nb);
      if (q !== undefined) mark(q, p.realm);
    }
  }

  // 3: armies report the province they stand in and the one they are marching to.
  for (const a of w.armies) {
    if (a.owner < 0) continue;
    const here = provinceOf(w, a.province);
    if (here !== undefined) mark(here, a.owner);
    if (a.destination >= 0) {
      const there = provinceOf(w, a.destination);
      if (there !== undefined) mark(there, a.owner);
    }
  }

  // 4: a battle is loud. Both sides see the ground they are fighting on, whoever owns
  // it -- which is what stops a player from being unable to watch their own war.
  for (const a of w.armies) {
    if (a.battle < 0) continue;
    const here = provinceOf(w, a.province);
    if (here === undefined) continue;
    for (const b of w.armies) {
      if (b.battle !== a.battle) continue;
      if (b.owner < 0) continue;
      mark(here, b.owner);
    }
  }
}

function mark(p: { visibleTo: Array<number> }, realm: number): void {
  if (p.visibleTo.indexOf(realm) < 0) p.visibleTo.push(realm);
}

/**
 * Neighbour ids of a province, resolved without depending on `engine/ai`.
 *
 * `engine/ai/campaign` owns the public `neighboursOf`, but it imports the economy and
 * the army model; this module is called from the replication path and should not drag
 * the whole AI in. The lookup is the same parallel-array scan as `provinceOf`.
 */
function neighboursOfProvince(w: WorldState, p: { id: number }): Array<number> {
  for (let i = 0; i < w.provinces.size(); i++) {
    if (w.provinces[i].id !== p.id) continue;
    const ns = w.neighbours[i];
    return ns === undefined ? [] : ns;
  }
  return [];
}

/** True when `realm` may see the province. */
export function canSee(p: { visibleTo: Array<number> }, realm: number): boolean {
  return p.visibleTo.indexOf(realm) >= 0;
}

/**
 * True when an army may be drawn for a realm.
 *
 * Own armies always. Enemy armies only when they stand on ground you can see. An army
 * in the fog is not merely hidden by the client — it is never sent, so a modified
 * client cannot find it.
 */
export function canSeeArmy(w: WorldState, army: { owner: number; province: number }, realm: number): boolean {
  if (army.owner === realm) return true;
  const p = provinceOf(w, army.province);
  if (p === undefined) return false;
  return canSee(p, realm);
}

/**
 * Provinces a realm could reasonably know about for diplomacy: the ones it borders.
 * Exported for the client's war target list, which must offer exactly the realms this
 * realm can actually reach.
 */
export function borderRealms(w: WorldState, realm: number): Array<number> {
  const seen: Array<number> = [];
  for (const p of w.provinces) {
    if (p.realm !== realm) continue;
    for (const nb of neighboursOfProvince(w, p)) {
      const q = provinceOf(w, nb);
      if (q === undefined) continue;
      if (q.realm < 0 || q.realm === realm) continue;
      if (seen.indexOf(q.realm) < 0) seen.push(q.realm);
    }
  }
  return seen;
}

/** Convenience for the AI and the UI: realms this realm is at war with. */
export function enemiesOf(w: WorldState, realm: number): Array<number> {
  const out: Array<number> = [];
  for (const r of w.realms) {
    if (r.id === realm || !r.alive) continue;
    if (atWar(w, realm, r.id)) out.push(r.id);
  }
  return out;
}
