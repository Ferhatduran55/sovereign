/** Out-of-band offer/answer UI for the first browser-to-browser multiplayer feasibility slice. */
import { onLanguageChange, t } from '../shared/i18n';
import type { PlainKey } from '../shared/i18n';
import type { LanConnectionFactory, LanLinkErrorCode, LanLinkEvent, LanLinkState, LanRole, LanTestLink } from '../shared/types/multiplayer';
import { button, clear, div, el, span } from './dom';

type StatusKind = 'info' | 'good' | 'error';

const STATE_TEXT: Record<LanLinkState, PlainKey> = {
  negotiating: 'lanTest.status.negotiating',
  waiting: 'lanTest.status.waitingPeer',
  connected: 'lanTest.status.connected',
  failed: 'lanTest.status.failed',
  closed: 'lanTest.status.closed',
};

const ERROR_TEXT: Record<LanLinkErrorCode, PlainKey> = {
  'insecure-origin': 'lanTest.error.secureOrigin',
  'unsupported-browser': 'lanTest.error.unsupported',
  'invalid-ice-config': 'lanTest.error.invalidIceConfig',
  'invalid-offer': 'lanTest.error.invalidOffer',
  'invalid-answer': 'lanTest.error.invalidAnswer',
  'wrong-session': 'lanTest.error.wrongSession',
  'ice-timeout': 'lanTest.error.iceTimeout',
  'connection-failed': 'lanTest.error.connectionFailed',
  'protocol-error': 'lanTest.error.protocol',
  'not-connected': 'lanTest.error.notConnected',
};

/** A visible test harness, not a game lobby: no simulation state crosses this channel yet. */
export class LanConnectionTestPanel {
  readonly root: HTMLElement;
  private readonly body: HTMLElement;
  private readonly offLanguageChange: () => void;
  private role: LanRole | null = null;
  private link: LanTestLink | null = null;
  private localSignal = '';
  private remoteOffer = '';
  private remoteAnswer = '';
  private statusKey: PlainKey = 'lanTest.status.choose';
  private statusKind: StatusKind = 'info';
  private roundTripMs: number | null = null;
  private busy = false;
  private operationId = 0;
  private linkEpoch = 0;

  constructor(parent: HTMLElement, private readonly factory: LanConnectionFactory) {
    this.root = div('overlay hidden');
    this.body = div('modal lan-test-modal');
    this.root.append(this.body);
    this.root.addEventListener('mousedown', (event) => {
      if (event.target === this.root) this.close();
    });
    parent.append(this.root);
    this.offLanguageChange = onLanguageChange(() => {
      if (!this.root.classList.contains('hidden')) this.render();
    });
  }

  open(): void {
    this.reset();
    this.root.classList.remove('hidden');
    this.render();
  }

  close(): void {
    this.root.classList.add('hidden');
    this.reset();
  }

  dispose(): void {
    this.close();
    this.offLanguageChange();
    this.root.remove();
  }

  private reset(): void {
    const previousLink = this.link;
    this.link = null;
    this.resetState();
    previousLink?.close();
  }

  private resetState(): void {
    this.operationId++;
    this.linkEpoch++;
    this.role = null;
    this.localSignal = '';
    this.remoteOffer = '';
    this.remoteAnswer = '';
    this.statusKey = 'lanTest.status.choose';
    this.statusKind = 'info';
    this.roundTripMs = null;
    this.busy = false;
  }

  private render(): void {
    clear(this.body);
    this.body.append(el('h2', '', t('lanTest.title')), div('hint', t('lanTest.intro')), div('hint lan-test-scope', t('lanTest.scope')));
    if (!this.role) {
      const unavailable = this.browserError();
      if (unavailable) {
        this.statusKey = ERROR_TEXT[unavailable];
        this.statusKind = 'error';
      }
    }
    const status = div(`lan-test-status ${this.statusKind}`, t(this.statusKey));
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    if (this.roundTripMs !== null) status.append(span('lan-test-rtt', ` ${this.roundTripMs} ms`));
    this.body.append(status);
    if (!this.role) this.renderRoleChoice();
    else if (this.role === 'host') this.renderHost();
    else this.renderGuest();
    if (this.role) this.body.append(button(t('lanTest.backToRoles'), () => {
      this.reset();
      this.render();
    }, 'btn'));
    this.body.append(div('row', button(t('common.close'), () => this.close(), 'btn primary')));
  }

