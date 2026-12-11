/**
 * Engraved iconography: 24×24 line glyphs drawn with `currentColor`.
 *
 * Emoji were used before this. They are the wrong tool for a grand-strategy interface: the same
 * character is a coloured cartoon on Windows, a flat monochrome on Linux, and a missing box on some
 * systems — so the HUD's information hierarchy changed depending on the player's OS. These glyphs
 * are path data: identical everywhere, tintable by the tone system, and printable in the design
 * plates from the same source.
 *
 * Every glyph is described as a list of SVG path `d` strings on a 24×24 grid, stroked at 1.5 px with
 * round caps. That is the whole contract; `icon()` is the only renderer.
 */


/**
 * Path data on a 24×24 grid. `stroke` glyphs are stroked at 1.5; `fill` ones are filled (used for the
 * small solid marks: chevrons, the play triangle, the alert dot) so they stay legible at 10 px.
 */
export const ICONS = {
  coin: { circles: [[12, 12, 8.2]], d: ['M12 6.6v10.8', 'M9.4 9.1c0-1 .9-1.6 2.6-1.6s2.7.7 2.7 1.8c0 2.7-5.4 1.5-5.4 4.2 0 1.1 1 1.8 2.7 1.8s2.6-.6 2.6-1.6'] },
  manpower: { d: ['M9 20v-6.4a3 3 0 0 1 6 0V20', 'M12 10.6a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2'], circles: [[12, 7, 3.6]] },
  supply: { d: ['M4 9.5h16l-1.7 9.2a1.6 1.6 0 0 1-1.6 1.3H7.3a1.6 1.6 0 0 1-1.6-1.3Z', 'M8.5 9.5c0-3 1.5-5 3.5-5s3.5 2 3.5 5', 'M9.5 13v3.5', 'M12 13v3.5', 'M14.5 13v3.5'] },
  stability: { d: ['M12 2.6v18.8', 'M4.6 6.4h14.8', 'M6.6 6.4 3.2 13h6.8Z', 'M17.4 6.4 14 13h6.8Z', 'M8.6 21h6.8'] },
  prestige: { d: ['M12 2.8l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.65l-5.8 3.05 1.1-6.45-4.7-4.6 6.5-.95Z'] },
  sword: { d: ['M20.4 3.6 10.6 13.4', 'M14.2 3.6h6.2v6.2', 'M8.6 11.4l4 4', 'M6.4 13.6 3.6 16.4l4 4 2.8-2.8', 'M10.4 17.6l-2.4 2.4'] },
  shield: { d: ['M12 2.6 4.4 5.6v7.1c0 4.4 3.2 7.5 7.6 8.7 4.4-1.2 7.6-4.3 7.6-8.7V5.6Z'] },
  crown: { d: ['M3.4 18.6h17.2', 'M4.6 7.2l3.2 5 4.2-7 4.2 7 3.2-5', 'M5.2 18.6l-1-9.4 4.4 3.4L12 3.8l3.4 8.8 4.4-3.4-1 9.4'] },
  scroll: { d: ['M6 4h11.4a2.6 2.6 0 0 1 0 5.2H8.6', 'M6 4a2.6 2.6 0 0 0 0 5.2h2.6', 'M8.6 9.2V20', 'M17.4 9.2v8.2a2.6 2.6 0 0 0 2.6 2.6H8.6', 'M8.6 20a2.6 2.6 0 0 1-2.6-2.6V9.2'] },
  ship: { d: ['M4.4 13.4h15.2l-2.1 5.4a2 2 0 0 1-1.9 1.3H8.4a2 2 0 0 1-1.9-1.3Z', 'M12 3v10.4', 'M12 5.6 6.8 11', 'M12 5.6 17.2 11'] },
  siege: { d: ['M4 20V9.6h9.6V20', 'M4 9.6 8.8 5H18v4.6', 'M13.6 5V2.6', 'M17.6 8.4l3.4-.6', 'M4 20h16', 'M7.4 13.4v3.2', 'M10.6 13.4v3.2'] },
  trade: { d: ['M4 8h13', 'M13.6 4.4 17.2 8l-3.6 3.6', 'M20 16H7', 'M10.4 12.4 6.8 16l3.6 3.6'] },
  diplomacy: { d: ['M8.8 4.2 3.4 12h11L9 4.2Z', 'M4.6 12v6.4h8.4V12', 'M14.4 6.4h6.2', 'M17.4 3.2v6.4', 'M14.4 20.2h6.2'] },
  army: { d: ['M6.4 20v-5.6l5.6-3.6 5.6 3.6V20', 'M6.4 20h11.2', 'M12 7.4a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2', 'M9.2 14.4V20', 'M14.8 14.4V20'] },
  spear: { d: ['M12 2.4 15.4 8 12 10.2 8.6 8Z', 'M12 9.4v12.2', 'M9.4 17.8h5.2'] },
  archer: { d: ['M16.8 3.2c-5.7 4.2-5.7 13.4 0 17.6', 'M16.8 3.2v17.6', 'M4 12h10.6', 'M10.8 8.8 14 12l-3.2 3.2'] },
  cavalry: { d: ['M4.2 18.8h3l1.5-4 3.2-1.1 3.1 1.5 1 3.6h3l1.6-2.1-1.2-3.4-2.8-1-1.7-3.2-4.4-2.4-3.8 2-1.1 4.2-1.4 2.1Z', 'M13.8 8.8 16.2 5.4l2.6 1', 'M7.2 18.8 6.5 21', 'M17 18.8l.5 2.2'] },
  horseArcher: { d: ['M4.2 18.8h3l1.5-4 3.2-1.1 3.1 1.5 1 3.6h3l1.6-2.1-1.2-3.4-2.8-1-1.7-3.2-4.4-2.4-3.8 2-1.1 4.2-1.4 2.1Z', 'M13.8 8.8 16.2 5.4l2.6 1', 'M7.2 18.8 6.5 21', 'M17 18.8l.5 2.2', 'M3 4h8', 'M8.5 2l2.5 2-2.5 2'] },
  city: { d: ['M3.6 20V11l4-2.6V20', 'M7.6 20V6.4L12 3.6 16.4 6.4V20', 'M16.4 20V8.4l4 2.6V20', 'M3.6 20h16.8', 'M10.2 20v-4.2h3.6V20'] },
  fort: { d: ['M4 20V8.4h3.2V5.6h2.4v2.8h4.8V5.6h2.4v2.8H20V20', 'M4 20h16', 'M9.6 20v-5.2h4.8V20'] },
  march: { d: ['M3.4 20.4 9 8.2l4 6.6 3-4.4 4.6 10', 'M7.6 20.4h12.8'] },
  river: { d: ['M3.4 7.2c2.8 0 2.8 3.2 5.6 3.2s2.8-3.2 5.6-3.2 2.8 3.2 5.6 3.2', 'M3.4 14.4c2.8 0 2.8 3.2 5.6 3.2s2.8-3.2 5.6-3.2 2.8 3.2 5.6 3.2'] },
  mountain: { d: ['M2.8 19.4 9 6.6l4.2 8.2 2.6-4.4 5.4 9Z', 'M7.2 11.2 9 6.6l1.8 3.4'] },
  forest: { d: ['M12 3.4 6.4 12h11.2Z', 'M12 8.6 7.2 17.4h9.6Z', 'M12 17.4V21'] },
  desert: { d: ['M2.8 19.4c3.2-4.6 6-4.6 9.2 0 3.2-4.6 6-4.6 9.2 0', 'M16.6 4.4a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8', 'M16.6 2.6v1', 'M16.6 11.8v1', 'M13.2 7.8h-1', 'M21 7.8h-1'] },
  farm: { d: ['M12 21V9.2', 'M12 13.4 6.4 9.2', 'M12 13.4 17.6 9.2', 'M12 9.2V3.2', 'M8.4 5.6c1.4-.9 2.6-.8 3.6 0', 'M15.6 5.6c-1.4-.9-2.6-.8-3.6 0'] },
  mine: { d: ['M3.4 20.6 14.4 9.6', 'M9.2 14.8 6.4 12', 'M15.6 3.4l5 5', 'M13 6l5 5', 'M17.6 3.4 20.6 6.4'] },
  port: { d: ['M4.2 15.6h15.6', 'M4.2 15.6 6 20h12l1.8-4.4', 'M12 3.4v8', 'M8.6 6.6 12 3.4l3.4 3.2', 'M12 11.4v4.2'] },
  temple: { d: ['M4 20V9.4h16V20', 'M4 20h16', 'M2.6 9.4 12 3.4l9.4 6', 'M8.6 20v-5.6h6.8V20', 'M12 6.2v1'] },
  university: { d: ['M12 3.4 2.8 8.2 12 13l9.2-4.8Z', 'M6.2 10.6v5.2c0 1.8 2.6 3.2 5.8 3.2s5.8-1.4 5.8-3.2v-5.2', 'M21.2 8.2v6'] },
  unrest: { d: ['M4 20c2.4-6 4.4-6 6.8 0', 'M13.2 20c2.4-6 4.4-6 6.8 0', 'M8.6 4.2 12 11.2l3.4-7'] },
  plague: { circles: [[12, 13, 5.4]], d: ['M12 3.4v2.2', 'M12 20.4v2.2', 'M3.4 13h2.2', 'M18.4 13h2.2', 'M5.9 6.1l1.6 1.6', 'M16.5 18.3l1.6 1.6', 'M18.1 6.1l-1.6 1.6', 'M7.5 18.3l-1.6 1.6'] },
  truce: { d: ['M12 3.4v17.2', 'M7 5.6h10v11H7Z', 'M9.6 8.6h4.8', 'M9.6 11.4h4.8'] },
  peace: { d: ['M12 3.2v17.6', 'M12 8 6 4.6', 'M12 8l6-3.4', 'M12 12.4 5.6 8.8', 'M12 12.4l6.4-3.6', 'M12 20.8 7.2 14h9.6Z'] },
  alert: { d: ['M12 3.2 21.4 20H2.6Z', 'M12 9.4v4.8'], circles: [[12, 17.2, 0.95]] },
  star: { d: ['M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.45l-5.8 3.05 1.1-6.45-4.7-4.6 6.5-.95Z'] },
  clock: { circles: [[12, 12, 8.4]], d: ['M12 6.8V12l3.6 2.2'] },
  speed: { d: ['M3.4 17.6a9.6 9.6 0 1 1 17.2 0', 'M12 17.6 16.6 11'], circles: [[12, 17.6, 1.2]] },
  pause: { fill: true, d: ['M7 5h3.4v14H7Z', 'M13.6 5H17v14h-3.4Z'] },
  play: { fill: true, d: ['M7.4 4.6 19 12 7.4 19.4Z'] },
  fastForward: { fill: true, d: ['M2.8 5.4 11.4 12l-8.6 6.6Z', 'M12 5.4 20.6 12 12 18.6Z'] },
  arrowRight: { d: ['M4 12h15', 'M12.5 5.5 19 12l-6.5 6.5'] },
  bell: { d: ['M18 9.2a6 6 0 0 0-12 0c0 6.4-2.8 6.4-2.8 8.2h17.6C20.8 15.6 18 15.6 18 9.2Z', 'M9.5 20.2h5'] },
  info: { circles: [[12, 12, 9]], d: ['M12 10.6v5.8', 'M12 7.4v.1'] },
  mapEye: { circles: [[12, 12, 1]], d: ['M3.2 6.4 9 3.8l6 2.4 5.8-2.4v14L15 20.2 9 17.8l-5.8 2.4Z', 'M9 3.8v14', 'M15 6.2v14', 'M6.8 11.8s1.8-2.8 5.2-2.8 5.2 2.8 5.2 2.8-1.8 2.8-5.2 2.8-5.2-2.8-5.2-2.8Z'] },
  close: { d: ['M5.6 5.6l12.8 12.8', 'M18.4 5.6 5.6 18.4'] },
  chevronUp: { fill: true, d: ['M12 6.6 20 16H4Z'] },
  chevronDown: { fill: true, d: ['M12 17.4 4 8h16Z'] },
  gear: { circles: [[12, 12, 3.1]], d: ['M9.6 3.2h4.8l.6 2.4 2.1 1.2 2.4-.7 2.4 4.2-1.8 1.7v2.4l1.8 1.7-2.4 4.2-2.4-.7-2.1 1.2-.6 2.4H9.6l-.6-2.4-2.1-1.2-2.4.7L2.1 17l1.8-1.7v-2.4L2.1 11.2l2.4-4.2 2.4.7 2.1-1.2Z'] },
  dice: { circles: [[8.4, 8.4, 1.15], [15.6, 8.4, 1.15], [12, 12, 1.15], [8.4, 15.6, 1.15], [15.6, 15.6, 1.15]], d: ['M4.6 3.4h14.8a1.2 1.2 0 0 1 1.2 1.2v14.8a1.2 1.2 0 0 1-1.2 1.2H4.6a1.2 1.2 0 0 1-1.2-1.2V4.6a1.2 1.2 0 0 1 1.2-1.2Z'] },
  lock: { d: ['M6.4 10.4h11.2a1.2 1.2 0 0 1 1.2 1.2v8a1.2 1.2 0 0 1-1.2 1.2H6.4a1.2 1.2 0 0 1-1.2-1.2v-8a1.2 1.2 0 0 1 1.2-1.2Z', 'M8.6 10.4V7.2a3.4 3.4 0 0 1 6.8 0v3.2', 'M12 14.4v2.4'] },
  unlock: { d: ['M6.4 10.4h11.2a1.2 1.2 0 0 1 1.2 1.2v8a1.2 1.2 0 0 1-1.2 1.2H6.4a1.2 1.2 0 0 1-1.2-1.2v-8a1.2 1.2 0 0 1 1.2-1.2Z', 'M8.6 10.4V7.2a3.4 3.4 0 0 1 6.2-2.1', 'M12 14.4v2.4'] },
  select: { d: ['M4.4 12a7.6 7.6 0 1 0 3.2-6.2', 'M3.6 3.8v4.6h4.6'] },
  merge: { d: ['M7.4 4.6a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2Z', 'M16.6 4.6a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2Z', 'M7.4 9.8v3.4c0 2 1.6 3.6 3.6 3.6h2c2 0 3.6-1.6 3.6-3.6V9.8', 'M14.6 17.4h4v4'] },
  caravan: { d: ['M3.4 17.4V9.6l5.2-2.8v10.6', 'M8.6 10.4h5.6v7', 'M14.2 10.4l3.2-4.4h2.2v11.4', 'M17.4 7.2h2.2', 'M3.4 17.4h14.6'], circles: [[6.2, 18.6, 1.3], [15.8, 18.6, 1.3]] },
  rout: { d: ['M6.4 21V3.4', 'M6.4 4.2h11.2l-2.4 3.4 2.4 3.4H6.4'] },
  court: { d: ['M12 3.2 4.4 18.8h15.2Z', 'M12 8.6v4.6', 'M12 15.4v.1', 'M8.6 18.8h6.8'] },
  seal: { circles: [[12, 12, 8.6], [12, 12, 6.2]], d: ['M12 6.2l1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6Z'] },
} as const;

