/**
 * Client entry point.
 *
 * The client owns no game state. It receives frames, keeps the last one, and draws.
 * Every interaction becomes a request; if the server disagrees, the next frame wins.
 * That is the same discipline the browser build enforces with its ClientWorld mirror,
 * and it is what makes a modified client harmless.
 *
 * Composition, in the order it matters:
 *
 *   1. **The map.** Built from the first frame's province list, updated in place after
 *      that. It is the only thing on screen at all times and the only click target.
 *   2. **The armies.** Banners over the tiles, moved by every frame. A player reads the
 *      map through them: an army not drawn is an army the player does not have.
 *   3. **The HUD.** Date, speed, selection, province. It never holds state the server
 *      does not also hold — `selected` is the client's own cursor, not the game's.
 *   4. **The camera.** Fixed strategic angle looking down the map. Roblox's default
 *      camera would put the player inside a tile; this build has no close-up play yet,
 *      so the camera is a controlled top-down view rather than a free one.
 *
 * The order flow is: click an army of your realm to select it, click a province to
 * march there. The server validates and replies, and the reply is shown in the status
 * line — a refused order that vanishes silently is indistinguishable from a broken
 * client.
 */

import { TICKS_PER_DAY, yearOf } from "shared/types/clock";
import {
  buildFurniture,
  buildMap,
  FurnitureModel,
  mapCentre,
  mapExtent,
  updateFurniture,
  updateMap,
  MapModel,
} from "client/map/renderer";
import { createArmyModel, updateArmies, ArmyModel } from "client/map/armies";
import {
  createDiplomacyPanel,
  createHud,
  createLobbyPanel,
  DiplomacyPanel,
  LobbyPanel,
  RealmRow,
  Hud,
} from "client/hud/hud";
import { realmColour, WORLD_TO_STUD } from "client/map/palette";

const remotesFolder = game.GetService("ReplicatedStorage").WaitForChild("SovereignRemotes") as Folder;
const worldFrame = remotesFolder.WaitForChild("WorldFrame") as RemoteEvent;
const requestSpeed = remotesFolder.WaitForChild("RequestSpeed") as RemoteEvent;
const requestOrder = remotesFolder.WaitForChild("RequestOrder") as RemoteEvent;
const orderReply = remotesFolder.WaitForChild("OrderReply") as RemoteEvent;
const assignment = remotesFolder.WaitForChild("Assignment") as RemoteEvent;
const requestDiplomacy = remotesFolder.WaitForChild("RequestDiplomacy") as RemoteEvent;
const diplomacyReply = remotesFolder.WaitForChild("DiplomacyReply") as RemoteEvent;
const requestLobby = remotesFolder.WaitForChild("RequestLobby") as RemoteEvent;
const lobbyUpdate = remotesFolder.WaitForChild("LobbyUpdate") as RemoteEvent;

/** A frame flattened into what the client draws. See `broadcastWorld`. */
interface Frame {
  tick: number;
  paused: boolean;
  speed: number;
  realms: Array<number>;
  provinces: Array<number>;
  armies: Array<number>;
  /** Flat triples: a, b, startedYear. */
  wars: Array<number>;
  /** The calendar year the campaign opened in, as the lobby voted. */
  startYear: number;
  /** Realm ids whose border the viewer touches. */
  borders: Array<number>;
}

const PROVINCE_STRIDE = 8;
const ARMY_STRIDE = 11;

let lastFrame: Frame | undefined;
let mapModel: MapModel | undefined;
let armyModel: ArmyModel | undefined;
let furniture: FurnitureModel | undefined;
let hud: Hud | undefined;
let diplomacy: DiplomacyPanel | undefined;
let lobby: LobbyPanel | undefined;
/** The realm this client was assigned by the server, learned from its own armies. */
let myRealm = -1;

const player = game.GetService("Players").LocalPlayer;
const playerGui = player.WaitForChild("PlayerGui");

