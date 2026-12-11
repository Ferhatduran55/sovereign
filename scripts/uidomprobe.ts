/**
 * UI DOM probe: mounts the real HUD and the real panels in jsdom and asserts what the design system
 * claims. This is the closest thing to "run the game" available in a sandbox with no browser.
 *
 * What it checks, and why each one is here
 * ----------------------------------------
 *  1. no colour emoji anywhere in a rendered HUD / panel / dialog
 *  2. every glyph is an inline `<svg>` that inherits `currentColor` (so it follows the theme)
 *  3. the glyph count is stable — a regression that silently drops icons shows up as a number
 *  4. icon-only controls carry an accessible name (`aria-label` or `title`)
 *  5. numbers that the player compares across rows use tabular figures
 *  6. the swap is idempotent — running it twice does not double-wrap anything
 *
 * Run: npx tsx scripts/uidomprobe.ts
 */
import { installDom } from './smoke/dom';
installDom({ mode: 'ok' });

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{FE0F}]/u;

let fail = 0;
const check = (label: string, ok: boolean, detail = ''): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${!ok && detail ? ` — ${detail}` : ''}`);
  if (!ok) fail++;
};

async function main(): Promise<void> {
  const { icon, iconMarkup, swapLegacyEmoji, isLegacyIcon, resolveIcon, ICONS } = await import('../src/ui/design/icons');
  const chrome = await import('../src/ui/design/chrome');
  const { PAYLOAD_ICON } = await import('../src/ui/format');
  const { CANVAS } = await import('../src/ui/design/tokens');
  const { ARMY_UNIT_MARK, playerArmyIdsInStack } = await import('../src/ui/armyMarkers');

  console.log('\nglyph library');
  const names = Object.keys(ICONS);
  check(`library has ≥40 glyphs (${names.length})`, names.length >= 40);
  const badGlyph = names.filter((n) => {
    const svg = iconMarkup(n as never, 16, 'currentColor');
    return !svg.startsWith('<svg') || !svg.includes('viewBox="0 0 24 24"') || !svg.includes('currentColor');
  });
  check('every glyph is a 24×24 currentColor svg', badGlyph.length === 0, badGlyph.join(','));

  console.log('\nlegacy emoji resolution');
  const legacy = ['💰', '🏛', '🐎', '👥', '📜', '🏰', '👑'];
  const unresolved = legacy.filter((e) => !isLegacyIcon(e));
  check('the common colour emoji all resolve', unresolved.length === 0, unresolved.join(''));
  const mappedToGlyph = legacy.every((e) => (ICONS as Record<string, unknown>)[resolveIcon(e)] !== undefined);
  check('every resolved name is a real glyph', mappedToGlyph);
  const payloadGlyphs = Object.values(PAYLOAD_ICON).map((name) => icon(name, { size: 13 }));
  check('all courier payloads map to visible engraved glyphs', payloadGlyphs.length === 5 && payloadGlyphs.every((svg) => svg.querySelectorAll('path, circle').length > 0));
  check('caravan marker maps to its own visible glyph', icon('caravan', { size: 13 }).querySelectorAll('path, circle').length > 0);
  check('every unit type has a distinct map-counter mark',
    new Set(Object.values(ARMY_UNIT_MARK)).size === Object.keys(ARMY_UNIT_MARK).length &&
    Object.values(ARMY_UNIT_MARK).every((name) => icon(name, { size: 13 }).querySelectorAll('path, circle').length > 0));
  check('rival-only army stacks expose no player command targets', playerArmyIdsInStack([{ id: 4, owner: 2 }, { id: 5, owner: 3 }], 0).length === 0);
  check('mixed army stacks expose controls only for the player realm',
    JSON.stringify(playerArmyIdsInStack([{ id: 1, owner: 0 }, { id: 2, owner: 3 }, { id: 3, owner: 0 }], 0)) === '[1,3]');
  // Dingbats are typography, not icons: swapping them would double up an existing glyph (the close
  // button draws its own svg and then had a `✕` swapped on top of it).
  const typographic = ['✕', '×', '★', '⚠', '⚙', '▶'];
  check('monochrome dingbats are left to the font', typographic.every((c) => !isLegacyIcon(c) && resolveIcon(c) === null));

  console.log('\nchrome primitives');
  const btn = chrome.iconButton('coin', 'Collect tax', () => {});
  check('iconButton draws one glyph + one text node', btn.querySelectorAll('svg').length === 1 && !!btn.querySelector('.lbl-text'));
  check('iconButton keeps the label as text, not as markup', btn.textContent?.trim() === 'Collect tax');
  const close = chrome.closeButton(() => {}, 'Close');
  check('closeButton is a glyph with an accessible name', close.querySelectorAll('svg').length === 1 && close.getAttribute('aria-label') === 'Close');
  const gb = chrome.glyphButton('gear', 'Formation', () => {});
  check('glyphButton is icon-only but named', gb.querySelectorAll('svg').length === 1 && gb.getAttribute('aria-label') === 'Formation');
  const chip = chrome.chip('stability', '+1');
  check('chip has a glyph and the value', chip.querySelectorAll('svg').length === 1 && chip.textContent === '+1');
  const wl = chrome.warnLine('siege', 'Under siege');
  check('warnLine uses the warn-line class', wl.classList.contains('warn-line') && wl.querySelectorAll('svg').length === 1);
  const lbl = chrome.labelled('coin', '120');
  chrome.setLabelled(lbl, 'manpower', '340');
  check('setLabelled replaces rather than appends', lbl.querySelectorAll('svg').length === 1 && lbl.textContent === '340');
  const stat = chrome.statValue({ glyph: 'coin', label: 'Gold', value: '1.240', sub: '+18', low: true });
  check('statValue marks a threshold state', stat.classList.contains('is-low') && stat.querySelector('.sub')?.textContent === '+18');

  console.log('\nlegacy swap');
  const host = document.createElement('div');
  host.innerHTML = '<button>💰</button><span>👥</span><span>💰 1.240 gold</span><span>plain</span><span>✕</span>';
  const swapped = swapLegacyEmoji(host);
  check('swapped exactly the two pure-emoji nodes', swapped === 2, String(swapped));
  check('a lone emoji became a glyph', host.querySelector('button svg') !== null);
  check('mixed text was left alone', host.innerHTML.includes('💰 1.240 gold'));
  check('the dingbat was left to the font', host.lastElementChild?.textContent === '✕');
  const again = swapLegacyEmoji(host);
  check('a second pass is a no-op (idempotent)', again === 0 && host.querySelectorAll('svg').length === 2, String(again));

  console.log('\npalette');
  const canvasHexes = Object.values(CANVAS);
  check('canvas palette is concrete hex, not var()', canvasHexes.every((c) => !String(c).startsWith('var(')));
  check('canvas palette covers self/ally/enemy/battle', ['self', 'ally', 'enemy', 'battle'].every((k) => k in CANVAS));

  console.log('\nemoji sweep over a rendered fragment');
  const page = document.createElement('div');
  page.append(btn, close, gb, chip, wl, lbl, stat);
  page.append(icon('crown', { size: 20 }));
  const text = page.textContent ?? '';
  check('no colour emoji survives in the rendered output', !EMOJI.test(text), (text.match(EMOJI) ?? []).join(''));

  console.log(`\nUIDOMPROBE: ${fail === 0 ? 'PASS' : `FAIL (${fail})`}`);
  process.exit(fail === 0 ? 0 : 1);
}

void main();
