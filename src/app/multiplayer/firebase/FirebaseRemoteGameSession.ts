/** Coordinates invite-only Firebase rooms while gameplay continues over peer-to-peer WebRTC. */
import { parseLanSignal } from '../../../shared/types/multiplayer';
import type { IceServerConfig, LanGameConnectionFactory, LanGameSessionLink, LanLinkEvent } from '../../../shared/types/multiplayer';
import { FirebaseRoomClient, FirebaseRoomClientError } from './firebaseRooms';
import type {
  CreatedFirebaseRoom,
  FirebaseInvite,
  FirebaseRoomMemberEvent,
  FirebaseRoomPresenceEvent,
  JoinedFirebaseRoom,
} from './firebaseRooms';

export type {
  FirebaseRemoteErrorCode,
  FirebaseRemoteGameHandlers,
  FirebaseRemoteGameSnapshot,
  FirebaseRemoteGuest,
  FirebaseRemoteInvite,
  FirebaseRemotePhase,
  FirebaseRemoteRole,
} from '../../../shared/types/remoteMultiplayer';
import type {
  FirebaseRemoteErrorCode,
  FirebaseRemoteGameHandlers,
  FirebaseRemoteGameSessionPort,
  FirebaseRemoteGameSnapshot,
  FirebaseRemoteGuest,
  FirebaseRemoteInvite,
  FirebaseRemotePhase,
  FirebaseRemoteRole,
} from '../../../shared/types/remoteMultiplayer';

/** Narrow seam for deterministic adapter probes without an emulator or live Firebase project. */
export interface FirebaseRemoteRoomClient {
  readonly uid: string;
  createRoom(sessionId: string): Promise<CreatedFirebaseRoom>;
  createInvite(roomId: string): Promise<FirebaseInvite>;
  joinByInvite(inviteCode: string): Promise<JoinedFirebaseRoom>;
  resumeRoom(roomId: string): Promise<JoinedFirebaseRoom>;
  heartbeatRoom(roomId: string): Promise<{ expiresAt: number }>;
  leaveRoom(roomId: string): Promise<boolean>;
  closeRoom(roomId: string): Promise<void>;
  getIceServers(): Promise<{ iceServers: IceServerConfig[]; turnAvailable: boolean; expiresAt: number | null }>;
  watchMembers(roomId: string, listener: (event: FirebaseRoomMemberEvent) => void, onError: (error: Error) => void): () => void;
  watchPresence(roomId: string, listener: (event: FirebaseRoomPresenceEvent) => void, onError: (error: Error) => void): () => void;
  watchSignal(roomId: string, uid: string, kind: 'offer' | 'answer', listener: (value: string | null) => void, onError: (error: Error) => void): () => void;
  publishSignal(roomId: string, uid: string, kind: 'offer' | 'answer', signal: string, sessionId: string): Promise<void>;
  clearSignal(roomId: string, uid: string, kind: 'offer' | 'answer'): Promise<void>;
  registerPresence(roomId: string): Promise<() => Promise<void>>;
}

export interface FirebaseRemoteGameDependencies {
  connectClient?: () => Promise<FirebaseRemoteRoomClient>;
  inviteUrl?: (inviteCode: string) => string;
  heartbeatIntervalMs?: number;
}

interface HostPeer {
  uid: string;
  epoch: number;
  link: LanGameSessionLink | null;
  unsubscribeAnswer: (() => void) | null;
  answerInFlight: boolean;
  appliedAnswer: string | null;
}

const ROOM_STORAGE_KEY = 'sovereign.firebase.remote-room.v1';
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const SESSION_ID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;
const UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const HEARTBEAT_INTERVAL_MS = 30 * 60 * 1_000;

function makeDefaultInviteUrl(inviteCode: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('join', inviteCode);
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}

