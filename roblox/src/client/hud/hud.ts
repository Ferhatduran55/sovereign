/**
 * The HUD: what the player is looking at, what they have selected, and what they can
 * tell it to do.
 *
 * Kept deliberately small. A grand-strategy HUD becomes a spreadsheet if every number
 * the simulation knows is on screen; the panels here answer the three questions a
 * player actually asks in a minute of play — what year is it, whose province is this,
 * and what is my army doing — and every other number lives one click away or not at
 * all in this build.
 *
 * The order flow is a two-step selection, which is the standard for the genre and the
 * only flow that works with a mouse: click an army to select it, click a province to
 * send it there. There is no confirmation dialog because a march can be countermanded
 * by selecting the army again, and a modal for every order is how a strategy game
 * becomes tedious.
 */

import { TICKS_PER_DAY, yearOf } from "shared/types/clock";

/** Renders a strength as "1.2k" once it passes a thousand. */
function men(n: number): string {
  return n >= 1000 ? `${math.floor(n / 100) / 10}k` : `${n}`;
}

export interface HudCallbacks {
  onOrder(armyId: number, provinceId: number): void;
  onSpeed(speed: number): void;
}

export interface Hud {
  gui: ScreenGui;
  /** Selected army id, -1 when nothing is selected. */
  selected: number;
  /** Sets the status line, used for server refusals and confirmations. */
  status(text: string): void;
  setTop(tick: number, paused: boolean, speed: number, realm: number, provinces: number, armies: number): void;
  setSelection(armyId: number, men: number, stance: string): void;
  clearSelection(): void;
  setProvince(name: string, realm: string, kind: string, garrison: number): void;
}

const PALETTE = {
  panel: Color3.fromRGB(23, 19, 15),
  text: Color3.fromRGB(233, 224, 204),
  dim: Color3.fromRGB(160, 150, 132),
  accent: Color3.fromRGB(196, 156, 74),
};

function panel(parent: Instance, x: number, y: number, w: number, h: number): Frame {
  const frame = new Instance("Frame");
  frame.BackgroundColor3 = PALETTE.panel;
  frame.BackgroundTransparency = 0.25;
  frame.BorderSizePixel = 0;
  frame.Position = new UDim2(0, x, 0, y);
  frame.Size = new UDim2(0, w, 0, h);
  frame.Parent = parent;
  return frame;
}

function label(parent: Instance, text: string, size: number, y: number): TextLabel {
  const l = new Instance("TextLabel");
  l.BackgroundTransparency = 1;
  l.Font = Enum.Font.Gotham;
  l.TextSize = size;
  l.TextColor3 = PALETTE.text;
  l.TextXAlignment = Enum.TextXAlignment.Left;
  l.TextYAlignment = Enum.TextYAlignment.Top;
  l.Position = new UDim2(0, 10, 0, y);
  l.Size = new UDim2(1, -20, 0, size + 6);
  l.Text = text;
  l.Parent = parent;
  return l;
}

export function createHud(playerGui: Instance, callbacks: HudCallbacks): Hud {
  const gui = new Instance("ScreenGui");
  gui.Name = "SovereignHud";
  gui.ResetOnSpawn = false;
  gui.IgnoreGuiInset = true;
  gui.Parent = playerGui;

  // ── top bar: date, speed, size of the realm ──────────────────────────────
  const top = panel(gui, 16, 16, 360, 84);
  const dateLine = label(top, "1200 · day 1", 17, 8);
  const realmLine = label(top, "", 14, 30);
  const statusLine = label(top, "", 13, 54);
  statusLine.TextColor3 = PALETTE.accent;

  // ── speed controls ───────────────────────────────────────────────────────
  const speeds = [0, 1, 2, 4, 8];
  const speedRow = new Instance("Frame");
  speedRow.BackgroundTransparency = 1;
  speedRow.Position = new UDim2(0, 380, 0, 16);
  speedRow.Size = new UDim2(0, 240, 0, 34);
  speedRow.Parent = gui;
  const speedButtons = new Array<TextButton>();
  for (let i = 0; i < speeds.size(); i++) {
    const b = new Instance("TextButton");
    b.BackgroundColor3 = PALETTE.panel;
    b.BackgroundTransparency = 0.25;
    b.BorderSizePixel = 0;
    b.Font = Enum.Font.GothamBold;
    b.TextSize = 14;
    b.TextColor3 = PALETTE.text;
    b.Text = speeds[i] === 0 ? "❚❚" : `${speeds[i]}x`;
    b.Position = new UDim2(0, i * 47, 0, 0);
    b.Size = new UDim2(0, 43, 0, 32);
    b.Parent = speedRow;
    const speed = speeds[i];
    b.MouseButton1Click.Connect(() => callbacks.onSpeed(speed));
    speedButtons.push(b);
  }

  // ── selection panel ──────────────────────────────────────────────────────
  const sel = panel(gui, 16, 112, 360, 96);
  sel.Visible = false;
  const selTitle = label(sel, "", 16, 8);
  const selBody = label(sel, "", 13, 32);
  const selHint = label(sel, "click a province to march there", 12, 62);
  selHint.TextColor3 = PALETTE.dim;

  // ── province panel (bottom right) ────────────────────────────────────────
  const prov = panel(gui, 0, 0, 300, 92);
  prov.AnchorPoint = new Vector2(1, 1);
  prov.Position = new UDim2(1, -16, 1, -16);
  const provName = label(prov, "", 16, 8);
  const provOwner = label(prov, "", 13, 32);
  const provGarrison = label(prov, "", 12, 55);

  const hud: Hud = {
    gui,
    selected: -1,
    status(text: string) {
      statusLine.Text = text;
    },
    setTop(tick: number, paused: boolean, speed: number, realm: number, provinces: number, armies: number) {
      const year = yearOf(tick);
      const day = math.floor(tick / TICKS_PER_DAY) % 360;
      dateLine.Text = `${year} · day ${day + 1}`;
      const pace = paused ? "paused" : `${speed}x`;
      realmLine.Text = `Realm ${realm + 1} · ${provinces} provinces · ${armies} armies · ${pace}`;
      for (let i = 0; i < speedButtons.size(); i++) {
        const active = (speeds[i] === 0 && paused) || (speeds[i] !== 0 && !paused && speeds[i] === speed);
        speedButtons[i].BackgroundColor3 = active ? PALETTE.accent : PALETTE.panel;
        speedButtons[i].TextColor3 = active ? PALETTE.panel : PALETTE.text;
      }
    },
    setSelection(armyId: number, menCount: number, stance: string) {
      hud.selected = armyId;
      sel.Visible = true;
      selTitle.Text = `Army ${armyId}`;
      selBody.Text = `${men(menCount)} men · ${stance}`;
    },
    clearSelection() {
      hud.selected = -1;
      sel.Visible = false;
    },
    setProvince(name: string, owner: string, kind: string, garrison: number) {
      provName.Text = name;
      provOwner.Text = `${owner} · ${kind}`;
      provGarrison.Text = garrison > 0 ? `garrison ${men(garrison)}` : "no garrison";
    },
  };

  return hud;
}