/**
 * The shape every glyph must have. `satisfies` (not an annotation) keeps the literal key names,
 * which is what `IconName` is derived from, while still rejecting a malformed glyph at compile time.
 */
export type GlyphShape = { d: readonly string[]; fill?: boolean; circles?: readonly (readonly [number, number, number])[] };
const _glyphShapes = ICONS satisfies Record<string, GlyphShape>;
void _glyphShapes;

/**
 * The glyph names. Derived from `ICONS` rather than listed by hand: the list used to be a second
 * copy of the same information, which meant a new glyph drew fine but could not be *named* until
 * somebody remembered to update two places.
 */
export type IconName = keyof typeof ICONS;

/** Which glyph a HUD statistic, a resource or a map mode shows. One table, no scattered emoji. */
export const ICON_FOR: Record<string, IconName> = {
  gold: 'coin', treasury: 'coin', manpower: 'manpower', supplies: 'supply', supply: 'supply',
  stability: 'stability', prestige: 'prestige', score: 'prestige', legitimacy: 'crown',
  army: 'army', armies: 'army', navy: 'ship', ship: 'ship', siege: 'siege', battle: 'sword', war: 'sword',
  diplomacy: 'diplomacy', ally: 'diplomacy', truce: 'truce', peace: 'peace',
  court: 'crown', council: 'seal', edicts: 'scroll', ledger: 'scroll', couriers: 'scroll', report: 'scroll',
  city: 'city', province: 'fort', fort: 'fort', castle: 'fort',
  march: 'march', river: 'river', mountain: 'mountain', forest: 'forest', desert: 'desert',
  farm: 'farm', mine: 'mine', port: 'port', temple: 'temple', university: 'university',
  unrest: 'unrest', plague: 'plague', alert: 'alert', star: 'star', clock: 'clock', speed: 'speed',
  pause: 'pause', play: 'play', close: 'close',
};

