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

/**
 * Same rule as `DiplomacyCallbacks`: properties, not methods. `onOrder` is *already*
 * an arrow property and the order path worked; `onSpeed` was declared with method
 * syntax and compiled to `callbacks:onSpeed(speed)` — which passes the callbacks table
 * as `self` and sends the *speed* where `requestSpeed.FireServer` expected nothing
 * else. It happened to send a number either way, so the speed buttons worked by
 * accident with every click reporting `self`.
 */
export interface HudCallbacks {
  onOrder: (armyId: number, provinceId: number) => void;
  onSpeed: (speed: number) => void;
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

/**
 * The diplomacy panel: who you can fight, who you are fighting, and how to stop.
 *
 * A strategy game's diplomacy is usually a list of names, which is a list nobody reads.
 * What a player actually needs to decide is "can I attack this one" and "can I get out
 * of this war", so the panel shows each bordering realm with what the server will let
 * you do to it, and each war you are in with a peace button.
 *
 * The panel never decides anything. It sends a request and shows the server's answer in
 * the status line; a refusal arrives with a reason, and the list refreshes on the next
 * frame. That is the only version that cannot lie about what the game will allow.
 */
export interface RealmRow {
  id: number;
  name: string;
  /** True when this realm borders the player's and may be attacked. */
  bordering: boolean;
  /** True when the player is at war with it. */
  atWar: boolean;
}

/** One drawn row, exposed so a test can read what the panel actually offers. */
export interface DiplomacyRowView {
  target: number;
  warVisible: boolean;
  peaceVisible: boolean;
}

export interface DiplomacyPanel {
  frame: Frame;
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** Rebuilds the rows from the current frame's realm data. */
  update(rows: Array<RealmRow>, warYear: number): void;
  /**
   * What the panel currently offers, per row.
   *
   * A read-only view rather than making the Frame tree the test's business: the layout
   * is free to change, and a gate that reaches into it breaks on every visual tweak
   * while proving nothing about the rule being tested.
   */
  view(): Array<DiplomacyRowView>;
  /** Fires the war button of a row, exactly as a click would. */
  pressWar(target: number): void;
  /** Fires the peace button of a row. */
  pressPeace(target: number): void;
}

/**
 * Callbacks are function *properties*, not methods.
 *
 * Declared as `onWar(target: number): void` (method syntax) roblox-ts compiles the
 * call site to `callbacks:onWar(target)`, which passes `callbacks` as an implicit
 * `self` and silently shifts the real argument away. Every war button then fired with
 * the wrong realm — a table instead of a number — and the server refused the request
 * for a reason that pointed nowhere near the bug. Declaring them as properties with
 * arrow types compiles to a plain function call.
 */
export interface DiplomacyCallbacks {
  onWar: (target: number) => void;
  onPeace: (target: number) => void;
  onAccept: (target: number) => void;
}

export function createDiplomacyPanel(parent: Instance, callbacks: DiplomacyCallbacks): DiplomacyPanel {
  const frame = new Instance("Frame");
  frame.Name = "Diplomacy";
  frame.BackgroundColor3 = PALETTE.panel;
  frame.BackgroundTransparency = 0.12;
  frame.BorderSizePixel = 0;
  frame.AnchorPoint = new Vector2(1, 0);
  frame.Position = new UDim2(1, -16, 0, 112);
  frame.Size = new UDim2(0, 320, 0, 360);
  frame.Visible = false;
  frame.Parent = parent;

  const title = new Instance("TextLabel");
  title.BackgroundTransparency = 1;
  title.Font = Enum.Font.GothamBold;
  title.TextSize = 16;
  title.TextColor3 = PALETTE.accent;
  title.TextXAlignment = Enum.TextXAlignment.Left;
  title.Position = new UDim2(0, 12, 0, 10);
  title.Size = new UDim2(1, -24, 0, 22);
  title.Text = "Diplomacy";
  title.Parent = frame;

  const note = new Instance("TextLabel");
  note.BackgroundTransparency = 1;
  note.Font = Enum.Font.Gotham;
  note.TextSize = 12;
  note.TextColor3 = PALETTE.dim;
  note.TextXAlignment = Enum.TextXAlignment.Left;
  note.TextYAlignment = Enum.TextYAlignment.Top;
  note.Position = new UDim2(0, 12, 0, 34);
  note.Size = new UDim2(1, -24, 0, 32);
  note.Text = "";
  note.Parent = frame;

  /** Rows are pooled like the army markers; a panel rebuilt per frame would churn. */
  const rows = new Array<{
    holder: Frame;
    label: TextLabel;
    war: TextButton;
    peace: TextButton;
    target: number;
  }>();
  const ROW_HEIGHT = 38;

  const panel: DiplomacyPanel = {
    frame,
    open() {
      frame.Visible = true;
    },
    close() {
      frame.Visible = false;
    },
    isOpen() {
      return frame.Visible;
    },
    update(list: Array<RealmRow>, warYear: number) {
      // Grow the pool as needed. The list is at most seven rows on an eight-realm map.
      while (rows.size() < list.size()) {
        const holder = new Instance("Frame");
        holder.BackgroundTransparency = 1;
        holder.Position = new UDim2(0, 12, 0, 70 + rows.size() * ROW_HEIGHT);
        holder.Size = new UDim2(1, -24, 0, ROW_HEIGHT - 4);
        holder.Parent = frame;

        const label = new Instance("TextLabel");
        label.BackgroundTransparency = 1;
        label.Font = Enum.Font.Gotham;
        label.TextSize = 13;
        label.TextColor3 = PALETTE.text;
        label.TextXAlignment = Enum.TextXAlignment.Left;
        label.Size = new UDim2(0.55, 0, 0, ROW_HEIGHT - 4);
        label.Text = "";
        label.Parent = holder;

        const war = new Instance("TextButton");
        war.BackgroundColor3 = Color3.fromRGB(120, 52, 44);
        war.BorderSizePixel = 0;
        war.Font = Enum.Font.GothamBold;
        war.TextSize = 12;
        war.TextColor3 = PALETTE.text;
        war.Position = new UDim2(0.58, 0, 0, 4);
        war.Size = new UDim2(0.19, 0, 0, ROW_HEIGHT - 12);
        war.Text = "war";
        war.Parent = holder;

        const peace = new Instance("TextButton");
        peace.BackgroundColor3 = Color3.fromRGB(48, 72, 56);
        peace.BorderSizePixel = 0;
        peace.Font = Enum.Font.GothamBold;
        peace.TextSize = 12;
        peace.TextColor3 = PALETTE.text;
        peace.Position = new UDim2(0.79, 0, 0, 4);
        peace.Size = new UDim2(0.19, 0, 0, ROW_HEIGHT - 12);
        peace.Text = "peace";
        peace.Parent = holder;

        const index = rows.size();
        war.MouseButton1Click.Connect(() => {
          const row = rows[index];
          if (row !== undefined) callbacks.onWar(row.target);
        });
        peace.MouseButton1Click.Connect(() => {
          const row = rows[index];
          if (row !== undefined) callbacks.onPeace(row.target);
        });

        rows.push({ holder, label, war, peace, target: -1 });
      }

      for (let i = 0; i < rows.size(); i++) {
        const row = rows[i];
        if (i >= list.size()) {
          row.holder.Visible = false;
          continue;
        }
        const info = list[i];
        row.holder.Visible = true;
        row.target = info.id;
        const relation = info.atWar ? "at war" : info.bordering ? "bordering" : "distant";
        row.label.Text = `${info.name} — ${relation}`;
        // A button that the server would refuse should not be offered. Hiding it is not
        // security -- the server refuses anyway -- but offering an action that always
        // fails is how a UI teaches players to distrust it.
        row.war.Visible = info.bordering && !info.atWar;
        row.peace.Visible = info.atWar;
      }

      const wait = warYear > 0 ? `Your realm may next declare war in ${warYear}.` : "";
      note.Text = wait;
    },
    view() {
      const out = new Array<DiplomacyRowView>();
      for (const row of rows) {
        if (!row.holder.Visible) continue;
        out.push({ target: row.target, warVisible: row.war.Visible, peaceVisible: row.peace.Visible });
      }
      return out;
    },
    pressWar(target: number) {
      for (const row of rows) {
        if (row.target === target && row.war.Visible) callbacks.onWar(target);
      }
    },
    pressPeace(target: number) {
      for (const row of rows) {
        if (row.target === target && row.peace.Visible) callbacks.onPeace(target);
      }
    },
  };

  return panel;
}

/** Appended to the panel object after construction; see `createDiplomacyPanel`. */
