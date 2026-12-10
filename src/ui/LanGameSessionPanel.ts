/** Out-of-band LAN offer/answer UI for the first live host/guest snapshot session. */
import { onLanguageChange, t } from '../shared/i18n';
import type { PlainKey } from '../shared/i18n';
import type {
  LanGameConnectionFactory,
  LanGameSessionLink,
  LanLinkErrorCode,
  LanLinkEvent,
  LanLinkState,
} from '../shared/types/multiplayer';
import { button, clear, div, el, span } from './dom';
import { LanHostInviteManager } from './LanHostInviteManager';

export type LanGameRole = 'host' | 'guest';
export type LanGameStatusKind = 'info' | 'good' | 'error';

export interface LanGameSessionHandlers {
  attach(role: LanGameRole, link: LanGameSessionLink, peerId: string | null): void;
  linkState(role: LanGameRole, link: LanGameSessionLink, state: LanLinkState): void;
  requestSave(): boolean;
  detach(): void;
}

const STATE_TEXT: Record<LanLinkState, PlainKey> = {
  negotiating: 'lanGame.status.negotiating',
  waiting: 'lanGame.status.waitingPeer',
  connected: 'lanGame.status.connected',
  failed: 'lanGame.status.failed',
  closed: 'lanGame.status.closed',
};

const ERROR_TEXT: Record<LanLinkErrorCode, PlainKey> = {
  'insecure-origin': 'lanTest.error.secureOrigin',
  'unsupported-browser': 'lanTest.error.unsupported',
  'invalid-offer': 'lanTest.error.invalidOffer',
  'invalid-answer': 'lanTest.error.invalidAnswer',
  'wrong-session': 'lanTest.error.wrongSession',
  'ice-timeout': 'lanTest.error.iceTimeout',
  'connection-failed': 'lanTest.error.connectionFailed',
  'protocol-error': 'lanTest.error.protocol',
  'not-connected': 'lanTest.error.notConnected',
};

/** The panel owns SDP setup; Game owns Worker/client adapters and calls detach when the link is reset. */
export class LanGameSessionPanel {
  readonly root: HTMLElement;
  private readonly body: HTMLElement;
  private readonly offLanguageChange: () => void;
  private readonly hostInvites: LanHostInviteManager;
  private role: LanGameRole | null = null;
  private link: LanGameSessionLink | null = null;
  private attached = false;
  private localSignal = '';
  private remoteOffer = '';
  private statusKey: PlainKey = 'lanGame.status.choose';
  private statusText: string | null = null;
  private statusKind: LanGameStatusKind = 'info';
  private busy = false;
  private operationId = 0;
  private linkEpoch = 0;

  constructor(
    parent: HTMLElement,
    private readonly factory: LanGameConnectionFactory,
    private readonly handlers: LanGameSessionHandlers,
  ) {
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
    this.hostInvites = new LanHostInviteManager(factory, {
      attach: (link) => {
        this.attached = true;
        handlers.attach('host', link, null);
      },
      linkEvent: (link, event) => this.handleLinkEvent('host', event, link),
      status: (key, kind) => this.setStatus(key, kind),
      changed: () => { if (!this.root.classList.contains('hidden')) this.render(); },
      failed: (error) => this.showFailure(error),
    });
  }

  /** Start a host's offer flow once its authoritative Worker world is ready. */
  openHost(): void {
    this.reset();
    this.role = 'host';
    this.root.classList.remove('hidden');
    this.hostInvites.open();
    this.render();
  }

  /** Open the guest offer form without starting a simulation Worker. */
  openGuest(): void {
    this.reset();
    this.role = 'guest';
    this.root.classList.remove('hidden');
    this.statusKey = 'lanGame.status.pasteOffer';
    this.statusKind = 'info';
    this.render();
  }

  openCurrent(): void {
    if (!this.link && !this.role) {
      this.openGuest();
      return;
    }
    this.root.classList.remove('hidden');
    this.render();
  }

  /** Hiding the panel leaves the active DataChannel alive; Disconnect is explicit. */
  close(): void {
    this.root.classList.add('hidden');
  }

  clearSession(): void {
    this.reset();
    this.render();
  }

  dispose(): void {
    this.reset();
    this.hostInvites.dispose();
    this.offLanguageChange();
    this.root.remove();
  }

  setStatus(key: PlainKey, kind: LanGameStatusKind = 'info'): void {
    this.statusKey = key;
    this.statusText = null;
    this.statusKind = kind;
    if (!this.root.classList.contains('hidden')) this.render();
  }

  setStatusText(text: string, kind: LanGameStatusKind = 'info'): void {
    this.statusText = text;
    this.statusKind = kind;
    if (!this.root.classList.contains('hidden')) this.render();
  }

  private reset(): void {
    const previousLink = this.link;
    const shouldDetach = this.attached;
    this.link = null;
    this.attached = false;
    this.operationId++;
    this.linkEpoch++;
    this.role = null;
    this.localSignal = '';
    this.remoteOffer = '';
    this.statusKey = 'lanGame.status.choose';
    this.statusText = null;
    this.statusKind = 'info';
    this.busy = false;
    if (shouldDetach) this.handlers.detach();
    this.hostInvites.reset();
    previousLink?.close();
  }

