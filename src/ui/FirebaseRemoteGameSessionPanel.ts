/** Remote invite UI; the panel never carries gameplay frames or authoritative simulation state. */
import qrcode from 'qrcode-generator';
import { onLanguageChange, t } from '../shared/i18n';
import type { PlainKey } from '../shared/i18n';
import type { GuestResumeCredential } from '../shared/types/session';
import type { SessionLobbyState } from '../shared/types/worldState';
import {
  SESSION_QUALITY_LABEL_KEYS,
  type PeerQualityView,
} from '../shared/types/sessionControl';
import type {
  FirebaseRemoteErrorCode,
  FirebaseRemoteGameHandlers,
  FirebaseRemoteGameSessionPort,
  FirebaseRemoteGameSnapshot,
  FirebaseRemotePhase,
  FirebaseRemoteRole,
} from '../shared/types/remoteMultiplayer';
import { button, clear, div, el, span } from './dom';

export interface FirebaseRemoteGamePanelHandlers extends FirebaseRemoteGameHandlers {
  requestSave(): boolean;
  startMatch(): boolean;
  assignRealm(peerId: string, realmId: number): boolean;
  approveReclaim(peerId: string, approve: boolean): boolean;
  selectRealm(realmId: number): boolean;
  setReady(ready: boolean): boolean;
}

const PHASE_TEXT: Record<FirebaseRemotePhase, PlainKey> = {
  idle: 'remote.status.idle',
  connecting: 'remote.status.connecting',
  'creating-room': 'remote.status.creatingRoom',
  'joining-room': 'remote.status.joiningRoom',
  waiting: 'remote.status.waiting',
  negotiating: 'remote.status.negotiating',
  connected: 'remote.status.connected',
  failed: 'remote.status.failed',
  closed: 'remote.status.closed',
};

const ERROR_TEXT: Record<FirebaseRemoteErrorCode, PlainKey> = {
  'not-configured': 'remote.error.notConfigured',
  'invalid-invite': 'remote.error.invalidInvite',
  'invite-unavailable': 'remote.error.inviteUnavailable',
  'room-full': 'remote.error.roomFull',
  'permission-denied': 'remote.error.permissionDenied',
  'signaling-failed': 'remote.error.signalingFailed',
  'connection-failed': 'remote.error.connectionFailed',
  'invalid-response': 'remote.error.invalidResponse',
  unknown: 'remote.error.unknown',
};

const GUEST_PHASE_TEXT = {
  waiting: 'remote.guest.waiting',
  negotiating: 'remote.guest.negotiating',
  connected: 'remote.guest.connected',
  failed: 'remote.guest.failed',
  closed: 'remote.guest.closed',
} as const satisfies Record<string, PlainKey>;

/** UI for either end of one remote room. Closing the overlay is non-destructive; leave is explicit. */
export class FirebaseRemoteGameSessionPanel {
  readonly root: HTMLElement;
  private readonly body: HTMLElement;
  private readonly session: FirebaseRemoteGameSessionPort;
  private readonly offLanguageChange: () => void;
  private readonly offSession: () => void;
  private snapshot: FirebaseRemoteGameSnapshot;
  private role: FirebaseRemoteRole | null = null;
  private inviteInput = '';
  private hostSessionId: string | undefined;
  private lobbyState: SessionLobbyState | null = null;
  private quality: Readonly<Record<string, PeerQualityView>> = {};
  private hostNoticeShown = false;
  private gameStatusKey: PlainKey | null = null;
  private gameStatusText: string | null = null;
  private gameStatusKind: 'info' | 'good' | 'error' = 'info';
  private copyStatus: PlainKey | null = null;
  private guestResumeCredential: GuestResumeCredential | null = null;

  constructor(
    parent: HTMLElement,
    createSession: (handlers: FirebaseRemoteGameHandlers) => FirebaseRemoteGameSessionPort,
    private readonly handlers: FirebaseRemoteGamePanelHandlers,
  ) {
    this.root = div('overlay hidden');
    this.body = div('modal lan-test-modal remote-game-modal');
    this.root.append(this.body);
    this.root.addEventListener('mousedown', (event) => {
      if (event.target === this.root) this.close();
    });
    parent.append(this.root);
    this.session = createSession(handlers);
    this.snapshot = this.session.current;
    this.offSession = this.session.subscribe((snapshot) => {
      this.snapshot = snapshot;
      if (!this.root.classList.contains('hidden')) this.render();
    });
    this.offLanguageChange = onLanguageChange(() => {
      if (!this.root.classList.contains('hidden')) this.render();
    });
  }

  get isActive(): boolean {
    return this.session.isActive;
  }

