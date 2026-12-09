/**
 * Panel anatomy, in one place.
 *
 * Before this, six modals each wrote their own `<h2>` + close button + footer row, and they had drifted:
 * two had no close button, three used different padding, one put the title under the tabs. The point of
 * this module is that a dialog is assembled from the same three parts everywhere, so the player learns
 * the frame once and then only reads content.
 *
 * Everything here is plain DOM (ADR-0001): no React, no virtual tree, and the node count stays flat so
 * `hudprobe`'s accounting does not move.
 */
import { button, clear, div, el, span } from '../dom';
import type { Child } from '../dom';
import { icon } from './icons';
import type { IconName } from './icons';

export type Tone = 'gold' | 'blood' | 'navy' | 'moss' | 'warn' | 'neutral';

export interface DialogParts {
  /** The modal element itself (already carrying `.modal.overlay` semantics). */
  readonly root: HTMLElement;
  /** Where the caller puts its body. Already padded and scrollable. */
  readonly body: HTMLElement;
  /** Optional footer row (buttons). Hidden until something is appended. */
  readonly foot: HTMLElement;
  /** Close handler, so a caller can reuse the frame without re-wiring. */
  readonly close: () => void;
}

/**
 * Build the standard dialog frame: title rail with a seal glyph and a close button, a body, and a
 * footer that only appears when it has children.
 */
export function dialogFrame(opts: {
  title: string;
  subtitle?: string;
  glyph?: IconName;
  onClose: () => void;
  /** `wide` gets the full 1040 px column, `narrow` stays at the reading width. */
  width?: 'narrow' | 'normal' | 'wide';
  className?: string;
}): DialogParts {
  const root = div(`overlay dialog-root`);
  const panel = div(`modal surface-dialog ${opts.width === 'wide' ? 'is-wide' : opts.width === 'narrow' ? 'is-narrow' : ''} ${opts.className ?? ''}`.trim());
  const head = div('dialog-head');
  if (opts.glyph) {
    const seal = span('dialog-seal');
    seal.append(icon(opts.glyph, { size: 20 }));
    head.append(seal);
  }
  const titles = div('dialog-titles', el('h2', '', opts.title));
  if (opts.subtitle) titles.append(div('dialog-sub', opts.subtitle));
  const close = button('', () => opts.onClose(), 'dialog-close', 'Close');
  close.append(icon('close', { size: 14 }));
  close.setAttribute('aria-label', 'Close');
  head.append(titles, close);
  const body = div('dialog-body');
  const foot = div('dialog-foot hidden');
  panel.append(head, body, foot);
  root.append(panel);
  // click-outside closes; a click on the panel must not bubble to the veil
  root.addEventListener('mousedown', (e) => {
    if (e.target === root) opts.onClose();
  });
  return { root, body, foot, close: opts.onClose };
}

/** Reveal the footer only when a caller actually puts buttons in it (no empty rule lines). */
export function setFooter(parts: DialogParts, ...children: Child[]): void {
  while (parts.foot.firstChild) parts.foot.firstChild.remove();
  for (const c of children) if (c !== null && c !== undefined && c !== false) parts.foot.append(typeof c === 'number' ? String(c) : c);
  parts.foot.classList.toggle('hidden', parts.foot.childElementCount === 0);
}

/**
 * A titled block inside a panel: a hairline rule with a label and an optional trailing control.
 *
 * The rule is what makes a long column of numbers scannable; without it the eye has nothing to land
 * on between "Treasury" and "Manpower" and the panel reads as one grey wall.
 */
export function section(title: string, opts: { trail?: HTMLElement; glyph?: IconName; tone?: Tone } = {}): { root: HTMLElement; body: HTMLElement } {
  const root = div('psec');
  if (opts.tone) root.dataset.tone = opts.tone;
  const head = div('psec-head');
  if (opts.glyph) head.append(icon(opts.glyph, { size: 13 }));
  head.append(span('psec-title', title));
  const rule = span('psec-rule');
  head.append(rule);
  if (opts.trail) head.append(opts.trail);
  const body = div('psec-body');
  root.append(head, body);
  return { root, body };
}

/**
 * A labelled value with an optional trend arrow.
 *
 * The arrow is not decoration: `▲`/`▼` is a second channel next to colour, so a player with
 * deuteranopia can still see that the treasury is falling. The threshold class (`is-low`) is driven by
 * the caller, never guessed here.
 */
export function statValue(opts: {
  label: string;
  value: string;
  sub?: string;
  trend?: number;
  low?: boolean;
  glyph?: IconName;
}): HTMLElement {
  const root = div(`stat${opts.low ? ' is-low' : ''}`);
  if (opts.glyph) root.append(icon(opts.glyph, { size: 14 }));
  root.append(span('val', opts.value));
  if (opts.sub) root.append(span('sub', opts.sub));
  if (opts.trend !== undefined && opts.trend !== 0) {
    const up = opts.trend > 0;
    const arrow = span(`trend ${up ? 'up' : 'down'}`);
    arrow.append(icon(up ? 'chevronUp' : 'chevronDown', { size: 8 }));
    arrow.title = up ? 'rising' : 'falling';
    arrow.setAttribute('aria-label', up ? 'rising' : 'falling');
    root.append(arrow);
  }
  root.title = opts.label;
  const name = span('sr-only');
  name.textContent = opts.label;
  root.append(name);
  return root;
}

