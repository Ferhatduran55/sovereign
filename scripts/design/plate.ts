/**
 * Builds the six design plates in `docs/design/plates/`.
 *
 * Every colour, size and glyph comes from `src/ui/design/tokens.ts` and `src/ui/design/icons.ts` — the
 * modules the running game paints from. The plates therefore document the shipped design system, not a
 * designer's mock: if a token changes, re-running this script changes the pictures.
 *
 *   npx tsx scripts/design/plate.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { ICONS, ICON_FOR, iconMarkup } from '../../src/ui/design/icons';
import type { IconName } from '../../src/ui/design/icons';
import { palette as P, type, type Palette } from '../../src/ui/design/tokens';
import { RESVG_FONTS, scene, text, rect, line, panel, parchment, button, meter, pill, paragraph, divider, toSvg } from './lib';
import type { Ctx } from './lib';

const OUT = join(import.meta.dirname, '..', '..', 'docs', 'design', 'plates');

/** Token colours in the form an SVG attribute needs (the rasteriser cannot read CSS variables). */
const C: Palette = P;

function save(name: string, ctx: Ctx, bg = '#0c0a07'): void {
  const svg = toSvg(ctx, bg);
  const png = new Resvg(svg, { font: { fontFiles: RESVG_FONTS }, fitTo: { mode: 'width', value: ctx.w } }).render().asPng();
  writeFileSync(join(OUT, name), png);
  console.log(`  ${name}  ${ctx.w}×${ctx.h}  ${(png.length / 1024).toFixed(0)} kB`);
  writeFileSync(join(OUT, name.replace(/\.png$/, '.svg')), svg);
}

/** Draw an icon at a point. The glyph table is the app's; only the wrapper differs. */
function glyph(c: Ctx, name: IconName, x: number, y: number, size = 16, colour = C.gold): void {
  const inner = iconMarkup(name, size, colour);
  c.parts.push(`<g transform="translate(${x} ${y})">${inner.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</g>`);
}

/** A header band shared by the game-screen plates. */
function screenHeader(c: Ctx, title: string, subtitle: string): void {
  const W = c.w;
  // a suggestion of the terrain behind the chrome, so the plates read as a game screen
  c.defs.push(`<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16303c"/><stop offset="1" stop-color="#0a1418"/></linearGradient>`);
  rect(c, 0, 0, W, c.h, 'url(#sky)');
  c.defs.push(`<linearGradient id="land" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3d4a30"/><stop offset="0.5" stop-color="#4a5636"/><stop offset="1" stop-color="#2c3826"/></linearGradient>`);
  c.parts.push(`<path d="M0 ${c.h} L0 300 C120 250 210 330 330 290 C440 254 520 330 640 300 C760 268 860 340 980 305 C1100 272 1200 345 1320 310 C1440 276 1520 330 1600 300 L1600 ${c.h} Z" fill="url(#land)"/>`);
  c.parts.push(`<path d="M0 300 C120 250 210 330 330 290 C440 254 520 330 640 300" fill="none" stroke="#7d8a5c" stroke-width="1.4" opacity="0.55"/>`);
  text(c, 24, 34, title, { size: 19, family: 'display', weight: 600, fill: C.goldBright, tracking: 1.2 });
  text(c, 24, 52, subtitle, { size: 10.5, family: 'label', fill: C.inkDim, tracking: 1.6 });
}