function safeErrorCode(error: unknown): FirebaseRemoteErrorCode {
  if (error instanceof FirebaseRoomClientError) {
    if (error.code === 'not-configured') return 'not-configured';
    if (error.code === 'invalid-room') return 'invalid-invite';
    if (error.code === 'invalid-signal') return 'signaling-failed';
    return 'invalid-response';
  }
  if (error instanceof Error && error.message === 'firebase-anonymous-auth-required') return 'permission-denied';
  const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code.replace(/^functions\//, '')
    : '';
  if (code === 'not-found' || code === 'failed-precondition' || code === 'unauthenticated') return 'invite-unavailable';
  if (code === 'resource-exhausted') return 'room-full';
  if (code === 'permission-denied') return 'permission-denied';
  if (code === 'invalid-argument') return 'invalid-invite';
  if (code === 'invalid-signal') return 'signaling-failed';
  if (error instanceof Error && error.name === 'LanLinkError') return 'connection-failed';
  return 'unknown';
}

function safeInviteCode(value: string): string | null {
  const trimmed = value.trim();
  if (INVITE_CODE_PATTERN.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    const code = url.searchParams.get('join');
    return code && INVITE_CODE_PATTERN.test(code) ? code : null;
  } catch {
    return null;
  }
}

function readSavedRoomId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(ROOM_STORAGE_KEY) ?? 'null');
    if (typeof value === 'object' && value !== null && 'roomId' in value && typeof value.roomId === 'string' && ROOM_ID_PATTERN.test(value.roomId)) {
      return value.roomId;
    }
  } catch {
    // Storage is optional; a blocked or corrupt localStorage entry is treated as absent.
  }
  return null;
}

function saveRoomId(roomId: string): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(ROOM_STORAGE_KEY, JSON.stringify({ roomId })); } catch { /* Optional persistence. */ }
}

function clearSavedRoomId(): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.removeItem(ROOM_STORAGE_KEY); } catch { /* Optional persistence. */ }
}

function findMemberEvent(event: FirebaseRoomMemberEvent): boolean {
  return UID_PATTERN.test(event.uid) && (event.member.role === 'host' || event.member.role === 'guest');
}

/** Host-owned room and peer lifecycle; Firebase carries only room metadata and the SDP handshake. */
export class FirebaseRemoteGameSession implements FirebaseRemoteGameSessionPort {
  private snapshot: FirebaseRemoteGameSnapshot = {
    role: null,
    phase: 'idle',
    error: null,
    roomId: null,
    sessionId: null,
    hostUid: null,
    roomExpiresAt: null,
    invites: [],
    guests: [],
  };
  private listeners = new Set<(snapshot: FirebaseRemoteGameSnapshot) => void>();
  private client: FirebaseRemoteRoomClient | null = null;
  private roomId: string | null = null;
  private sessionId: string | null = null;
  private hostUid: string | null = null;
  private roomExpiresAt: number | null = null;
  private peers = new Map<string, HostPeer>();
  private guestLink: LanGameSessionLink | null = null;
  private guestOfferUnsubscribe: (() => void) | null = null;
  private presenceUnsubscribe: (() => void) | null = null;
  private membersUnsubscribe: (() => void) | null = null;
  private presenceCleanup: (() => Promise<void>) | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private latestOffer: string | null = null;
  private lastSeenOffer: string | null = null;
  private epoch = 0;

  constructor(
    private readonly factory: LanGameConnectionFactory,
    private readonly handlers: FirebaseRemoteGameHandlers,
    private readonly dependencies: FirebaseRemoteGameDependencies = {},
  ) {}

  get current(): FirebaseRemoteGameSnapshot {
    return this.snapshot;
  }

  get isActive(): boolean {
    return this.snapshot.role !== null && this.snapshot.phase !== 'idle' && this.snapshot.phase !== 'closed' &&
      (this.snapshot.phase !== 'failed' || this.snapshot.roomId !== null);
  }

  get canResumeLastRoom(): boolean {
    return readSavedRoomId() !== null;
  }