export interface IconOptions {
  /** Pixel size of the square viewport. */
  size?: number;
  /** Stroke width on the 24 grid; 1.5 at 16–24 px, 1.8 below. */
  weight?: number;
  /** Accessible name; when omitted the icon is decorative and hidden from the tree. */
  label?: string;
}

/**
 * Build one icon as an `SVGSVGElement`.
 *
 * The element is deliberately inert (`aria-hidden`) unless a label is given: an icon next to the word
 * "Gold" would otherwise be read out twice by a screen reader, which is a small thing that makes a
 * large interface feel badly made.
 */
export function icon(name: IconName, opts: IconOptions = {}): SVGSVGElement {
  const size = opts.size ?? 16;
  const weight = opts.weight ?? (size < 16 ? 1.8 : 1.5);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('class', `icon icon-${name}`);
  svg.style.flex = 'none';
  if (opts.label) svg.setAttribute('role', 'img');
  else svg.setAttribute('aria-hidden', 'true');
  if (opts.label) {
    const title = document.createElementNS(ns, 'title');
    title.textContent = opts.label;
    svg.append(title);
  }
  const g: GlyphShape = ICONS[name];
  if (!g) {
    // A missing glyph must not fail silently with an empty box: draw a visible placeholder and say so.
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M4 4h16v16H4Z M4 4l16 16');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', String(weight));
    svg.append(p);
    return svg;
  }
  if (g.circles) {
    for (const [cx, cy, r] of g.circles) {
      const c = document.createElementNS(ns, 'circle');
      c.setAttribute('cx', String(cx));
      c.setAttribute('cy', String(cy));
      c.setAttribute('r', String(r));
      if (g.fill) c.setAttribute('fill', 'currentColor');
      else {
        c.setAttribute('stroke', 'currentColor');
        c.setAttribute('stroke-width', String(weight));
      }
      svg.append(c);
    }
  }
  for (const d of g.d) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    if (g.fill) p.setAttribute('fill', 'currentColor');
    else {
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', String(weight));
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
    }
    svg.append(p);
  }
  return svg;
}