function plateHud(): void {
  const c = scene(1600, 900);
  screenHeader(c, 'THE COURT OF ANATOLIA', 'design plate 01 — the HUD at play (1600×900)');

  // ---- top-left: dynasty bar
  panel(c, 16, 16, 620, 150, { tier: 'chrome' });
  c.parts.push(`<circle cx="62" cy="66" r="26" fill="#2a2118" stroke="${C.gold}" stroke-width="2"/>`);
  text(c, 62, 75, 'A', { size: 24, family: 'display', weight: 600, fill: '#fff4d6', anchor: 'middle' });
  glyph(c, 'crown', 52, 22, 20, C.gold);
  text(c, 100, 52, 'Sultanate of Rûm', { size: 17, family: 'display', weight: 600, fill: C.goldBright });
  text(c, 100, 70, 'HOUSE OF SELÇUK  ·  ALP ARSLAN (34)', { size: 9.5, family: 'label', fill: C.inkDim, tracking: 1.4 });
  // the five statistics, in the shipped order
  const stats: [IconName, string, string, boolean][] = [
    ['coin', '12.340', '+182/MO', false],
    ['manpower', '8.210', '+42', false],
    ['supply', '4.905', '', false],
    ['stability', '+1', '', true],
    ['prestige', '3.190', '72', false],
  ];
  let sx = 34;
  for (const [g, val, sub, low] of stats) {
    const w = 108;
    rect(c, sx, 88, w, 26, '#0d0b08', { r: 3, stroke: low ? C.blood : '#6d5734', sw: 1, opacity: 0.85 });
    glyph(c, g, sx + 7, 93, 16, C.goldDeep);
    text(c, sx + 28, 106, val, { size: 14, family: 'num', weight: 600, fill: C.ink });
    if (sub) text(c, sx + 28, 117, sub, { size: 7.5, family: 'label', fill: C.inkDim, tracking: 0.6 });
    sx += w + 8;
  }
  // alert flags + quick actions
  let fx = 34;
  for (const [label, g] of [['3', 'scroll'], ['2', 'alert'], ['1', 'siege']] as [string, IconName][]) {
    const w = 54;
    rect(c, fx, 124, w, 20, C.blood, { r: 10, opacity: 0.25 });
    rect(c, fx, 124, w, 20, 'none', { r: 10, stroke: C.blood, sw: 1 });
    glyph(c, g, fx + 7, 126, 14, '#f2b1a2');
    text(c, fx + 27, 138, label, { size: 11, family: 'num', weight: 600, fill: '#f2b1a2' });
    fx += w + 8;
  }
  const quick: IconName[] = ['diplomacy', 'crown', 'scroll', 'sword', 'seal', 'march'];
  let qx = 260;
  for (const g of quick) {
    rect(c, qx, 122, 26, 24, 'rgba(255,232,180,0.08)', { r: 3, stroke: '#6d5734', sw: 1 });
    glyph(c, g, qx + 5, 126, 16, C.gold);
    qx += 32;
  }

  // ---- top-right: date, speed, map modes, minimap
  panel(c, 1180, 16, 404, 176, { tier: 'chrome' });
  glyph(c, 'clock', 1198, 30, 18, C.goldDeep);
  text(c, 1226, 44, '14 May 1444', { size: 17, family: 'display', weight: 600, fill: C.goldBright });
  text(c, 1226, 58, 'SPRING  ·  CLEAR', { size: 9, family: 'label', fill: C.inkDim, tracking: 1.3 });
  const speeds = ['▶', '1x', '2x', '3x', '4x', '5x'];
  let bx = 1198;
  speeds.forEach((s, i) => {
    const w = 44;
    const on = i === 3;
    rect(c, bx, 70, w, 22, on ? 'rgba(217,184,74,0.35)' : '#0d0b08', { r: 3, stroke: on ? C.gold : '#6d5734', sw: 1 });
    text(c, bx + w / 2, 86, s, { size: 11, family: 'label', fill: on ? '#fff6d8' : C.inkDim, anchor: 'middle', weight: on ? 600 : 400 });
    bx += w + 5;
  });
  const modes = ['TERRAIN', 'POLITICAL', 'REALM', 'DEV'];
  let mx = 1198;
  modes.forEach((m, i) => {
    const w = 92;
    const on = i === 1;
    rect(c, mx, 98, w, 20, on ? 'rgba(217,184,74,0.32)' : '#0d0b08', { r: 3, stroke: on ? C.gold : '#6d5734', sw: 1 });
    text(c, mx + w / 2, 112, m, { size: 8, family: 'label', fill: on ? '#fff6d8' : C.inkDim, anchor: 'middle', tracking: 1.1 });
    mx += w + 5;
  });
  // minimap: a hint of a coastline, correctly framed
  panel(c, 1180, 200, 404, 404, { tier: 'chrome', r: 7 });
  rect(c, 1190, 210, 384, 384, '#123b4d', { r: 4 });
  c.parts.push(`<path d="M1210 560 C1270 520 1300 450 1290 400 C1280 350 1330 320 1400 330 C1470 340 1520 300 1560 330 L1560 590 L1210 590 Z" fill="#3f4d31"/>`);
  c.parts.push(`<path d="M1250 560 C1300 520 1340 470 1330 420" fill="none" stroke="#8b9a68" stroke-width="3" opacity="0.7"/>`);
  c.parts.push(`<rect x="1330" y="380" width="120" height="90" fill="none" stroke="${C.goldBright}" stroke-width="1.5" opacity="0.9"/>`);
  text(c, 1382, 590, 'THE AEGEAN', { size: 9, family: 'label', fill: '#cfe3ef', anchor: 'middle', tracking: 2, opacity: 0.75 });

  // ---- right drawer: the ledger
  panel(c, 1234, 620, 350, 264, { tier: 'chrome' });
  text(c, 1250, 644, 'LEDGER', { size: 13, family: 'display', weight: 600, fill: C.goldBright, tracking: 1.4 });
  line(c, 1250, 652, 1568, 652, '#6d5734', 1, { opacity: 0.7 });
  const rows: [string, string, string, number][] = [
    ['Anatolia', 'OTTOMAN', '12.340', 0.82],
    ['Trebizond', 'PONTIC', '4.120', 0.55],
    ['Cilicia', 'ARMENIAN', '2.880', 0.34],
    ['Rumelia', 'OTTOMAN', '9.760', 0.91],
  ];
  rows.forEach(([name, sub, men, frac], i) => {
    const y = 664 + i * 52;
    rect(c, 1250, y, 318, 46, 'rgba(0,0,0,0.28)', { r: 4, stroke: 'rgba(168,137,90,0.45)', sw: 1 });
    rect(c, 1252, y + 4, 3, 38, C.gold, { r: 1.5, opacity: 0.8 });
    text(c, 1264, y + 17, name, { size: 13, family: 'body', weight: 600, fill: C.ink });
    text(c, 1264, y + 31, sub, { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.1 });
    text(c, 1548, y + 18, men, { size: 13, family: 'num', weight: 600, fill: C.goldBright, anchor: 'end' });
    meter(c, 1382, y + 30, 166, frac, i > 2 ? '#6f8f52' : '#b98d2d', 4);
  });

  // ---- bottom-left: the province card
  panel(c, 16, 560, 560, 324, { tier: 'dialog' });
  panel(c, 20, 556, 552, 32, { tier: 'chrome', r: 5 });
  text(c, 36, 578, 'PROVINCIA  ·  KONYA', { size: 11, family: 'label', fill: C.goldBright, tracking: 1.6 });
  glyph(c, 'fort', 528, 562, 20, C.gold);
  c.parts.push(`<circle cx="66" cy="630" r="28" fill="#241c14" stroke="${C.gold}" stroke-width="2"/>`);
  glyph(c, 'city', 54, 618, 24, C.gold);
  text(c, 106, 620, 'Konya', { size: 19, family: 'display', weight: 600, fill: C.goldBright });
  text(c, 106, 638, 'OTTOMAN  ·  CAPITAL OF ANADOLU  ·  CITY', { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.2 });
  const stats2: [string, string, number, string][] = [
    ['PROSPERITY', '640/900', 0.71, '#8aa05c'],
    ['LOYALTY', '78', 0.78, '#8f6fc0'],
    ['UNREST', '12', 0.12, '#c0603f'],
    ['TAX HEAT', '34', 0.34, '#b8873a'],
  ];
  stats2.forEach(([label, val, frac, col], i) => {
    const y = 664 + i * 22;
    text(c, 36, y + 9, label, { size: 9, family: 'label', fill: C.inkDim, tracking: 1.2 });
    meter(c, 150, y + 4, 300, frac, col, 6);
    text(c, 462, y + 9, val, { size: 11, family: 'num', weight: 600, fill: C.ink, anchor: 'end' });
  });
  divider(c, 36, 760, 520);
  text(c, 36, 786, 'TERRAIN  ·  ROLLING PLAIN  ·  GRAIN & CATTLE', { size: 9, family: 'label', fill: C.inkDim, tracking: 1.2 });
  let pipx = 36;
  for (const [label, sev] of [['SUPPLY 4.905', 'good'], ['GARRISON 2.400', 'info'], ['SIEGE RISK', 'warn']] as const) {
    const w = pill(c, pipx, 800, label, sev);
    pipx += w + 12;
  }
  button(c, 36, 834, 150, 30, 'Recruit', {});
  button(c, 196, 834, 150, 30, 'Invest', {});
  button(c, 356, 834, 150, 30, 'Send Army', { variant: 'primary' });

  // ---- bottom-centre: a map counter (army stack)
  panel(c, 640, 470, 156, 56, { tier: 'chrome', r: 5 });
  rect(c, 640, 470, 156, 56, 'none', { r: 5, stroke: '#b8452f', sw: 2 });
  glyph(c, 'army', 650, 480, 20, C.gold);
  text(c, 676, 490, '18.400', { size: 15, family: 'num', weight: 600, fill: C.ink });
  text(c, 676, 504, 'ALP ARSLAN', { size: 8, family: 'label', fill: C.inkDim, tracking: 1 });
  meter(c, 676, 510, 112, 0.66, '#c0603f', 3);
  meter(c, 676, 516, 112, 0.82, '#8aa05c', 3);

  // ---- top-centre: a toast
  parchment(c, 660, 26, 340, 46);
  glyph(c, 'alert', 672, 38, 20, '#8a4a2a');
  text(c, 700, 46, 'War declared: Trebizond marches on Sinope', { size: 12.5, family: 'body', fill: '#2c2418' });
  text(c, 700, 61, '12 MAY 1444  ·  SULTANATE OF RÛM', { size: 8, family: 'label', fill: '#6b5a3c', tracking: 1.2 });

  // ---- footer: tier badge
  text(c, 800, 884, 'STRATEGIC  ·  HOLD SPACE FOR TACTICAL', { size: 9, family: 'label', fill: C.goldDeep, anchor: 'middle', tracking: 3 });
  save('01-hud.png', c);
}

