/**
 * Battle vocabulary shared by the simulation, the army model and the client.
 *
 * These two declarations used to live in `engine/combat/battle`, which meant
 * `shared/types/army` had to import from `engine` — the one direction the layering
 * rules forbid. The client draws unit blocks and the army table stores them, so the
 * vocabulary belongs in `shared` and the engine imports it like everyone else.
 */

import type { UnitType } from "data/units";

/** Which line of battle a unit block fights on. */
export type Line = "left" | "center" | "right" | "vanguard" | "rear";

/** The five lines in the order the AI assigns them, centre first. */
export const BATTLE_LINES: Array<Line> = ["center", "left", "right", "vanguard", "rear"];

/** One block of a like-typed unit inside an army. */
export interface UnitSlot {
  type: UnitType;
  count: number;
  /** 0..1, gained from surviving battles; multiplies attack and defence. */
  xp: number;
  line: Line;
}
