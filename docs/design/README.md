# Sovereign design system

A single-source interface layer aimed at EU4's *historiated grand-strategy* language. Every colour lives
in `tokens.ts`, every glyph in `icons.ts`. A hex or an emoji written anywhere else fails the gate.

---

## What is here

| Path | What | How it is produced |
|---|---|---|
| `plates/01-hud.png` | The in-game HUD: dynasty bar, 5 statistics, alert flags, date/speed/map modes, minimap, ledger drawer, province card, army counter, parchment toast | `npm run design:plates` |
| `plates/02-province.png` | Province + army cards, parchment tooltip, event log, courier panel | ″ |
| `plates/03-dialog.png` | Diplomacy dialog — frame, title rail, plinth | ″ |
| `plates/04-menu.png` | Main menu + world-creation wizard + culture cards | ″ |
| `plates/05-tokens.png` | Palette, type scale, 49 glyphs, semantic tones | ″ |
| `plates/06-states.png` | Component states: button, status badge, value+trend, gauge, surface tiers, accessibility | ″ |
| `preview.html` | **Live gallery** — real `skinCss()` + `tokensCss()` + base64 fonts, one file, no network | `npm run design:gallery` |

`plates/*.svg` sits next to each PNG: a plate is a *vector* scene, the PNG is only a carrier.

---

## How it is verified

There is no browser in this sandbox (Chromium cannot be downloaded), so "open the game and look" is not
possible. Instead there are three channels — none of them substitutes for another:

```bash
npm run design           # gallery + 6 plates + audit
npm run uidomprobe       # 22 checks: the real HUD and panels in jsdom
npm run arch             # ui-hex-color + ui-emoji gates
```

| Channel | What it proves | What it does not prove |
|---|---|---|
| `uidomprobe` | Glyphs are SVG, no emoji, `aria-label` present, tabular numbers, glyph substitution idempotent | How it *looks* |
| `design:plates` | The visual language itself — plates are read by a human | The running DOM |
| `design:audit` | The gallery parses, every class has a rule, 5 fonts embedded | Browser layout |

Open `preview.html` **in your own browser**: it shows the same CSS, the same fonts and the same glyphs as
the real game, and needs no network access.

---

## The three tiers

A screen has at most **one dialog** and at most **three chrome surfaces**. This is not an aesthetic
preference but a readability rule: even in EU4, if more than three frames are on screen at once the
player cannot tell where to look.

| Tier | Class | Use | Shadow |
|---|---|---|---|
| Chrome | `surface-chrome` | HUD bars, minimap frame, drawer | low |
| Card | `surface-card` | Rows, unit cards, doctrine tiles | medium, brightens on hover |
| Dialog | `surface-dialog` | Modals — singular | deep, filleted corners |

---

## Typography

| Role | Font | Use |
|---|---|---|
| Display | **Cinzel 600** | Titles, dialog name, date |
| Label | **Cinzel 400**, 9–11 px, `.14em`–`.22em` tracking | Section labels, statistic names |
| Body | **EB Garamond 400**, 13–15 px | Panel text, descriptions |
| Numeric | **EB Garamond 600**, `font-variant-numeric: tabular-nums` | Every number |

Numbers are always tabular. If `1,240` and `98,400` do not line up in a column the player cannot compare
two rows — in a strategy game that is a readability bug.

The fonts are embedded as base64 woff2 in `ui/design/fonts.ts` (~140 kB). No network, no runtime asset
generation (ADR-0006). `scripts/design/fonts.ts` produces them; do not edit them by hand.

---

## Glyphs

49 glyphs, 24×24 grid, 1.5 px stroke, `currentColor`. They replaced emoji: emoji draw differently on every
operating system and on some do not draw at all.

```ts
import { icon, iconButton, chip, warnLine } from './design/…';
icon('coin', { size: 14 });              // a single glyph
iconButton('coin', 'Collect tax', fn)    // glyph + label
chip('stability', '+1')                  // glyph + value
```

**Typographic marks are not emoji.** `★ ✕ ⚠ ▸` are drawn by the font with `currentColor`; they follow the
theme change. That is why they are not in the substitution table — if they were, a close button that
already draws its own glyph would get a second one on top. `uidomprobe` caught exactly that.

---

## Accessibility

- **Colour is never the only channel.** Every state colour also carries a glyph and a word (`warnLine`,
  `.status[data-sev]`). Readable under deuteranopia and on a monochrome screen.
- **The focus ring** is visible and `outline-offset` is not negative.
- **`prefers-reduced-motion`** reduces every transition to 0.001 ms; scene shake is turned off.
- **`prefers-contrast: more`** removes the leather texture and brings lines to full opacity.
- **`forced-colors`** falls back to the system `Canvas` / `CanvasText` colours.
- Icon-only buttons carry `aria-label`; `uidomprobe` checks it.

---

## Adding a new colour or glyph

1. Add the colour to `ui/design/tokens.ts` → `palette`. Do not write a hex anywhere else. Code that draws
   to a canvas uses `CANVAS`: `ctx.fillStyle = 'var(--gold)'` **silently does nothing**.
2. Add the glyph to `ui/design/icons.ts` → `ICONS`. `IconName` is derived from that object; there is no
   second list. Keeping two lists meant a new glyph could be drawn and *not nameable*.
3. `npm run design && npm run uidomprobe && npm run arch`.
4. Regenerate the plates — plate 05 reads the glyph grid from `ICONS` and does not keep its own copy.

When you change a colour, the plates and the gallery are regenerated **in the same commit**; otherwise the
document tells the wrong story.
