# Implementation Plan 0002 — EU4-Class Interface: Skin, Frame and Visual Verification

**Status:** In progress
**Branch:** `arena/2805d049-sovereign`
**Scope:** `src/ui/**`, `src/index.css`, `src/shared/i18n`, `src/render/assets` (read-only),
`docs/design/**`, `.agents/skills/**`
**Prerequisite:** ADR-0001 (UI reactivity model), ADR-0006 (assets are repo files)

---

## 0. Executive summary

The player complaint in one sentence: **"it does not feel like playing a nicer strategic historical game"**.
On the code side the HUD is already EU4/AoH3-shaped (top-left dynasty bar, top-right time + minimap, right
drawer, bottom-left context card); what is missing is **not the logic but the visual language**. Today's
interface is at the "dark box + gold frame" level: every panel is the same `rgba(24,19,14,0.9)` box, the same
flat line, the same `system-ui` font. In a grand strategy game three things carry the game's **tactile** feel:

| Layer | Today | Target |
|---|---|---|
| **Type** | `Segoe UI` / `Georgia` system font | an engraving-flavoured serif (EB Garamond) for body + small-caps headings (Cinzel) — **inside the bundle**, no network |
| **Surface** | flat gradient | leather ground + inner shadow + double gold frame + corner filigree + rivet |
| **Hierarchy** | every panel is equal | 3 tiers: *chrome* (HUD), *card* (card/module), *dialog* (modal — portrait frame, title band) |
| **Iconography** | emoji (💰👥🌾⚖⭐) | an SVG glyph set in the repo: coin, population, supply, scales, star, sword, ship, siege |
| **Colour** | a single gold | a palette that carries meaning: gold = chrome, brass = secondary, burgundy = war, navy = diplomacy, green = prosperity; each independent of TR/EN text |
| **Motion** | none | 120–180 ms `ease-out` opening, a veil + slight scale while a panel opens, a candle-light glow on hover |

**Rule:** this is **presentation** work. `engine/`, `data/`, `shared/types` **do not change**; the determinism
hash stays `e9dc750842175f85`. Not one line of the simulation is touched.

---

## 1. Why "more aesthetic" needs a plan

Aesthetics performs three concrete functions in a grand strategy game, and all three are measurable:

1. **Scanning speed.** On the 3D map the player sweeps across 300 provinces, 20 armies and 6 panels several
   times a second. Identical grey boxes blend together; the player has to hunt for "which panel was open".
   Fix: **one distinguishing colour band + an icon per panel**, body text unchanged.
2. **State readability.** The question "am I running out of gold, or is my army too big" requires reading
   numbers today. Fix: value + **trend arrow** (▲▼, a shape for colour blindness) + an edge warning below the
   threshold.
3. **A sense of weight.** A historical strategy game must feel "serious"; the player must not forget they are
   running a 200-year campaign. Fix: an engraved font, leather texture, seal/coat-of-arms frame, date band.

These three are **not decoration**; they are information architecture that improves the game's readability.
The plan ties this to measurable acceptance criteria (§6) instead of saying "make it pretty".

---

## 2. Design principles (the order they are applied)

### 2.1 Single source: design tokens

Colour, typography, spacing, shadow, duration and z-order live in **one TypeScript module**:
`src/ui/design/tokens.ts`. CSS variables are generated from that module (`tokensToCss()`), so `index.css` and
the panel code can never drift apart. Adding a colour = one line in `tokens.ts`; a hex code **never enters**
panel files (the `arch` rule, §7.4).

### 2.2 Three surface tiers

| Class | Use | Visual |
|---|---|---|
| `.surface-chrome` | HUD bars, minimap frame, drawer | thin leather, 1 px brass line, low shadow |
| `.surface-card` | province card, army card, list row | medium leather, double line, inner highlight |
| `.surface-dialog` | modal | thick leather, corner filigree, title band, backdrop |

Today they are all the `.panel` class; `panel` is kept (backwards compatibility) but becomes an **alias** for
the three tiers: instead of `.panel { @apply surface-chrome }` there is a shared core in CSS plus per-tier
variables.

### 2.3 Frame anatomy (EU4's actual "feel")

Every frame is made of four layers and these are done with **CSS, not SVG** (single-file bundle, no runtime
generation — consistent with ADR-0006, because CSS is static text):

```
┌─────────────────────────────┐  1. outer line  : 1px brass, 55% opaque
│ ╔═════════════════════════╗ │  2. inner line  : 1px gold, 28% opaque, 3px inside
│ ║  ┌── corner ornament ─┐  ║ │  3. corner ornament : 10×10 radial-gradient dot (4 corners)
│ ║  │ content            │  ║ │  4. ground      : leather texture (two repeating gradient layers)
│ ║  └────────────────────┘  ║ │
│ ╚═════════════════════════╝ │
└─────────────────────────────┘
```

