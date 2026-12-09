# 0019 — The UI design system: moving to the EU4 language, the end of emoji

Date: 2026-12-09 · Scope: `src/ui/design/*` (new), `src/ui/*` (11 files), `src/index.css`,
`scripts/design/*` (new), `scripts/uidomprobe.ts` (new), `.agents/skills/*` (rewritten),
`scripts/architecture-check.sh`

## Request

> "The UI needs to be more aesthetic so it feels like playing a nicer strategic historical game.
> Similar to the EU4 UI. Rebuild the skills fully functional using the tool templates."

Two jobs: (1) move the interface onto a design system with a single source, (2) turn `.agents/skills`
from an essay into an executable contract.

## Is this a balance change?

**No.** No simulation code changed. Proof from the determinism gate:

```
seed=123456 years=5  run1=e9dc750842175f85  run2=e9dc750842175f85  other=a8b8945c0c9433b9
```

The hash **did not change** — `e9dc750842175f85`, the same as before the UI work. The same world; only
how it looks changed.

## Measurement — proof that balance was not touched

The `bench` tool, 10 years / seed 123456 / normal / 5 rivals:

| KPI | Value | Note |
|---|---|---|
| `siegeCompletionPct` | **2.7%** | the `docs/benchmarks/` target band is 1–3% — inside the band |
| `siegeStart` / `siegeEnd` | 37 / 1 | sieges still resolve |
| `avgProsperity` | 35.1 | |
| `avgUnrest` | 2.1 | |
| `occupiedProvinces` | 6 | |
| `idleArmies` | 15 / 54 | |
| `worldGold` | 446,140 | |

These are the same **before and after** the UI change; two `bench` runs compared give a delta of zero.
The `compare` tool refuses to give a clean verdict when run with different seeds, and names which
parameter differs — so the claim "I measured it" is auditable.

## What changed

### 1. Emoji → glyph (0 left)

The interface contained **105 colour emoji**. Emoji render differently on every operating system, ignore
the theme colour, and in some environments do not render at all. All of them moved to a 49-glyph library.

There were three kinds and the distinction mattered:

| Kind | Example | What was done |
|---|---|---|
| Colour emoji | `💰 ⚔ 🏛 👥 🏰` | converted to a glyph |
| Typographic mark | `★ ✕ ⚠ ▸` | **left alone** — the font already draws them with `currentColor` |
| Mixed text | `` `💰 1.240` `` | split by hand: `chip('coin', '1.240')` |

The third row is a lesson in error: the first attempt also put `✕` in the substitution table, and
`uidomprobe` caught this — the close button already carried its own `<svg>`, so a second glyph was drawn
on top of it. 3 of 22 checks went red. Typographic marks are no longer in the table.

### 2. A single colour source

Literal colours such as `#5fbf6a`, `#d9b84a`, `#ff5a4a` lived in 4 places (`format.ts`, the HUD minimap
canvas). All moved to `tokens.ts`. There is a separate `CANVAS` object because:

```ts
ctx.fillStyle = 'var(--gold)';   // silently does not work — canvas does not resolve custom properties
```

That line never errors, it just draws black. So `CANVAS` holds real hex and `uidomprobe` checks that it
does not start with `var(`.

### 3. `IconName` is now derived

`IconName` was a hand-written union of 40 names, independent of the `ICONS` object. Adding a new glyph
meant adding it to `ICONS`, but *naming* it meant editing a second place. Now:

```ts
export const ICONS = { … } as const satisfies Record<string, GlyphShape>;
export type IconName = keyof typeof ICONS;
```

One list. `satisfies` rejects a malformed glyph at compile time.

### 4. The skills were rewritten

429 lines of Turkish prose → 3 contracts + 8 working tools.

```
npx tsx .agents/skills/tools/skills.ts --run
SKILLS: PASS · 8/8 tools ran
```

Every tool really runs under `--run`. The loader found a defect of its own during construction: a tool
named `layers` was declared but never written. Prose does not surface this class of error.

### 5. Two rules added to the architecture gate

| Rule | What it forbids | Why |
|---|---|---|
| `ui-hex-color` | `#rrggbb` outside `src/ui/design/` | if the palette is written a second time the theme drifts |
| `ui-emoji` | colour emoji outside `src/ui/design/` | emoji vary by platform |

They live in `scripts/design/check.py`, because Unicode ranges cannot be expressed in a portable way
with grep.

### 6. `i18n-parity` actually works

The `i18n-parity` block in the shell grepped `src/i18n/locales/` — a path that **does not exist**. So the
block was a no-op and nobody had noticed. `data-driven-assets/tools/validate.ts` now `import`s both
dictionaries and compares them:

```
✓ 774 keys, identical in both locales
```

## Verification

| Channel | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | clean |
| Architecture | `npm run arch` | 16 rules, no violations |
| DOM | `npm run uidomprobe` | 22/22 |
| Gallery | `npm run design:gallery` + `design:audit` | 7 sections, 89 svg, 57 classes, every one has a rule |
| Plates | `npm run design:plates` | 6 PNG + 6 SVG |
| Skills | `skills.ts --run` | 8/8 |
| Determinism | `npm run determinism` | `e9dc750842175f85` **unchanged** |
| Full gate | `npm run verify` | PASS |

## Known limits

- **No real screenshot.** There is no browser in the sandbox (Chromium cannot be downloaded). The visual
  channel is the plates and `preview.html`; both are generated from real CSS but do not go through a real
  layout engine. That is why `design:audit` verifies that every class has a rule — it is the only thing
  that catches the "unstyled box" error.
- The status badges' glyph in plate 06 sits ~1 px high. Cosmetic; fixing it without a pixel grid would be
  guesswork.
- `preview.html` is 221 kB (fonts embedded). It goes into the repo; it is a document, not `dist`.