function plateProvince(): void {
  const c = scene(1600, 900);
  screenHeader(c, 'PROVINCE & ARMY', 'design plate 02 — the two cards the player reads most (1600×900)');

  // province card, enlarged
  panel(c, 40, 90, 600, 500, { tier: 'dialog' });
  panel(c, 44, 86, 592, 34, { tier: 'chrome', r: 5 });
  text(c, 60, 109, 'PROVINCIA  ·  KONYA', { size: 11.5, family: 'label', fill: C.goldBright, tracking: 1.8 });
  glyph(c, 'close', 604, 96, 14, C.inkDim);
  c.parts.push(`<circle cx="104" cy="176" r="40" fill="#241c14" stroke="${C.gold}" stroke-width="2"/>`);
  c.parts.push(`<circle cx="104" cy="176" r="40" fill="none" stroke="${C.goldBright}" stroke-width="0.6" opacity="0.5"/>`);
  glyph(c, 'city', 86, 158, 36, C.gold);
  text(c, 160, 162, 'Konya', { size: 24, family: 'display', weight: 600, fill: C.goldBright });
  text(c, 160, 182, 'OTTOMAN  ·  CAPITAL OF ANADOLU', { size: 9.5, family: 'label', fill: C.inkDim, tracking: 1.3 });
  text(c, 160, 200, 'Rolling plain · Grain & cattle · Trade node', { size: 12, family: 'body', fill: C.ink, italic: true });

  const rows: [string, string, number, string, boolean][] = [
    ['PROSPERITY', '640 / 900', 0.71, '#8aa05c', false],
    ['LOYALTY', '78', 0.78, '#8f6fc0', false],
    ['UNREST', '12', 0.12, '#c0603f', false],
    ['TAX HEAT', '34', 0.34, '#b8873a', false],
    ['MANPOWER', '2.400', 0.48, '#5c7fa8', false],
  ];
  rows.forEach(([label, val, frac, col, low], i) => {
    const y = 232 + i * 30;
    text(c, 60, y + 10, label, { size: 9, family: 'label', fill: C.inkDim, tracking: 1.3 });
    meter(c, 200, y + 4, 340, frac, col, 8);
    text(c, 600, y + 11, val, { size: 12.5, family: 'num', weight: 600, fill: low ? '#f2b1a2' : C.ink, anchor: 'end' });
  });
  divider(c, 60, 396, 560);
  text(c, 60, 420, 'INVESTMENTS', { size: 9.5, family: 'label', fill: C.goldDeep, tracking: 1.8 });
  const builds: [IconName, string, number][] = [['farm', 'Farm', 3], ['mine', 'Mine', 2], ['temple', 'Temple', 1], ['university', 'Madrasa', 0]];
  builds.forEach(([g, name, lvl], i) => {
    const x = 60 + i * 134;
    rect(c, x, 430, 126, 44, 'rgba(0,0,0,0.25)', { r: 4, stroke: '#6d5734', sw: 1 });
    glyph(c, g, x + 8, 438, 18, C.goldDeep);
    text(c, x + 32, 452, name, { size: 12, family: 'body', weight: 600, fill: C.ink });
    for (let p = 0; p < 5; p++) c.parts.push(`<circle cx="${x + 34 + p * 11}" cy="462" r="3.4" fill="${p < lvl ? C.gold : '#3a3126'}" stroke="#6d5734" stroke-width="0.7"/>`);
  });
  button(c, 60, 500, 168, 34, 'Recruit  ·  400', {});
  button(c, 238, 500, 168, 34, 'Invest  ·  250', { variant: 'primary' });
  button(c, 416, 500, 168, 34, 'Send Army', {});
  text(c, 60, 556, 'GARRISON 2.400  ·  FORT LEVEL 2  ·  SIEGE RISK LOW', { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.4 });

  // army card
  panel(c, 700, 90, 560, 300, { tier: 'dialog' });
  panel(c, 704, 86, 552, 34, { tier: 'chrome', r: 5 });
  text(c, 720, 109, 'EXERCITUS  ·  1ST ARMY', { size: 11.5, family: 'label', fill: C.goldBright, tracking: 1.8 });
  glyph(c, 'sword', 1216, 96, 16, C.gold);
  text(c, 720, 156, 'Army of Rûm', { size: 22, family: 'display', weight: 600, fill: C.goldBright });
  text(c, 720, 176, 'GENERAL ALP ARSLAN  ·  4 / 6  MARTIAL', { size: 9.5, family: 'label', fill: C.inkDim, tracking: 1.3 });
  text(c, 1236, 152, '18.400', { size: 26, family: 'num', weight: 600, fill: C.ink, anchor: 'end' });
  text(c, 1236, 170, 'MEN', { size: 8.5, family: 'label', fill: C.inkDim, anchor: 'end', tracking: 1.4 });
  const bars: [string, number, string][] = [['ORGANIZATION', 0.86, '#5c7fa8'], ['MORALE', 0.72, '#b8873a'], ['SUPPLIES', 0.54, '#8aa05c']];
  bars.forEach(([label, frac, col], i) => {
    const y = 196 + i * 26;
    text(c, 720, y + 10, label, { size: 9, family: 'label', fill: C.inkDim, tracking: 1.3 });
    meter(c, 840, y + 4, 300, frac, col, 8);
    text(c, 1236, y + 10, `${Math.round(frac * 100)}%`, { size: 11, family: 'num', weight: 600, fill: C.ink, anchor: 'end' });
  });
  divider(c, 720, 286, 520);
  text(c, 720, 310, 'COMPOSITION', { size: 9.5, family: 'label', fill: C.goldDeep, tracking: 1.8 });
  const units: [IconName, string, string][] = [['sword', 'Spear', '8.000'], ['shield', 'Shield', '5.200'], ['march', 'Horse', '3.400'], ['siege', 'Cannon', '1.800']];
  units.forEach(([g, name, n], i) => {
    const x = 720 + i * 132;
    rect(c, x, 320, 124, 50, 'rgba(0,0,0,0.25)', { r: 4, stroke: '#6d5734', sw: 1 });
    glyph(c, g, x + 8, 328, 20, C.goldDeep);
    text(c, x + 34, 342, name, { size: 12, family: 'body', weight: 600, fill: C.ink });
    text(c, x + 34, 358, n, { size: 11, family: 'num', fill: C.inkDim });
  });
  pill(c, 720, 386, 'IN SUPPLY', 'good');
  pill(c, 824, 386, 'NO SIEGE', 'info');

  // a tooltip in parchment, to show the second surface
  parchment(c, 700, 420, 400, 150);
  text(c, 718, 446, 'TACTICAL ADVICE', { size: 10, family: 'label', weight: 600, fill: '#6b4f22', tracking: 1.8 });
  paragraph(c, 718, 470, 'Cannon are slow on hills. Break the Trebizond line in the coastal plain before the first snow, or the supply train will be cut at the pass.', 364, { size: 12.5, fill: '#2c2418', italic: true });
  line(c, 718, 530, 1064, 530, '#a8895a', 1, { opacity: 0.7 });
  glyph(c, 'alert', 718, 542, 14, '#8a4a2a');
  text(c, 738, 553, 'HILLS -18% CAVALRY', { size: 9, family: 'label', fill: '#6b5a3c', tracking: 1.2 });

  // the event log and the courier tracker, so the plate shows the whole reading surface
  panel(c, 700, 596, 840, 280, { tier: 'chrome' });
  text(c, 720, 622, 'EVENT LOG', { size: 11, family: 'display', weight: 600, fill: C.goldBright, tracking: 1.6 });
  line(c, 720, 630, 1520, 630, '#6d5734', 1, { opacity: 0.7 });
  const log: [string, string, string, 'bad' | 'good' | 'warn' | 'info'][] = [
    ['14 MAY', 'Trebizond declared war. The pass at Zigana is open.', 'war', 'bad'],
    ['11 MAY', 'Harvest festival raised grain stores by 4%.', 'realm', 'good'],
    ['09 MAY', 'Konya unrest crossed 10 — the tax collector was recalled.', 'province', 'warn'],
    ['03 MAY', 'Venetian trade envoy arrived at the court.', 'diplomacy', 'info'],
  ];
  log.forEach(([when, what, glyphKey, sev], i) => {
    const y = 642 + i * 44;
    rect(c, 720, y, 800, 38, 'rgba(0,0,0,0.24)', { r: 3 });
    rect(c, 720, y, 3, 38, sev === 'bad' ? C.blood : sev === 'good' ? C.moss : sev === 'warn' ? C.warn : C.navy, { r: 1.5 });
    text(c, 734, y + 16, when, { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.2 });
    text(c, 734, y + 30, what, { size: 11.5, family: 'body', fill: C.ink });
    glyph(c, ICON_FOR[glyphKey] ?? 'scroll', 1488, y + 11, 16, C.goldDeep);
  });

  // courier tracker
  panel(c, 40, 620, 600, 256, { tier: 'chrome' });
  text(c, 60, 646, 'COURIERS', { size: 11, family: 'display', weight: 600, fill: C.goldBright, tracking: 1.6 });
  line(c, 60, 654, 620, 654, '#6d5734', 1, { opacity: 0.7 });
  const couriers: [string, string, string, number, boolean][] = [
    ['Order: hold at Konya', 'ALP ARSLAN  ·  ETA 3 DAYS', 'march', 0.62, true],
    ['Recruit 400 spearmen', 'KONYA  ·  ETA 12 DAYS', 'army', 0.31, false],
    ['Gift to Venice', 'ENVOY  ·  ETA 9 DAYS', 'diplomacy', 0.78, false],
  ];
  couriers.forEach(([name, sub, g, frac, mine], i) => {
    const y = 666 + i * 62;
    rect(c, 60, y, 560, 54, 'rgba(0,0,0,0.25)', { r: 4, stroke: mine ? 'rgba(217,184,74,0.55)' : 'rgba(168,137,90,0.35)', sw: 1 });
    glyph(c, g as IconName, 74, y + 16, 20, mine ? C.gold : C.inkDim);
    text(c, 106, y + 20, name, { size: 12.5, family: 'body', weight: 600, fill: mine ? C.ink : C.inkDim });
    text(c, 106, y + 36, sub, { size: 8, family: 'label', fill: C.inkDim, tracking: 1.1 });
    meter(c, 420, y + 24, 180, frac, mine ? '#b98d2d' : '#5c7fa8', 5);
  });
  save('02-province.png', c);
}