  private renderRoleChoice(): void {
    const unavailable = this.browserError();
    const host = button(t('lanTest.host'), () => void this.createHost(), 'btn primary', unavailable ? t(ERROR_TEXT[unavailable]) : undefined);
    const join = button(t('lanTest.join'), () => {
      this.role = 'guest';
      this.statusKey = 'lanTest.status.choose';
      this.statusKind = 'info';
      this.render();
    }, 'btn', unavailable ? t(ERROR_TEXT[unavailable]) : undefined);
    host.disabled = this.busy || unavailable !== null;
    join.disabled = this.busy || unavailable !== null;
    this.body.append(div('lan-test-actions', host, join));
  }

  private renderHost(): void {
    this.body.append(div('hint', t('lanTest.hostInstruction')));
    if (!this.localSignal) {
      const create = button(t('lanTest.createOffer'), () => void this.createHost(), 'btn primary');
      create.disabled = this.busy;
      this.body.append(create);
    } else {
      this.body.append(this.signalField('lanTest.localSignal', this.localSignal, true));
      const copy = button(t('lanTest.copySignal'), () => void this.copySignal(), 'btn');
      copy.disabled = this.busy;
      this.body.append(copy, div('hint', t('lanTest.copyFallback')));
      const answer = this.textarea(this.remoteAnswer, false, 'lanTest.answer', (value) => { this.remoteAnswer = value; });
      answer.disabled = this.busy;
      this.body.append(div('lan-test-field', span('field-label', t('lanTest.answer')), answer));
      const accept = button(t('lanTest.acceptAnswer'), () => void this.acceptAnswer(), 'btn primary');
      accept.disabled = this.busy;
      this.body.append(accept);
    }
    this.renderConnectedControls();
  }

  private renderGuest(): void {
    this.body.append(div('hint', t('lanTest.guestInstruction')));
    if (!this.localSignal) {
      const offer = this.textarea(this.remoteOffer, false, 'lanTest.offer', (value) => { this.remoteOffer = value; });
      offer.disabled = this.busy;
      this.body.append(div('lan-test-field', span('field-label', t('lanTest.offer')), offer));
      const create = button(t('lanTest.createAnswer'), () => void this.createGuest(), 'btn primary');
      create.disabled = this.busy;
      this.body.append(create);
    } else {
      this.body.append(this.signalField('lanTest.localSignal', this.localSignal, true));
      const copy = button(t('lanTest.copySignal'), () => void this.copySignal(), 'btn');
      copy.disabled = this.busy;
      this.body.append(copy, div('hint', t('lanTest.copyFallback')));
    }
    this.renderConnectedControls();
  }

  private renderConnectedControls(): void {
    if (this.link?.currentState !== 'connected') return;
    this.body.append(button(t('lanTest.sendPing'), () => this.sendProbe(), 'btn primary'));
  }

  private signalField(labelKey: PlainKey, value: string, readOnly: boolean): HTMLElement {
    return div('lan-test-field', span('field-label', t(labelKey)), this.textarea(value, readOnly, labelKey));
  }

  private textarea(value: string, readOnly: boolean, labelKey: PlainKey, onInput?: (value: string) => void): HTMLTextAreaElement {
    const area = el('textarea', 'lan-test-textarea');
    area.value = value;
    area.readOnly = readOnly;
    area.spellcheck = false;
    area.autocomplete = 'off';
    area.setAttribute('aria-label', t(labelKey));
    if (onInput) area.addEventListener('input', () => onInput(area.value));
    return area;
  }

  private browserError(): LanLinkErrorCode | null {
    if (!globalThis.isSecureContext) return 'insecure-origin';
    if (typeof RTCPeerConnection === 'undefined' || typeof crypto?.randomUUID !== 'function') return 'unsupported-browser';
    return null;
  }