// ── camera ────────────────────────────────────────────────────────────────
const camera = game.GetService("Workspace").CurrentCamera;
if (camera !== undefined) {
  camera.CameraType = Enum.CameraType.Scriptable;
  // The world generates on the server, which takes a moment, and the map is built from
  // the first frame. Until then the camera has to point *somewhere*: the default camera
  // sits at the origin looking at nothing, which reads as a broken game rather than a
  // loading one.
  camera.CFrame = CFrame.lookAt(new Vector3(0, 2400, 2600), new Vector3(0, 0, 0));
}

function frameCamera(centre: Vector3, extent: number): void {
  if (camera === undefined) return;
  // A 70-degree field of view sees about 1.4x its height at the distance of the
  // subject, so a map of `extent` studs needs roughly that much altitude, with a
  // little margin for the HUD down the sides.
  const altitude = extent * 0.85;
  camera.CFrame = CFrame.lookAt(new Vector3(centre.X, altitude, centre.Z + extent * 0.42), centre);
}

const lighting = game.GetService("Lighting");
lighting.Ambient = Color3.fromRGB(64, 60, 54);
lighting.OutdoorAmbient = Color3.fromRGB(80, 76, 68);
lighting.Brightness = 2;

// ── diplomacy panel ───────────────────────────────────────────────────────
function buildDiplomacy(): void {
  diplomacy = createDiplomacyPanel(playerGui, {
    onWar: (target: number) => requestDiplomacy.FireServer("war", target),
    onPeace: (target: number) => requestDiplomacy.FireServer("peace", target),
    onAccept: (target: number) => requestDiplomacy.FireServer("accept", target),
  });
}

// ── HUD ───────────────────────────────────────────────────────────────────
hud = createHud(playerGui, {
  onOrder: (armyId: number, provinceId: number) => requestOrder.FireServer(armyId, provinceId),
  onSpeed: (speed: number) => requestSpeed.FireServer(speed),
});
buildDiplomacy();

// ── lobby ─────────────────────────────────────────────────────────────────
lobby = createLobbyPanel(playerGui, {
  onPropose: (year: number) => requestLobby.FireServer("year", year),
  onStart: () => requestLobby.FireServer("start"),
});

lobbyUpdate.OnClientEvent.Connect(
  (
    phase: string,
    proposals: Array<number>,
    leadingYear: number,
    chosenYear: number,
    canStart: boolean,
    hostRealm: number,
    playerCount: number,
    claimedCount: number,
  ) => {
    lobby?.update(
      phase,
      proposals,
      leadingYear,
      chosenYear,
      canStart,
      hostRealm,
      playerCount,
      claimedCount,
      myRealm,
    );
    // The lobby panel owns the screen until the campaign opens; once it closes, the HUD
    // is what the player reads.
    if (phase === "playing" && hud !== undefined) hud.status(`${chosenYear} · the campaign has begun`);
  },
);

const diplomacyButton = new Instance("TextButton");
diplomacyButton.Name = "DiplomacyToggle";
diplomacyButton.AnchorPoint = new Vector2(1, 0);
diplomacyButton.Position = new UDim2(1, -16, 0, 16);
diplomacyButton.Size = new UDim2(0, 132, 0, 32);
diplomacyButton.BackgroundColor3 = Color3.fromRGB(23, 19, 15);
diplomacyButton.BackgroundTransparency = 0.2;
diplomacyButton.BorderSizePixel = 0;
diplomacyButton.Font = Enum.Font.GothamBold;
diplomacyButton.TextSize = 14;
diplomacyButton.TextColor3 = Color3.fromRGB(196, 156, 74);
diplomacyButton.Text = "diplomacy";
diplomacyButton.Parent = playerGui;
diplomacyButton.MouseButton1Click.Connect(() => {
  if (diplomacy === undefined) return;
  if (diplomacy.isOpen()) diplomacy.close();
  else diplomacy.open();
});

