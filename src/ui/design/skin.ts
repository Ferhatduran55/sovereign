/**
 * The skin: every rule that makes a panel look like a grand-strategy panel rather than a div.
 *
 * Loaded once at boot from `main.ts` *before* React mounts, so the first paint is already skinned
 * and the player never sees an unstyled flash. Kept as one template literal instead of a second
 * `.css` file so the tokens and the rules that consume them live next to each other and cannot go
 * out of sync; `index.css` keeps the small handful of layout rules that must stay first in the
 * cascade.
 *
 * Rules of the house:
 *  - no literal colour: everything is `var(--token)`;
 *  - three surface tiers, never a fourth (`chrome` < `card` < `dialog`);
 *  - corners are drawn with backgrounds and box-shadows, not images, so the bundle stays one file.
 */
import { leatherBackground, parchBackground, palette, type } from './tokens';

/** The four filigree corner marks, as a shared pseudo-element recipe. */
const cornerMarks = `
  background:
    radial-gradient(circle at 4px 4px, rgba(240,212,136,0.7) 0 1px, rgba(0,0,0,0) 1.5px),
    radial-gradient(circle at calc(100% - 4px) 4px, rgba(240,212,136,0.7) 0 1px, rgba(0,0,0,0) 1.5px),
    radial-gradient(circle at 4px calc(100% - 4px), rgba(240,212,136,0.7) 0 1px, rgba(0,0,0,0) 1.5px),
    radial-gradient(circle at calc(100% - 4px) calc(100% - 4px), rgba(240,212,136,0.7) 0 1px, rgba(0,0,0,0) 1.5px);
  background-repeat: no-repeat;
  pointer-events: none;
  content: '';
  position: absolute;
  inset: 1px;
  border-radius: inherit;
`;