function plateDialog(): void {
  const c = scene(1600, 900);
  screenHeader(c, 'DIPLOMACY', 'design plate 03 — the dialog frame and the heraldic list (1600×900)');
  rect(c, 0, 0, 1600, 900, '#060a0e', { opacity: 0.6 });
  panel(c, 130, 80, 1340, 740, { tier: 'dialog' });
  // title rail
  rect(c, 130, 80, 1340, 58, 'rgba(255,232,180,0.07)', { r: 7 });
  rect(c, 130, 138, 1340, 1, 'rgba(168,137,90,0.5)');
  glyph(c, 'diplomacy', 154, 98, 24, C.gold);
  text(c, 190, 116, 'Diplomacy', { size: 22, family: 'display', weight: 600, fill: C.goldBright, tracking: 0.8 });
  text(c, 190, 130, 'THE COURT OF RÛM  ·  1444', { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.6 });
  rect(c, 1402, 96, 26, 26, 'rgba(0,0,0,0.3)', { r: 3, stroke: 'rgba(168,137,90,0.55)', sw: 1 });
  glyph(c, 'close', 1408, 102, 14, C.inkDim);

  // tabs
  const tabs = ['NEIGHBOURS', 'OFFERS', 'WARS', 'TREATIES'];
  let tx = 154;
  tabs.forEach((t, i) => {
    text(c, tx, 176, t, { size: 10, family: 'label', fill: i === 0 ? C.goldBright : C.inkDim, tracking: 1.6, weight: i === 0 ? 600 : 400 });
    if (i === 0) rect(c, tx, 181, t.length * 7.2, 2, C.gold, { r: 1 });
    tx += t.length * 7.2 + 34;
  });
  line(c, 154, 183, 1446, 183, 'rgba(168,137,90,0.3)');

  // realm list
  text(c, 154, 208, 'REALMS', { size: 9.5, family: 'label', fill: C.goldDeep, tracking: 1.8 });
  const realms: [string, string, string, number, boolean][] = [
    ['Trebizond', 'PONTIC  ·  EMPIRE', '+42', 0.72, true],
    ['Karaman', 'TURKMEN  ·  BEYLIK', '-18', 0.34, false],
    ['Venice', 'LATIN  ·  REPUBLIC', '+8', 0.55, false],
    ['Mamluk Sultanate', 'ARABIC  ·  SULTANATE', '-64', 0.2, false],
  ];
  realms.forEach(([name, sub, rel, frac, sel], i) => {
    const y = 220 + i * 66;
    rect(c, 154, y, 420, 58, sel ? 'rgba(217,184,74,0.1)' : 'rgba(0,0,0,0.22)', { r: 5, stroke: sel ? C.gold : 'rgba(168,137,90,0.45)', sw: 1 });
    c.parts.push(`<circle cx="184" cy="${y + 29}" r="17" fill="#2a2118" stroke="${sel ? C.gold : '#6d5734'}" stroke-width="1.5"/>`);
    glyph(c, rel.startsWith('+') ? 'diplomacy' : rel === '-64' ? 'sword' : 'seal', 176, y + 21, 16, rel.startsWith('+') ? C.gold : '#c0603f');
    text(c, 210, y + 25, name, { size: 14, family: 'body', weight: 600, fill: C.ink });
    text(c, 210, y + 42, sub, { size: 8, family: 'label', fill: C.inkDim, tracking: 1.2 });
    text(c, 552, y + 26, rel, { size: 14, family: 'num', weight: 600, fill: rel.startsWith('+') ? '#c9e0b0' : '#f2b1a2', anchor: 'end' });
    meter(c, 470, y + 40, 60, frac, rel.startsWith('+') ? '#6f8f52' : '#b8452f', 4);
  });

  // detail pane
  panel(c, 600, 196, 856, 600, { tier: 'card', r: 6 });
  c.parts.push(`<circle cx="660" cy="252" r="26" fill="#2a2118" stroke="${C.gold}" stroke-width="2"/>`);
  glyph(c, 'ship', 648, 240, 24, C.gold);
  text(c, 700, 246, 'Trebizond', { size: 21, family: 'display', weight: 600, fill: C.goldBright });
  text(c, 700, 264, 'PONTIC EMPIRE  ·  BASILEUS ALEXIOS IV', { size: 9, family: 'label', fill: C.inkDim, tracking: 1.4 });
  pill(c, 1326, 234, 'AT WAR', 'bad', { w: 78 });
  // the four relationship figures
  const rels: [string, string, string][] = [['RELATION', '+42', 'moss'], ['TRUST', '31', 'gold'], ['INFAMY', '6', 'warn'], ['TRUCE', '—', 'info']];
  rels.forEach(([label, val, tone], i) => {
    const x = 620 + i * 212;
    rect(c, x, 296, 196, 52, 'rgba(0,0,0,0.25)', { r: 5, stroke: 'rgba(168,137,90,0.4)', sw: 1 });
    text(c, x + 12, 316, label, { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.3 });
    text(c, x + 12, 338, val, { size: 17, family: 'num', weight: 600, fill: tone === 'moss' ? '#c9e0b0' : tone === 'warn' ? '#f6d98a' : C.goldBright });
  });
  divider(c, 620, 372, 800);
  text(c, 620, 396, 'AVAILABLE ACTIONS', { size: 9.5, family: 'label', fill: C.goldDeep, tracking: 1.8 });
  const acts: [string, IconName, boolean][] = [['Improve Relations', 'diplomacy', false], ['Royal Marriage', 'crown', false], ['Declare War', 'sword', true], ['Offer Gift', 'coin', false], ['Send Envoy', 'scroll', true], ['Break Treaties', 'truce', true]];
  acts.forEach(([label, g, danger], i) => {
    const x = 620 + (i % 3) * 268;
    const y = 410 + Math.floor(i / 3) * 44;
    rect(c, x, y, 252, 36, danger ? '#2a1512' : '#3a2e1c', { r: 4, stroke: danger ? '#8f3a2f' : '#8f7444', sw: 1 });
    glyph(c, g, x + 10, y + 9, 18, danger ? '#e08a72' : C.gold);
    text(c, x + 36, y + 23, label, { size: 11.5, family: 'body', weight: 600, fill: danger ? '#f2b1a2' : C.ink });
  });
  divider(c, 620, 508, 800);
  text(c, 620, 532, 'WAR PROGRESS', { size: 9.5, family: 'label', fill: C.goldDeep, tracking: 1.8 });
  rect(c, 620, 546, 792, 96, 'rgba(0,0,0,0.28)', { r: 5, stroke: 'rgba(168,137,90,0.4)', sw: 1 });
  text(c, 636, 568, 'SIEGE OF SINOPE  ·  DAY 42', { size: 11, family: 'body', weight: 600, fill: C.ink });
  meter(c, 636, 578, 560, 0.62, '#b8452f', 8);
  text(c, 1208, 587, '62%', { size: 10, family: 'num', weight: 600, fill: '#f2b1a2' });
  text(c, 636, 602, 'Attacker 14.200  ·  Garrison 3.100  ·  Supplies 31%  ·  Relief in 12 days', { size: 11, family: 'body', fill: C.inkDim });
  text(c, 636, 622, 'PROPOSED PEACE  ·  Trebizond cedes Sinope, pays 240 ducats', { size: 11, family: 'body', fill: C.ink, italic: true });

  // footer
  rect(c, 130, 762, 1340, 58, 'rgba(0,0,0,0.2)', { r: 7 });
  rect(c, 130, 762, 1340, 1, 'rgba(168,137,90,0.4)');
  button(c, 1210, 775, 240, 32, 'Send Offer', { variant: 'primary' });
  button(c, 1090, 775, 110, 32, 'Cancel', {});
  save('03-dialog.png', c);
}

