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
  setTop(tick: number, startYear: number, paused: boolean, speed: number, realm: number, provinces: number, armies: number): void;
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
    setTop(tick: number, startYear: number, paused: boolean, speed: number, realm: number, provinces: number, armies: number) {
      const year = yearOf(tick, startYear);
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

/**
 * The lobby panel: choose a year, watch the votes, start the match.
 *
 * This is the first screen a player sees, and it exists because a Roblox server is
 * already running a world before anyone can decide anything. The board is drawn behind
 * it, fogged, so the year being voted on is a year the player can already see the shape
 * of -- choosing 1450 shows you the world you are choosing it for.
 *
 * Two things the panel deliberately does not do:
 *
 * - **It does not decide the year.** It sends a proposal and draws what the server says
 *   the tally is. A client-side majority would be a client-side majority of one client.
 * - **It does not hide the vote.** Every proposal is shown with the realm that made it,
 *   because a vote whose tally is private is a vote nobody can argue with.
 */
export interface LobbyCallbacks {
  onPropose: (year: number) => void;
  onStart: () => void;
}

export interface LobbyPanel {
  frame: Frame;
  /** Rebuilds the panel from a server snapshot. */
  update(
    phase: string,
    proposals: Array<number>,
    leadingYear: number,
    chosenYear: number,
    canStart: boolean,
    hostRealm: number,
    playerCount: number,
    claimedCount: number,
    myRealm: number,
  ): void;
  isOpen(): boolean;
}

/** Quick-pick years, so a player can vote without typing. */
const LOBBY_YEARS: ReadonlyArray<number> = [0, 800, 1200, 1450, 1789, 1914, 2025];

export function createLobbyPanel(parent: Instance, callbacks: LobbyCallbacks): LobbyPanel {
  const frame = new Instance("Frame");
  frame.Name = "Lobby";
  frame.AnchorPoint = new Vector2(0.5, 0.5);
  frame.Position = new UDim2(0.5, 0, 0.5, 0);
  frame.Size = new UDim2(0, 420, 0, 340);
  frame.BackgroundColor3 = PALETTE.panel;
  frame.BackgroundTransparency = 0.06;
  frame.BorderSizePixel = 0;
  // Hidden until the server says the lobby is open. `Frame.Visible` defaults to true, so
  // without this the panel is on screen from the moment it is built -- including after
  // the campaign has started, when there is nothing to vote on.
  frame.Visible = false;
  frame.Parent = parent;

  const title = new Instance("TextLabel");
  title.BackgroundTransparency = 1;
  title.Font = Enum.Font.GothamBold;
  title.TextSize = 20;
  title.TextColor3 = PALETTE.accent;
  title.Size = new UDim2(1, 0, 0, 34);
  title.Position = new UDim2(0, 0, 0, 12);
  title.Text = "SOVEREIGN";
  title.Parent = frame;

  const subtitle = new Instance("TextLabel");
  subtitle.BackgroundTransparency = 1;
  subtitle.Font = Enum.Font.Gotham;
  subtitle.TextSize = 13;
  subtitle.TextColor3 = PALETTE.dim;
  subtitle.Size = new UDim2(1, -32, 0, 36);
  subtitle.Position = new UDim2(0, 16, 0, 44);
  subtitle.TextWrapped = true;
  subtitle.TextXAlignment = Enum.TextXAlignment.Left;
  subtitle.Text = "Choose the year the campaign opens in. The world starts frozen; the year with the most votes wins.";
  subtitle.Parent = frame;

  // One button per quick-pick year.
  const yearButtons = new Array<TextButton>();
  const perRow = LOBBY_YEARS.size();
  for (let i = 0; i < LOBBY_YEARS.size(); i++) {
    const b = new Instance("TextButton");
    b.BackgroundColor3 = PALETTE.panel;
    b.BackgroundTransparency = 0.2;
    b.BorderSizePixel = 0;
    b.Font = Enum.Font.GothamBold;
    b.TextSize = 13;
    b.TextColor3 = PALETTE.text;
    b.Size = new UDim2(1 / perRow, -6, 0, 34);
    b.Position = new UDim2(i / perRow, 3, 0, 86);
    b.Text = `${LOBBY_YEARS[i]}`;
    b.Parent = frame;
    const year = LOBBY_YEARS[i];
    b.MouseButton1Click.Connect(() => callbacks.onPropose(year));
    yearButtons.push(b);
  }

  const tally = new Instance("TextLabel");
  tally.BackgroundTransparency = 1;
  tally.Font = Enum.Font.Gotham;
  tally.TextSize = 13;
  tally.TextColor3 = PALETTE.text;
  tally.Size = new UDim2(1, -32, 0, 120);
  tally.Position = new UDim2(0, 16, 0, 132);
  tally.TextWrapped = true;
  tally.TextXAlignment = Enum.TextXAlignment.Left;
  tally.TextYAlignment = Enum.TextYAlignment.Top;
  tally.Text = "";
  tally.Parent = frame;

  const start = new Instance("TextButton");
  start.BackgroundColor3 = Color3.fromRGB(48, 72, 56);
  start.BorderSizePixel = 0;
  start.Font = Enum.Font.GothamBold;
  start.TextSize = 16;
  start.TextColor3 = PALETTE.text;
  start.AnchorPoint = new Vector2(0.5, 1);
  start.Position = new UDim2(0.5, 0, 1, -14);
  start.Size = new UDim2(0, 220, 0, 40);
  start.Text = "begin the campaign";
  start.Parent = frame;
  start.MouseButton1Click.Connect(() => callbacks.onStart());

  const panel: LobbyPanel = {
    frame,
    isOpen() {
      return frame.Visible;
    },
    update(phase, proposals, leadingYear, chosenYear, canStartNow, hostRealm, playerCount, claimedCount, myRealm) {
      // The panel is only for the years before the campaign opens. Once the loop is
      // running it is not a lobby any more, and a panel that stayed up would suggest the
      // year could still be changed.
      if (phase === "playing") {
        frame.Visible = false;
        return;
      }
      frame.Visible = true;

      // Which years are in play, and who is behind them. Built from the flat pairs the
      // server sends, so the panel can never hold a vote the server did not count.
      const counts = new Map<number, Array<number>>();
      for (let i = 0; i + 1 < proposals.size(); i += 2) {
        const realm = proposals[i];
        const year = proposals[i + 1];
        const list = counts.get(year);
        if (list === undefined) counts.set(year, [realm]);
        else list.push(realm);
      }

      let text = "";
      if (playerCount === 0) {
        text = "Waiting for players.";
      } else if (counts.size() === 0) {
        text = `${playerCount} here, ${claimedCount} commanding a realm.\nNobody has proposed a year yet.`;
      } else {
        for (const [year, realms] of counts) {
          const who = new Array<string>();
          for (const r of realms) who.push(`R${r + 1}`);
          const mark = year === leadingYear ? "  ← leading" : "";
          text += `${year}: ${who.join(", ")}${mark}\n`;
        }
        if (leadingYear >= 0) text += `\nLeading: ${leadingYear}`;
      }
      tally.Text = text;

      // Highlight the leading year so the panel answers "what is winning" at a glance.
      for (let i = 0; i < yearButtons.size(); i++) {
        const isLead = LOBBY_YEARS[i] === leadingYear;
        yearButtons[i].BackgroundColor3 = isLead ? PALETTE.accent : PALETTE.panel;
        yearButtons[i].TextColor3 = isLead ? PALETTE.panel : PALETTE.text;
      }

      start.Visible = true;
      start.BackgroundColor3 = canStartNow ? Color3.fromRGB(48, 84, 60) : Color3.fromRGB(46, 44, 42);
      start.TextColor3 = canStartNow ? PALETTE.text : PALETTE.dim;
      if (canStartNow) {
        start.Text = leadingYear >= 0 ? `begin in ${leadingYear}` : "begin the campaign";
      } else if (claimedCount > 1) {
        start.Text = `waiting for ${claimedCount - counts.size()} more vote(s)`;
      } else {
        start.Text = "propose a year to begin";
      }
      // The button refuses nothing on the client -- the server decides -- but a button
      // that looks pressable and does nothing is how a UI teaches players to distrust it.
      start.Active = canStartNow;

      if (myRealm >= 0 && hostRealm >= 0 && myRealm !== hostRealm) {
        subtitle.Text = `Realm ${myRealm + 1}. The lobby is led by realm ${hostRealm + 1}.`;
      } else if (myRealm >= 0) {
        subtitle.Text = `Realm ${myRealm + 1}. Choose the year the campaign opens in.`;
      }
    },
  };

  return panel;
}