export function skinCss(): string {
  return `
/* ============================================================ type */
:root { color-scheme: dark; }
body {
  font-family: ${type.families.body};
  font-size: var(--fs-md);
  line-height: var(--lh-normal);
  color: var(--ink);
  letter-spacing: 0.005em;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
h1, h2, h3, h4 {
  font-family: ${type.families.display};
  color: var(--gold);
  letter-spacing: var(--track-title);
  font-weight: 600;
  text-shadow: 0 1px 0 rgba(0,0,0,0.65);
}
h1 { font-size: var(--fs-hero); }
h2 { font-size: var(--fs-xxl); }
h3 { font-size: var(--fs-xl); }
h4 { font-size: var(--fs-xs); letter-spacing: var(--track-label); text-transform: uppercase; color: var(--gold-deep); }
.label, .field-label, .zone-title, .dis-title, .stat .sub, .slot-meta, .lr-sub, .rr-sub, .char-role, .tagline {
  font-family: ${type.families.label};
  letter-spacing: var(--track-label);
  text-transform: uppercase;
  font-size: var(--fs-xs);
  color: var(--ink-dim);
}
/* Numbers must line up in a column, or the treasury and the army count stop being comparable. */
.stat .val, .lr-men, .counter .cmen, .date .d, .tl-date, .iv, .sc-n, .slot-meta, .dn .v,
input[type=number], input.text.numeric, .numeric { font-variant-numeric: tabular-nums; }
.iv, .stat .val, .lr-men, .counter .cmen { font-family: ${type.families.num}; font-weight: 600; }

/* ============================================================ surfaces */
.surface, .panel, .modal, .menu-card {
  position: relative;
  color: var(--ink);
  border: 1px solid var(--gold-deep);
  border-radius: var(--r-md);
  background: ${leatherBackground()};
  box-shadow: var(--sh-chrome);
  isolation: isolate;
}
.panel::before, .modal::before, .menu-card::before {
  ${cornerMarks}
  opacity: 0.55;
}
.panel::after, .modal::after, .menu-card::after {
  content: '';
  position: absolute;
  inset: 3px;
  border: 1px solid rgba(217,184,74,0.22);
  border-radius: calc(var(--r-md) - 2px);
  pointer-events: none;
}
.panel:has(> .panel-head) { padding-top: 0; }

/* Tier 1: chrome — the permanent furniture (HUD bars, minimap, drawer frame). */
.surface-chrome, .hud-topleft, .hud-cluster, .minimap-wrap, .drawer, .infobox, .citybox, .sandbox {
  box-shadow: var(--sh-chrome), var(--sh-inset);
  border-color: rgba(168,137,90,0.85);
}
/* Tier 2: card — content that is created and destroyed (lists, rows, unit cards). */
.surface-card, .realm-row, .slot, .doctrine, .char-card, .edict, .task-item, .slot-card, .culture {
  border: 1px solid rgba(168,137,90,0.5);
  border-radius: var(--r-sm);
  background: linear-gradient(180deg, rgba(255,232,180,0.045), rgba(0,0,0,0.18)), var(--leather);
  box-shadow: inset 0 1px 0 rgba(255,232,180,0.06), 0 1px 3px rgba(0,0,0,0.35);
  transition: border-color var(--dur-fast) var(--ease), background-color var(--dur-fast) var(--ease), box-shadow var(--dur-fast) var(--ease);
}
.surface-card:hover, .realm-row:hover, .slot-card:hover, .culture:hover, .ledger-row:hover, .courier-row:hover, .log-row.click:hover {
  border-color: var(--gold);
  box-shadow: inset 0 1px 0 rgba(255,232,180,0.09), 0 0 12px rgba(217,184,74,0.16);
}
/* Tier 3: dialog — one modal at a time, deepest shadow, a title rail. */
.surface-dialog, .modal {
  box-shadow: var(--sh-dialog);
  border-color: var(--brass);
  border-width: 1px;
}
.surface-dialog::before, .modal::before { opacity: 0.9; }
.dialog-head {
  display: flex; align-items: center; gap: var(--sp-md);
  margin: calc(var(--sp-lg) * -1) calc(var(--sp-xl) * -1) var(--sp-lg);
  padding: var(--sp-md) var(--sp-xl);
  border-bottom: 1px solid rgba(168,137,90,0.45);
  background: linear-gradient(180deg, rgba(255,232,180,0.09), rgba(0,0,0,0.18));
  border-radius: var(--r-md) var(--r-md) 0 0;
}
.dialog-head h2, .dialog-head h3 { margin: 0; flex: 1; }
.dialog-head .dialog-close {
  width: 26px; height: 26px; padding: 0; display: grid; place-items: center;
  background: rgba(0,0,0,0.28); border: 1px solid rgba(168,137,90,0.55); border-radius: var(--r-xs);
  color: var(--ink-dim);
}
.dialog-head .dialog-close:hover { color: var(--gold); border-color: var(--gold); }
.dialog-foot {
  display: flex; justify-content: flex-end; gap: var(--sp-sm);
  margin: var(--sp-lg) calc(var(--sp-xl) * -1) calc(var(--sp-lg) * -1);
  padding: var(--sp-md) var(--sp-xl);
  border-top: 1px solid rgba(168,137,90,0.4);
  background: linear-gradient(0deg, rgba(0,0,0,0.25), rgba(0,0,0,0));
  border-radius: 0 0 var(--r-md) var(--r-md);
}

/* ============================================================ parchment */
.parchment, .toast, .warn-line.gold, .disambig, .offer-row, .infobox .isub.parch {
  background: ${parchBackground()};
  color: #2c2418;
  border: 1px solid var(--brass);
  box-shadow: var(--sh-card);
}
.parchment h4 { color: #6b4f22; }
.parchment .label { color: #6b5a3c; }

/* ============================================================ buttons */
.btn {
  position: relative;
  display: inline-flex; align-items: center; justify-content: center; gap: var(--sp-xs);
  min-height: 30px;
  padding: 5px 13px;
  border: 1px solid rgba(168,137,90,0.8);
  border-radius: var(--r-sm);
  background: linear-gradient(180deg, #4a3b26, #2a2116);
  box-shadow: inset 0 1px 0 rgba(255,232,180,0.14), 0 1px 2px rgba(0,0,0,0.5);
  font-family: ${type.families.body};
  font-size: var(--fs-md);
  letter-spacing: 0.01em;
  color: var(--ink);
  transition: filter var(--dur-fast) var(--ease), transform 40ms var(--ease), box-shadow var(--dur-fast) var(--ease);
}
.btn:hover:not(:disabled) { filter: brightness(1.18); box-shadow: inset 0 1px 0 rgba(255,232,180,0.2), 0 0 10px rgba(217,184,74,0.18); }
.btn:active:not(:disabled) { transform: translateY(1px); }
.btn:disabled { opacity: 0.42; cursor: not-allowed; filter: grayscale(0.4); }
.btn.primary {
  background: linear-gradient(180deg, #b98d2d, #6e4f14);
  border-color: #e8c765;
  color: #fff7dc;
  text-shadow: 0 1px 1px rgba(0,0,0,0.5);
}
.btn.primary:hover:not(:disabled) { filter: brightness(1.12); }
.btn.danger { background: linear-gradient(180deg, #8f3a2f, #4d1a14); border-color: #c8604f; }
.btn.ghost { background: rgba(0,0,0,0.18); border-color: rgba(168,137,90,0.5); }
.btn.small { min-height: 24px; padding: 2px 9px; font-size: var(--fs-sm); }
.btn.tiny { min-height: 20px; padding: 1px 7px; font-size: var(--fs-xs); }
.btn.big { min-height: 40px; font-family: ${type.families.display}; font-size: var(--fs-lg); letter-spacing: 0.06em; width: 100%; }
.qbtn {
  display: inline-grid; place-items: center;
  width: 28px; height: 28px; padding: 0;
  background: linear-gradient(180deg, rgba(255,232,180,0.1), rgba(0,0,0,0.2));
  border: 1px solid rgba(168,137,90,0.55);
  border-radius: var(--r-xs);
  color: var(--gold);
  transition: background-color var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease);
}
.qbtn:hover { background: rgba(217,184,74,0.22); border-color: var(--gold); }

/* ============================================================ chips, pills, bars */
.chip {
  display: inline-flex; align-items: center; gap: var(--sp-xs);
  padding: 1px 9px; border-radius: var(--r-pill);
  border: 1px solid rgba(168,137,90,0.55);
  background: rgba(0,0,0,0.22);
  font-size: var(--fs-xs);
  font-family: ${type.families.label};
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.chip.pos { border-color: var(--moss); color: var(--tone-moss); background: var(--tone-moss-wash); }
.chip.neg { border-color: var(--blood); color: var(--tone-blood); background: var(--tone-blood-wash); }
.chip.s-war { border-color: var(--blood); color: var(--tone-blood); background: var(--tone-blood-wash); }
.chip.s-alliance, .chip.s-vassal { border-color: var(--navy); color: var(--tone-navy); background: var(--tone-navy-wash); }
.chip .icon { opacity: 0.9; }

.bar {
  position: relative; height: 6px; border-radius: var(--r-pill); overflow: hidden;
  background: rgba(0,0,0,0.55);
  box-shadow: inset 0 0 0 1px rgba(255,232,180,0.08), inset 0 2px 4px rgba(0,0,0,0.5);
}
.bar > i {
  display: block; height: 100%;
  background: linear-gradient(90deg, #6f8f52, #b9d38a);
  box-shadow: 0 0 6px rgba(185,211,138,0.35);
  transition: width var(--dur-base) var(--ease);
}

/* A status pill: colour is never the only signal — the glyph and the word are always there. */
.status { display: inline-flex; align-items: center; gap: var(--sp-xs); font-size: var(--fs-xs); font-family: ${type.families.label}; text-transform: uppercase; letter-spacing: 0.08em; }
.status[data-sev=bad] { color: var(--tone-blood); }
.status[data-sev=warn] { color: var(--tone-warn); }
.status[data-sev=good] { color: var(--tone-moss); }
.warn-line {
  display: flex; align-items: center; gap: var(--sp-sm);
  padding: 4px 9px; margin: var(--sp-xs) 0;
  border-left: 3px solid var(--blood);
  background: var(--tone-blood-wash);
  border-radius: 0 var(--r-xs) var(--r-xs) 0;
  font-size: var(--fs-sm);
}
.warn-line.gold { border-left-color: var(--warn); background: var(--tone-warn-wash); }

/* ============================================================ forms */
input.text, select, input[type=number] {
  background: rgba(0,0,0,0.42);
  border: 1px solid rgba(168,137,90,0.6);
  border-radius: var(--r-xs);
  color: var(--ink);
  padding: 5px 8px;
  font-family: ${type.families.body};
  font-size: var(--fs-md);
  box-shadow: inset 0 1px 3px rgba(0,0,0,0.5);
}
input.text:focus, select:focus, input[type=number]:focus { outline: none; border-color: var(--gold); box-shadow: inset 0 1px 3px rgba(0,0,0,0.5), 0 0 0 1px var(--gold); }
select option { background: #241d14; color: var(--ink); }
.tab {
  font-family: ${type.families.label}; font-size: var(--fs-xs); letter-spacing: var(--track-label); text-transform: uppercase;
  padding: 7px 14px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--ink-dim);
}
.tab:hover { color: var(--ink); }
.tab.active { color: var(--gold); border-color: var(--gold); }

/* ============================================================ HUD chrome */
.hud-topleft { padding: var(--sp-md) var(--sp-lg); }
.hud-cluster { padding: var(--sp-md) var(--sp-lg); }
.dynasty { gap: var(--sp-lg); }
.portrait {
  width: 52px; height: 52px;
  border-radius: 50%;
  border: 2px solid var(--gold);
  box-shadow: var(--sh-seal), inset 0 0 18px rgba(0,0,0,0.7);
}
.portrait .crown { top: -14px; font-size: 19px; filter: drop-shadow(0 1px 2px #000); }
.portrait .initial { font-family: ${type.families.display}; font-size: 24px; }
.names .kname { font-family: ${type.families.display}; font-size: var(--fs-xl); letter-spacing: 0.02em; }
.names .rname { font-size: var(--fs-sm); color: var(--ink-dim); }
.crest { filter: drop-shadow(0 2px 3px rgba(0,0,0,0.6)); }
.stat {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 8px;
  background: rgba(0,0,0,0.28);
  border: 1px solid rgba(168,137,90,0.4);
  border-radius: var(--r-xs);
  box-shadow: inset 0 1px 0 rgba(255,232,180,0.05);
}
.stat .icon { color: var(--gold-deep); }
.stat .val { font-size: var(--fs-lg); }
.stat .sub { font-size: 9.5px; letter-spacing: 0.06em; }
.stat.is-low { border-color: var(--blood); }
.stat.is-low .val { color: #f2b1a2; }
.flag {
  display: inline-flex; align-items: center; gap: var(--sp-xs);
  padding: 2px 9px;
  border-radius: var(--r-pill);
  background: var(--tone-blood-wash);
  border: 1px solid var(--blood);
  font-size: var(--fs-sm);
}
.date { font-family: ${type.families.display}; font-size: var(--fs-lg); letter-spacing: 0.04em; }
.date .d { font-size: var(--fs-xl); color: var(--gold-bright); }
.sbtn, .mbtn {
  flex: 1;
  padding: 4px 7px;
  border-radius: var(--r-xs);
  border: 1px solid rgba(168,137,90,0.45);
  background: rgba(0,0,0,0.25);
  font-family: ${type.families.label};
  font-size: var(--fs-xs);
  letter-spacing: 0.08em;
  color: var(--ink-dim);
}
.sbtn:hover, .mbtn:hover { color: var(--ink); border-color: var(--brass); }
.sbtn.active, .mbtn.active { background: linear-gradient(180deg, rgba(217,184,74,0.42), rgba(217,184,74,0.18)); border-color: var(--gold); color: #fff6d8; }
.sbtn.cur { border-color: var(--gold); }
.modal .tabs, .diplo-modal .tabs, .drawer .tabs { border-bottom: 1px solid rgba(168,137,90,0.3); }
.minimap-wrap { padding: 5px; }
.minimap { border-radius: var(--r-sm); box-shadow: inset 0 0 0 1px rgba(255,232,180,0.14), inset 0 0 22px rgba(0,0,0,0.45); }
.toast {
  border-left: 4px solid var(--gold);
  border-radius: var(--r-sm);
  color: #2c2418;
  font-size: var(--fs-sm);
  box-shadow: var(--sh-card);
}
.toast.bad { border-left-color: var(--blood); }
.toast.good { border-left-color: var(--moss); }
.toast.warn { border-left-color: var(--warn); }

/* ============================================================ lists */
.ledger-row, .courier-row, .log-row {
  border-radius: var(--r-xs);
  border-left: 2px solid transparent;
}
.ledger-row.sel, .realm-row.sel { border-color: var(--gold); background: rgba(217,184,74,0.1); }
.log-row.bad { border-left-color: var(--blood); }
.log-row.good { border-left-color: var(--moss); }
.log-row.warn { border-left-color: var(--warn); }
.ic { display: inline-grid; place-items: center; width: 24px; color: var(--gold-deep); }
.lr-name, .rr-name { font-family: ${type.families.body}; font-size: var(--fs-md); font-weight: 600; }
.lr-sub, .rr-sub { font-size: var(--fs-xs); color: var(--ink-dim); }

/* ============================================================ menus */
.menu-root { background: radial-gradient(ellipse at 50% 40%, rgba(11,24,34,0.15) 0%, rgba(6,10,14,0.86) 100%); }
.menu-card { padding: var(--sp-xxl) 34px; }
.menu-card.wide { width: min(1040px, 96vw); }
.logo { gap: var(--sp-xl); }
.logo-mark { display: grid; place-items: center; width: 64px; height: 64px; color: var(--gold); }
.logo h1 { font-size: clamp(26px, 3.4vw, 38px); letter-spacing: 0.08em; }
.tagline { letter-spacing: 0.22em; color: var(--gold-deep); }
.culture.card-act, .culture { border-radius: var(--r-sm); }
.culture-name { font-family: ${type.families.display}; font-size: var(--fs-md); color: var(--gold); }
.culture-desc { font-size: var(--fs-xs); }
.swatch { box-shadow: inset 0 0 0 1px rgba(0,0,0,0.5), 0 1px 3px rgba(0,0,0,0.5); }
.emblem { border-radius: var(--r-xs); }

/* ============================================================ overlays and motion */
.overlay { background: rgba(6,10,14,0.62); backdrop-filter: blur(2px); animation: veil var(--dur-base) var(--ease); }
.modal, .menu-card { animation: rise var(--dur-base) var(--ease); }
@keyframes veil { from { opacity: 0; } to { opacity: 1; } }
@keyframes rise { from { opacity: 0; transform: translateY(-8px) scale(0.995); } to { opacity: 1; transform: none; } }
.toast { animation: toastin var(--dur-base) var(--ease); }
.tier-badge {
  font-family: ${type.families.label};
  letter-spacing: 0.24em;
  color: var(--gold-deep);
  background: linear-gradient(180deg, rgba(0,0,0,0.62), rgba(0,0,0,0.4));
  border: 1px solid rgba(168,137,90,0.35);
  border-radius: var(--r-pill);
  padding: 2px 14px;
}

/* ============================================================ resilience */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; }
}
@media (prefers-contrast: more) {
  .panel, .modal, .menu-card, .surface-chrome, .surface-card, .surface-dialog {
    background: #14100b;
    border-color: var(--gold);
    box-shadow: 0 0 0 1px var(--gold);
  }
  .panel::before, .panel::after, .modal::before, .modal::after { opacity: 1; }
  body { color: #ffffff; }
  .ink-dim, .label, .lr-sub, .rr-sub, .field-label { color: #e6ddc6; }
}
@media (forced-colors: active) {
  .panel, .modal, .menu-card, .surface-card { border: 1px solid CanvasText; background: Canvas; }
  .icon, .btn { forced-color-adjust: auto; }
}
@media (max-width: 900px) {
  .hud-topleft { width: auto; max-width: calc(100vw - 20px); }
  .minimap { width: 168px; height: 168px; }
  .drawer { width: auto; left: 10px; }
  .menu-card.wide { width: 96vw; }
  .wizard-cols { grid-template-columns: 1fr; }
}

/* ============================================================ touch-first parchment chrome */
@media (max-width: 820px), (pointer: coarse) {
  .mobile-parchment {
    --ink: #302516;
    --ink-dim: #675438;
    --ink-faint: #806b4a;
    --gold: #765522;
    --gold-bright: #66491e;
    --gold-deep: #75572e;
    --gold-dim: #9b7a49;
    --brass: #98784c;
    --bg: #e9d9b9;
    --bg2: #dfcba5;
    color: var(--ink);
    border-color: var(--brass);
    background: ${parchBackground()};
    box-shadow: 0 5px 16px rgba(0,0,0,0.46), inset 0 1px 0 rgba(255,255,255,0.58), inset 0 0 0 1px rgba(111,79,39,0.16);
    backdrop-filter: none;
  }
  .mobile-parchment.panel::before {
    inset: 1px;
    background:
      radial-gradient(circle at 7px 7px, rgba(102,72,34,0.9) 0 1.3px, transparent 1.7px) left top / 16px 16px no-repeat,
      radial-gradient(circle at calc(100% - 7px) 7px, rgba(102,72,34,0.9) 0 1.3px, transparent 1.7px) right top / 16px 16px no-repeat,
      radial-gradient(circle at 7px calc(100% - 7px), rgba(102,72,34,0.9) 0 1.3px, transparent 1.7px) left bottom / 16px 16px no-repeat,
      radial-gradient(circle at calc(100% - 7px) calc(100% - 7px), rgba(102,72,34,0.9) 0 1.3px, transparent 1.7px) right bottom / 16px 16px no-repeat,
      radial-gradient(ellipse at 0 0, transparent 0 8px, rgba(102,72,34,0.52) 8.5px 9.5px, transparent 10px) left top / 25px 25px no-repeat,
      radial-gradient(ellipse at 100% 0, transparent 0 8px, rgba(102,72,34,0.52) 8.5px 9.5px, transparent 10px) right top / 25px 25px no-repeat,
      radial-gradient(ellipse at 0 100%, transparent 0 8px, rgba(102,72,34,0.52) 8.5px 9.5px, transparent 10px) left bottom / 25px 25px no-repeat,
      radial-gradient(ellipse at 100% 100%, transparent 0 8px, rgba(102,72,34,0.52) 8.5px 9.5px, transparent 10px) right bottom / 25px 25px no-repeat;
    opacity: 0.95;
  }
  .mobile-parchment.panel::after { inset: 4px; border-color: rgba(102,72,34,0.44); }
  .mobile-parchment h1, .mobile-parchment h2, .mobile-parchment h3, .mobile-parchment h4,
  .mobile-parchment .names .kname, .mobile-parchment .iname, .mobile-parchment .date .d {
    color: var(--gold-bright);
    text-shadow: none;
  }
  .mobile-parchment .names .rname, .mobile-parchment .date .sub, .mobile-parchment .il,
  .mobile-parchment .lr-sub, .mobile-parchment .rr-sub, .mobile-parchment .hint,
  .mobile-parchment .mobile-controls-hint { color: var(--ink-dim); }
  .mobile-parchment .stat {
    background: rgba(117,86,44,0.09);
    border-color: rgba(117,86,44,0.3);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.38);
  }
  .mobile-parchment .stat .val { color: var(--ink); }
  .mobile-parchment .stat .icon, .mobile-parchment .quick .qbtn { color: var(--gold-deep); }
  .mobile-parchment .flag {
    background: rgba(145,45,31,0.11);
    border-color: #9b4634;
    color: #713125;
  }
  .mobile-parchment .qbtn, .mobile-parchment .sbtn, .mobile-parchment .mbtn {
    color: var(--ink);
    border-color: rgba(117,86,44,0.45);
    background: linear-gradient(180deg, rgba(255,250,228,0.72), rgba(198,174,128,0.58));
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.62), 0 1px 2px rgba(74,52,26,0.2);
  }
  .mobile-parchment .qbtn:hover, .mobile-parchment .sbtn:hover, .mobile-parchment .mbtn:hover {
    color: #2b2114;
    border-color: var(--gold-deep);
  }
  .mobile-parchment .sbtn.active, .mobile-parchment .mbtn.active {
    color: #fff5d8;
    border-color: #795520;
    background: linear-gradient(180deg, #997333, #6b4b1e);
  }
  .mobile-parchment .btn {
    color: #302516;
    border-color: #98784c;
    background: linear-gradient(180deg, #f1e4c5, #d7c198);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.58), 0 1px 3px rgba(67,47,23,0.28);
  }
  .mobile-parchment .btn.primary { color: #fff4d6; background: linear-gradient(180deg, #a17a31, #73501d); border-color: #b69351; }
  .mobile-parchment .btn.danger { color: #fff0df; background: linear-gradient(180deg, #8c382c, #5c211b); border-color: #a34c3e; }
  .mobile-parchment .mobile-control {
    color: #302516;
    border-color: #98784c;
    background: linear-gradient(180deg, #f6ebd1, #d6c096);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.65), 0 1px 3px rgba(67,47,23,0.25);
  }
  .mobile-parchment .mobile-control.active { color: #fff5d8; border-color: #795520; background: linear-gradient(180deg, #997333, #6b4b1e); }
  .mobile-parchment .mobile-control:disabled { color: #675438; }
  .mobile-parchment .minimap { border: 1px solid rgba(102,72,34,0.42); box-shadow: inset 0 0 0 1px rgba(255,250,225,0.48), inset 0 0 16px rgba(75,52,25,0.24); }
  .mobile-parchment .ledger-row, .mobile-parchment .courier-row, .mobile-parchment .log-row,
  .mobile-parchment .multi-row, .mobile-parchment .diplo-panel {
    color: var(--ink);
    background: rgba(120,90,47,0.09);
    border-color: rgba(117,86,44,0.23);
  }
  .mobile-parchment input.text, .mobile-parchment select, .mobile-parchment input[type=number] {
    color: var(--ink);
    background: rgba(255,250,230,0.62);
    border-color: rgba(117,86,44,0.54);
    box-shadow: inset 0 1px 3px rgba(76,54,27,0.15);
  }
  .pins .pin {
    color: #302516;
    background: ${parchBackground()};
    border-color: #98784c;
    box-shadow: 0 3px 10px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.62);
  }
  .minimap-wrap .minimap { width: 100%; height: auto; aspect-ratio: 1; }
}

/* Keep portrait rail, date controls, and stat typography proportional to the target phone layout. */
@media (max-width: 820px) and (orientation: portrait), (pointer: coarse) and (orientation: portrait) {
  .hud .hud-cluster { padding: clamp(6px, 1.5vw, 12px) clamp(6px, 1.2vw, 10px); }
  .hud .hud-topleft .stat { background: transparent; border: 0; border-radius: 0; box-shadow: none; }
  .hud .hud-cluster .date { font-size: clamp(11px, 2.7vw, 22px); }
  .hud .hud-cluster .date .d { font-size: clamp(11px, 2.7vw, 22px); }
}

/* ============================================================ focus */
:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; border-radius: var(--r-xs); }
`;
}

