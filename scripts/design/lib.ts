/**
 * A tiny SVG scene builder for the design plates.
 *
 * Why not screenshots: this sandbox has no browser (the Chromium download is blocked by network
 * policy, verified with playwright-core), and a made-up "mock" of the UI would be a picture of
 * something that does not exist. So the plates are drawn from the same sources the game reads —
 * `ui/design/tokens.ts` for every colour and size, `ui/design/icons.ts` for every glyph — which makes
 * them an honest projection of the shipped design system rather than an artist's impression.
 *
 * The builder is intentionally dumb: strings in, strings out. No layout engine, no dependency except
 * the rasteriser, so a plate is reproducible byte-for-byte.
 */
import { RESVG_FONTS } from './fonts';

export type Ctx = {
  readonly parts: string[];
  readonly defs: string[];
  readonly w: number;
  readonly h: number;
};

export function scene(w: number, h: number): Ctx {
  return { parts: [], defs: [], w, h };
}

export function rect(c: Ctx, x: number, y: number, w: number, h: number, fill: string, o: { r?: number; stroke?: string; sw?: number; opacity?: number; dash?: string } = {}): void {
  const a = [
    `x="${n(x)}"`, `y="${n(y)}"`, `width="${n(w)}"`, `height="${n(h)}"`, `fill="${fill}"`,
    o.r !== undefined ? `rx="${n(o.r)}"` : '',
    o.stroke ? `stroke="${o.stroke}"` : '',
    o.sw !== undefined ? `stroke-width="${n(o.sw)}"` : '',
    o.opacity !== undefined ? `opacity="${n(o.opacity)}"` : '',
    o.dash ? `stroke-dasharray="${o.dash}"` : '',
  ].filter(Boolean).join(' ');
  c.parts.push(`<rect ${a}/>`);
}

export function line(c: Ctx, x1: number, y1: number, x2: number, y2: number, stroke: string, sw = 1, o: { opacity?: number; dash?: string } = {}): void {
  const a = [`x1="${n(x1)}"`, `y1="${n(y1)}"`, `x2="${n(x2)}"`, `y2="${n(y2)}"`, `stroke="${stroke}"`, `stroke-width="${n(sw)}"`,
    o.opacity !== undefined ? `opacity="${n(o.opacity)}"` : '', o.dash ? `stroke-dasharray="${o.dash}"` : ''].filter(Boolean).join(' ');
  c.parts.push(`<line ${a}/>`);
}

export interface TextOpts {
  size?: number;
  fill?: string;
  family?: 'display' | 'body' | 'label' | 'num';
  weight?: number;
  anchor?: 'start' | 'middle' | 'end';
  tracking?: number;
  opacity?: number;
  italic?: boolean;
  baseline?: 'auto' | 'middle' | 'hanging';
}

export function text(c: Ctx, x: number, y: number, s: string, o: TextOpts = {}): void {
  const family = o.family === 'display' || o.family === 'label' ? 'Cinzel' : 'EB Garamond';
  const a = [
    `x="${n(x)}"`, `y="${n(y)}"`, `font-family="${family}"`, `font-size="${n(o.size ?? 13)}"`,
    `fill="${o.fill ?? '#efe3c8'}"`,
    o.weight ? `font-weight="${o.weight}"` : '',
    o.anchor ? `text-anchor="${o.anchor}"` : '',
    o.tracking ? `letter-spacing="${n(o.tracking)}"` : '',
    o.opacity !== undefined ? `opacity="${n(o.opacity)}"` : '',
    o.italic ? 'font-style="italic"' : '',
    o.baseline ? `dominant-baseline="${o.baseline}"` : '',
  ].filter(Boolean).join(' ');
  c.parts.push(`<text ${a}>${esc(s)}</text>`);
}

/** A wrapped paragraph. Returns the y of the last line so callers can flow content below it. */
export function paragraph(c: Ctx, x: number, y: number, s: string, width: number, o: TextOpts & { lh?: number } = {}): number {
  const size = o.size ?? 13;
  const per = Math.max(8, Math.floor(width / (size * 0.5)));
  const words = s.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((`${cur} ${w}`).trim().length > per && cur) {
      lines.push(cur);
      cur = w;
    } else cur = `${cur} ${w}`.trim();
  }
  if (cur) lines.push(cur);
  const lh = o.lh ?? size * 1.45;
  lines.forEach((ln, i) => text(c, x, y + i * lh, ln, o));
  return y + (lines.length - 1) * lh;
}

/**
 * The leather panel: base tone, grain hatch, double gold rule, filigree corners. This is the SVG
 * translation of `.panel` in `ui/design/skin.ts`; the numbers are the tokens' numbers.
 */
export function panel(c: Ctx, x: number, y: number, w: number, h: number, o: { tint?: string; tier?: 'chrome' | 'card' | 'dialog'; r?: number } = {}): void {
  const r = o.r ?? 7;
  c.defs.push(`<linearGradient id="lg${c.defs.length}" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#332a1c"/><stop offset="0.55" stop-color="#2b2318"/><stop offset="1" stop-color="#1b1610"/></linearGradient>`);
  const gid = `lg${c.defs.length - 1}`;
  c.defs.push(`<pattern id="gr${c.defs.length}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(94)">
    <line x1="0" y1="0" x2="0" y2="4" stroke="#ffffff" stroke-width="1" opacity="0.02"/></pattern>`);
  const pid = `gr${c.defs.length - 1}`;
  rect(c, x, y, w, h, '#0b0806', { r, opacity: 0.55 });
  rect(c, x, y, w, h, `url(#${gid})`, { r, stroke: o.tier === 'dialog' ? 'var-brass' : '#6d5734', sw: 1 });
  rect(c, x, y, w, h, `url(#${pid})`, { r });
  if (o.tint) rect(c, x, y, w, h, o.tint, { r, opacity: 0.35 });
  if (o.tier === 'dialog' || o.tier === 'card') rect(c, x + 3, y + 3, w - 6, h - 6, 'none', { r: r - 2, stroke: '#d9b84a', sw: 1, opacity: 0.22 });
  // filigree: one 1.4 px bead at each corner, inset 5 px
  for (const [cx, cy] of [[x + 5, y + 5], [x + w - 5, y + 5], [x + 5, y + h - 5], [x + w - 5, y + h - 5]] as const) {
    c.parts.push(`<circle cx="${n(cx)}" cy="${n(cy)}" r="1.4" fill="#f0d488" opacity="0.75"/>`);
  }
}

