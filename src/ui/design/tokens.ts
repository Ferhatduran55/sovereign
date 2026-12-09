/**
 * The design tokens: the one place a colour, a typeface size, a spacing step, a shadow or a
 * transition duration is allowed to exist.
 *
 * Two consumers read this module and must never disagree:
 *  - the running game, through `tokensStyle()` which `main.ts` injects before the first paint;
 *  - the design plates and `scripts/design/*`, which rasterise the same values into documentation.
 *
 * That is why it is TypeScript and not a hand-written CSS block. A palette split across two files
 * drifted twice in this repo already (map lettering, and the coast texture), and the symptom both
 * times was a preview that looked right while the game looked wrong.
 *
 * Pure data + two string builders. No DOM, no imports: `ui/` may only depend on `shared/`, `data/`
 * and a read-only `engine/`, and this file is imported by probes as well as by the app.
 */

/** A hex colour as a string literal so typos fail at compile time rather than paint a hole. */
type Hex = `#${string}`;

export interface Palette {
  /** Body text. */
  readonly ink: Hex;
  /** Secondary text, labels, hints. */
  readonly inkDim: Hex;
  /** Nothing here, and the map behind it. */
  readonly inkFaint: Hex;
  /** Chrome: titles, rules, the primary action. */
  readonly gold: Hex;
  readonly goldBright: Hex;
  readonly goldDeep: Hex;
  /** Second-tier trim and dividers. */
  readonly brass: Hex;
  /** War, sieges, danger. */
  readonly blood: Hex;
  readonly bloodDeep: Hex;
  /** Diplomacy, alliances, the sea. */
  readonly navy: Hex;
  readonly navyDeep: Hex;
  /** Prosperity, growth, a healthy balance. */
  readonly moss: Hex;
  readonly mossDeep: Hex;
  /** Warning: a threshold was crossed but nothing is broken yet. */
  readonly warn: Hex;
  /** Parchment: tooltips, letters, the event log. */
  readonly parch: Hex;
  readonly parchDeep: Hex;
  /** Leather ground, from light to dark, for the three surface tiers. */
  readonly leather: Hex;
  readonly leatherDeep: Hex;
  readonly leatherBlack: Hex;
  /** The dimming veil behind a dialog. */
  readonly night: Hex;
  /** What the sun in the sky behind a HUD bar looks like. */
  readonly sky: Hex;
}

export const palette: Palette = {
  ink: '#efe3c8',
  inkDim: '#b8a984',
  inkFaint: '#7d735c',
  gold: '#d9b84a',
  goldBright: '#f0d488',
  goldDeep: '#8a6d3b',
  brass: '#a8895a',
  blood: '#b8452f',
  bloodDeep: '#5c1f18',
  navy: '#33587d',
  navyDeep: '#16283c',
  moss: '#6f8f52',
  mossDeep: '#2f4026',
  warn: '#dcae3e',
  parch: '#e6d8b8',
  parchDeep: '#c8b48a',
  leather: '#2b2318',
  leatherDeep: '#1b1610',
  leatherBlack: '#100d09',
  night: '#0a0806',
  sky: '#0b1822',
};

/** Semantic tones used by panels, chips and the trend cues. */
export interface Tone {
  readonly fg: Hex;
  readonly line: Hex;
  /** Any CSS colour: some tones need alpha, so this is not restricted to hex. */
  readonly wash: string;
}
export const tones: Record<'gold' | 'blood' | 'navy' | 'moss' | 'warn' | 'neutral', Tone> = {
  gold: { fg: '#f0d488', line: '#a8895a', wash: 'rgba(217,184,74,0.14)' },
  blood: { fg: '#f2b1a2', line: '#b8452f', wash: 'rgba(184,69,47,0.18)' },
  navy: { fg: '#b9d3ee', line: '#33587d', wash: 'rgba(51,88,125,0.22)' },
  moss: { fg: '#c9e0b0', line: '#6f8f52', wash: 'rgba(111,143,82,0.18)' },
  warn: { fg: '#f6d98a', line: '#dcae3e', wash: 'rgba(220,174,62,0.16)' },
  neutral: { fg: '#d9cfb6', line: '#6a5f4b', wash: 'rgba(255,255,255,0.06)' },
};