/** `icon('coin').outerHTML`-safe markup for the plate rasteriser, which has no DOM. */
export function iconMarkup(name: IconName, size = 16, colour = 'currentColor', weight = 1.5): string {
  const g: GlyphShape = ICONS[name];
  const body: string[] = [];
  if (g?.circles) {
    for (const [cx, cy, r] of g.circles) {
      body.push(g.fill ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${colour}"/>` : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${colour}" stroke-width="${weight}"/>`);
    }
  }
  for (const d of g?.d ?? []) {
    body.push(g?.fill ? `<path d="${d}" fill="${colour}"/>` : `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">${body.join('')}</svg>`;
}

/**
 * The legacy emoji → glyph table.
 *
 * The interface used to name its icons with emoji literals (`'💰'`, `'⚔'`, …) in nine files and 105
 * places. Rewriting every call site would have been a big, risky diff for a purely visual change, and
 * would have re-introduced the same problem the moment someone typed an emoji again. Instead the
 * legacy literals stay as *keys* — `unitIcon('⚔')` still works — and this table decides what is drawn.
 * `swapLegacyEmoji()` (below) is the one place that knows the difference, and the architecture gate
 * forbids new emoji from appearing in `src/ui` outside this file.
 */
export const LEGACY_EMOJI: Record<string, IconName> = {
  '💰': 'coin', '👥': 'manpower', '🌾': 'supply', '⚖': 'stability', '⭐': 'prestige', '★': 'prestige',
  '⚔': 'sword', '🛡': 'shield', '👑': 'crown', '♛': 'crown', '♕': 'crown', '⚜': 'seal', '📜': 'scroll', '📨': 'scroll',
  '🚢': 'ship', '⛵': 'ship', '🏰': 'fort', '🏛': 'temple', '🏹': 'army', '🐎': 'march', '🏇': 'march', '🐫': 'supply',
  '➤': 'march', '⛺': 'march', '🏕': 'march', '🌲': 'forest', '🍂': 'farm', '🌱': 'farm', '🌉': 'river', '🛤': 'river',
  '⛓': 'unrest', '🔒': 'truce', '🔓': 'truce', '🚩': 'alert', '🏳': 'peace', '🎯': 'alert', '🔥': 'alert', '☄': 'siege',
  '➕': 'star', '➖': 'close', '✂': 'close', '✕': 'close', '×': 'close', '🚪': 'close', '⟳': 'speed', '⏸': 'pause',
  '⏹': 'pause', '▶': 'play', '⏳': 'clock', '☀': 'star', '🌙': 'star', '☁': 'supply', '🌧': 'supply', '⛈': 'supply',
  '❄': 'star', '🎲': 'seal', '🧪': 'seal', '⚙': 'seal', '👤': 'crown', '⚠': 'alert', '☑': 'peace', '🔱': 'sword',
  '🪜': 'fort', '🏘': 'city', '🏙': 'city', '⚓': 'port', '🧭': 'march', '📦': 'supply', '📯': 'alert', '🕊': 'peace',
  '🛠': 'seal', '⛏': 'mine', '🏺': 'trade', '💎': 'trade', '🐟': 'supply', '🌊': 'river', '🗡': 'sword', '⚗': 'university',
  '🎓': 'university', '📖': 'scroll', '✉': 'scroll', '📬': 'scroll', '📢': 'alert', '⚠️': 'alert',
};

/**
 * Monochrome dingbats. They are *not* swapped: the browser draws them from the panel font in
 * `currentColor`, so they already follow the theme and look the same everywhere. Swapping them would
 * turn a `✕` into a second glyph on top of an existing one — which is exactly the bug the DOM probe
 * caught on the close buttons.
 */
const TYPOGRAPHIC = new Set(['⚖', '⭐', '★', '⚔', '♛', '♕', '⚜', '⛵', '➤', '⛺', '⛓', '☄', '➕', '➖', '✂', '✕', '×', '⟳', '⏸', '⏹', '▶', '⏳', '☀', '☁', '⛈', '❄', '⚙', '⚠', '☑', '⚓', '⛏', '⚗', '✉']);

/** True for a lone emoji / pictograph string (the legacy icon literals). */
export function isLegacyIcon(s: string): boolean {
  if (s.length === 0 || s.length > 4) return false;
  if (TYPOGRAPHIC.has(s)) return false;
  return s in LEGACY_EMOJI;
}

/** The name to draw for a string that may be a glyph name or a legacy emoji. */
export function resolveIcon(name: string): IconName | null {
  if (name in ICONS) return name as IconName;
  if (TYPOGRAPHIC.has(name)) return null;
  return LEGACY_EMOJI[name] ?? null;
}

/** True when every character of `s` is either whitespace or part of a legacy icon. */
function onlyIcons(s: string): boolean {
  const stripped = s.replace(/[\u2190-\u21FF\u2300-\u23FF\u25A0-\u27BF\u2B00-\u2BFF\uFE0F\u2600-\u27BF]/g, '').replace(/\p{Extended_Pictographic}/gu, '').trim();
  return stripped.length === 0;
}

/**
 * Walk a subtree and swap any text node that is *only* a legacy emoji for an inline glyph.
 *
 * Mixed text ("💰 1.240 gold") is left alone on purpose: turning part of a label into an SVG would
 * change the string the player reads and break the i18n contract. Those call sites were migrated by
 * hand (HUD, province card, menus), which is the small set that actually showed emoji at size.
 */
export function swapLegacyEmoji(root: ParentNode): number {
  let swapped = 0;
  // 4 is NodeFilter.SHOW_TEXT. The constructor is not a global in every DOM implementation (jsdom
  // under the smoke probe does not expose it), and a ReferenceError here would take down a HUD rebuild.
  const walker = (root.ownerDocument ?? document).createTreeWalker(root as Node, 4);
  const hits: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const t = node as Text;
    const text = t.textContent?.trim() ?? '';
    if (text && onlyIcons(text) && isLegacyIcon(text)) hits.push(t);
  }
  for (const t of hits) {
    const resolved = resolveIcon(t.textContent?.trim() ?? '');
    if (!resolved) continue;
    const svg = icon(resolved, { size: 14 });
    svg.style.verticalAlign = '-0.12em';
    t.replaceWith(svg);
    swapped++;
  }
  return swapped;
}