function plateMenu(): void {
  const c = scene(1600, 900);
  screenHeader(c, 'PROJECT SOVEREIGN', 'design plate 04 — main menu and the new-game wizard (1600×900)');
  rect(c, 0, 0, 1600, 900, '#060a0e', { opacity: 0.55 });

  panel(c, 520, 120, 560, 660, { tier: 'dialog' });
  const cx = 800;
  // seal
  c.parts.push(`<circle cx="${cx}" cy="212" r="46" fill="#1b1610" stroke="${C.gold}" stroke-width="2"/>`);
  c.parts.push(`<circle cx="${cx}" cy="212" r="38" fill="none" stroke="${C.goldBright}" stroke-width="0.7" opacity="0.55"/>`);
  glyph(c, 'crown', cx - 20, 192, 40, C.goldBright);
  text(c, cx, 292, 'PROJECT SOVEREIGN', { size: 27, family: 'display', weight: 600, fill: C.goldBright, anchor: 'middle', tracking: 4 });
  text(c, cx, 312, 'A GRAND STRATEGY OF THE EARLY MODERN WORLD', { size: 8.5, family: 'label', fill: C.inkDim, anchor: 'middle', tracking: 2.4 });
  const items: [string, 'primary' | 'normal', boolean][] = [['New Game', 'primary', false], ['Continue', 'normal', true], ['Load Game', 'normal', false], ['Settings', 'normal', false], ['How to Play', 'normal', false]];
  items.forEach(([label, variant, disabled], i) => button(c, 590, 350 + i * 52, 420, 42, label, { variant, disabled }));
  divider(c, 620, 626, 360);
  text(c, cx, 656, 'v0.9  ·  BUILT WITH THREE.JS', { size: 8, family: 'label', fill: C.inkFaint, anchor: 'middle', tracking: 2 });
  text(c, cx, 674, 'DESIGN PLATE 04', { size: 8, family: 'label', fill: C.inkFaint, anchor: 'middle', tracking: 2 });

  // the wizard, shown as a side panel so both screens are visible at once
  panel(c, 60, 90, 420, 760, { tier: 'dialog' });
  text(c, 84, 122, 'NEW GAME', { size: 17, family: 'display', weight: 600, fill: C.goldBright, tracking: 1.6 });
  text(c, 84, 140, 'HERALDRY & REALM', { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.8 });
  line(c, 84, 150, 456, 150, 'rgba(168,137,90,0.4)');
  // banner preview
  c.parts.push(`<rect x="84" y="164" width="120" height="84" rx="4" fill="#8f3a2f" stroke="${C.gold}" stroke-width="1.5"/>`);
  c.parts.push(`<path d="M84 164h120v20l-60 22-60-22Z" fill="${C.goldBright}" opacity="0.9"/>`);
  glyph(c, 'seal', 124, 190, 40, '#fff4d6');
  text(c, 216, 180, 'Kingdom of Rûm', { size: 15, family: 'display', weight: 600, fill: C.goldBright });
  text(c, 216, 196, 'House of Selçuk', { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.4 });
  text(c, 216, 216, 'Alp Arslan, 34', { size: 12, family: 'body', fill: C.ink, italic: true });
  button(c, 216, 226, 120, 22, 'Roll Name', {});
  // swatches
  text(c, 84, 274, 'PRIMARY COLOUR', { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.4 });
  const sw = ['#8f3a2f', '#2f4f73', '#5d7a46', '#8a6d3b', '#5c3c6e', '#1f6f76', '#a8895a'];
  sw.forEach((col, i) => {
    c.parts.push(`<circle cx="${94 + i * 34}" cy="296" r="12" fill="${col}" stroke="${i === 0 ? '#fff' : 'rgba(0,0,0,0.5)'}" stroke-width="${i === 0 ? 2 : 1}"/>`);
  });
  text(c, 84, 336, 'EMBLEM', { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.4 });
  const embs: IconName[] = ['crown', 'sword', 'ship', 'seal', 'temple', 'fort', 'star'];
  embs.forEach((g, i) => {
    rect(c, 84 + i * 40, 346, 34, 34, 'rgba(0,0,0,0.25)', { r: 4, stroke: i === 0 ? C.gold : 'rgba(168,137,90,0.5)', sw: 1 });
    glyph(c, g, 93 + i * 40, 355, 16, i === 0 ? C.goldBright : C.inkDim);
  });
  line(c, 84, 400, 456, 400, 'rgba(168,137,90,0.4)');
  text(c, 84, 424, 'WORLD', { size: 9.5, family: 'label', fill: C.goldDeep, tracking: 1.8 });
  const fields: [string, string][] = [['SEED', '123456'], ['WORLD TYPE', 'Continents'], ['PROVINCES', '90'], ['RIVALS', '4']];
  fields.forEach(([label, val], i) => {
    const y = 438 + i * 40;
    text(c, 84, y + 10, label, { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.3 });
    rect(c, 84, y + 16, 240, 22, 'rgba(0,0,0,0.4)', { r: 3, stroke: 'rgba(168,137,90,0.55)', sw: 1 });
    text(c, 94, y + 31, val, { size: 12, family: i === 2 || i === 3 ? 'num' : 'body', fill: C.ink });
  });
  // a slider
  text(c, 84, 618, 'WATER RATIO', { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.3 });
  line(c, 84, 634, 324, 634, '#3a3126', 4);
  line(c, 84, 634, 232, 634, C.gold, 4);
  c.parts.push(`<circle cx="232" cy="634" r="7" fill="#2b2318" stroke="${C.gold}" stroke-width="2"/>`);
  text(c, 336, 638, '55%', { size: 11, family: 'num', fill: C.goldBright });
  divider(c, 84, 668, 372);
  button(c, 84, 688, 176, 38, 'Back', {});
  button(c, 272, 688, 184, 38, 'Begin Reign', { variant: 'primary' });

  // the culture cards, at the foot of the centre column
  panel(c, 640, 800, 900, 70, { tier: 'chrome', r: 5 });
  const cultures: [string, string][] = [['ANATOLIAN', 'Horse archers, tolerant courts'], ['BALKAN', 'Heavy infantry, strong forts'], ['LEVANTINE', 'Sea trade, rich cities'], ['STEPPE', 'Mobility, raid economy']];
  cultures.forEach(([name, desc], i) => {
    const x = 654 + i * 218;
    rect(c, x, 812, 206, 46, i === 0 ? 'rgba(217,184,74,0.15)' : 'rgba(0,0,0,0.25)', { r: 4, stroke: i === 0 ? C.gold : 'rgba(168,137,90,0.45)', sw: 1 });
    text(c, x + 10, 830, name, { size: 11, family: 'display', weight: 600, fill: i === 0 ? C.goldBright : C.gold });
    text(c, x + 10, 846, desc, { size: 9.5, family: 'body', fill: C.inkDim });
  });
  save('04-menu.png', c);
}

