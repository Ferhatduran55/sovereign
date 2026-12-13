/**
 * Culture identifiers.
 *
 * Lives in `shared` because both `data` (the roster table) and `shared/types`
 * (the realm shape) name it, and the layer rule is shared -> nothing, data ->
 * shared. The union used to sit in `data/cultures.ts`, which forced `shared` to
 * import `data`; that is an inverted dependency and the architecture check
 * reports it.
 */

export type CultureId = "feudal" | "anatolian" | "steppe" | "maritime" | "nordic" | "desert" | "imperial" | "highland";

export const CULTURE_IDS: ReadonlyArray<CultureId> = [
  "feudal",
  "anatolian",
  "steppe",
  "maritime",
  "nordic",
  "desert",
  "imperial",
  "highland",
];