Leather texture: a mix of `repeating-linear-gradient` + `radial-gradient` in **one CSS class** (`.leather`),
shared by every surface; the per-panel colour is given with `--tint`. The texture is **static** and falls back
to a flat colour under `prefers-reduced-transparency` (§8).

### 2.4 Type scale

| Token | Font | Size / weight | Use |
|---|---|---|---|
| `--font-display` | Cinzel 600 | 28 / 22 / 17 px | game name, modal title, section heading |
| `--font-body` | EB Garamond 400/600 | 15 / 13.5 / 12 px | panel body, description, tooltip |
| `--font-num` | EB Garamond 600 + `font-variant-numeric: tabular-nums` | 14 px | **every number** — so columns line up |
| `--font-label` | Cinzel 400 | 10.5 px, `letter-spacing: .14em`, `uppercase` | field labels, tab titles |

Rule: **a number is never written with proportional digits.** Today, gold `12.340` above `980` makes the
digits shift; tabular-nums ends that and is a real readability gain in the HUD (measurement in §6.4).

### 2.5 Iconography

Emoji draw differently per operating system (colourful on Windows, single-colour on Linux, and on some versions
not at all) — unacceptable in a grand strategy interface. Instead `src/ui/design/icons.ts`: 24×24 viewBox,
`currentColor`, 1.5 px stroke, **30 glyphs**:
`coin, manpower, supply, stability, prestige, sword, shield, crown, scroll, ship, siege, trade,
diplomacy, army, city, fort, march, river, mountain, forest, desert, farm, mine, port, temple,
university, unrest, plague, truce, peace, alert, star, clock, speed, pause, play`.

The glyphs live as **path data** (not platform-dependent like emoji). `icon(name, size)` →
`SVGElement`. Old emoji call sites are changed one by one; a `grep -P "[\x{1F300}-\x{1FAFF}]"` check is added to
`arch` so emoji cannot leak back in.

### 2.6 Colour semantics

```
--ink / --ink-dim      body text
--gold                 chrome, headings, primary action
--brass                secondary frame, divider
--blood  (#8f3a2f)     war, siege, danger
--navy   (#2f4f73)     diplomacy, alliance
--moss   (#5d7a46)     prosperity, growth
--parch  (#e6d8b8)     parchment surface (tooltip, letter, event)
--night  (#120f0b)     veil, shadow
```

Every colour exists **both** as a token (`tokens.ts`) **and** as a CSS variable; in-panel state colour is given
with the `data-sev="bad|good|warn"` attribute. Colour blindness: every coloured state also carries **an icon
and a shape** (§6.3).

### 2.7 Motion

- Panel/modal opening: `160ms cubic-bezier(.2,.7,.3,1)` — `opacity 0→1`, `translateY(-6px)→0`.
- Backdrop (`.overlay`): `140ms` `opacity`.
- Button press: 40ms `translateY(1px)` (exists today, kept).
- **Rule:** no animation exceeds 200 ms and all of them stop under `prefers-reduced-motion`. In a grand
  strategy game a long animation means "a slow interface".

---

## 3. Order of implementation (commits)

Every step passes `verify -- --fast` on its own and can be reverted on its own.

| # | Commit | Content | Why this order |
|---|---|---|---|
| 1 | `feat(ui): add the design token layer` | `src/ui/design/{tokens,icons}.ts`, `tokensToCss()`, the token block in `index.css`, the `arch` colour/emoji rule + probe | Everything else builds on this; no visible change on its own, risk-free |
| 2 | `feat(ui): bundle the engraved typefaces` | the `@fontsource` dependency, 4 woff2 as base64 inside `src/ui/design/fonts.css` (single-file), `--font-*` tokens | Without the type change the frame looks ugly; the font is the single most visible gain |
| 3 | `feat(ui): skin panels with the three surface tiers` | `.surface-{chrome,card,dialog}`, `.leather`, corner ornament, divider, tab/chip/bar refresh | Frame + texture; every panel improves at once (CSS-only) |
| 4 | `feat(ui): replace emoji with engraved glyphs` | emoji in `HudOverlay`, `InfoBoxPanel`, `MapCounters`, `MainMenu` → `icon()`; icon maps in `format.ts` | Iconography, after the font + frame have settled |
| 5 | `feat(ui): rework the HUD chrome` | top-left dynasty bar (portrait frame), top-right cluster (clock + speed + map mode), minimap frame, alert flags, drawer header | The "skeleton" rather than individual panels |
| 6 | `feat(ui): rebuild the modal frame` | modal title band + close button + footer band; `MainMenu`, `ArmyFormationModal`, `DiplomacyGovernanceModal`, `WarCouncilModal`, `PauseAndSettings`, `TimelapsePlayer` move onto this frame | The modal frame reduces code repeated across 6 files to **one place** |
| 7 | `feat(ui): add the value trend and threshold cues` | `statValue()` in `dom.ts` (value + ▲▼ + threshold), HUD/card integration | Information architecture; §6.3 acceptance |
| 8 | `docs(design): add the illustrated design system` | `docs/design/README.md`, `preview.html`, `plates/*.png`, benchmark | Visual verification and handover |