  subscribe(listener: (snapshot: FirebaseRemoteGameSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  async startHost(requestedSessionId?: string): Promise<void> {
    if (this.isActive) return;
    const sessionId = requestedSessionId ?? crypto.randomUUID();
    if (!SESSION_ID_PATTERN.test(sessionId)) {
      this.fail('host', 'invalid-response');
      return;
    }
    const epoch = ++this.epoch;
    this.resetSnapshot('host', 'connecting');
    let client: FirebaseRemoteRoomClient | null = null;
    let createdRoomId: string | null = null;
    try {
      client = await this.connectClient();
      if (epoch !== this.epoch) return;
      this.client = client;
      this.sessionId = sessionId;
      this.set({ phase: 'creating-room' });
      const created = await client.createRoom(sessionId);
      if (epoch !== this.epoch) {
        await client.closeRoom(created.roomId).catch(() => undefined);
        return;
      }
      createdRoomId = created.roomId;
      this.roomId = created.roomId;
      this.sessionId = created.sessionId;
      this.hostUid = client.uid;
      this.roomExpiresAt = created.roomExpiresAt;
      this.set({
        phase: 'waiting',
        roomId: this.roomId,
        sessionId: this.sessionId,
        hostUid: this.hostUid,
        roomExpiresAt: this.roomExpiresAt,
        invites: [this.toRemoteInvite({ inviteCode: created.inviteCode, expiresAt: created.inviteExpiresAt })],
      });
      this.presenceCleanup = await client.registerPresence(created.roomId);
      if (epoch !== this.epoch) {
        await this.presenceCleanup();
        await client.closeRoom(created.roomId).catch(() => undefined);
        return;
      }
      this.membersUnsubscribe = client.watchMembers(created.roomId, (event) => this.handleMemberEvent(event, epoch), (error) => this.handleRoomError(error, epoch));
      this.presenceUnsubscribe = client.watchPresence(created.roomId, (event) => this.handlePresenceEvent(event, epoch), (error) => this.handleRoomError(error, epoch));
      const heartbeatMs = this.dependencies.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
      this.heartbeatTimer = setInterval(() => {
        if (epoch !== this.epoch || !this.client || !this.roomId) return;
        void this.client.heartbeatRoom(this.roomId).then(({ expiresAt }) => {
          if (epoch === this.epoch) {
            this.roomExpiresAt = expiresAt;
            this.set({ roomExpiresAt: expiresAt });
          }
        }).catch((error: unknown) => this.handleRoomError(error, epoch));
      }, heartbeatMs);
    } catch (error) {
      if (epoch === this.epoch) {
        if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
        this.membersUnsubscribe?.();
        this.membersUnsubscribe = null;
        this.presenceUnsubscribe?.();
        this.presenceUnsubscribe = null;
        for (const peer of [...this.peers.values()]) this.closeHostPeer(peer);
        this.peers.clear();
        await this.presenceCleanup?.().catch(() => undefined);
        this.presenceCleanup = null;
        this.client = null;
        this.roomId = null;
        this.sessionId = null;
        this.hostUid = null;
        this.roomExpiresAt = null;
        if (createdRoomId && client) await client.closeRoom(createdRoomId).catch(() => undefined);
        this.fail('host', safeErrorCode(error));
      } else if (createdRoomId && client) {
        await client.closeRoom(createdRoomId).catch(() => undefined);
      }
    }
  }

  async addInvite(): Promise<void> {
    if (this.snapshot.role !== 'host' || !this.client || !this.roomId || this.snapshot.phase === 'failed') return;
    const epoch = this.epoch;
    this.set({ error: null });
    try {
      const invite = await this.client.createInvite(this.roomId);
      if (epoch !== this.epoch) return;
      this.set({ invites: [...this.snapshot.invites, this.toRemoteInvite(invite)] });
    } catch (error) {
      if (epoch === this.epoch) this.set({ error: safeErrorCode(error) });
    }
  }

  async joinByInvite(inviteInput: string): Promise<void> {
    if (this.isActive) return;
    const inviteCode = safeInviteCode(inviteInput);
    if (!inviteCode) {
      this.fail('guest', 'invalid-invite');
      return;
    }
    await this.joinRoom('invite', inviteCode);
  }

  async resumeLastRoom(): Promise<void> {
    if (this.isActive) return;
    const roomId = readSavedRoomId();
    if (!roomId) {
      this.fail('guest', 'invite-unavailable');
      return;
    }
    await this.joinRoom('resume', roomId);
  }

  async retryGuestConnection(): Promise<void> {
    if (this.snapshot.role !== 'guest' || !this.client || !this.roomId || !this.sessionId) return;
    const offer = this.latestOffer;
    if (!offer) {
      this.set({ phase: 'waiting', error: null });
      return;
    }
    const hadLink = this.closeGuestLink();
    if (hadLink) this.handlers.detach();
    this.lastSeenOffer = null;
    this.set({ phase: 'waiting', error: null });
    await this.handleGuestOffer(offer, this.epoch);
  }

  async retryGuest(uid: string): Promise<void> {
    if (this.snapshot.role !== 'host' || !this.client || !this.roomId || !this.sessionId || !UID_PATTERN.test(uid)) return;
    const peer = this.peers.get(uid);
    if (peer) this.closeHostPeer(peer);
    this.setGuestState(uid, 'waiting');
    await this.startHostPeer(uid, this.epoch);
  }

  /** Explicit leave releases a guest seat or closes the entire host room. */
  async leave(): Promise<void> {
    const role = this.snapshot.role;
    const roomId = this.roomId;
    const client = this.client;
    const epoch = ++this.epoch;
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    this.membersUnsubscribe?.();
    this.membersUnsubscribe = null;
    this.presenceUnsubscribe?.();
    this.presenceUnsubscribe = null;
    this.guestOfferUnsubscribe?.();
    this.guestOfferUnsubscribe = null;
    for (const peer of [...this.peers.values()]) {
      if (role === 'host' && peer.link) this.handlers.linkState('host', peer.link, 'closed');
      this.closeHostPeer(peer);
    }
    this.peers.clear();
    this.closeGuestLink();
    if (role === 'guest') this.handlers.detach();
    await this.presenceCleanup?.().catch(() => undefined);
    this.presenceCleanup = null;
    this.client = null;
    this.roomId = null;
    this.sessionId = null;
    this.hostUid = null;
    this.roomExpiresAt = null;
    this.latestOffer = null;
    this.lastSeenOffer = null;
    if (role && client && roomId) {
      try {
        if (role === 'host') await client.closeRoom(roomId);
        else await client.leaveRoom(roomId);
      } catch {
        // Presence onDisconnect and server expiry are the recovery path if this request cannot finish.
      }
    }
    if (role === 'guest') clearSavedRoomId();
    if (epoch === this.epoch) this.resetSnapshot(null, 'idle');
  }

  dispose(): void {
    this.listeners.clear();
    void this.leave();
  }

  private async joinRoom(kind: 'invite' | 'resume', value: string): Promise<void> {
    const epoch = ++this.epoch;
    this.resetSnapshot('guest', 'connecting');
    let client: FirebaseRemoteRoomClient | null = null;
    let joinedRoomId: string | null = null;
    let joined = false;
    try {
      client = await this.connectClient();
      if (epoch !== this.epoch) return;
      this.client = client;
      this.set({ phase: 'joining-room' });
      const joinedRoom = kind === 'invite' ? await client.joinByInvite(value) : await client.resumeRoom(value);
      if (epoch !== this.epoch) {
        if (kind === 'invite') await client.leaveRoom(joinedRoom.roomId).catch(() => undefined);
        return;
      }
      joinedRoomId = joinedRoom.roomId;
      joined = true;
      this.roomId = joinedRoom.roomId;
      this.sessionId = joinedRoom.sessionId;
      this.hostUid = joinedRoom.hostUid;
      this.roomExpiresAt = joinedRoom.roomExpiresAt;
      saveRoomId(joinedRoom.roomId);
      this.set({
        phase: 'waiting',
        roomId: this.roomId,
        sessionId: this.sessionId,
        hostUid: this.hostUid,
        roomExpiresAt: this.roomExpiresAt,
      });
      this.presenceCleanup = await client.registerPresence(joinedRoom.roomId);
      if (epoch !== this.epoch) {
        await this.presenceCleanup();
        await client.leaveRoom(joinedRoom.roomId).catch(() => undefined);
        clearSavedRoomId();
        return;
      }
      if (joinedRoom.alreadyMember) await client.clearSignal(joinedRoom.roomId, client.uid, 'answer');
      this.guestOfferUnsubscribe = client.watchSignal(joinedRoom.roomId, client.uid, 'offer', (offer) => {
        if (offer === null) return;
        this.latestOffer = offer;
        void this.handleGuestOffer(offer, epoch);
      }, (error) => this.handleRoomError(error, epoch));
    } catch (error) {
      if (joined && joinedRoomId && client) await client.leaveRoom(joinedRoomId).catch(() => undefined);
      if (epoch === this.epoch) {
        this.guestOfferUnsubscribe?.();
        this.guestOfferUnsubscribe = null;
        await this.presenceCleanup?.().catch(() => undefined);
        this.presenceCleanup = null;
        this.closeGuestLink();
        if (joined || kind === 'resume') clearSavedRoomId();
        this.client = null;
        this.roomId = null;
        this.sessionId = null;
        this.hostUid = null;
        this.roomExpiresAt = null;
        this.fail('guest', safeErrorCode(error));
      }
    }
  }

  private async handleGuestOffer(offer: string, epoch: number): Promise<void> {
    const client = this.client;
    const roomId = this.roomId;
    const sessionId = this.sessionId;
    if (epoch !== this.epoch || this.snapshot.role !== 'guest' || !client || !roomId || !sessionId || offer === this.lastSeenOffer) return;
    const parsed = parseLanSignal(offer, 'offer');
    if (!parsed.ok || parsed.value.sessionId !== sessionId) {
      this.set({ phase: 'failed', error: 'signaling-failed' });
      return;
    }
    this.lastSeenOffer = offer;
    this.set({ phase: 'negotiating', error: null });
    if (this.closeGuestLink()) this.handlers.detach();
    try {
      const ice = await client.getIceServers();
      if (epoch !== this.epoch) return;
      let link: LanGameSessionLink | null = null;
      const setup = await this.factory.createGuest(offer, (event) => this.handleLinkEvent('guest', link, event, epoch), ice.iceServers);
      link = setup.link;
      if (epoch !== this.epoch || this.snapshot.role !== 'guest') {
        link.close();
        return;
      }
      this.guestLink = link;
      this.handlers.attach('guest', link, this.handlers.guestIdentity(sessionId));
      await client.publishSignal(roomId, client.uid, 'answer', setup.signal, sessionId);
      if (epoch === this.epoch && this.guestLink === link) {
        this.set({ phase: link.currentState === 'connected' ? 'connected' : 'waiting', error: null });
      }
    } catch (error) {
      if (epoch === this.epoch) {
        if (this.closeGuestLink()) this.handlers.detach();
        this.set({ phase: 'failed', error: safeErrorCode(error) });
      }
    }
  }

  private async startHostPeer(uid: string, epoch: number): Promise<void> {
    const client = this.client;
    const roomId = this.roomId;
    const sessionId = this.sessionId;
    if (epoch !== this.epoch || !client || !roomId || !sessionId || this.snapshot.role !== 'host') return;
    const previous = this.peers.get(uid);
    if (previous) this.closeHostPeer(previous);
    const peer: HostPeer = { uid, epoch, link: null, unsubscribeAnswer: null, answerInFlight: false, appliedAnswer: null };
    this.peers.set(uid, peer);
    this.setGuestState(uid, 'negotiating');
    try {
      await client.clearSignal(roomId, uid, 'offer');
      await client.clearSignal(roomId, uid, 'answer');
      if (epoch !== this.epoch || this.peers.get(uid) !== peer) return;
      peer.unsubscribeAnswer = client.watchSignal(roomId, uid, 'answer', (answer) => {
        if (answer) void this.applyGuestAnswer(peer, answer);
        else if (peer.appliedAnswer) {
          peer.appliedAnswer = null;
          void this.retryGuest(uid);
        }
      }, (error) => this.handleRoomError(error, epoch));
      const ice = await client.getIceServers();
      if (epoch !== this.epoch || this.peers.get(uid) !== peer) return;
      let link: LanGameSessionLink | null = null;
      const setup = await this.factory.createHost((event) => this.handleLinkEvent('host', link, event, epoch, uid), sessionId, ice.iceServers);
      link = setup.link;
      if (epoch !== this.epoch || this.peers.get(uid) !== peer) {
        link.close();
        return;
      }
      peer.link = link;
      this.handlers.attach('host', link, null);
      await client.publishSignal(roomId, uid, 'offer', setup.signal, sessionId);
      if (epoch === this.epoch && this.peers.get(uid) === peer && link.currentState !== 'connected') this.setGuestState(uid, 'waiting');
    } catch (error) {
      if (epoch === this.epoch && this.peers.get(uid) === peer) {
        this.setGuestState(uid, 'failed');
        this.set({ error: safeErrorCode(error) });
        this.closeHostPeer(peer);
      }
    }
  }

  private async applyGuestAnswer(peer: HostPeer, answer: string): Promise<void> {
    if (peer.epoch !== this.epoch || this.peers.get(peer.uid) !== peer || !peer.link || peer.answerInFlight || answer === peer.appliedAnswer) return;
    peer.answerInFlight = true;
    try {
      const parsed = parseLanSignal(answer, 'answer');
      if (!parsed.ok || parsed.value.sessionId !== this.sessionId) throw new FirebaseRoomClientError('invalid-signal');
      await peer.link.acceptAnswer(answer);
      if (peer.epoch === this.epoch && this.peers.get(peer.uid) === peer) peer.appliedAnswer = answer;
    } catch (error) {
      if (peer.epoch === this.epoch && this.peers.get(peer.uid) === peer) {
        this.setGuestState(peer.uid, 'failed');
        this.set({ error: safeErrorCode(error) });
      }
    } finally {
      peer.answerInFlight = false;
    }
  }

  private handleMemberEvent(event: FirebaseRoomMemberEvent, epoch: number): void {
    if (epoch !== this.epoch || !findMemberEvent(event)) return;
    if (event.member.role === 'host') return;
    if (event.type === 'removed') {
      const peer = this.peers.get(event.uid);
      if (peer) this.closeHostPeer(peer);
      this.snapshot = { ...this.snapshot, guests: this.snapshot.guests.filter((guest) => guest.uid !== event.uid) };
      this.publish();
      this.updateHostPhase();
      return;
    }
    if (!this.snapshot.guests.some((guest) => guest.uid === event.uid)) {
      this.snapshot = { ...this.snapshot, guests: [...this.snapshot.guests, { uid: event.uid, online: false, phase: 'waiting' }] };
      this.publish();
      void this.startHostPeer(event.uid, epoch);
    }
  }

  private handlePresenceEvent(event: FirebaseRoomPresenceEvent, epoch: number): void {
    if (epoch !== this.epoch) return;
    if (event.uid === this.client?.uid) return;
    const online = event.type !== 'removed';
    this.snapshot = {
      ...this.snapshot,
      guests: this.snapshot.guests.map((guest) => guest.uid === event.uid ? { ...guest, online } : guest),
    };
    this.publish();
  }

  private handleLinkEvent(
    role: FirebaseRemoteRole,
    link: LanGameSessionLink | null,
    event: LanLinkEvent,
    epoch: number,
    peerUid?: string,
  ): void {
    if (epoch !== this.epoch || (link && role === 'guest' && this.guestLink !== link) ||
        (link && role === 'host' && peerUid && this.peers.get(peerUid)?.link !== link)) return;
    if (event.type === 'state') {
      if (link) this.handlers.linkState(role, link, event.state);
      if (role === 'host' && peerUid) {
        const guestPhase = event.state === 'connected' ? 'connected'
          : event.state === 'failed' ? 'failed' : event.state === 'closed' ? 'closed' : 'negotiating';
        this.setGuestState(peerUid, guestPhase);
        this.updateHostPhase();
      } else if (role === 'guest') {
        if (event.state === 'connected') this.set({ phase: 'connected', error: null });
        else if (event.state === 'failed') this.set({ phase: 'failed', error: 'connection-failed' });
        else if (event.state === 'closed' && this.snapshot.phase !== 'idle') this.set({ phase: 'failed', error: 'connection-failed' });
      }
    } else if (event.type === 'error') {
      this.set({ error: event.code === 'invalid-offer' || event.code === 'invalid-answer' ? 'signaling-failed' : 'connection-failed' });
    }
  }

  private handleRoomError(error: unknown, epoch: number): void {
    if (epoch !== this.epoch) return;
    this.set({ error: safeErrorCode(error) });
  }

  private closeHostPeer(peer: HostPeer): void {
    peer.unsubscribeAnswer?.();
    peer.unsubscribeAnswer = null;
    const link = peer.link;
    link?.close();
    peer.link = null;
    if (this.peers.get(peer.uid) === peer) this.peers.delete(peer.uid);
  }

  private closeGuestLink(): boolean {
    const link = this.guestLink;
    link?.close();
    if (this.guestLink === link) this.guestLink = null;
    return link !== null;
  }

  private setGuestState(uid: string, phase: FirebaseRemoteGuest['phase']): void {
    this.snapshot = {
      ...this.snapshot,
      guests: this.snapshot.guests.map((guest) => guest.uid === uid ? { ...guest, phase } : guest),
    };
    this.publish();
  }

  private updateHostPhase(): void {
    if (this.snapshot.role !== 'host') return;
    const connected = this.snapshot.guests.some((guest) => guest.phase === 'connected');
    const negotiating = this.snapshot.guests.some((guest) => guest.phase === 'negotiating');
    this.set({ phase: connected ? 'connected' : negotiating ? 'negotiating' : 'waiting' });
  }

  private async connectClient(): Promise<FirebaseRemoteRoomClient> {
    const connector: () => Promise<FirebaseRemoteRoomClient> = this.dependencies.connectClient ?? (() => FirebaseRoomClient.connect());
    return connector();
  }

  private toRemoteInvite(invite: FirebaseInvite): FirebaseRemoteInvite {
    const createUrl = this.dependencies.inviteUrl ?? makeDefaultInviteUrl;
    return { ...invite, url: createUrl(invite.inviteCode) };
  }

  private fail(role: FirebaseRemoteRole, error: FirebaseRemoteErrorCode): void {
    this.resetSnapshot(role, 'failed');
    this.set({ error });
  }

  private resetSnapshot(role: FirebaseRemoteRole | null, phase: FirebaseRemotePhase): void {
    this.snapshot = {
      role,
      phase,
      error: null,
      roomId: null,
      sessionId: null,
      hostUid: null,
      roomExpiresAt: null,
      invites: [],
      guests: [],
    };
    this.publish();
  }

  private set(patch: Partial<FirebaseRemoteGameSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.publish();
  }

  private publish(): void {
    for (const listener of [...this.listeners]) listener(this.snapshot);
  }
}

export { safeInviteCode };