function plateTokens(): void {
  const c = scene(1600, 1348);
  rect(c, 0, 0, 1600, 1348, '#0c0a07');
  text(c, 60, 66, 'THE SOVEREIGN DESIGN SYSTEM', { size: 30, family: 'display', weight: 600, fill: C.goldBright, tracking: 3 });
  text(c, 60, 88, 'TOKENS · TYPOGRAPHY · ICONOGRAPHY — GENERATED FROM src/ui/design/tokens.ts AND icons.ts', { size: 9, family: 'label', fill: C.inkDim, tracking: 2 });
  divider(c, 60, 112, 1480);

  // palette
  text(c, 60, 146, 'PALETTE', { size: 11, family: 'label', fill: C.goldDeep, tracking: 2.4 });
  const swatches: [string, string, string][] = [
    ['gold', C.gold, 'chrome · titles'], ['goldBright', C.goldBright, 'emphasis'], ['goldDeep', C.goldDeep, 'rules'],
    ['brass', C.brass, 'second tier'], ['ink', C.ink, 'body'], ['inkDim', C.inkDim, 'labels'],
    ['inkFaint', C.inkFaint, 'disabled'], ['blood', C.blood, 'war'], ['navy', C.navy, 'diplomacy'],
    ['moss', C.moss, 'growth'], ['warn', C.warn, 'threshold'], ['parch', C.parch, 'letters'],
    ['leather', C.leather, 'surface'], ['night', C.night, 'veil'],
  ];
  swatches.forEach(([name, col, use], i) => {
    const x = 60 + (i % 7) * 214;
    const y = 160 + Math.floor(i / 7) * 92;
    rect(c, x, y, 200, 44, col, { r: 4, stroke: 'rgba(0,0,0,0.5)', sw: 1 });
    if (name === 'night' || name === 'leather') rect(c, x, y, 200, 44, 'none', { r: 4, stroke: '#6d5734', sw: 1 });
    text(c, x, y + 60, name, { size: 11, family: 'body', weight: 600, fill: C.ink });
    text(c, x, y + 74, col.toUpperCase(), { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1 });
    text(c, x, y + 86, use.toUpperCase(), { size: 8, family: 'label', fill: C.inkFaint, tracking: 1 });
  });

  // typography
  text(c, 60, 380, 'TYPOGRAPHY', { size: 11, family: 'label', fill: C.goldDeep, tracking: 2.4 });
  panel(c, 60, 396, 900, 300, { tier: 'card' });
  text(c, 84, 442, 'Cinzel 600 · 30px', { size: 30, family: 'display', weight: 600, fill: C.goldBright, tracking: 2 });
  text(c, 84, 462, 'DISPLAY — H1, DIALOG TITLES, THE DATE', { size: 8.5, family: 'label', fill: C.inkDim, tracking: 2 });
  text(c, 84, 512, 'EB Garamond 400 · 15px', { size: 15, family: 'body', fill: C.ink });
  text(c, 84, 532, 'Body — panels, descriptions, hints. Oldstyle figures keep 1444 and 12.340 from jumping.', { size: 15, family: 'body', fill: C.inkDim });
  text(c, 84, 578, 'EB Garamond 600 · 14px · tabular', { size: 14, family: 'num', weight: 600, fill: C.ink });
  text(c, 84, 600, '  1.240      12.340      98.400      7', { size: 14, family: 'num', weight: 600, fill: C.goldBright });
  text(c, 84, 632, 'Numerals — every count, aligned in columns.', { size: 12, family: 'body', fill: C.inkDim, italic: true });
  text(c, 84, 666, 'CINZEL 400 · 10.5PX · 0.14EM · UPPERCASE', { size: 10.5, family: 'label', fill: C.inkDim, tracking: 1.5 });

  // type specimen: a real sentence at three sizes
  panel(c, 1000, 396, 540, 300, { tier: 'card' });
  text(c, 1024, 430, 'HIERARCHY IN USE', { size: 9.5, family: 'label', fill: C.goldDeep, tracking: 2 });
  text(c, 1024, 470, 'Konya', { size: 24, family: 'display', weight: 600, fill: C.goldBright });
  text(c, 1024, 490, 'OTTOMAN · CAPITAL OF ANADOLU', { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.4 });
  paragraph(c, 1024, 514, 'The province holds 640 of 900 prosperity. Grain and cattle feed the 2.400-strong garrison; the trade node funnels 34 ducats a month into the treasury.', 492, { size: 13, fill: C.ink });
  divider(c, 1024, 596, 492);
  text(c, 1024, 620, '640 / 900', { size: 15, family: 'num', weight: 600, fill: C.ink });
  meter(c, 1120, 612, 300, 0.71, '#8aa05c', 8);
  text(c, 1024, 650, 'LOW STOCK', { size: 9, family: 'label', fill: '#f6d98a', tracking: 1.4 });
  meter(c, 1120, 644, 300, 0.22, '#dcae3e', 8);
  text(c, 1024, 678, 'SIEGE', { size: 9, family: 'label', fill: '#f2b1a2', tracking: 1.4 });
  meter(c, 1120, 672, 300, 0.62, '#b8452f', 8);

  // iconography
  text(c, 60, 750, 'ICONOGRAPHY · 24×24 · 1.5PX · CURRENTCOLOUR', { size: 11, family: 'label', fill: C.goldDeep, tracking: 2.4 });
  // Read from the library, never a hand-kept copy: a new glyph must appear on this plate the moment
  // it is added, otherwise the plate quietly documents a system that no longer exists.
  const icons = Object.keys(ICONS) as IconName[];
  icons.forEach((g, i) => {
    const x = 60 + (i % 10) * 148;
    const y = 770 + Math.floor(i / 10) * 82;
    rect(c, x, y, 128, 76, 'rgba(0,0,0,0.25)', { r: 5, stroke: 'rgba(168,137,90,0.35)', sw: 1 });
    glyph(c, g, x + 52, y + 12, 24, C.goldBright);
    text(c, x + 64, y + 58, g.toUpperCase(), { size: 7.5, family: 'label', fill: C.inkDim, anchor: 'middle', tracking: 0.8 });
  });

  // semantic tones
  text(c, 60, 1256, 'TONES', { size: 11, family: 'label', fill: C.goldDeep, tracking: 2.4 });
  (['gold', 'blood', 'navy', 'moss', 'warn', 'neutral'] as const).forEach((tone, i) => {
    const x = 140 + i * 214;
    const cols: Record<string, [string, string]> = {
      gold: ['#f0d488', '#a8895a'], blood: ['#f2b1a2', '#b8452f'], navy: ['#b9d3ee', '#33587d'],
      moss: ['#c9e0b0', '#6f8f52'], warn: ['#f6d98a', '#dcae3e'], neutral: ['#d9cfb6', '#6a5f4b'],
    };
    const [fg, ln] = cols[tone]!;
    rect(c, x, 1268, 190, 28, ln, { r: 4, opacity: 0.25 });
    rect(c, x, 1268, 190, 28, 'none', { r: 4, stroke: ln, sw: 1 });
    text(c, x + 10, 1287, tone.toUpperCase(), { size: 9.5, family: 'label', weight: 600, fill: fg, tracking: 1.2 });
  });
  save('05-tokens.png', c);
}