---

## 4. File layout

```
src/ui/design/
├─ tokens.ts        colour/typography/spacing/duration tokens + tokensToCss()   (~180 lines)
├─ icons.ts         30 SVG glyphs, icon(name, size)                             (~200 lines)
├─ fonts.css        @font-face (base64 woff2, 4 faces)                         (~20 lines)
└─ chrome.ts        panelSection(title, tone), dialogShell(...)                 (~120 lines)

docs/design/
├─ README.md        principles + token table + "how to add a new panel"
├─ preview.html     one file, no CDN, the whole component gallery (open in a browser)
└─ plates/
   ├─ 01-hud.png            1600×900  the live in-game HUD
   ├─ 02-province.png       1600×900  province card + army card
   ├─ 03-dialog.png         1600×900  the diplomacy modal
   ├─ 04-menu.png           1600×900  main menu + new-game wizard
   ├─ 05-tokens.png         1600×1200 colour + typography + icon plate
   └─ 06-states.png         1600×900  hover/disabled/warning/trend states
```

**Why `docs/design/plates`?** There is no real browser in this sandbox (the Chromium download is blocked by the
network policy, `playwright-core` verified). So a "screenshot" **cannot be taken from the running app**; but it
**cannot be made up either**. The solution: the plates are produced from the same `tokens.ts` tokens, the same
`icons.ts` paths and **the application's real HTML/CSS classes** — i.e. the plate and the game are drawn from
the same source. The plate generator `scripts/design/plate.ts` imports the application's CSS and panel builders;
it does not write a separate "mock UI".

---

## 5. Visual verification — three channels

| Channel | What it proves | How |
|---|---|---|
| **1. Application** | Panels open in a real DOM, classes are applied | `npm run uidomprobe` (new): jsdom + a real `HudOverlay`/`InfoBoxPanel`/`MainMenu` setup; the expected class/icon/TR-EN text is verified per panel (≥30 checks) |
| **2. Plate** | The visual language is consistent, the tokens are applied correctly | `npm run design:plates` → `docs/design/plates/*.png` (6 plates, rasterised with `@resvg/resvg-js`) |
| **3. Browser (if present)** | Real WebGL + font + layout | `npm run design:shot` — if `playwright-core` is present it opens `dist/index.html` and takes 6 screenshots; **otherwise it skips and warns** (never silently) |

The third channel will say "skipped" in this sandbox; the user can get a real screenshot with one command on
their own machine. This prevents the "I tested it" lie (AGENTS.md §5.1).

---

## 6. Acceptance criteria (measurable)

1. **Zero emoji.** `grep -P "[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]" src/ui` → 0 lines (the `arch` rule; if
   some glyphs are deliberate exceptions they are listed one by one in an allowlist).
2. **Zero hex.** `#[0-9a-fA-F]{6}` inside `src/ui/*.ts` (except design/) → 0; colour comes only from
   `tokens.ts` or from a CSS class.
3. **Colour blindness:** every `bad/warn/good` state carries colour + **icon** + **text** (`uidomprobe` looks
   for all three). A red/green pair indistinguishable under protanopia never stands alone.
4. **Tabular numbers:** `font-variant-numeric: tabular-nums` on the 5 HUD statistics and on every table number;
   the probe looks for it in computed style.
5. **Hierarchy:** at most 1 `.surface-dialog` and at most 3 `.surface-chrome` on the same screen; the probe
   counts them in the DOM (no tier overflow).
6. **Performance:** `hudprobe` numbers **do not change** (60 ticks → 60 cluster writes). The new classes must
   not break the diff; `uidomprobe` keeps panel setup under 20 ms (in jsdom).
7. **i18n:** no new visible text (only existing keys) — if there is any, `en.ts` + `tr.ts` in the same commit.
   `arch` i18n-parity must already be green.
8. **Accessibility:** `aria-label`/`title` on every icon-only button; the focus ring is
   `outline: 2px var(--gold)` with `:focus-visible`; contrast ≥ 4.5:1 for body text and ≥ 3:1 for large
   headings (table computed inside `preview.html`).
