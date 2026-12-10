/** Manages parallel host offer/answer links for the guests in one LAN session. */
import { t } from '../shared/i18n';
import type { PlainKey } from '../shared/i18n';
import type { LanGameConnectionFactory, LanGameSessionLink, LanLinkEvent, LanLinkState } from '../shared/types/multiplayer';
import { button, div, el, span } from './dom';

export const MAX_HOST_GUEST_INVITES = 5;

interface HostInvite {
  link: LanGameSessionLink;
  signal: string;
  answer: string;
}

export interface LanHostInviteHandlers {
  attach(link: LanGameSessionLink): void;
  linkEvent(link: LanGameSessionLink, event: LanLinkEvent): void;
  status(key: PlainKey, kind?: 'info' | 'good' | 'error'): void;
  changed(): void;
  failed(error: unknown): void;
}

const LINK_STATE_TEXT: Record<LanLinkState, PlainKey> = {
  negotiating: 'lanGame.status.negotiating',
  waiting: 'lanGame.status.waitingPeer',
  connected: 'lanGame.status.connected',
  failed: 'lanGame.status.failed',
  closed: 'lanGame.status.closed',
};

export class LanHostInviteManager {
  private readonly invites: HostInvite[] = [];
  private busy = false;
  private operationId = 0;
  private epoch = 0;
  private disposed = false;
  private resumeSessionId: string | undefined;

  constructor(private readonly factory: LanGameConnectionFactory, private readonly handlers: LanHostInviteHandlers) {}

  get hasInvites(): boolean {
    return this.invites.length > 0;
  }

  removeLink(link: LanGameSessionLink): boolean {
    const index = this.invites.findIndex((invite) => invite.link === link);
    if (index < 0) return false;
    this.invites.splice(index, 1);
    this.handlers.changed();
    return true;
  }

  open(resumeSessionId?: string): void {
    this.reset();
    this.resumeSessionId = resumeSessionId;
    this.disposed = false;
    void this.createInvite();
  }

  reset(): void {
    this.operationId++;
    this.epoch++;
    const links = this.invites.splice(0).map((invite) => invite.link);
    this.busy = false;
    this.resumeSessionId = undefined;
    for (const link of links) link.close();
  }

  dispose(): void {
    this.disposed = true;
    this.reset();
  }

  render(): HTMLElement {
    const root = div('lan-host-invites');
    this.invites.forEach((invite, index) => root.append(this.renderInvite(invite, index)));
    if (this.invites.length < MAX_HOST_GUEST_INVITES) {
      const add = button(t(this.invites.length ? 'lanGame.addInvite' : 'lanTest.createOffer'), () => void this.createInvite(), 'btn primary');
      add.disabled = this.busy;
      root.append(add);
    } else {
      root.append(div('hint', t('lanGame.inviteLimit')));
    }
    return root;
  }

  private renderInvite(invite: HostInvite, index: number): HTMLElement {
    const panel = div('lan-host-invite');
    panel.append(el('h3', 'field-label', t('lanGame.inviteTitle', { number: index + 1 })));
    panel.append(this.signalField(invite.signal));
    const copy = button(t('lanTest.copySignal'), () => void this.copySignal(invite.signal), 'btn');
    copy.disabled = this.busy;
    panel.append(copy, div('hint', t('lanTest.copyFallback')));
    const answer = this.textarea(invite.answer, false, 'lanTest.answer');
    const accept = button(t('lanTest.acceptAnswer'), () => void this.acceptAnswer(invite), 'btn primary');
    answer.addEventListener('input', () => {
      invite.answer = answer.value;
      accept.disabled = this.busy || !invite.answer.trim();
    });
    accept.disabled = this.busy || !invite.answer.trim();
    panel.append(div('lan-test-field', span('field-label', t('lanTest.answer')), answer), accept);
    panel.append(div('lan-test-status', t(LINK_STATE_TEXT[invite.link.currentState])));
    return panel;
  }

  private signalField(value: string): HTMLElement {
    return div('lan-test-field', span('field-label', t('lanTest.localSignal')), this.textarea(value, true, 'lanTest.localSignal'));
  }

  private textarea(value: string, readOnly: boolean, labelKey: PlainKey): HTMLTextAreaElement {
    const area = el('textarea', 'lan-test-textarea');
    area.value = value;
    area.readOnly = readOnly;
    area.spellcheck = false;
    area.autocomplete = 'off';
    area.setAttribute('aria-label', t(labelKey));
    return area;
  }

  private async createInvite(): Promise<void> {
    if (this.disposed || this.busy || this.invites.length >= MAX_HOST_GUEST_INVITES) return;
    const operation = ++this.operationId;
    const epoch = this.epoch;
    const sessionId = this.invites[0]?.link.currentSessionId ?? this.resumeSessionId;
    this.busy = true;
    this.handlers.status('lanGame.status.generatingOffer');
    this.handlers.changed();
    let link: LanGameSessionLink | null = null;
    try {
      const result = await this.factory.createHost((event) => {
        if (epoch === this.epoch && link) this.handlers.linkEvent(link, event);
      }, sessionId);
      link = result.link;
      if (this.disposed || operation !== this.operationId || epoch !== this.epoch) {
        link.close();
        return;
      }
      this.invites.push({ link, signal: result.signal, answer: '' });
      this.resumeSessionId = link.currentSessionId;
      this.handlers.attach(link);
      this.handlers.status('lanGame.status.waitingAnswer');
    } catch (error) {
      if (operation === this.operationId) this.handlers.failed(error);
    } finally {
      if (operation === this.operationId) {
        this.busy = false;
        this.handlers.changed();
      }
    }
  }

  private async acceptAnswer(invite: HostInvite): Promise<void> {
    if (this.disposed || this.busy || !invite.answer.trim()) return;
    const operation = ++this.operationId;
    this.busy = true;
    this.handlers.status('lanGame.status.negotiating');
    this.handlers.changed();
    try {
      await invite.link.acceptAnswer(invite.answer);
      if (operation === this.operationId) this.handlers.status('lanGame.status.waitingPeer');
    } catch (error) {
      if (operation === this.operationId) this.handlers.failed(error);
    } finally {
      if (operation === this.operationId) {
        this.busy = false;
        this.handlers.changed();
      }
    }
  }

  private async copySignal(signal: string): Promise<void> {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard-unavailable');
      await navigator.clipboard.writeText(signal);
      this.handlers.status('lanGame.status.signalCopied', 'good');
    } catch {
      this.handlers.status('lanGame.status.copyFailed', 'error');
    }
  }
}