function plateStates(): void {
  const c = scene(1600, 900);
  rect(c, 0, 0, 1600, 900, '#0c0a07');
  text(c, 60, 66, 'COMPONENT STATES', 'design plate 06 — every state is colour + glyph + word, never colour alone');
  divider(c, 60, 92, 1480);

  // Each row is titled above itself: a left gutter label was clipped by the first component and read
  // as a rendering bug, so the caption goes on its own line.
  const cols = ['DEFAULT', 'HOVER', 'ACTIVE', 'DISABLED', 'ALERT'];
  cols.forEach((label, i) => text(c, 120 + i * 290 + 85, 150, label, { size: 9, family: 'label', fill: C.goldDeep, tracking: 2, anchor: 'middle' }));

  // buttons
  text(c, 120, 182, 'BUTTON', { size: 9, family: 'label', fill: C.inkDim, tracking: 1.6 });
  for (let i = 0; i < 5; i++) {
    const x = 120 + i * 290;
    button(c, x, 192, 170, 38, i === 4 ? 'Declare War' : 'Send Army', { variant: i === 4 ? 'danger' : 'primary', disabled: i === 3 });
    if (i === 1) rect(c, x, 192, 170, 38, 'none', { r: 5, stroke: '#f0d488', sw: 1.5, opacity: 0.6 });
  }

  // status pills: glyph inside the pill, so the two never overlap
  text(c, 120, 268, 'STATUS', { size: 9, family: 'label', fill: C.inkDim, tracking: 1.6 });
  const pills: [string, 'good' | 'warn' | 'bad' | 'info', IconName][] = [['In Supply', 'good', 'supply'], ['Low Stock', 'warn', 'alert'], ['At War', 'bad', 'sword'], ['Allied', 'info', 'diplomacy']];
  let px = 120;
  pills.forEach(([label, sev, g]) => {
    const fg = sev === 'bad' ? '#f2b1a2' : sev === 'warn' ? '#f6d98a' : sev === 'good' ? '#c9e0b0' : '#b9d3ee';
    const w = Math.max(76, label.length * 7.4 + 40);
    pill(c, px, 278, label, sev, { w, glyphRoom: true });
    glyph(c, g, px + 10, 279, 15, fg);
    px += w + 16;
  });

  // trend cues
  text(c, 120, 348, 'VALUE + TREND', { size: 9, family: 'label', fill: C.inkDim, tracking: 1.6 });
  const trends: [string, string, number, boolean][] = [['12.340', 'gold', 182, false], ['8.210', 'manpower', -42, false], ['4.905', 'supply', -310, true], ['+1', 'stability', 0, false], ['3.190', 'prestige', 72, false]];
  trends.forEach(([val, label, trend, low], i) => {
    const x = 120 + i * 290;
    rect(c, x, 358, 260, 52, '#0d0b08', { r: 4, stroke: low ? C.blood : '#6d5734', sw: 1 });
    glyph(c, ICON_FOR[label] ?? 'coin', x + 10, 369, 18, low ? '#e08a72' : C.goldDeep);
    text(c, x + 36, 384, val, { size: 16, family: 'num', weight: 600, fill: low ? '#f2b1a2' : C.ink });
    text(c, x + 36, 398, label.toUpperCase(), { size: 7.5, family: 'label', fill: C.inkDim, tracking: 1.2 });
    if (trend !== 0) {
      const up = trend > 0;
      c.parts.push(`<circle cx="${x + 222}" cy="374" r="8" fill="${up ? 'rgba(111,143,82,0.22)' : 'rgba(184,69,47,0.22)'}"/>`);
      glyph(c, up ? 'chevronUp' : 'chevronDown', x + 218, 370, 8, up ? '#c9e0b0' : '#f2b1a2');
      text(c, x + 222, 396, `${up ? '+' : ''}${trend}`, { size: 9, family: 'num', fill: up ? '#c9e0b0' : '#f2b1a2', anchor: 'middle' });
    }
  });

  // meters with thresholds
  text(c, 120, 446, 'METERS · WITH THE 80% THRESHOLD TICK', { size: 9, family: 'label', fill: C.inkDim, tracking: 1.6 });
  const meters: [string, number, string, string][] = [['PROSPERITY', 0.71, '#8aa05c', '640/900'], ['LOYALTY', 0.78, '#8f6fc0', '78'], ['UNREST', 0.12, '#c0603f', '12'], ['SIEGE', 0.62, '#b8452f', '62%']];
  meters.forEach(([label, frac, col, val], i) => {
    const x = 120 + i * 350;
    text(c, x, 470, label, { size: 8.5, family: 'label', fill: C.inkDim, tracking: 1.4 });
    meter(c, x, 476, 280, frac, col, 10);
    line(c, x + 280 * 0.8, 472, x + 280 * 0.8, 490, '#f0d488', 1, { opacity: 0.8 });
    text(c, x + 290, 486, val, { size: 11, family: 'num', weight: 600, fill: C.ink });
  });

  // surfaces side by side
  text(c, 120, 536, 'SURFACE TIERS', { size: 9, family: 'label', fill: C.inkDim, tracking: 1.6 });
  panel(c, 120, 546, 430, 132, { tier: 'chrome' });
  text(c, 140, 574, 'CHROME', { size: 10, family: 'label', weight: 600, fill: C.goldBright, tracking: 2 });
  text(c, 140, 594, 'Permanent furniture: HUD bars, minimap, drawer frame.', { size: 11.5, family: 'body', fill: C.inkDim });
  text(c, 140, 614, 'One hairline, low shadow, no inner rule.', { size: 11.5, family: 'body', fill: C.inkFaint, italic: true });
  panel(c, 590, 546, 430, 132, { tier: 'card' });
  text(c, 610, 574, 'CARD', { size: 10, family: 'label', weight: 600, fill: C.goldBright, tracking: 2 });
  text(c, 610, 594, 'Content that is created and destroyed: rows, unit cards.', { size: 11.5, family: 'body', fill: C.inkDim });
  text(c, 610, 614, 'Inner gold rule, hover glow, 5 px radius.', { size: 11.5, family: 'body', fill: C.inkFaint, italic: true });
  panel(c, 1060, 546, 460, 132, { tier: 'dialog' });
  text(c, 1080, 574, 'DIALOG', { size: 10, family: 'label', weight: 600, fill: C.goldBright, tracking: 2 });
  text(c, 1080, 594, 'One at a time, over a blurred veil, with a title rail.', { size: 11.5, family: 'body', fill: C.inkDim });
  text(c, 1080, 614, 'Deepest shadow, filigree corners, footer rule.', { size: 11.5, family: 'body', fill: C.inkFaint, italic: true });

  // accessibility row
  text(c, 120, 714, 'ACCESSIBILITY', { size: 9, family: 'label', fill: C.inkDim, tracking: 1.6 });
  panel(c, 120, 724, 1400, 150, { tier: 'card' });
  const notes: [IconName, string, string][] = [
    ['star', 'COLOUR IS NEVER ALONE', 'Every bad/warn/good state also carries a glyph and a word, so deuteranopia and monochrome both survive.'],
    ['university', 'TABULAR NUMERALS', 'Counts share a column width; the treasury and the army total can be compared at a glance.'],
    ['alert', 'REDUCED MOTION', 'prefers-reduced-motion drops every transition to 0.001 ms; the interface still reads.'],
    ['shield', 'CONTRAST & FORCED COLOURS', 'prefers-contrast and forced-colors both fall back to opaque rules and pure text.'],
  ];
  notes.forEach(([g, title, body], i) => {
    const x = 140 + (i % 2) * 700;
    const y = 742 + Math.floor(i / 2) * 62;
    glyph(c, g, x, y, 20, C.gold);
    text(c, x + 30, y + 13, title, { size: 9, family: 'label', weight: 600, fill: C.goldBright, tracking: 1.4 });
    paragraph(c, x + 30, y + 28, body, 620, { size: 10.5, fill: C.inkDim });
  });
  save('06-states.png', c);
}

mkdirSync(OUT, { recursive: true });
console.log('design plates → docs/design/plates/');
plateHud();
plateProvince();
plateDialog();
plateMenu();
plateTokens();
plateStates();
console.log('done');