/** A toolbar row that stays one line and scrolls horizontally instead of wrapping into the map. */
export function toolbar(...children: Child[]): HTMLElement {
  const row = div('toolbar');
  for (const c of children) if (c !== null && c !== undefined && c !== false) row.append(typeof c === 'number' ? String(c) : c);
  return row;
}

/** A "no rows yet" placeholder that reads as intentional, not as a bug. */
export function emptyState(text: string, glyph: IconName = 'seal'): HTMLElement {
  const box = div('empty-state');
  box.append(icon(glyph, { size: 26 }));
  box.append(span('', text));
  return box;
}

/**
 * A label with a leading glyph: the pattern that replaces `"💰 Collect tax"`-style emoji literals.
 *
 * Kept as a DOM node rather than a string on purpose. A string cannot carry an SVG, and a screen
 * reader would read `"💰"` as "money bag" *and* the word next to it. Here the glyph is decorative
 * (`aria-hidden`) and the text is the label, so the accessible name is just the words.
 */
export function labelled(glyphName: IconName, text: string, opts: { size?: number; className?: string } = {}): HTMLElement {
  const root = span(opts.className ?? 'lbl');
  root.append(icon(glyphName, { size: opts.size ?? 13 }));
  root.append(span('lbl-text', text));
  return root;
}

/**
 * `button()` that takes a glyph and a label instead of a pre-joined string.
 *
 * Same parameter order as `button()` — `(label, onClick, cls, title)` — so a migration is a
 * mechanical rewrite, and the tooltip that used to be the fourth argument keeps working.
 */
export function iconButton(
  glyphName: IconName,
  label: string,
  onClick: (e: MouseEvent) => void,
  cls = 'btn small',
  title?: string,
): HTMLButtonElement {
  const b = button('', onClick, cls, title);
  if (!title) b.setAttribute('aria-label', label);
  b.append(icon(glyphName, { size: 13 }), span('lbl-text', label));
  return b;
}

/** A bare glyph, sized for inline use. */
export function glyph(name: IconName, size = 13, className = ''): HTMLElement {
  const s = span(className || 'icon-slot');
  s.append(icon(name, { size }));
  return s;
}

/** A bare glyph inside a named span (the HUD portrait crown uses its own class). */
export function glyphNode(name: IconName, size: number, className: string): HTMLElement {
  return glyph(name, size, className);
}

/** The `✕` in every panel head, as a glyph. */
export function closeButton(onClick: (e: MouseEvent) => void, title = ''): HTMLButtonElement {
  const b = button('', onClick, 'qbtn', title || undefined);
  b.append(icon('close', { size: 13 }));
  b.setAttribute('aria-label', title || 'Close');
  return b;
}

/** A `qbtn` whose whole face is one glyph. The tooltip carries the meaning. */
export function glyphButton(name: IconName, title: string, onClick: (e: MouseEvent) => void, cls = 'qbtn'): HTMLButtonElement {
  const b = button('', onClick, cls, title);
  b.append(icon(name, { size: 13 }));
  b.setAttribute('aria-label', title);
  return b;
}

/** `<span class="chip">` with a leading glyph: the shape most stat rows want. */
export function chip(name: IconName, text: string, cls = 'chip'): HTMLElement {
  const s = span(cls);
  s.append(icon(name, { size: 11 }), span('', text));
  return s;
}

/** `<h4>` with a leading glyph, for section heads inside a dialog body. */
export function headed(name: IconName, text: string, tag: 'h3' | 'h4' = 'h4'): HTMLElement {
  const h = el(tag, '');
  h.append(icon(name, { size: 13 }), span('lbl-text', text));
  return h;
}

/** A `warn-line` with a glyph, replacing the `🏰 Under siege` pattern. */
export function warnLine(name: IconName, text: string, gold = false): HTMLElement {
  const d = div(`warn-line${gold ? ' gold' : ''}`);
  d.append(icon(name, { size: 13 }), span('lbl-text', text));
  return d;
}

/** Replace a `labelled()` node's glyph and text in place (a tribute stepper redraws every click). */
export function setLabelled(node: HTMLElement, name: IconName, text: string): void {
  clear(node);
  node.append(icon(name, { size: 13 }), span('lbl-text', text));
}

/** The role glyph in a court character row. */
export function charIcon(role: string): HTMLElement {
  const name: IconName = role === 'king' ? 'crown' : role === 'heir' ? 'prestige' : 'scroll';
  return glyph(name, 16, 'char-ic');
}
