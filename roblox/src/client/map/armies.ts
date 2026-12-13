/**
 * Army markers.
 *
 * An army on the strategic map is a banner and a number: a tall thin part in the
 * realm's colour, raised above the tile plane so it reads against the map, plus one
 * floating label with its strength. That is exactly as much as the player needs to
 * answer the only two questions a strategic map has to answer — where are my armies,
 * and how strong is the one coming at me — and nothing more, because a map covered in
 * unit models is a map nobody can read at a glance.
 *
 * Markers are pooled. An army is destroyed and raised often enough that allocating a
 * part pair per army would leave the client's part count growing over a long campaign;
 * a pool keeps it flat at the high-water mark.
 */

import { WORLD_TO_STUD } from "client/map/palette";
import { armyColor, stanceColor } from "client/map/palette";

export interface ArmyMarker {
  army: number;
  banner: Part;
  label: BillboardGui;
  text: TextLabel;
  /** Last drawn state, to skip work when nothing changed. */
  x: number;
  z: number;
  owner: number;
  stance: number;
  men: number;
}

export interface ArmyModel {
  markers: Map<number, ArmyMarker>;
  folder: Folder;
  /** Markers currently unused, kept for the next army raised. */
  free: Array<ArmyMarker>;
}

export function createArmyModel(parent: Instance): ArmyModel {
  const folder = new Instance("Folder");
  folder.Name = "SovereignArmies";
  folder.Parent = parent;
  return { markers: new Map<number, ArmyMarker>(), folder, free: [] };
}

function makeMarker(model: ArmyModel): ArmyMarker {
  const banner = new Instance("Part");
  banner.Name = "Army";
  banner.Anchored = true;
  banner.CanCollide = false;
  banner.Material = Enum.Material.Neon;
  banner.Size = new Vector3(14, 46, 14);
  banner.Transparency = 0.1;
  banner.Parent = model.folder;

  // A billboard rather than a surface label: it must stay readable from above at any
  // camera angle, and a SurfaceGui on a vertical part vanishes when seen from the top.
  const billboard = new Instance("BillboardGui");
  billboard.Name = "Strength";
  billboard.Size = new UDim2(0, 84, 0, 30);
  billboard.StudsOffset = new Vector3(0, 34, 0);
  billboard.AlwaysOnTop = true;
  billboard.MaxDistance = 2400;
  billboard.Parent = banner;

  const text = new Instance("TextLabel");
  text.Size = new UDim2(1, 0, 1, 0);
  text.BackgroundTransparency = 1;
  text.Font = Enum.Font.GothamBold;
  text.TextSize = 16;
  text.TextColor3 = Color3.fromRGB(240, 236, 228);
  text.TextStrokeTransparency = 0.4;
  text.Text = "";
  text.Parent = billboard;

  return { army: -1, banner, label: billboard, text, x: 0, z: 0, owner: -1, stance: -1, men: -1 };
}

/**
 * Updates markers from a frame.
 *
 * Armies are identified by id and the frame carries all of them, so the update is a
 * set difference: update the ones that are present and changed, return the unused ones
 * to the pool, and take new ones from it. Deleting the part on every disappearance and
 * creating a new one on every raise would be the obvious implementation and would leak
 * instance churn across a campaign.
 */
export function updateArmies(model: ArmyModel, armies: Array<number>): void {
  const seen = new Map<number, boolean>();
  const STRIDE = 11;
  for (let i = 0; i + STRIDE <= armies.size(); i += STRIDE) {
    const id = armies[i];
    const owner = armies[i + 1];
    const x = armies[i + 3];
    const z = armies[i + 4];
    const men = armies[i + 6];
    const stance = armies[i + 7];
    seen.set(id, true);

    let marker = model.markers.get(id);
    if (marker === undefined) {
      marker = model.free.size() > 0 ? (model.free.pop() as ArmyMarker) : makeMarker(model);
      marker.army = id;
      model.markers.set(id, marker);
      // Force a full redraw on reuse: the pooled marker still holds the dead army's
      // position and colour.
      marker.x = math.huge;
    }

    if (marker.x === x && marker.z === z && marker.owner === owner && marker.stance === stance && marker.men === men) {
      continue;
    }

    marker.banner.Position = new Vector3(x * WORLD_TO_STUD, 30, z * WORLD_TO_STUD);
    marker.banner.Color = stance === 4 || stance === 5 ? stanceColor(stance) : armyColor(owner);
    // The number is what the player reads; the stance is the colour's job. A siege and
    // a march both show men, because both are answered by "how many".
    marker.text.Text = men >= 1000 ? `${math.floor(men / 100) / 10}k` : `${men}`;
    marker.x = x;
    marker.z = z;
    marker.owner = owner;
    marker.stance = stance;
    marker.men = men;
  }

  // Return the markers of armies that are gone.
  const gone: Array<number> = [];
  for (const [id] of model.markers) {
    if (seen.get(id) !== true) gone.push(id);
  }
  for (const id of gone) {
    const marker = model.markers.get(id);
    if (marker === undefined) continue;
    marker.banner.Position = new Vector3(0, -500, 0);
    model.free.push(marker);
    model.markers.delete(id);
  }
}
