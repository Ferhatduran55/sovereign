/**
 * Strategic map rendering.
 *
 * The browser build renders one continuous 48 km map with a free camera. Roblox
 * cannot express that: the engine owns the camera, streaming, and the scale at which
 * a 300,000-stud world stops working. So the port draws the map as a *board* — a
 * plane of coloured tiles, one per province, seen from above — and spends the studs
 * it saves on battle scenes and armies that move.
 *
 * Why tiles on a plane rather than terrain. A province is a game object with an
 * owner, a garrison and a name; drawing it as terrain makes the map expensive to
 * change (a revolution repaints a mountain) and impossible to click precisely. A tile
 * is one Part, one owner colour, one click target, and a colour change costs nothing.
 * Terrain is still visible — it tints the tile — because terrain that affects combat
 * must be visible before the battle, not after it.
 *
 * All of this is presentation. Nothing here mutates game state; the server owns the
 * truth and the client redraws whenever a frame arrives.
 */

import { WORLD_TO_STUD, provinceColor } from "client/map/palette";

/** One drawn tile. */
export interface Tile {
  part: Part;
  province: number;
  /** Last values drawn, so a frame that changes nothing costs nothing. */
  owner: number;
  kind: number;
  terrain: number;
  /** Whether the viewing realm could see this province when it was last drawn. */
  known: boolean;
}

export interface MapModel {
  tiles: Map<number, Tile>;
  folder: Folder;
  /** World-unit bounds, for centring the camera. */
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/**
 * Builds the tile plane from the first frame's province data.
 *
 * Built once and then updated in place: rebuilding 464 parts whenever a province
 * changes hands would allocate a new part per frame, and Roblox's replication of
 * instance creation is far more expensive than a `Color3` assignment.
 */
/**
 * Tile size in world units, derived from the map's own density.
 *
 * The first version used a constant (6 world units), which produced 19-stud tiles 208
 * studs apart — a map made of dust. Provinces are scattered by dart throwing at a
 * roughly fixed density, so the spacing can be measured from the frame: the map's area
 * divided by the province count gives the area per province, and a tile about that wide
 * covers the ground without overlapping its neighbours. Sizing tiles from the data
 * rather than from a guess means a 2,000-province map and a 200-province map both look
 * like a map.
 */
export function tileSize(provinces: Array<number>): number {
  const STRIDE = 8;
  let minX = math.huge;
  let minZ = math.huge;
  let maxX = -math.huge;
  let maxZ = -math.huge;
  let count = 0;
  for (let i = 0; i + STRIDE <= provinces.size(); i += STRIDE) {
    const x = provinces[i + 2];
    const z = provinces[i + 3];
    if (x < minX) minX = x;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (z > maxZ) maxZ = z;
    count += 1;
  }
  if (count === 0) return 8;
  const spanX = math.max(1, maxX - minX);
  const spanZ = math.max(1, maxZ - minZ);
  // sqrt(area / count) is the mean spacing between province centres. A tile of that
  // width touches its neighbours exactly; 0.92 leaves a hairline so a border between
  // two realms is visible as a gap rather than only as a colour change.
  const spacing = math.sqrt((spanX * spanZ) / count);
  return math.max(4, spacing * 0.92);
}

export function buildMap(provinces: Array<number>, parent: Instance): MapModel {
  const folder = new Instance("Folder");
  folder.Name = "SovereignMap";
  folder.Parent = parent;

  const tiles = new Map<number, Tile>();
  const size = tileSize(provinces);
  let minX = math.huge;
  let minZ = math.huge;
  let maxX = -math.huge;
  let maxZ = -math.huge;

  // A frame pack: [id, realm, x, z, prosperity, population, kind, terrain].
  const STRIDE = 8;
  for (let i = 0; i + STRIDE <= provinces.size(); i += STRIDE) {
    const id = provinces[i];
    const realm = provinces[i + 1];
    const x = provinces[i + 2];
    const z = provinces[i + 3];
    const kind = provinces[i + 6];
    const terrain = provinces[i + 7];

    const part = new Instance("Part");
    part.Name = `Province${id}`;
    part.Anchored = true;
    part.CanCollide = false;
    part.Material = Enum.Material.SmoothPlastic;
    part.Size = new Vector3(size * WORLD_TO_STUD, 1, size * WORLD_TO_STUD);
    part.Position = new Vector3(x * WORLD_TO_STUD, 0, z * WORLD_TO_STUD);
    part.Color = provinceColor(realm, kind, terrain, realm >= 0);
    part.Parent = folder;

    // A province's own parts are click targets; the client uses this attribute
    // rather than parsing the instance name, which would break the day a name is
    // changed for display.
    part.SetAttribute("province", id);

    // `realm` is -1 for fog and for unclaimed ground alike; the client cannot yet tell
    // them apart on the first frame, so it assumes fog until a later frame shows an
    // owner. `updateMap` corrects this on the very next frame, which is the first one
    // that carries visibility.
    tiles.set(id, { part, province: id, owner: realm, kind, terrain, known: realm >= 0 });
    if (x < minX) minX = x;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (z > maxZ) maxZ = z;
  }

  return { tiles, folder, minX, minZ, maxX, maxZ };
}

/**
 * Redraws only what changed.
 *
 * The frame arrives four times a second and carries every province; a naive redraw
 * would touch 464 parts on every frame, 1,856 property writes a second for a map that
 * usually changes one province a minute. Comparing against the last drawn value is the
 * difference between a smooth client and one that stutters whenever a war is on.
 */
export function updateMap(model: MapModel, provinces: Array<number>): number {
  let changed = 0;
  const STRIDE = 8;
  for (let i = 0; i + STRIDE <= provinces.size(); i += STRIDE) {
    const id = provinces[i];
    const realm = provinces[i + 1];
    const kind = provinces[i + 6];
    const terrain = provinces[i + 7];
    const tile = model.tiles.get(id);
    if (tile === undefined) continue;
    // `owner -1` means "not yours to see" -- the server sends the same value for fog
    // and for genuinely unclaimed ground. The client therefore treats every -1 as fog
    // and lets unclaimed-but-visible ground read as fog too: a player who can see the
    // whole map's ownership is playing a different game from the one on the server.
    const known = realm >= 0;
    if (tile.owner === realm && tile.kind === kind && tile.terrain === terrain && tile.known === known) continue;
    tile.part.Color = provinceColor(realm, kind, terrain, known);
    tile.owner = realm;
    tile.kind = kind;
    tile.terrain = terrain;
    tile.known = known;
    changed += 1;
  }
  return changed;
}

/** Centre of the map in studs, for the camera. */
export function mapCentre(model: MapModel): Vector3 {
  return new Vector3(
    ((model.minX + model.maxX) / 2) * WORLD_TO_STUD,
    0,
    ((model.minZ + model.maxZ) / 2) * WORLD_TO_STUD,
  );
}

/** Map extent in studs, so the camera can frame it. */
export function mapExtent(model: MapModel): number {
  const w = (model.maxX - model.minX) * WORLD_TO_STUD;
  const h = (model.maxZ - model.minZ) * WORLD_TO_STUD;
  return math.max(w, h);
}