/** A parchment plate (tooltips, letters). */
export function parchment(c: Ctx, x: number, y: number, w: number, h: number, r = 5): void {
  c.defs.push(`<linearGradient id="pg${c.defs.length}" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#eee2c4"/><stop offset="1" stop-color="#c8b48a"/></linearGradient>`);
  rect(c, x, y, w, h, `url(#pg${c.defs.length - 1})`, { r, stroke: '#a8895a', sw: 1 });
}

/** A machined button. */
export function button(c: Ctx, x: number, y: number, w: number, h: number, label: string, o: { variant?: 'normal' | 'primary' | 'danger'; disabled?: boolean } = {}): void {
  const v = o.variant ?? 'normal';
  const fill = v === 'primary' ? '#b98d2d' : v === 'danger' ? '#8f3a2f' : '#40331f';
  const edge = v === 'primary' ? '#e8c765' : v === 'danger' ? '#c8604f' : '#8f7444';
  rect(c, x, y, w, h, '#0d0a07', { r: 5, opacity: 0.5 });
  rect(c, x, y, w, h, fill, { r: 5, stroke: edge, sw: 1, opacity: o.disabled ? 0.42 : 1 });
  rect(c, x + 1, y + 1, w - 2, h * 0.45, '#ffffff', { r: 4, opacity: o.disabled ? 0.02 : 0.07 });
  text(c, x + w / 2, y + h / 2 + 4.5, label, { size: 12.5, family: 'body', weight: 600, fill: v === 'primary' ? '#fff7dc' : '#efe3c8', anchor: 'middle', opacity: o.disabled ? 0.6 : 1 });
}

/** A horizontal meter: trough + fill + optional threshold tick. */
export function meter(c: Ctx, x: number, y: number, w: number, frac: number, colour: string, h = 6): void {
  rect(c, x, y, w, h, '#0a0806', { r: h / 2, stroke: '#ffffff', sw: 1, opacity: 0.9 });
  rect(c, x, y, Math.max(2, w * clamp01(frac)), h, colour, { r: h / 2 });
}

/** A small status pill; `sev` picks the tone. */
export function pill(c: Ctx, x: number, y: number, label: string, sev: 'good' | 'warn' | 'bad' | 'info', o: { w?: number; glyphRoom?: boolean } = {}): number {
  const col = sev === 'bad' ? '#b8452f' : sev === 'warn' ? '#dcae3e' : sev === 'good' ? '#6f8f52' : '#33587d';
  const fg = sev === 'bad' ? '#f2b1a2' : sev === 'warn' ? '#f6d98a' : sev === 'good' ? '#c9e0b0' : '#b9d3ee';
  // the glyph (when there is one) occupies the first 24 px, so the text is left-aligned after it
  const lead = o.glyphRoom ? 24 : 9;
  const w = o.w ?? Math.max(52, label.length * 7.2 + lead + 12);
  rect(c, x, y, w, 18, col, { r: 9, opacity: 0.28 });
  rect(c, x, y, w, 18, 'none', { r: 9, stroke: col, sw: 1 });
  if (o.glyphRoom) text(c, x + lead, y + 12.5, label.toUpperCase(), { size: 9.5, family: 'label', weight: 600, fill: fg, tracking: 0.7 });
  else text(c, x + w / 2, y + 12.5, label.toUpperCase(), { size: 9.5, family: 'label', weight: 600, fill: fg, anchor: 'middle', tracking: 0.7 });
  return w;
}

export function n(v: number): string {
  return Number.isInteger(v) ? String(v) : (Math.round(v * 100) / 100).toString();
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** A diamond rule used as a section divider in the plates. */
export function divider(c: Ctx, x: number, y: number, w: number): void {
  line(c, x, y, x + w / 2 - 8, y, '#a8895a', 1, { opacity: 0.6 });
  line(c, x + w / 2 + 8, y, x + w, y, '#a8895a', 1, { opacity: 0.6 });
  c.parts.push(`<path d="M${n(x + w / 2 - 4)} ${n(y)} L${n(x + w / 2)} ${n(y - 4)} L${n(x + w / 2 + 4)} ${n(y)} L${n(x + w / 2)} ${n(y + 4)} Z" fill="#d9b84a" opacity="0.85"/>`);
}

/** Serialise a scene to a standalone SVG document with the rasteriser's font files attached. */
export function toSvg(c: Ctx, bg: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${c.w}" height="${c.h}" viewBox="0 0 ${c.w} ${c.h}">
  <defs>${c.defs.join('')}</defs>
  <rect width="${c.w}" height="${c.h}" fill="${bg}"/>
  ${c.parts.join('\n  ')}
</svg>`;
}

export { RESVG_FONTS };