  openHost(sessionId?: string): void {
    if (this.session.isActive) {
      this.openCurrent();
      return;
    }
    this.role = 'host';
    this.hostSessionId = sessionId;
    this.lobbyState = null;
    this.hostNoticeShown = false;
    this.root.classList.remove('hidden');
    this.render();
    void this.session.startHost(sessionId);
  }

  openGuest(inviteCode?: string): void {
    if (this.session.isActive) {
      this.openCurrent();
      return;
    }
    this.role = 'guest';
    this.inviteInput = inviteCode ?? '';
    this.lobbyState = null;
    this.root.classList.remove('hidden');
    this.render();
    if (inviteCode) void this.session.joinByInvite(inviteCode);
  }

  openCurrent(): void {
    this.role = this.snapshot.role ?? this.role;
    if (!this.role) this.role = 'guest';
    this.root.classList.remove('hidden');
    this.render();
  }

  close(): void {
    this.root.classList.add('hidden');
  }

  setLobbyState(state: SessionLobbyState, quality?: Readonly<Record<string, PeerQualityView>>): void {
    this.lobbyState = structuredClone(state);
    this.quality = quality ? { ...quality } : {};
    if (!this.root.classList.contains('hidden')) this.render();
  }

  setStatus(key: PlainKey, kind: 'info' | 'good' | 'error' = 'info'): void {
    this.gameStatusKey = key;
    this.gameStatusText = null;
    this.gameStatusKind = kind;
    if (!this.root.classList.contains('hidden')) this.render();
  }

  setStatusText(text: string, kind: 'info' | 'good' | 'error' = 'info'): void {
    this.gameStatusText = text;
    this.gameStatusKey = null;
    this.gameStatusKind = kind;
    if (!this.root.classList.contains('hidden')) this.render();
  }

  clearSession(): void {
    this.root.classList.add('hidden');
    this.role = null;
    this.hostSessionId = undefined;
    this.lobbyState = null;
    this.gameStatusKey = null;
    this.gameStatusText = null;
    void this.session.leave();
  }

  dispose(): void {
    this.offSession();
    this.offLanguageChange();
    void this.session.leave();
    this.root.remove();
  }

  private render(): void {
    clear(this.body);
    const role = this.snapshot.role ?? this.role;
    this.body.append(el('h2', '', t('remote.title')), div('hint', t('remote.intro')));
    const status = div(`lan-test-status ${this.snapshot.error ? 'error' : this.snapshot.phase === 'connected' ? 'good' : 'info'}`,
      t(this.snapshot.error ? ERROR_TEXT[this.snapshot.error] : PHASE_TEXT[this.snapshot.phase]));
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    this.body.append(status);
    if (this.snapshot.error && this.snapshot.phase !== 'failed') {
      this.body.append(div('lan-test-status error', t(ERROR_TEXT[this.snapshot.error])));
    }
    if (this.gameStatusKey || this.gameStatusText) {
      const gameStatus = div(`lan-test-status ${this.gameStatusKind}`, this.gameStatusText ?? t(this.gameStatusKey!));
      gameStatus.setAttribute('role', 'status');
      this.body.append(gameStatus);
    }

    if (role === 'host') this.renderHost();
    else this.renderGuest();

    if (this.snapshot.phase === 'connected' && role === 'guest') {
      this.body.append(button(t('lanGame.requestSave'), () => {
        if (this.handlers.requestSave()) this.setStatus('lanGame.status.saveRequested');
        else this.setStatus('lanGame.status.saveUnavailable', 'error');
      }, 'btn'));
    }

    const actions = div('row');
    // A failed invite can set phase=failed before any membership exists. Show "leave" only for
    // an established room, while preserving it as an explicit cancel during room setup.
    const setupInProgress = this.snapshot.phase === 'connecting' || this.snapshot.phase === 'creating-room' ||
      this.snapshot.phase === 'joining-room';
    if (role && (this.snapshot.roomId || setupInProgress)) {
      actions.append(button(t('remote.leave'), () => {
        this.gameStatusKey = null;
        this.gameStatusText = null;
        void this.session.leave();
      }, 'btn danger'));
    }
    actions.append(button(t('common.close'), () => this.close(), 'btn primary'));
    this.body.append(actions);
  }

