/**
 * The design gallery: one self-contained HTML page that renders every component in the shipped skin.
 *
 * Why this exists
 * ---------------
 * This sandbox has no browser (Chromium cannot be downloaded — network policy), so "screenshot the
 * running game" is not available to the agent. But the player, and any future contributor, *does* have
 * a browser. This page is the common ground: it imports the real `skinCss()`, `tokensCss()`, the real
 * fonts and the real glyphs, so what it shows is the design system, not an illustration of it.
 *
 *   npx tsx scripts/design/gallery.ts      → docs/design/preview.html
 *
 * Open the file directly (no server, no CDN, no network): fonts are inline base64.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FONTS_CSS } from '../../src/ui/design/fonts';
import { chromeCss, skinCss } from '../../src/ui/design/skin';
import { tokensCss } from '../../src/ui/design/tokens';
import { ICONS, iconMarkup } from '../../src/ui/design/icons';
import type { IconName } from '../../src/ui/design/icons';

const OUT = join(import.meta.dirname, '..', '..', 'docs', 'design');

const g = (name: IconName, size = 16): string => iconMarkup(name, size, 'currentColor');

function swatch(name: string, value: string, use: string): string {
  return `<figure class="sw"><div class="chip-color" style="background:${value}"></div>
    <figcaption><b>${name}</b><code>${value}</code><span>${use}</span></figcaption></figure>`;
}

function section(title: string, note: string, body: string): string {
  return `<section class="sec"><header><h2>${title}</h2><p>${note}</p></header>${body}</section>`;
}

const iconCards = (Object.keys(ICONS) as IconName[])
  .map((n) => `<figure class="ic-card">${g(n, 24)}<figcaption>${n}</figcaption></figure>`)
  .join('');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Project Sovereign — Design System</title>
<style>
${FONTS_CSS}
${tokensCss()}
${skinCss()}
${chromeCss()}
/* ---- gallery only (not part of the game skin) ---- */
html, body { margin: 0; background: #0a0806; }
body { padding: 32px clamp(16px, 4vw, 56px) 80px; }
.wrap { max-width: 1280px; margin: 0 auto; }
.masthead { display: flex; align-items: center; gap: 18px; padding-bottom: 18px; border-bottom: 1px solid rgba(168,137,90,0.4); }
.masthead .seal { display: grid; place-items: center; width: 64px; height: 64px; border: 2px solid var(--gold); border-radius: 50%; color: var(--gold); box-shadow: var(--sh-seal); }
.masthead h1 { font-size: clamp(24px, 3vw, 36px); margin: 0; letter-spacing: .1em; }
.masthead p { margin: 4px 0 0; font-family: var(--font-label); font-size: 10px; letter-spacing: .22em; text-transform: uppercase; color: var(--ink-dim); }
.sec { margin-top: 44px; }
.sec > header h2 { font-size: 20px; letter-spacing: .08em; }
.sec > header p { margin: 6px 0 18px; color: var(--ink-dim); font-size: 13px; max-width: 78ch; }
.grid { display: grid; gap: 14px; }
.sws { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
.sw { margin: 0; }
.chip-color { height: 52px; border-radius: var(--r-sm); border: 1px solid rgba(0,0,0,.5); box-shadow: inset 0 1px 0 rgba(255,232,180,.12); }
.sw figcaption { display: flex; flex-direction: column; gap: 1px; padding-top: 7px; font-size: 11px; }
.sw figcaption b { font-family: var(--font-body); font-weight: 600; font-size: 13px; }
.sw figcaption code { font-family: ui-monospace, monospace; font-size: 10px; color: var(--ink-dim); }
.sw figcaption span { font-family: var(--font-label); font-size: 9px; letter-spacing: .12em; text-transform: uppercase; color: var(--ink-faint); }
.ic-grid { grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); }
.ic-card { margin: 0; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 14px 6px; background: rgba(0,0,0,.25); border: 1px solid rgba(168,137,90,.3); border-radius: var(--r-sm); color: var(--gold-bright); }
.ic-card figcaption { font-family: var(--font-label); font-size: 8px; letter-spacing: .1em; text-transform: uppercase; color: var(--ink-dim); }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
.spec { padding: 18px 20px; }
.spec .line { margin: 0 0 8px; }
.spec h3 { margin: 0 0 2px; }
.muted { color: var(--ink-dim); }
.foot { margin-top: 56px; padding-top: 18px; border-top: 1px solid rgba(168,137,90,.35); font-family: var(--font-label); font-size: 9px; letter-spacing: .2em; text-transform: uppercase; color: var(--ink-faint); }
</style>
</head>
<body>
<div class="wrap">
  <header class="masthead">
    <div class="seal">${g('crown', 34)}</div>
    <div>
      <h1>Project Sovereign — Design System</h1>
      <p>Tokens · Typography · Iconography · Panels · Dialogs · HUD</p>
    </div>
  </header>

  ${section('Palette', 'One source: <code>src/ui/design/tokens.ts</code>. No panel may write a literal colour — the architecture gate fails the build if it does.', `<div class="grid sws">
    ${swatch('gold', 'var(--gold)', 'chrome · titles')}
    ${swatch('gold-bright', 'var(--gold-bright)', 'emphasis')}
    ${swatch('gold-deep', 'var(--gold-deep)', 'rules')}
    ${swatch('brass', 'var(--brass)', 'second tier')}
    ${swatch('ink', 'var(--ink)', 'body')}
    ${swatch('ink-dim', 'var(--ink-dim)', 'labels')}
    ${swatch('ink-faint', 'var(--ink-faint)', 'disabled')}
    ${swatch('blood', 'var(--blood)', 'war')}
    ${swatch('navy', 'var(--navy)', 'diplomacy')}
    ${swatch('moss', 'var(--moss)', 'growth')}
    ${swatch('warn', 'var(--warn)', 'threshold')}
    ${swatch('parch', 'var(--parch)', 'letters')}
    ${swatch('leather', 'var(--leather)', 'surface')}
    ${swatch('night', 'var(--night)', 'veil')}
  </div>`)}

  ${section('Typography', 'Cinzel for display and labels, EB Garamond for body and numerals. Both are inlined as base64 (ADR-0006: no network, no runtime asset generation), so the letterforms are identical in the game, in this page and in the plates.', `<div class="cols">
    <article class="panel surface-card spec">
      <h1 class="line" style="font-size:34px">Sovereign</h1>
      <p class="line muted" style="font-family:var(--font-label);font-size:9px;letter-spacing:.2em">CINZEL 600 · DISPLAY</p>
      <h2 class="line">Konya, 1444</h2>
      <p class="line muted" style="font-family:var(--font-label);font-size:9px;letter-spacing:.2em">CINZEL 600 · TITLE</p>
      <p class="line" style="font-size:15px">The province holds 640 of 900 prosperity. Grain and cattle feed the 2.400-strong garrison; the trade node funnels 34 ducats a month into the treasury.</p>
      <p class="line muted" style="font-family:var(--font-label);font-size:9px;letter-spacing:.2em">EB GARAMOND 400 · BODY 15</p>
      <p class="line" style="font-size:14px;font-variant-numeric:tabular-nums;color:var(--gold-bright)">1.240 &nbsp; 12.340 &nbsp; 98.400 &nbsp; 7</p>
      <p class="line muted" style="font-family:var(--font-label);font-size:9px;letter-spacing:.2em">TABULAR NUMERALS · COLUMNS LINE UP</p>
    </article>
    <article class="panel surface-card spec">
      <h4 style="margin-top:0">Hierarchy in use</h4>
      <h2 style="margin-bottom:2px">Army of Rûm</h2>
      <p class="label" style="margin:0 0 12px">General Alp Arslan · 4 / 6 martial</p>
      <div class="row" style="justify-content:space-between"><span class="muted">Organization</span><b class="numeric">86%</b></div>
      <div class="bar" style="margin:4px 0 12px"><i style="width:86%;background:linear-gradient(90deg,#3a8ad6,#6ac0ff)"></i></div>
      <div class="row" style="justify-content:space-between"><span class="muted">Morale</span><b class="numeric">72%</b></div>
      <div class="bar" style="margin:4px 0 12px"><i style="width:72%;background:linear-gradient(90deg,#b87a2a,#f0c050)"></i></div>
      <div class="row" style="justify-content:space-between"><span class="muted">Supplies</span><b class="numeric">54%</b></div>
      <div class="bar"><i style="width:54%"></i></div>
      <div class="row" style="margin-top:14px">
        <span class="chip">${g('sword', 11)} Spear</span>
        <span class="chip">${g('shield', 11)} Shield</span>
        <span class="chip">${g('march', 11)} Horse</span>
        <span class="chip">${g('siege', 11)} Cannon</span>
      </div>
    </article>
  </div>`)}

  ${section('Iconography', '40 glyphs on a 24×24 grid, stroked with <code>currentColor</code>. They replaced emoji, which draw differently on every OS and disappeared entirely on some.', `<div class="grid ic-grid">${iconCards}</div>`)}

  ${section('Surfaces', 'Three tiers and no fourth. Chrome is permanent furniture, card is content that comes and goes, dialog is one at a time over a veil.', `<div class="cols">
    <article class="panel surface-chrome spec"><h3>Chrome</h3><p class="muted">HUD bars, minimap frame, drawer. One hairline, low shadow.</p><div class="row"><button class="btn small">${g('diplomacy', 13)} Diplomacy</button><button class="btn small">${g('crown', 13)} Court</button></div></article>
    <article class="panel surface-card spec"><h3>Card</h3><p class="muted">Rows, unit cards, doctrine tiles. Inner gold rule and a hover glow.</p><div class="row"><button class="btn small primary">${g('sword', 13)} Send Army</button><button class="btn small danger">${g('alert', 13)} Declare War</button></div></article>
    <article class="panel surface-dialog spec"><h3>Dialog</h3><p class="muted">Deepest shadow, filigree corners, title rail and footer rule.</p><div class="row"><span class="status" data-sev="good">${g('supply', 12)} In supply</span><span class="status" data-sev="warn">${g('alert', 12)} Low stock</span><span class="status" data-sev="bad">${g('sword', 12)} At war</span></div></article>
  </div>`)}

  ${section('Components', 'Buttons, chips, pills, statistics with trend, inputs and tabs — every one of them from <code>ui/design/chrome.ts</code>.', `<div class="cols">
    <article class="panel surface-card spec">
      <h4 style="margin-top:0">Buttons</h4>
      <div class="row">
        <button class="btn">Default</button>
        <button class="btn primary">${g('coin', 13)} Primary</button>
        <button class="btn danger">${g('sword', 13)} Danger</button>
        <button class="btn ghost">Ghost</button>
        <button class="btn" disabled>Disabled</button>
      </div>
      <div class="row" style="margin-top:12px"><button class="qbtn">${g('diplomacy', 16)}</button><button class="qbtn">${g('crown', 16)}</button><button class="qbtn">${g('scroll', 16)}</button><button class="qbtn">${g('scroll', 16)}</button><button class="qbtn">${g('march', 16)}</button></div>
      <h4>Inputs</h4>
      <div class="row"><input class="text" value="123456" /><select><option>Continents</option></select></div>
      <div class="tabs"><button class="tab active">Neighbours</button><button class="tab">Offers</button><button class="tab">Wars</button></div>
    </article>
    <article class="panel surface-card spec">
      <h4 style="margin-top:0">Statistics</h4>
      <div class="row">
        <div class="stat">${g('coin', 14)}<span class="val">12.340</span><span class="sub">+182/MO</span></div>
        <div class="stat">${g('manpower', 14)}<span class="val">8.210</span><span class="sub">+42</span></div>
        <div class="stat is-low">${g('supply', 14)}<span class="val">4.905</span><span class="sub">LOW</span></div>
        <div class="stat">${g('stability', 14)}<span class="val">+1</span></div>
      </div>
      <h4>Chips &amp; warnings</h4>
      <div class="row">
        <span class="chip pos">${g('farm', 10)} Growing</span>
        <span class="chip neg">${g('alert', 10)} Unrest</span>
        <span class="chip s-war">${g('sword', 10)} At war</span>
        <span class="chip s-alliance">${g('diplomacy', 10)} Allied</span>
      </div>
      <div class="warn-line">${g('siege', 13)} Under siege — day 42</div>
      <div class="warn-line gold">${g('crown', 13)} This is the throne province</div>
    </article>
  </div>`)}

  ${section('Dialog frame', 'The frame six modals used to each re-implement. Title rail, body, footer that only appears when it has buttons.', `<div class="panel surface-dialog" style="max-width:640px">
    <div class="dialog-head"><span class="dialog-seal">${g('diplomacy', 20)}</span><div class="dialog-titles"><h2>Diplomacy</h2><div class="dialog-sub">The court of Rûm · 1444</div></div><button class="dialog-close">${g('close', 14)}</button></div>
    <div class="dialog-body" style="padding:4px 0 8px">
      <div class="psec"><div class="psec-head">${g('ship', 13)}<span class="psec-title">Trebizond</span><span class="psec-rule"></span><span class="status" data-sev="bad">${g('sword', 12)} At war</span></div><div class="psec-body"><p class="muted" style="margin:0">Relation +42 · trust 31 · infamy 6. The siege of Sinope stands at 62%.</p></div></div>
      <div class="psec"><div class="psec-head">${g('scroll', 13)}<span class="psec-title">Available actions</span><span class="psec-rule"></span></div><div class="psec-body"><div class="row"><button class="btn small">${g('diplomacy', 12)} Improve</button><button class="btn small">${g('crown', 12)} Marriage</button><button class="btn small danger">${g('sword', 12)} Declare war</button></div></div></div>
    </div>
    <div class="dialog-foot"><button class="btn">Cancel</button><button class="btn primary">Send offer</button></div>
  </div>`)}

  ${section('Accessibility', 'Colour is never the only channel, numbers are tabular, motion respects the OS setting, and contrast has a fallback.', `<div class="cols">
    <article class="panel surface-card spec"><h4 style="margin-top:0">Colour + glyph + word</h4><p class="muted">Each state carries all three, so deuteranopia and a monochrome display both survive.</p><div class="row"><span class="status" data-sev="good">${g('supply', 12)} In supply</span><span class="status" data-sev="warn">${g('alert', 12)} Low stock</span><span class="status" data-sev="bad">${g('sword', 12)} At war</span></div></article>
    <article class="panel surface-card spec"><h4 style="margin-top:0">Motion</h4><p class="muted">Nothing exceeds 200 ms. <code>prefers-reduced-motion</code> drops every transition to 0.001 ms.</p></article>
    <article class="panel surface-card spec"><h4 style="margin-top:0">Contrast</h4><p class="muted"><code>prefers-contrast: more</code> removes the leather texture, sets rules to full opacity and text to white. <code>forced-colors</code> falls back to <code>Canvas</code> / <code>CanvasText</code>.</p></article>
  </div>`)}

  <div class="foot">Generated by scripts/design/gallery.ts from src/ui/design/* — the same modules the game paints from.</div>
</div>
</body>
</html>`;

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'preview.html'), html);
console.log(`docs/design/preview.html  ${(html.length / 1024).toFixed(0)} kB`);
