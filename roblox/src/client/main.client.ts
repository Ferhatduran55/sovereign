/**
 * Client entry point.
 *
 * The client owns no game state. It receives frames, keeps the last one, and
 * draws. Every interaction becomes a request; if the server disagrees, the next
 * frame wins. That is the same discipline the browser build enforces with its
 * ClientWorld mirror, and it is what makes a modified client harmless.
 */

import { TICKS_PER_DAY, yearOf } from "shared/types/clock";

const remotesFolder = game.GetService("ReplicatedStorage").WaitForChild("SovereignRemotes") as Folder;
const worldFrame = remotesFolder.WaitForChild("WorldFrame") as RemoteEvent;
const requestSpeed = remotesFolder.WaitForChild("RequestSpeed") as RemoteEvent;

interface Frame {
  tick: number;
  paused: boolean;
  speed: number;
  realms: Array<number>;
  provinces: Array<number>;
}

let lastFrame: Frame | undefined;

const gui = new Instance("ScreenGui");
gui.Name = "SovereignHud";
gui.ResetOnSpawn = false;
gui.Parent = game.GetService("Players").LocalPlayer?.WaitForChild("PlayerGui");

const label = new Instance("TextLabel");
label.Size = new UDim2(0, 420, 0, 96);
label.Position = new UDim2(0, 16, 0, 16);
label.BackgroundTransparency = 0.35;
label.BackgroundColor3 = Color3.fromRGB(23, 19, 15);
label.TextColor3 = Color3.fromRGB(233, 224, 204);
label.Font = Enum.Font.Gotham;
label.TextSize = 15;
label.TextXAlignment = Enum.TextXAlignment.Left;
label.TextYAlignment = Enum.TextYAlignment.Top;
label.Text = "Sovereign";
label.Parent = gui;

worldFrame.OnClientEvent.Connect((tick: number, paused: boolean, speed: number, realms: Array<number>, provinces: Array<number>) => {
  lastFrame = { tick, paused, speed, realms, provinces };
  const year = yearOf(tick);
  const day = math.floor(tick / TICKS_PER_DAY) % 360;
  label.Text = `${year} · day ${day}\n${paused ? "paused" : speed + "x"} · ${provinces.size() / 6} provinces`;
});