/** Type scale. Sizes are px at 1× zoom; the HUD multiplies by `--ui-scale`. */
export interface TypeScale {
  readonly families: { readonly display: string; readonly body: string; readonly num: string; readonly label: string };
  readonly sizes: { readonly xs: string; readonly sm: string; readonly md: string; readonly lg: string; readonly xl: string; readonly xxl: string; readonly hero: string };
  readonly line: { readonly tight: string; readonly normal: string; readonly loose: string };
  readonly track: { readonly label: string; readonly title: string };
}

export const type: TypeScale = {
  families: {
    // Shipped, not assumed: these load from base64 in `ui/design/fonts.css` so the plates and the
    // game render the same letterform. The fallback stack still ends in a serif on purpose.
    display: "'Cinzel', 'Trajan Pro', Georgia, 'Times New Roman', serif",
    body: "'EB Garamond', Georgia, 'Times New Roman', serif",
    num: "'EB Garamond', Georgia, 'Times New Roman', serif",
    label: "'Cinzel', Georgia, serif",
  },
  sizes: { xs: '10.5px', sm: '12px', md: '13.5px', lg: '15px', xl: '17px', xxl: '22px', hero: '30px' },
  line: { tight: '1.15', normal: '1.4', loose: '1.6' },
  track: { label: '0.14em', title: '0.04em' },
};

/** Spacing steps on a 2 px grid — no arbitrary margins in panel code. */
export const space = { px: '1px', xxs: '2px', xs: '4px', sm: '6px', md: '8px', lg: '12px', xl: '16px', xxl: '24px', huge: '32px' } as const;

export const radius = { xs: '3px', sm: '5px', md: '7px', lg: '10px', pill: '999px' } as const;

/** Shadow recipes. `inner` is the letterpress that makes a flat box look milled into leather. */
export const shadow = {
  chrome: '0 2px 8px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,232,180,0.06)',
  card: '0 6px 18px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,232,180,0.07)',
  dialog: '0 18px 48px rgba(0,0,0,0.62), inset 0 1px 0 rgba(255,232,180,0.09)',
  inset: 'inset 0 0 0 1px rgba(255,232,180,0.05), inset 0 12px 22px rgba(0,0,0,0.25)',
  glow: '0 0 14px rgba(217,184,74,0.4)',
  seal: '0 0 0 1px rgba(0,0,0,0.6), 0 3px 10px rgba(0,0,0,0.6), inset 0 0 0 1px rgba(255,232,180,0.18)',
} as const;

/** Motion. Nothing over 200 ms: in a grand strategy a slow UI reads as a laggy one. */
export const motion = { fast: '90ms', base: '160ms', slow: '200ms', ease: 'cubic-bezier(.2,.7,.3,1)' } as const;

/** Layer order. A dialog must never be under a HUD bar, whatever the DOM order happens to be. */
export const z = { map: '0', counters: '5', hud: '20', drawer: '30', menu: '40', dialog: '50', toast: '60', fatal: '9999' } as const;

/** Texture knobs, so the leather can be tuned in one place and both surfaces hear about it. */
export const texture = {
  /** Opacity of the grain overlay on `.leather` — enough to feel milled, not enough to read as noise. */
  grain: '0.055',
  /** Parchment tooth, used by tooltips and the event log. */
  tooth: '0.07',
} as const;

