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

import { WORLD_TO_STUD, provinceColor, realmColour } from "client/map/palette";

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

/**
 * Province furniture: the castles, cities and trees that make a tile plane read as a
 * map rather than a spreadsheet.
 *
 * The first version of this map was 377 coloured rectangles and nothing else. It was
 * legible and it was *wrong*, in the way a board game with no pieces is wrong: every
 * province looked like every other province, so a capital and an empty field were the
 * same square of colour, and the only way to find a castle was to read the HUD.
 *
 * Three rules keep the furniture from becoming clutter:
 *
 *   - It is built once, from the first frame, and never rebuilt. Terrain does not
 *     change during a campaign, and a province's *kind* does not change either.
 *   - It is smaller than its tile and raised off the plane, so a tile's colour stays
 *     readable underneath. A model that covers its own tile trades one kind of noise
 *     for another.
 *   - It is welded into one Model per province so the client can hide all of it with
 *     one `Parent = nil` when the province falls into fog.
 */
export interface FurnitureModel {
  /** Province id -> the pieces standing on it. */
  pieces: Map<number, Model>;
}

/** How wide a map tile is, in studs, given the province frame. */
function tileStuds(provinces: Array<number>): number {
  return tileSize(provinces) * WORLD_TO_STUD;
}

function part(
  model: Model,
  size: Vector3,
  position: Vector3,
  color: Color3,
  material: Enum.Material,
  /** True when this part's colour is the owning realm's, so a change of owner repaints
   *  it. Stone, snow, tree trunks and water are not the realm's and never repaint. */
  tinted: boolean = false,
): void {
  const p = new Instance("Part");
  p.Anchored = true;
  p.CanCollide = false;
  p.CanQuery = false;
  p.CastShadow = false;
  p.Material = material;
  p.Size = size;
  p.Position = position;
  p.Color = color;
  // Remember what this part looked like before any realm tint, so a province changing
  // hands can be repainted exactly. Without it, repainting is one-way: the first
  // owner's tint would be baked into the "original" colour and every later owner would
  // compound on top of it.
  p.SetAttribute("baseColour", `${math.floor(color.R * 255)},${math.floor(color.G * 255)},${math.floor(color.B * 255)}`);
  p.SetAttribute("tinted", tinted);
  p.Parent = model;
}

/**
 * A castle: a keep, four corner towers, and a curtain wall.
 *
 * The silhouette is the point. Seen from the strategic camera a castle is a few dozen
 * pixels, so it has to be recognisable as *a castle* from the shape of its shadow and
 * the notches of its towers, not from detail nobody can see.
 */