  private renderHost(): void {
    if (!this.snapshot.roomId) {
      if (this.snapshot.phase === 'idle' || this.snapshot.phase === 'failed') {
        const create = button(t(this.snapshot.phase === 'failed' ? 'remote.retryHost' : 'remote.createRoom'), () => {
          void this.session.startHost(this.hostSessionId);
        }, 'btn primary');
        this.body.append(create);
      }
      return;
    }
    if (!this.hostNoticeShown) {
      this.hostNoticeShown = true;
      this.body.append(div('hint', t('lanGame.hostNotice')));
    }
    this.body.append(div('hint', t('remote.hostInstruction')));
    const invites = div('remote-invites');
    this.snapshot.invites.forEach((invite, index) => {
      const card = div('remote-invite');
      card.append(el('h3', 'field-label', t('remote.inviteNumber', { number: index + 1 })));
      const code = el('input', 'text remote-invite-code');
      code.readOnly = true;
      code.value = invite.inviteCode;
      code.setAttribute('aria-label', t('remote.inviteCode'));
      card.append(div('lan-test-field', span('field-label', t('remote.inviteCode')), code));
      if (invite.url) {
        const link = el('textarea', 'lan-test-textarea remote-invite-link');
        link.value = invite.url;
        link.readOnly = true;
        link.spellcheck = false;
        link.setAttribute('aria-label', t('remote.inviteLink'));
        card.append(div('lan-test-field', span('field-label', t('remote.inviteLink')), link));
        const qr = qrcode(0, 'M');
        qr.addData(invite.url, 'Byte');
        qr.make();
        const image = el('img', 'remote-invite-qr');
        image.alt = t('remote.qrAlt');
        image.width = 156;
        image.height = 156;
        image.src = `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true }))}`;
        card.append(image);
      }
      const copyCode = button(t('remote.copyCode'), () => void this.copy(invite.inviteCode), 'btn');
      const copyLink = button(t('remote.copyLink'), () => void this.copy(invite.url), 'btn');
      copyLink.disabled = !invite.url;
      card.append(div('row', copyCode, copyLink),
        div('hint', t('remote.inviteExpires', { time: new Date(invite.expiresAt).toLocaleString() })));
      invites.append(card);
    });
    if (this.copyStatus) invites.append(div('hint', t(this.copyStatus)));
    this.body.append(invites,
      button(t('remote.addInvite'), () => void this.session.addInvite(), 'btn primary'));

    if (this.snapshot.guests.length > 0) {
      this.body.append(div('lan-game-lobby-title', t('remote.connectedGuests')));
      const guestList = div('lan-game-roster');
      this.snapshot.guests.forEach((guest) => {
        const row = div('lan-game-seat', span('lan-game-seat-name', t('remote.guestLabel', { id: guest.uid.slice(0, 8) })),
          span('lan-game-seat-state', `${guest.online ? t('remote.online') : t('remote.offline')} · ${t(GUEST_PHASE_TEXT[guest.phase])}`));
        if (guest.phase === 'failed' || guest.phase === 'closed') {
          row.append(button(t('remote.retryGuest'), () => void this.session.retryGuest(guest.uid), 'btn'));
        }
        guestList.append(row);
      });
      this.body.append(guestList);
    }
    if (this.lobbyState) this.renderHostLobby(this.lobbyState);
  }

  private renderGuest(): void {
    if (!this.snapshot.roomId) {
      this.body.append(div('hint', t('remote.guestInstruction')));
      const code = el('input', 'text remote-invite-input');
      code.type = 'text';
      code.value = this.inviteInput;
      code.maxLength = 2_048;
      code.autocomplete = 'off';
      code.spellcheck = false;
      code.setAttribute('aria-label', t('remote.inviteInput'));
      const joining = this.snapshot.phase === 'connecting' || this.snapshot.phase === 'joining-room';
      const join = button(t('remote.join'), () => void this.session.joinByInvite(this.inviteInput), 'btn primary');
      code.disabled = joining;
      join.disabled = joining || this.inviteInput.trim().length === 0;
      code.addEventListener('input', () => {
        this.inviteInput = code.value;
        join.disabled = joining || this.inviteInput.trim().length === 0;
      });
      const row = div('row', join);
      if (this.session.canResumeLastRoom) {
        row.append(button(t('remote.resume'), () => void this.session.resumeLastRoom(), 'btn'));
      }
      this.body.append(div('lan-test-field', span('field-label', t('remote.inviteInput')), code), row);
      return;
    }
    this.body.append(div('hint', t('remote.joinedRoom', { room: this.snapshot.roomId.slice(0, 8) })));
    if (this.snapshot.phase === 'failed') {
      this.body.append(button(t('remote.retryGuest'), () => void this.session.retryGuestConnection(), 'btn primary'));
    }
    if (this.lobbyState) this.renderGuestLobby(this.lobbyState);
  }

