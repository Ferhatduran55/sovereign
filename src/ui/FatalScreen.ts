/**
 * Last-resort screen for the case where the shell cannot boot at all.
 *
 * Motivation: the shipped build called `new THREE.WebGLRenderer()` unguarded; on a machine without
 * WebGL the constructor threw inside `new Game()`, React unmounted the empty tree and the player was
 * left staring at a flat background with no text, no spinner and no error. A failure the player
 * cannot read is indistinguishable from a freeze, so every boot failure now ends up here.
 *
 * This module is presentation-only: it must not import the engine, the renderer or `Game`.
 */
import { t } from '../shared/i18n';
import { button, div, span } from './dom';

export interface FatalInput {
  /** Which copy to show. `webgl` adds the hardware-acceleration hints. */
  kind: 'webgl' | 'generic';
  /** Raw error text, shown collapsed so support reports stay actionable. */
  detail?: string;
}

/** Heuristic: does this error look like "no WebGL context available"? */
export function isWebglFailure(e: unknown): boolean {
  const msg = `${(e as Error)?.name ?? ''} ${(e as Error)?.message ?? String(e)}`.toLowerCase();
  return msg.includes('webgl') || msg.includes('context') || msg.includes('gl_');
}

/**
 * Render the failure screen into `host`, replacing whatever was there. Never throws: if even the
 * DOM helpers fail, the plain `textContent` fallback still tells the player something.
 */
export function renderFatalScreen(host: HTMLElement, input: FatalInput): void {
  const kind = input.kind;
  const title = t(kind === 'webgl' ? 'fatal.webgl.title' : 'fatal.generic.title');
  const body = t(kind === 'webgl' ? 'fatal.webgl.body' : 'fatal.generic.body');

  try {
    host.textContent = '';
    const box = div('fatal-screen');
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-live', 'assertive');
    box.append(span('fatal-title', title), div('fatal-body', body));

    if (kind === 'webgl') {
      box.append(div('fatal-hint', t('fatal.webgl.hint')));
    }

    const retry = t(kind === 'webgl' ? 'fatal.webgl.retry' : 'fatal.generic.retry');
    const actions = div('fatal-actions', button(retry, () => window.location.reload(), 'btn btn-primary'));

    if (input.detail) {
      const details = document.createElement('details');
      details.className = 'fatal-details';
      details.append(
        document.createElement('summary'),
        (() => {
          const pre = document.createElement('pre');
          pre.textContent = input.detail;
          return pre;
        })(),
      );
      const summary = details.querySelector('summary');
      if (summary) summary.textContent = t('fatal.webgl.details');
      actions.append(details);
    }

    box.append(actions);
    host.append(box);
  } catch {
    host.textContent = `${title} — ${body}`;
  }
}