/** Every token above, flattened to CSS custom properties. */
export function tokensCss(): string {
  const p = Object.entries(palette).map(([k, v]) => `--${kebab(k)}: ${v};`).join('\n  ');
  const t = Object.entries(tones).map(([k, v]) => `--tone-${k}: ${v.fg};\n  --tone-${k}-line: ${v.line};\n  --tone-${k}-wash: ${v.wash};`).join('\n  ');
  const s = Object.entries(space).map(([k, v]) => `--sp-${k}: ${v};`).join('\n  ');
  const r = Object.entries(radius).map(([k, v]) => `--r-${k}: ${v};`).join('\n  ');
  const sh = Object.entries(shadow).map(([k, v]) => `--sh-${k}: ${v};`).join('\n  ');
  const m = Object.entries(motion).map(([k, v]) => `--dur-${k}: ${v};`).join('\n  ');
  const zz = Object.entries(z).map(([k, v]) => `--z-${k}: ${v};`).join('\n  ');
  const fs = Object.entries(type.sizes).map(([k, v]) => `--fs-${k}: ${v};`).join('\n  ');
  return `:root {
  ${p}
  ${t}
  --font-display: ${type.families.display};
  --font-body: ${type.families.body};
  --font-num: ${type.families.num};
  --font-label: ${type.families.label};
  ${fs}
  --lh-tight: ${type.line.tight};
  --lh-normal: ${type.line.normal};
  --lh-loose: ${type.line.loose};
  --track-label: ${type.track.label};
  --track-title: ${type.track.title};
  ${s}
  ${r}
  ${sh}
  ${m}
  --ease: ${motion.ease};
  ${zz}
  --grain: ${texture.grain};
  --tooth: ${texture.tooth};
}`;
}

/**
 * The leather surface, as a `background` value.
 *
 * Four layers, cheapest first: a warm radial highlight so the panel is not a flat rectangle, the
 * two-axis grain, and the base tone. `--tint` lets a panel shift hue (a war cabinet is redder) without
 * inventing a new texture.
 */
export function leatherBackground(tint = 'rgba(0,0,0,0)'): string {
  return [
    'radial-gradient(120% 90% at 50% 0%, rgba(255,226,170,0.055), rgba(0,0,0,0) 60%)',
    `linear-gradient(${tint}, ${tint})`,
    'repeating-linear-gradient(94deg, rgba(255,255,255,0.022) 0 1px, rgba(0,0,0,0) 1px 3px)',
    'repeating-linear-gradient(4deg, rgba(0,0,0,0.05) 0 1px, rgba(255,255,255,0.014) 1px 4px)',
    'linear-gradient(180deg, var(--leather), var(--leather-deep))',
  ].join(', ');
}

/** The parchment surface, for tooltips and letters: warmer, lighter, with a tooth. */
export function parchBackground(): string {
  return [
    'radial-gradient(100% 100% at 30% 0%, rgba(255,255,255,0.35), rgba(255,255,255,0) 55%)',
    'repeating-linear-gradient(52deg, rgba(120,92,48,var(--tooth)) 0 1px, rgba(0,0,0,0) 1px 3px)',
    'linear-gradient(180deg, var(--parch), var(--parch-deep))',
  ].join(', ');
}

function kebab(s: string): string {
  return s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/** Filigree corner marks, as a CSS `background-image` value for the four `.corner` nodes. */
export const filigree = {
  topLeft: 'radial-gradient(circle at 0 0, rgba(240,212,136,0.85) 0 1.5px, rgba(240,212,136,0) 1.6px)',
  topRight: 'radial-gradient(circle at 100% 0, rgba(240,212,136,0.85) 0 1.5px, rgba(240,212,136,0) 1.6px)',
  bottomLeft: 'radial-gradient(circle at 0 100%, rgba(240,212,136,0.85) 0 1.5px, rgba(240,212,136,0) 1.6px)',
  bottomRight: 'radial-gradient(circle at 100% 100%, rgba(240,212,136,0.85) 0 1.5px, rgba(240,212,136,0) 1.6px)',
} as const;


/**
 * The handful of colours the 2-D canvases need.
 *
 * `ctx.fillStyle = 'var(--gold)'` silently does nothing — the canvas API resolves no custom
 * properties — so the minimap and the marquee cannot read the stylesheet. They read this instead,
 * which is why it lives here next to `palette` rather than inline in the drawing code.
 */
export const CANVAS = {
  self: '#ffffff',
  ally: '#7fe08a',
  enemy: '#ff5a4a',
  battle: '#ff9a2a',
  frame: '#d9b84a',
  viewport: 'rgba(255,240,180,0.95)',
} as const;