function buildCastle(size: number, base: Vector3, tint: Color3): Model {
  const model = new Instance("Model");
  model.Name = "Castle";
  const s = size * 0.34;
  const h = size * 0.5;
  part(model, new Vector3(s, h * 0.7, s), base.add(new Vector3(0, h * 0.35, 0)), tint, Enum.Material.Slate, true);
  part(model, new Vector3(s * 0.55, h * 1.5, s * 0.55), base.add(new Vector3(0, h * 0.75, 0)), tint.Lerp(Color3.fromRGB(255, 255, 255), 0.15), Enum.Material.Slate, true);
  const corner = s * 0.44;
  for (const [dx, dz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    part(
      model,
      new Vector3(corner, h * 1.15, corner),
      base.add(new Vector3(dx * s * 0.42, h * 0.575, dz * s * 0.42)),
      tint,
      Enum.Material.Slate,
      true,
    );
  }
  return model;
}

/** A city: a cluster of houses with one tall spire, so it is not a castle. */
function buildCity(size: number, base: Vector3, tint: Color3): Model {
  const model = new Instance("Model");
  model.Name = "City";
  const s = size * 0.3;
  const h = size * 0.42;
  const offs: Array<[number, number, number]> = [
    [-0.4, -0.3, 0.7],
    [0.35, -0.35, 0.55],
    [-0.3, 0.4, 0.6],
    [0.4, 0.35, 0.8],
  ];
  for (const [dx, dz, scale] of offs) {
    const w = s * 0.5 * scale;
    part(
      model,
      new Vector3(w, h * scale, w),
      base.add(new Vector3(dx * s, (h * scale) / 2, dz * s)),
      tint,
      Enum.Material.Concrete,
      true,
    );
  }
  // The spire is a landmark, not a flag: it keeps its warm colour whoever holds the
  // city, so a capital is findable from any realm's perspective.
  part(
    model,
    new Vector3(s * 0.26, h * 2.1, s * 0.26),
    base.add(new Vector3(0, h * 1.05, 0)),
    tint.Lerp(Color3.fromRGB(255, 236, 190), 0.35),
    Enum.Material.Neon,
  );
  return model;
}

/** A village: three low huts and nothing that reads as a fortress. */
function buildVillage(size: number, base: Vector3, tint: Color3): Model {
  const model = new Instance("Model");
  model.Name = "Village";
  const s = size * 0.26;
  const h = size * 0.24;
  for (const [dx, dz] of [[-0.5, 0], [0.45, 0.25], [0, -0.5]]) {
    part(
      model,
      new Vector3(s * 0.6, h, s * 0.6),
      base.add(new Vector3(dx * s, h / 2, dz * s)),
      tint.Lerp(Color3.fromRGB(120, 95, 70), 0.4),
      Enum.Material.Wood,
      true,
    );
  }
  return model;
}

/**
 * Terrain, as objects rather than colour.
 *
 * A mountain province and a hill province differ by 0.14 of a colour tint, which is
 * invisible on a small tile. Actual geometry is not: a ridge is a ridge from any angle.
 * Forest gets trees for the same reason, and because trees are the cheapest way to make
 * a map look inhabited.
 */
function buildTerrain(size: number, base: Vector3, terrain: number): Model | undefined {
  if (terrain === 3) {
    // Mountain: three ragged peaks.
    const model = new Instance("Model");
    model.Name = "Mountains";
    const peaks: Array<[number, number, number]> = [
      [0, 0, 1],
      [-0.34, 0.22, 0.68],
      [0.32, -0.26, 0.6],
    ];
    for (const [dx, dz, scale] of peaks) {
      const h = size * 0.62 * scale;
      const p = new Instance("Part");
      p.Anchored = true;
      p.CanCollide = false;
      p.CanQuery = false;
      p.CastShadow = true;
      p.Material = Enum.Material.Rock;
      p.Size = new Vector3(size * 0.3 * scale, h, size * 0.3 * scale);
      p.Position = base.add(new Vector3(dx * size, h / 2, dz * size));
      // A block rotated 45 degrees reads as a diamond; two of them stacked read as a
      // rough peak, which is enough at this distance and costs two parts.
      p.CFrame = new CFrame(p.Position).mul(CFrame.Angles(0, math.rad(45), 0));
      p.Color = Color3.fromRGB(138, 134, 126);
      p.Parent = model;
      const cap = new Instance("Part");
      cap.Anchored = true;
      cap.CanCollide = false;
      cap.CanQuery = false;
      cap.CastShadow = true;
      cap.Material = Enum.Material.Snow;
      cap.Size = new Vector3(size * 0.17 * scale, h * 0.3, size * 0.17 * scale);
      cap.CFrame = new CFrame(base.add(new Vector3(dx * size, h * 0.86, dz * size))).mul(
        CFrame.Angles(0, math.rad(45), 0),
      );
      cap.Color = Color3.fromRGB(238, 240, 245);
      cap.Parent = model;
    }
    return model;
  }
  if (terrain === 2) {
    // Hill: one squat mound, no snow. Visibly less than a mountain.
    const model = new Instance("Model");
    model.Name = "Hills";
    const h = size * 0.2;
    const p = new Instance("Part");
    p.Anchored = true;
    p.CanCollide = false;
    p.CanQuery = false;
    p.CastShadow = true;
    p.Material = Enum.Material.Grass;
    p.Size = new Vector3(size * 0.55, h, size * 0.55);
    p.CFrame = new CFrame(base.add(new Vector3(0, h / 2, 0))).mul(
      CFrame.Angles(0, math.rad(30), 0),
    );
    p.Color = Color3.fromRGB(96, 118, 74);
    p.Parent = model;
    return model;
  }
  if (terrain === 5 || terrain === 6) {
    // Forest and swamp: trees. Swamp trees are shorter and sickly, which is the only
    // distinction the map needs to make between the two at this scale.
    const swamp = terrain === 6;
    const model = new Instance("Model");
    model.Name = swamp ? "Swamp" : "Forest";
    const count = swamp ? 3 : 5;
    const h = size * (swamp ? 0.3 : 0.42);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * math.pi * 2;
      const r = size * 0.3;
      const x = base.X + math.cos(a) * r;
      const z = base.Z + math.sin(a) * r;
      const trunk = new Instance("Part");
      trunk.Anchored = true;
      trunk.CanCollide = false;
      trunk.CanQuery = false;
      trunk.CastShadow = false;
      trunk.Material = Enum.Material.Wood;
      trunk.Size = new Vector3(size * 0.06, h * 0.5, size * 0.06);
      trunk.Position = new Vector3(x, base.Y + h * 0.25, z);
      trunk.Color = Color3.fromRGB(74, 58, 44);
      trunk.Parent = model;
      const canopy = new Instance("Part");
      canopy.Anchored = true;
      canopy.CanCollide = false;
      canopy.CanQuery = false;
      canopy.CastShadow = false;
      canopy.Material = Enum.Material.Grass;
      canopy.Shape = Enum.PartType.Ball;
      canopy.Size = new Vector3(size * 0.26, h * 0.62, size * 0.26);
      canopy.Position = new Vector3(x, base.Y + h * 0.72, z);
      canopy.Color = swamp ? Color3.fromRGB(70, 88, 58) : Color3.fromRGB(58, 96, 52);
      canopy.Parent = model;
    }
    return model;
  }
  return undefined;
}