// ── loading ───────────────────────────────────────────────────────────────
// The server generates ~580 provinces before it sends anything. On a cold server that
// is a few hundred milliseconds, but a player staring at an empty sky has no way to
// tell that from a game that failed to load, so the wait is stated rather than implied.
const loading = new Instance("ScreenGui");
loading.Name = "SovereignLoading";
loading.IgnoreGuiInset = true;
loading.ResetOnSpawn = false;
loading.Parent = playerGui;

const loadingText = new Instance("TextLabel");
loadingText.BackgroundColor3 = Color3.fromRGB(18, 16, 14);
loadingText.BackgroundTransparency = 0;
loadingText.BorderSizePixel = 0;
loadingText.Size = new UDim2(1, 0, 1, 0);
loadingText.Font = Enum.Font.GothamBold;
loadingText.TextSize = 20;
loadingText.TextColor3 = Color3.fromRGB(196, 156, 74);
loadingText.Text = "SOVEREIGN\nraising the world…";
loadingText.TextScaled = false;
loadingText.Parent = loading;

function doneLoading(): void {
  loading.Destroy();
}

// ── frame handling ────────────────────────────────────────────────────────
worldFrame.OnClientEvent.Connect(
  (
    tick: number,
    paused: boolean,
    speed: number,
    realms: Array<number>,
    provinces: Array<number>,
    armies: Array<number>,
    wars: Array<number>,
    borders: Array<number>,
    startYear: number,
  ) => {
    lastFrame = { tick, startYear, paused, speed, realms, provinces, armies, wars, borders };
    if (loading.Parent !== undefined) doneLoading();

    if (mapModel === undefined) {
      const workspace = game.GetService("Workspace");
      mapModel = buildMap(provinces, workspace);
      // Scenery is built once from the first frame: terrain and province kind never
      // change during a campaign, so the geometry is static and only its tint moves.
      furniture = buildFurniture(provinces, workspace);
      frameCamera(mapCentre(mapModel), mapExtent(mapModel));
    } else {
      updateMap(mapModel, provinces);
    }
    if (furniture !== undefined) updateFurniture(furniture, provinces, realmColour);

    if (armyModel === undefined) {
      armyModel = createArmyModel(game.GetService("Workspace"));
    }
    updateArmies(armyModel, armies);

    const provinceCount = provinces.size() / PROVINCE_STRIDE;
    const armyCount = armies.size() / ARMY_STRIDE;
    let myProvinces = 0;
    if (myRealm >= 0) {
      for (let i = 0; i < provinces.size(); i += PROVINCE_STRIDE) {
        if (provinces[i + 1] === myRealm) myProvinces += 1;
      }
    }
    let myArmies = 0;
    if (myRealm >= 0) {
      for (let i = 0; i < armies.size(); i += ARMY_STRIDE) {
        if (armies[i + 1] === myRealm) myArmies += 1;
      }
    }
    hud?.setTop(tick, startYear, paused, speed, myRealm, myRealm >= 0 ? myProvinces : provinceCount, myRealm >= 0 ? myArmies : armyCount);

    // Diplomacy rows, rebuilt from the frame rather than tracked separately: the frame
    // is the only thing that knows which wars exist, and a panel that keeps its own copy
    // of the war list is a panel that goes stale the first time an AI makes peace.
    if (diplomacy !== undefined && myRealm >= 0) {
      const rows = new Array<RealmRow>();
      for (let i = 0; i < realms.size(); i += 5) {
        const id = realms[i];
        const alive = realms[i + 1] === 1;
        if (!alive || id === myRealm) continue;
        let atWarWith = false;
        for (let w = 0; w + 3 <= wars.size(); w += 3) {
          if ((wars[w] === myRealm && wars[w + 1] === id) || (wars[w] === id && wars[w + 1] === myRealm)) atWarWith = true;
        }
        rows.push({ id, name: `Realm ${id + 1}`, bordering: borders.indexOf(id) >= 0, atWar: atWarWith });
      }
      diplomacy.update(rows, 0);
    }
  },
);

// ── input ─────────────────────────────────────────────────────────────────
const playerScripts = game.GetService("Players").LocalPlayer;