  private render(): void {
    clear(this.body);
    this.body.append(el('h2', '', t('lanGame.title')), div('hint', t('lanGame.intro')));
    const status = div(`lan-test-status ${this.statusKind}`, this.statusText ?? t(this.statusKey));
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    this.body.append(status);

    if (this.role === 'host') this.renderHost();
    else if (this.role === 'guest') this.renderGuest();

    if (this.role === 'guest' && this.link?.currentState === 'connected') {
      this.body.append(button(t('lanGame.requestSave'), () => {
        if (this.handlers.requestSave()) this.setStatus('lanGame.status.saveRequested');
        else this.setStatus('lanGame.status.saveUnavailable', 'error');
      }, 'btn'));
    }
    if (this.link || this.hostInvites.hasInvites) this.body.append(button(t('lanGame.disconnect'), () => this.disconnect(), 'btn danger'));
    this.body.append(div('row', button(t('common.close'), () => this.close(), 'btn primary')));
  }

  private renderHost(): void {
    this.body.append(div('hint', t('lanGame.hostInstruction')), this.hostInvites.render());
  }

  private renderGuest(): void {
    this.body.append(div('hint', t('lanGame.guestInstruction')));
    if (!this.localSignal) {
      const create = button(t('lanTest.createAnswer'), () => void this.createGuest(), 'btn primary');
      const offer = this.textarea(this.remoteOffer, false, 'lanTest.offer', (value) => {
        this.remoteOffer = value;
        create.disabled = this.busy || !this.remoteOffer.trim();
      });
      offer.disabled = this.busy;
      create.disabled = this.busy || !this.remoteOffer.trim();
      this.body.append(div('lan-test-field', span('field-label', t('lanTest.offer')), offer), create);
      return;
    }
    this.body.append(this.signalField('lanTest.localSignal', this.localSignal));
    const copy = button(t('lanTest.copySignal'), () => void this.copySignal(), 'btn');
    copy.disabled = this.busy;
    this.body.append(copy, div('hint', t('lanTest.copyFallback')));
  }

  private signalField(labelKey: PlainKey, value: string): HTMLElement {
    return div('lan-test-field', span('field-label', t(labelKey)), this.textarea(value, true, labelKey));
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

  private async createGuest(): Promise<void> {
    if (this.busy || this.role !== 'guest') return;
    const operation = ++this.operationId;
    const linkEpoch = this.linkEpoch;
    this.busy = true;
    this.statusKey = 'lanGame.status.generatingAnswer';
    this.statusText = null;
    this.statusKind = 'info';
    this.render();
    try {
      const result = await this.factory.createGuest(this.remoteOffer, (event) => {
        if (linkEpoch === this.linkEpoch) this.handleLinkEvent('guest', event);
      });
      if (operation !== this.operationId || linkEpoch !== this.linkEpoch || this.root.classList.contains('hidden')) {
        result.link.close();
        return;
      }
      this.link = result.link;
      this.localSignal = result.signal;
      const peerId = crypto.randomUUID();
      this.attached = true;
      this.handlers.attach('guest', result.link, peerId);
      this.statusKey = 'lanGame.status.waitingPeer';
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

  private async copySignal(): Promise<void> {
    const linkEpoch = this.linkEpoch;
    const signal = this.localSignal;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard-unavailable');
      await navigator.clipboard.writeText(signal);
      if (linkEpoch === this.linkEpoch) this.setStatus('lanGame.status.signalCopied', 'good');
    } catch {
      if (linkEpoch === this.linkEpoch) this.setStatus('lanGame.status.copyFailed', 'error');
    }
  }

  private handleLinkEvent(role: LanGameRole, event: LanLinkEvent, link: LanGameSessionLink | null = this.link): void {
    if (event.type === 'state') {
      if (link) this.handlers.linkState(role, link, event.state);
      this.statusKey = STATE_TEXT[event.state];
      this.statusText = null;
      this.statusKind = event.state === 'connected' ? 'good' : event.state === 'failed' ? 'error' : 'info';
    } else if (event.type === 'error') {
      this.statusKey = ERROR_TEXT[event.code];
      this.statusText = null;
      this.statusKind = 'error';
    }
    if (!this.root.classList.contains('hidden')) this.render();
  }

  private showFailure(error: unknown): void {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
    const key = typeof code === 'string' && code in ERROR_TEXT ? ERROR_TEXT[code as LanLinkErrorCode] : 'lanTest.error.connectionFailed';
    this.setStatus(key, 'error');
  }

  private disconnect(): void {
    const previousRole = this.role ?? 'guest';
    this.reset();
    this.role = previousRole;
    this.statusKey = 'lanGame.status.disconnected';
    this.statusKind = 'info';
    this.root.classList.remove('hidden');
    this.render();
  }
}