/**
 * Builds the standing scenery for every province in the frame.
 *
 * Ordered so that a province's *kind* wins over its terrain: a castle on a mountain is
 * a castle, because that is the thing the player can attack. Terrain is only drawn
 * where it is not already implied by a structure.
 */
export function buildFurniture(provinces: Array<number>, parent: Instance): FurnitureModel {
  const folder = new Instance("Folder");
  folder.Name = "SovereignFurniture";
  folder.Parent = parent;

  const pieces = new Map<number, Model>();
  const size = tileStuds(provinces);
  const STRIDE = 8;
  for (let i = 0; i + STRIDE <= provinces.size(); i += STRIDE) {
    const id = provinces[i];
    const realm = provinces[i + 1];
    const x = provinces[i + 2] * WORLD_TO_STUD;
    const z = provinces[i + 3] * WORLD_TO_STUD;
    const kind = provinces[i + 6];
    const terrain = provinces[i + 7];

    // Slightly above the tile so the base of every structure is visible rather than
    // z-fighting with the plane it stands on.
    const base = new Vector3(x, 0.6, z);
    const tint = realm >= 0 ? realmColour(realm) : Color3.fromRGB(120, 116, 108);

    let model: Model | undefined;
    if (kind === 2) model = buildCastle(size, base, tint);
    else if (kind === 1) model = buildCity(size, base, tint);
    else if (kind === 3) model = buildVillage(size, base, tint);

    const terrainModel = buildTerrain(size, base, terrain);
    if (model !== undefined && terrainModel !== undefined) {
      // Both. The structure goes in front of the terrain rather than replacing it: a
      // forest province with a castle is a castle *in* a forest.
      for (const child of terrainModel.GetChildren()) child.Parent = model;
      terrainModel.Destroy();
    } else if (model === undefined) {
      model = terrainModel;
    }

    if (model !== undefined) {
      model.Parent = folder;
      model.Name = `Province${id}`;
      pieces.set(id, model);
    }
  }

  return { pieces };
}

/**
 * Shows, hides and recolours the scenery after a frame.
 *
 * Fog is the reason this exists at all. A fogged province must not show its castle's
 * realm colour, and a province whose owner changed must change colour -- but the
 * geometry itself never changes, so the whole update is a visibility flip and a tint
 * write on pieces that are already there.
 */
export function updateFurniture(
  model: FurnitureModel,
  provinces: Array<number>,
  realmColours: (realm: number) => Color3,
): number {
  let changed = 0;
  const STRIDE = 8;
  for (let i = 0; i + STRIDE <= provinces.size(); i += STRIDE) {
    const id = provinces[i];
    const realm = provinces[i + 1];
    const visible = realm >= 0;
    const piece = model.pieces.get(id);
    if (piece === undefined) continue;
    if (piece.Parent === undefined) continue;
    const shouldShow = visible;
    if (shouldShow === false && piece.Parent !== undefined) {
      // Keep the model in the folder but shrink it out of sight: reparenting 377 models
      // every frame is exactly the cost this whole renderer is built to avoid.
      if (piece.GetAttribute("hidden") !== true) {
        piece.SetAttribute("hidden", true);
        for (const child of piece.GetChildren()) {
          if (child.IsA("BasePart")) child.Transparency = 1;
        }
        changed += 1;
      }
      continue;
    }
    if (piece.GetAttribute("hidden") === true) {
      piece.SetAttribute("hidden", false);
      for (const child of piece.GetChildren()) {
        if (child.IsA("BasePart")) child.Transparency = 0;
      }
      changed += 1;
    }
    if (piece.GetAttribute("realm") === realm) continue;
    piece.SetAttribute("realm", realm);
    // Repaint from the remembered original, never from the current colour: the second
    // owner's tint must be as strong as the first's, not a coat over it.
    const tint = realmColours(realm);
    for (const child of piece.GetChildren()) {
      if (!child.IsA("BasePart")) continue;
      // Only repaint what has a remembered original; snow caps and tree trunks carry
      // no realm identity and must not drift toward a realm colour.
      const original = child.GetAttribute("baseColour");
      if (!typeIs(original, "string")) continue;
      const [r, g, b] = string.split(original, ",");
      const base = Color3.fromRGB(tonumber(r) ?? 200, tonumber(g) ?? 200, tonumber(b) ?? 200);
      child.Color = child.GetAttribute("tinted") === true ? base.Lerp(tint, 0.5) : base;
    }
    changed += 1;
  }
  return changed;
}