/**
 * Click handling.
 *
 * A ray from the camera through the cursor, intersected with the tile plane, is the
 * only way to map a screen position to a province that survives a rotated or zoomed
 * camera. Reading the clicked part's `province` attribute is then exact — no nearest-
 * centre search, no ambiguity at a border — which is what makes selecting the province
 * you actually meant possible.
 */
game.GetService("UserInputService").InputBegan.Connect((input: InputObject) => {
  if (input.UserInputType !== Enum.UserInputType.MouseButton1) return;
  const frame = lastFrame;
  if (frame === undefined || mapModel === undefined || hud === undefined) return;

  const mouse = game.GetService("UserInputService").GetMouseLocation();
  const unitRay = camera?.ScreenPointToRay(mouse.X, mouse.Y);
  if (unitRay === undefined) return;
  const hit = game.GetService("Workspace").Raycast(
    unitRay.Origin,
    unitRay.Direction.mul(20000),
    new RaycastParams(),
  );
  if (hit === undefined) {
    hud.clearSelection();
    return;
  }

  const attribute = hit.Instance.GetAttribute("province");
  if (attribute === undefined) return;
  const provinceId = attribute as number;

  // Province panel always updates: the player needs to know what they are clicking
  // even before they have an army.
  const base = provinceId * PROVINCE_STRIDE;
  const owner = frame.provinces[base + 1];
  const kind = frame.provinces[base + 6];
  const kindName = kind === 1 ? "city" : kind === 2 ? "castle" : kind === 3 ? "village" : "wilderness";
  const ownerName = owner >= 0 ? `realm ${owner + 1}` : "unclaimed";
  hud.setProvince(`Province ${provinceId + 1}`, ownerName, kindName, 0);

  if (hud.selected >= 0) {
    // An army is selected: this click is an order.
    hud.status(`marching to province ${provinceId + 1}`);
    requestOrder.FireServer(hud.selected, provinceId);
    return;
  }

  // Nothing selected: try to select an army near this province.
  const armyId = armyNear(frame.armies, provinceId);
  if (armyId >= 0) {
    const idx = armyIndex(frame.armies, armyId);
    if (idx >= 0) {
      const stance = stanceName(frame.armies[idx + 7]);
      hud.setSelection(armyId, frame.armies[idx + 6], stance);
      hud.status("select a province to march");
    }
  }
});

/** The first army standing in a province, or -1. */
function armyNear(armies: Array<number>, provinceId: number): number {
  for (let i = 0; i < armies.size(); i += ARMY_STRIDE) {
    if (armies[i + 2] === provinceId) return armies[i];
  }
  return -1;
}

function armyIndex(armies: Array<number>, armyId: number): number {
  for (let i = 0; i < armies.size(); i += ARMY_STRIDE) {
    if (armies[i] === armyId) return i;
  }
  return -1;
}

function stanceName(stance: number): string {
  if (stance === 1) return "marching";
  if (stance === 2) return "camped";
  if (stance === 3) return "besieging";
  if (stance === 4) return "in battle";
  if (stance === 5) return "routing";
  if (stance === 6) return "defending";
  if (stance === 7) return "raiding";
  return "idle";
}

/**
 * Realm assignment.
 *
 * The server decides which realm a player commands and says so once. Until it does, the
 * client draws the map but not a realm's numbers — the alternative, guessing from the
 * first army in the frame, shows the wrong realm to every player but one.
 */
assignment.OnClientEvent.Connect((realmId: number, name: string, culture: string) => {
  myRealm = realmId;
  if (hud === undefined) return;
  if (realmId < 0) {
    hud.status("spectating — no realm available");
    return;
  }
  hud.status(`commanding ${name} (${culture})`);
});

orderReply.OnClientEvent.Connect((ok: boolean, reason: string) => {
  if (hud === undefined) return;
  hud.status(ok ? reason : `refused: ${reason}`);
  if (ok) {
    hud.clearSelection();
  }
});