/**
 * A small, exported colour map for the places that genuinely need a value in JS (canvas drawing,
 * inline SVG fills). Everything else must style itself through classes.
 */
export const cssColor = {
  gold: `var(--gold)`,
  blood: `var(--blood)`,
  navy: `var(--navy)`,
  moss: `var(--moss)`,
  ink: `var(--ink)`,
  inkDim: `var(--ink-dim)`,
  parch: `var(--parch)`,
  night: `var(--night)`,
} as const;

/** Raw hex for the plate rasteriser, which rasterises SVG and cannot resolve CSS variables. */
export const plateColor = palette;

/** Chrome rules that belong to the panel anatomy helpers (`chrome.ts`), kept beside the skin. */
export function chromeCss(): string {
  return `
.dialog-seal { display: grid; place-items: center; color: var(--gold); }
.dialog-titles { flex: 1; min-width: 0; }
.dialog-titles h2 { font-size: var(--fs-xl); }
.dialog-sub { font-family: var(--font-label); font-size: var(--fs-xs); letter-spacing: var(--track-label); text-transform: uppercase; color: var(--ink-dim); }
.dialog-body { min-height: 0; }
.dialog-root .modal.is-wide { width: min(1040px, 95vw); }
.dialog-root .modal.is-narrow { width: min(420px, 92vw); }
.psec { margin: var(--sp-lg) 0 0; }
.psec-head { display: flex; align-items: center; gap: var(--sp-sm); color: var(--gold-deep); margin-bottom: var(--sp-sm); }
.psec-title { font-family: var(--font-label); font-size: var(--fs-xs); letter-spacing: var(--track-label); text-transform: uppercase; white-space: nowrap; }
.psec-rule { flex: 1; height: 1px; background: linear-gradient(90deg, rgba(168,137,90,0.55), rgba(168,137,90,0)); }
.psec[data-tone=blood] .psec-head { color: var(--tone-blood); }
.psec[data-tone=navy] .psec-head { color: var(--tone-navy); }
.psec[data-tone=moss] .psec-head { color: var(--tone-moss); }
.psec[data-tone=warn] .psec-head { color: var(--tone-warn); }
.psec-body { display: flex; flex-direction: column; gap: var(--sp-xs); }
.trend { display: inline-grid; place-items: center; width: 12px; height: 12px; border-radius: 50%; }
.trend.up { color: var(--tone-moss); background: var(--tone-moss-wash); }
.trend.down { color: var(--tone-blood); background: var(--tone-blood-wash); }
.toolbar { display: flex; align-items: center; gap: var(--sp-sm); overflow-x: auto; overflow-y: hidden; padding-bottom: 2px; scrollbar-width: thin; }
.toolbar > * { flex: none; }
.empty-state { display: flex; flex-direction: column; align-items: center; gap: var(--sp-sm); padding: var(--sp-xl) var(--sp-md); color: var(--ink-faint); font-size: var(--fs-sm); text-align: center; }
.empty-state .icon { opacity: 0.5; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.icon { display: inline-block; vertical-align: -0.15em; }
.lbl { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
.lbl > .icon { color: var(--gold-deep); flex: none; }
.lbl-text { min-width: 0; }
`;
}