9. **Robustness:** `prefers-reduced-motion` → animation 0; `prefers-contrast: more` → frame opacity 1, text
   pure white; narrow screen (≤ 900 px) → the HUD collapses to a single column, no overflow.
10. **Determinism:** `e9dc750842175f85` **does not change** (this work does not touch the engine).

---

## 7. Technical decisions

### 7.1 Why a CSS variable *and* a TS token?

CSS paints the panel code; TS feeds the plate generator and `uidomprobe`. With two sources, the plate and the
game would drift apart — and this project has already made exactly that mistake once (map type was defined in
two places, ADR-0006). So `tokens.ts` is the single source and CSS is **generated** from it: the output of
`tokensToCss()` is injected at the top of `index.css` at build time — not via Vite `define`, and not as a
`<style>` injection (because a `.ts` file cannot be `@import`ed from `index.css`), `main.ts` instead does
`document.head.append(tokensStyle())` on startup; it runs before the first paint because it happens before
`App` mounts.

### 7.2 Why base64 fonts?

The single-file bundle rule (ADR-0006). The `@fontsource` woff2 files are already inlined by
`vite-plugin-singlefile` (no limit, the default `assetsInlineLimit` is exceeded); each face is ~15–25 KB,
~64 KB in total → bundle **+~86 KB base64**. Accepted: 2,766 kB → ~2.85 MB. The alternative (a system serif)
does not carry the game's identity; the gain is bigger than the size.

### 7.3 Why `docs/design/preview.html`?

There is no browser in the sandbox but **the user has a browser**. A single-file, CDN-free gallery page: the
user opens it and sees every component with the real fonts and real CSS. The plates are its raster form; both
are produced from the same source.

### 7.4 `arch` rules

```
✗ ui-hex-color   #rrggbb inside src/ui/*.ts (except design/)
✗ ui-emoji       an emoji range inside src/ui
✓ (allowed)      src/ui/design/*
```

These two rules stop emoji and scattered colour from leaking back in — this project has already had exactly
this kind of "slowly creeping back" (an i18n key, asset generation) twice.

---

## 8. Accessibility and resilience

| Condition | Behaviour |
|---|---|
| `prefers-reduced-motion: reduce` | `--dur-*` 0 ms; `animation: none` |
| `prefers-contrast: more` | leather texture off, frame opacity 1.0, text `#fff` |
| `forced-colors: active` | `background: Canvas`, frame `CanvasText`, icons `currentColor` |
| Font failed to load (base64 is already inline) | fallback stack: `Georgia, 'Times New Roman', serif` |
| Small screen ≤ 900 px | HUD bar wraps to 2 rows, minimap 180 px, drawer full width |
| Long TR words ("İmparatorluk") | button `min-width` + `flex-wrap`; no overflow (`uidomprobe` measures it) |

---

## 9. Risks

| Risk | Probability | Impact | Mitigation |
|---|---|---|---|
| The bundle grows (fonts + icons) | High | +90 KB | Measured; above a 5% increase, only 3 font faces + 24 icons |
| `HudOverlay` is 614 lines; touching it breaks it | Medium | the HUD never opens | `uidomprobe` + `hudprobe` on every commit; a diff test per panel |
| CSS tokens defined in two places | Medium | mismatched plate/game | `tokensToCss()` is one-way; literal colours are banned in `index.css` |
| A real screenshot cannot be taken | **Certain** (sandbox) | "no proof" | 3 channels (§5); when the third channel is skipped it **warns** and prints the command |
| The user does not want it *too* similar to EU4 (legal/aesthetic) | Low | redraw | "EU4-class", not a copy: our own arms/colour/filigree language; no EU4 asset, font or icon is used |

---

## 10. Handover

When this plan is done:
- `docs/design/README.md` explains how to add a token/icon to a new panel (one page).
- The `.agents/skills/ui-design-system.md` skill is written (with the repo template): decision tree, bans,
  probe commands.
- A "Phase 3.10 UI skin" line is added to `docs/status/current-phase.md`.
- Benchmark `docs/benchmarks/0019-ui-skin.md`: bundle size, probe numbers, screenshot channel.

---

## 11. Out of scope (will not be done)

- Simulation/balance change, new mechanic, `WORLD_VERSION` bump — **no**.
- A move to React — **no** (ADR-0001 stands; this work is on top of imperative DOM).
- A 3D scene skin (terrain shader, building kits) — separate work; this plan is **2D interface** only.
- Producing new visual assets (portrait art, background illustration) — **no**; everything is vector/CSS.
- Mobile touch gestures — the existing `touch-action` is kept, no new gestures.