  private renderHostLobby(state: SessionLobbyState): void {
    this.body.append(div('lan-game-lobby-title', t('lanGame.lobbyTitle')));
    for (const realm of state.realms) {
      const seat = state.seats.find((entry) => entry.realmId === realm.id);
      const seatStatus = realm.id === state.hostRealm ? t('lanGame.host') : seat
        ? seat.aiControlled ? t('lanGame.aiControlled') : seat.connected ? seat.ready ? t('lanGame.ready') : t('lanGame.connected') : t('remote.guestDisconnected')
        : t('lanGame.openSeat');
      const row = div('lan-game-seat', span('lan-game-seat-name', realm.name), span('lan-game-seat-state', seatStatus));
      const quality = seat?.peerId ? this.quality[seat.peerId] : undefined;
      if (quality?.band) row.append(span('lan-game-seat-quality', t(SESSION_QUALITY_LABEL_KEYS[quality.band])));
      if (seat?.reclaimPending) {
        row.append(
          button(t('lanGame.approveReclaim'), () => this.handlers.approveReclaim(seat.peerId, true), 'btn'),
          button(t('lanGame.returnToAi'), () => this.handlers.approveReclaim(seat.peerId, false), 'btn'),
        );
      } else if (seat && !seat.connected && !state.matchStarted) {
        row.append(button(t('lanGame.returnToAi'), () => this.handlers.approveReclaim(seat.peerId, false), 'btn'));
      }
      if (!state.rosterLocked && !state.matchStarted) {
        const select = el('select');
        select.setAttribute('aria-label', t('lanGame.assignRealm'));
        for (const optionRealm of state.realms) {
          const option = el('option', '', optionRealm.name);
          option.value = String(optionRealm.id);
          option.selected = optionRealm.id === realm.id;
          option.disabled = !optionRealm.alive || optionRealm.id === state.hostRealm ||
            state.seats.some((other) => other.peerId !== seat?.peerId && other.realmId === optionRealm.id);
          select.append(option);
        }
        select.disabled = !seat;
        select.addEventListener('change', () => { if (seat) this.handlers.assignRealm(seat.peerId, Number(select.value)); });
        row.append(select);
      }
      this.body.append(row);
    }
    this.body.append(button(state.matchStarted ? t('lanGame.matchStarted') : t('lanGame.startMatch'),
      () => this.handlers.startMatch(), 'btn primary'));
    const start = this.body.lastElementChild as HTMLButtonElement | null;
    if (start) start.disabled = state.matchStarted || state.seats.length === 0 ||
      !state.seats.every((seat) => !seat.reclaimPending && (seat.aiControlled || (seat.connected && seat.ready)));
  }

  private renderGuestLobby(state: SessionLobbyState): void {
    const ownSeat = state.seats.find((seat) => seat.peerId === this.guestIdentity?.peerId);
    this.body.append(div('lan-game-lobby-title', t('lanGame.lobbyTitle')));
    const realmSelect = el('select');
    realmSelect.setAttribute('aria-label', t('lanGame.assignRealm'));
    for (const realm of state.realms) {
      const option = el('option', '', realm.name);
      option.value = String(realm.id);
      option.selected = realm.id === ownSeat?.realmId;
      option.disabled = !realm.alive || realm.id === state.hostRealm ||
        state.seats.some((seat) => seat.realmId === realm.id && seat.peerId !== ownSeat?.peerId);
      realmSelect.append(option);
    }
    realmSelect.disabled = state.rosterLocked || state.matchStarted || !ownSeat?.connected || ownSeat.aiControlled || ownSeat.reclaimPending;
    realmSelect.addEventListener('change', () => this.handlers.selectRealm(Number(realmSelect.value)));
    const ready = el('input');
    ready.type = 'checkbox';
    ready.checked = ownSeat?.ready === true;
    ready.disabled = state.matchStarted || !ownSeat?.connected || ownSeat.aiControlled || ownSeat.reclaimPending;
    ready.addEventListener('change', () => this.handlers.setReady(ready.checked));
    const roster = div('lan-game-roster');
    for (const realm of state.realms) {
      const seat = state.seats.find((entry) => entry.realmId === realm.id);
      const seatStatus = realm.id === state.hostRealm ? t('lanGame.host') : seat
        ? seat.aiControlled ? t('lanGame.aiControlled') : seat.connected ? seat.ready ? t('lanGame.ready') : t('lanGame.connected') : t('remote.guestDisconnected')
        : t('lanGame.openSeat');
      roster.append(div('lan-game-seat', span('lan-game-seat-name', realm.name), span('lan-game-seat-state', seatStatus)));
    }
    this.body.append(roster,
      div('lan-game-seat', span('lan-game-seat-name', t('lanGame.selectRealm')), realmSelect),
      div('lan-game-seat', ready, span('', t('lanGame.ready'))));
  }

  private get guestIdentity(): GuestResumeCredential | null {
    return this.guestResumeCredential;
  }

  setGuestIdentity(identity: GuestResumeCredential): void {
    this.guestResumeCredential = identity;
  }

  private async copy(value: string): Promise<void> {
    try {
      if (!navigator.clipboard?.writeText || !value) throw new Error('clipboard-unavailable');
      await navigator.clipboard.writeText(value);
      this.copyStatus = 'remote.copySuccess';
    } catch {
      this.copyStatus = 'remote.copyFailed';
    }
    if (!this.root.classList.contains('hidden')) this.render();
  }
}