  private async createHost(): Promise<void> {
    const operation = ++this.operationId;
    const linkEpoch = this.linkEpoch;
    this.busy = true;
    this.statusKey = 'lanTest.status.generating';
    this.statusKind = 'info';
    this.render();
    try {
      const result = await this.factory.createHost((event) => {
        if (linkEpoch === this.linkEpoch) this.handleLinkEvent(event);
      });
      if (operation !== this.operationId || linkEpoch !== this.linkEpoch || this.root.classList.contains('hidden')) {
        result.link.close();
        return;
      }
      this.link = result.link;
      this.localSignal = result.signal;
      this.role = 'host';
      this.statusKey = 'lanTest.status.waitingAnswer';
      this.statusKind = 'info';
    } catch (error) {
      if (operation === this.operationId) this.showFailure(error);
    } finally {
      if (operation === this.operationId) {
        this.busy = false;
        this.render();
      }
    }
  }

  private async createGuest(): Promise<void> {
    const operation = ++this.operationId;
    const linkEpoch = this.linkEpoch;
    this.busy = true;
    this.statusKey = 'lanTest.status.creatingAnswer';
    this.statusKind = 'info';
    this.render();
    try {
      const result = await this.factory.createGuest(this.remoteOffer, (event) => {
        if (linkEpoch === this.linkEpoch) this.handleLinkEvent(event);
      });
      if (operation !== this.operationId || linkEpoch !== this.linkEpoch || this.root.classList.contains('hidden')) {
        result.link.close();
        return;
      }
      this.link = result.link;
      this.localSignal = result.signal;
      this.statusKey = 'lanTest.status.waitingPeer';
      this.statusKind = 'info';
    } catch (error) {
      if (operation === this.operationId) this.showFailure(error);
    } finally {
      if (operation === this.operationId) {
        this.busy = false;
        this.render();
      }
    }
  }

  private async acceptAnswer(): Promise<void> {
    const link = this.link;
    if (!link) return;
    const operation = ++this.operationId;
    this.busy = true;
    this.statusKey = 'lanTest.status.negotiating';
    this.statusKind = 'info';
    this.render();
    try {
      await link.acceptAnswer(this.remoteAnswer);
      if (operation === this.operationId) {
        this.statusKey = 'lanTest.status.waitingPeer';
        this.statusKind = 'info';
      }
    } catch (error) {
      if (operation === this.operationId) this.showFailure(error);
    } finally {
      if (operation === this.operationId) {
        this.busy = false;
        this.render();
      }
    }
  }

  private async copySignal(): Promise<void> {
    const linkEpoch = this.linkEpoch;
    const signal = this.localSignal;
    let copied = false;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard-unavailable');
      await navigator.clipboard.writeText(signal);
      copied = true;
    } catch {
      copied = false;
    }
    if (linkEpoch !== this.linkEpoch) return;
    this.statusKey = copied ? 'lanTest.copySuccess' : 'lanTest.copyFailed';
    this.statusKind = copied ? 'good' : 'error';
    if (!this.root.classList.contains('hidden')) this.render();
  }

  private sendProbe(): void {
    try {
      this.link?.sendProbe();
    } catch (error) {
      this.showFailure(error);
      this.render();
    }
  }

  private readonly handleLinkEvent = (event: LanLinkEvent): void => {
    if (event.type === 'state') {
      this.statusKey = STATE_TEXT[event.state];
      this.statusKind = event.state === 'connected' ? 'good' : event.state === 'failed' ? 'error' : 'info';
    } else if (event.type === 'probe-sent') {
      this.statusKey = 'lanTest.status.probeSent';
      this.statusKind = 'info';
    } else if (event.type === 'probe-received') {
      this.statusKey = 'lanTest.status.probeReceived';
      this.statusKind = 'good';
    } else if (event.type === 'probe-returned') {
      this.statusKey = 'lanTest.status.probeReturned';
      this.statusKind = 'good';
      this.roundTripMs = event.roundTripMs;
    } else {
      this.statusKey = ERROR_TEXT[event.code];
      this.statusKind = 'error';
    }
    if (!this.root.classList.contains('hidden')) this.render();
  };

  private showFailure(error: unknown): void {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
    this.showError(typeof code === 'string' && code in ERROR_TEXT ? code as LanLinkErrorCode : 'connection-failed', true);
  }

  private showError(code: LanLinkErrorCode, render: boolean): void {
    this.statusKey = ERROR_TEXT[code];
    this.statusKind = 'error';
    if (render && !this.root.classList.contains('hidden')) this.render();
  }
}
