/**
 * Map colour, and the one number that sets the scale of the whole game.
 *
 * `WORLD_TO_STUD` is the conversion between the simulation's world units and Roblox
 * studs. The simulation is unit-agnostic — a province is at (1200, 800) and a road is
 * 42 units a day, because the browser build works in its own units — but Roblox needs
 * studs, and the choice of conversion decides whether the map is a tabletop or a
 * country.
 *
 * Measured, not assumed: seed 123456 at 464 target provinces produces a 377-province
 * map spanning 1,281 x 1,275 world units. The first value here, 0.6, was chosen from a
 * guess that the map spanned 2,600 units — it actually shrank the whole continent to a
 * 769-stud board with 3.6-stud tiles, which is smaller than one Roblox character. The
 * map must be big enough that a province reads as a place: at 3.2 the continent is
 * ~4,100 studs and a tile is 19 studs, which is about two character widths.
 *
 * Roblox's practical ceiling for a well-behaved part is a few thousand studs from
 * origin, so 4,100 is the top of the useful range and gives the camera something to
 * pull back over.
 */
export const WORLD_TO_STUD = 3.2;

/** Realm colours, chosen to stay distinguishable on a dark map in low contrast. */
const REALM_COLORS: ReadonlyArray<[number, number, number]> = [
  [176, 68, 58], // crimson
  [64, 108, 172], // cobalt
  [96, 148, 74], // moss
  [186, 142, 52], // ochre
  [122, 82, 152], // violet
  [58, 140, 140], // teal
  [150, 92, 60], // umber
  [92, 100, 112], // slate
];

/** Unclaimed ground: a grey that reads as "nobody's" rather than "a ninth realm". */
const UNOWNED: [number, number, number] = [78, 74, 68];

/**
 * Ground a realm cannot see.
 *
 * Deliberately dark and desaturated so it reads as an absence of information rather
 * than as a ninth realm: fogged tiles keep their terrain shape (a mountain is still
 * shaped like a mountain) but lose all ownership colour. The distinction matters
 * because a player who cannot tell fog from neutral ground will order an army into
 * a war they could not see coming.
 */
const FOG: [number, number, number] = [26, 27, 31];

/**
 * Darkens or lightens a colour by a fraction, used to show terrain without changing
 * the realm hue. A player must be able to read *whose* province it is at a glance; the
 * terrain is secondary information and must not camouflage the owner.
 */
function shade(rgb: [number, number, number], amount: number): [number, number, number] {
  return [
    math.clamp(math.floor(rgb[0] * (1 + amount)), 0, 255),
    math.clamp(math.floor(rgb[1] * (1 + amount)), 0, 255),
    math.clamp(math.floor(rgb[2] * (1 + amount)), 0, 255),
  ];
}

/** Terrain tint. Rough ground is lighter, water-adjacent ground darker. */
function terrainTint(terrain: number): number {
  if (terrain === 3) return 0.32; // mountain
  if (terrain === 2) return 0.18; // hill
  if (terrain === 5) return -0.1; // forest
  if (terrain === 6) return -0.2; // swamp
  if (terrain === 4) return 0.24; // desert
  if (terrain === 0) return -0.35; // sea, drawn only if a province somehow sits on it
  return 0;
}

/**
 * The colour of a province tile.
 *
 * `realm` is -1 for both unclaimed ground and fog -- the server sends the same value
 * for both, because a realm it cannot see is indistinguishable from one that has no
 * owner. `known` is the distinction: a fogged province is dark and uncoloured, while
 * unclaimed but visible ground shows as grey.
 */
export function provinceColor(realm: number, kind: number, terrain: number, known: boolean = true): Color3 {
  if (!known) {
    const [fr, fg, fb] = shade(FOG, terrainTint(terrain) * 0.5);
    return Color3.fromRGB(fr, fg, fb);
  }
  const base: [number, number, number] = realm >= 0 && realm < REALM_COLORS.size() ? REALM_COLORS[realm] : UNOWNED;
  // Capitals and fortresses are lighter, so the eye finds the strategic points without
  // reading a legend.
  const kindBonus = kind === 1 ? 0.22 : kind === 2 ? 0.12 : 0;
  const [r, g, b] = shade(base, terrainTint(terrain) + kindBonus);
  return Color3.fromRGB(r, g, b);
}

/** Colour for an army banner: the owning realm's colour, brightened. */
/** A realm's flat colour, for anything that is not a province tile. */
export function realmColour(realm: number): Color3 {
  if (realm < 0 || realm >= REALM_COLORS.size()) return Color3.fromRGB(UNOWNED[0], UNOWNED[1], UNOWNED[2]);
  const [r, g, b] = REALM_COLORS[realm];
  return Color3.fromRGB(r, g, b);
}

export function armyColor(realm: number): Color3 {
  const base: [number, number, number] = realm >= 0 && realm < REALM_COLORS.size() ? REALM_COLORS[realm] : UNOWNED;
  const [r, g, b] = shade(base, 0.45);
  return Color3.fromRGB(r, g, b);
}

/** Colour of an army marker by stance, because a routing army must look like one. */
export function stanceColor(stance: number): Color3 {
  if (stance === 5) return Color3.fromRGB(0.55, 0.22, 0.18); // rout: dark red
  if (stance === 3) return Color3.fromRGB(0.62, 0.5, 0.26); // siege: brass
  if (stance === 4) return Color3.fromRGB(0.78, 0.3, 0.24); // battle: bright red
  if (stance === 1) return Color3.fromRGB(0.86, 0.86, 0.9); // march: white
  return Color3.fromRGB(0.7, 0.7, 0.72);
}
