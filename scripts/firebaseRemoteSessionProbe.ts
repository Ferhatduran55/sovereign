/** Deterministic end-to-end probe for room invites, RTDB signaling flow, peer setup, and cleanup. */
import { FirebaseRemoteGameSession } from '../src/app/multiplayer/firebase/FirebaseRemoteGameSession';
import type {
  FirebaseRemoteGameHandlers,
  FirebaseRemoteRoomClient,
} from '../src/app/multiplayer/firebase/FirebaseRemoteGameSession';
import type {
  CreatedFirebaseRoom,
  FirebaseInvite,
  FirebaseRoomMemberEvent,
  FirebaseRoomPresenceEvent,
  JoinedFirebaseRoom,
} from '../src/app/multiplayer/firebase/firebaseRooms';
import type { IceServerConfig, LanGameConnectionFactory, LanGameSessionLink, LanLinkEvent, LanLinkState } from '../src/shared/types/multiplayer';
import type { GuestResumeCredential } from '../src/shared/types/session';

const SESSION_ID = '123e4567-e89b-12d3-a456-426614174000';
const ROOM_ID = 'R'.repeat(24);
const FIRST_INVITE = 'I'.repeat(32);
const SECOND_INVITE = 'J'.repeat(32);
const checks: string[] = [];

function check(name: string, condition: boolean): void {
  if (!condition) throw new Error(`FAIL: ${name}`);
  checks.push(name);
}

function signal(kind: 'offer' | 'answer'): string {
  return JSON.stringify({ version: 1, kind, sessionId: SESSION_ID, sdp: `v=0\r\ns=${kind}\r\nt=0 0\r\n` });
}

function signalKey(roomId: string, uid: string, kind: 'offer' | 'answer'): string {
  return `${roomId}/${uid}/${kind}`;
}

class FakeRoomBackend {
  private members = new Map<string, Map<string, 'host' | 'guest'>>();
  private presence = new Map<string, Set<string>>();
  private signals = new Map<string, string>();
  private memberListeners = new Map<string, Set<(event: FirebaseRoomMemberEvent) => void>>();
  private presenceListeners = new Map<string, Set<(event: FirebaseRoomPresenceEvent) => void>>();
  private signalListeners = new Map<string, Set<(value: string | null) => void>>();
  private inviteIndex = new Map<string, string>();
  private nextInvite = 0;

  readonly hostClient = this.createClient('host_uid');
  readonly guestClient = this.createClient('guest_uid');

  createClient(uid: string): FirebaseRemoteRoomClient {
    const backend = this;
    return {
      uid,
      async createRoom(sessionId): Promise<CreatedFirebaseRoom> {
        backend.members.set(ROOM_ID, new Map([[uid, 'host']]));
        backend.presence.set(ROOM_ID, new Set());
        const expiresAt = Date.now() + 86_400_000;
        backend.inviteIndex.set(FIRST_INVITE, ROOM_ID);
        return {
          roomId: ROOM_ID,
          sessionId,
          inviteCode: FIRST_INVITE,
          roomExpiresAt: expiresAt,
          inviteExpiresAt: Date.now() + 1_800_000,
          maxGuests: 5,
        };
      },
      async createInvite(roomId): Promise<FirebaseInvite> {
        if (roomId !== ROOM_ID) throw new Error('room-not-found');
        backend.nextInvite++;
        const inviteCode = backend.nextInvite === 1 ? SECOND_INVITE : `K${String(backend.nextInvite).padStart(31, '0')}`;
        backend.inviteIndex.set(inviteCode, roomId);
        return { inviteCode, expiresAt: Date.now() + 1_800_000 };
      },
      async joinByInvite(inviteCode): Promise<JoinedFirebaseRoom> {
        const roomId = backend.inviteIndex.get(inviteCode);
        if (roomId !== ROOM_ID) throw Object.assign(new Error('not-found'), { code: 'functions/not-found' });
        const roomMembers = backend.members.get(roomId)!;
        if (roomMembers.has(uid)) return { roomId, sessionId: SESSION_ID, hostUid: 'host_uid', role: 'guest', roomExpiresAt: Date.now() + 86_400_000, alreadyMember: true };
        roomMembers.set(uid, 'guest');
        backend.emitMember(roomId, { type: 'added', uid, member: { role: 'guest', joinedAt: Date.now() } });
        return { roomId, sessionId: SESSION_ID, hostUid: 'host_uid', role: 'guest', roomExpiresAt: Date.now() + 86_400_000, alreadyMember: false };
      },
      async resumeRoom(roomId): Promise<JoinedFirebaseRoom> {
        const roomMembers = backend.members.get(roomId);
        if (roomId !== ROOM_ID || roomMembers?.get(uid) !== 'guest') throw Object.assign(new Error('permission-denied'), { code: 'functions/permission-denied' });
        return { roomId, sessionId: SESSION_ID, hostUid: 'host_uid', role: 'guest', roomExpiresAt: Date.now() + 86_400_000, alreadyMember: true };
      },
      async heartbeatRoom(roomId): Promise<{ expiresAt: number }> {
        if (roomId !== ROOM_ID || uid !== 'host_uid') throw new Error('permission-denied');
        return { expiresAt: Date.now() + 86_400_000 };
      },
      async leaveRoom(roomId): Promise<boolean> {
        const roomMembers = backend.members.get(roomId);
        if (!roomMembers?.has(uid) || roomMembers.get(uid) === 'host') return false;
        roomMembers.delete(uid);
        backend.presence.get(roomId)?.delete(uid);
        for (const kind of ['offer', 'answer'] as const) {
          backend.signals.delete(signalKey(roomId, uid, kind));
          backend.emitSignal(roomId, uid, kind);
        }
        backend.emitPresence(roomId, { type: 'removed', uid });
        backend.emitMember(roomId, { type: 'removed', uid, member: { role: 'guest', joinedAt: Date.now() } });
        return true;
      },
      async closeRoom(roomId): Promise<void> {
        if (roomId !== ROOM_ID || uid !== 'host_uid') throw new Error('permission-denied');
        backend.members.delete(roomId);
        backend.presence.delete(roomId);
        for (const key of [...backend.signals.keys()]) if (key.startsWith(`${roomId}/`)) backend.signals.delete(key);
      },
      async getIceServers(): Promise<{ iceServers: IceServerConfig[]; turnAvailable: boolean; expiresAt: number | null }> {
        return { iceServers: [{ urls: 'stun:stun.example.test:3478' }], turnAvailable: false, expiresAt: null };
      },
      watchMembers(roomId, listener, onError): () => void {
        void onError;
        const listeners = backend.memberListeners.get(roomId) ?? new Set();
        listeners.add(listener);
        backend.memberListeners.set(roomId, listeners);
        for (const [memberUid, role] of backend.members.get(roomId) ?? []) {
          listener({ type: 'added', uid: memberUid, member: { role, joinedAt: Date.now() } });
        }
        return () => listeners.delete(listener);
      },
      watchPresence(roomId, listener, onError): () => void {
        void onError;
        const listeners = backend.presenceListeners.get(roomId) ?? new Set();
        listeners.add(listener);
        backend.presenceListeners.set(roomId, listeners);
        for (const uid of backend.presence.get(roomId) ?? []) listener({ type: 'added', uid, presence: { connected: true, updatedAt: Date.now() } });
        return () => listeners.delete(listener);
      },
      watchSignal(roomId, guestUid, kind, listener, onError): () => void {
        void onError;
        const key = signalKey(roomId, guestUid, kind);
        const listeners = backend.signalListeners.get(key) ?? new Set();
        listeners.add(listener);
        backend.signalListeners.set(key, listeners);
        listener(backend.signals.get(key) ?? null);
        return () => listeners.delete(listener);
      },
      async publishSignal(roomId, guestUid, kind, value): Promise<void> {
        const key = signalKey(roomId, guestUid, kind);
        backend.signals.set(key, value);
        backend.emitSignal(roomId, guestUid, kind);
      },
      async clearSignal(roomId, guestUid, kind): Promise<void> {
        backend.signals.delete(signalKey(roomId, guestUid, kind));
        backend.emitSignal(roomId, guestUid, kind);
      },
      async registerPresence(roomId): Promise<() => Promise<void>> {
        const active = backend.presence.get(roomId);
        if (!active) throw new Error('room-not-found');
        active.add(uid);
        backend.emitPresence(roomId, { type: 'added', uid, presence: { connected: true, updatedAt: Date.now() } });
        let connected = true;
        return async () => {
          if (!connected) return;
          connected = false;
          active.delete(uid);
          backend.emitPresence(roomId, { type: 'removed', uid });
        };
      },
    };
  }

  private emitMember(roomId: string, event: FirebaseRoomMemberEvent): void {
    for (const listener of this.memberListeners.get(roomId) ?? []) listener(event);
  }

  private emitPresence(roomId: string, event: FirebaseRoomPresenceEvent): void {
    for (const listener of this.presenceListeners.get(roomId) ?? []) listener(event);
  }

  private emitSignal(roomId: string, uid: string, kind: 'offer' | 'answer'): void {
    const key = signalKey(roomId, uid, kind);
    for (const listener of this.signalListeners.get(key) ?? []) listener(this.signals.get(key) ?? null);
  }

  roomMemberCount(roomId: string): number {
    return this.members.get(roomId)?.size ?? 0;
  }

  roomSignal(roomId: string, uid: string, kind: 'offer' | 'answer'): string | null {
    return this.signals.get(signalKey(roomId, uid, kind)) ?? null;
  }
}

class ProbeLink implements LanGameSessionLink {
  private state: LanLinkState = 'negotiating';
  private listeners = new Set<(frame: string) => void>();
  peer: ProbeLink | null = null;

  constructor(
    readonly currentSessionId: string,
    private readonly onEvent: (event: LanLinkEvent) => void,
  ) {}

  get currentState(): LanLinkState { return this.state; }
  sendProbe(): void { /* The full multiplayer probes cover diagnostic frames. */ }
  sendSessionFrame(_frame: string): void { /* The full multiplayer probes cover game frames. */ }
  subscribeSessionFrames(listener: (frame: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async acceptAnswer(_answerText: string): Promise<void> {
    this.setState('connected');
    this.peer?.setState('connected');
  }

  close(): void {
    this.setState('closed');
    this.peer?.setState('closed');
  }

  private setState(state: LanLinkState): void {
    if (this.state === state) return;
    this.state = state;
    this.onEvent({ type: 'state', state });
  }
}

function createFactory(): { factory: LanGameConnectionFactory; links: ProbeLink[] } {
  const links: ProbeLink[] = [];
  let pendingHost: ProbeLink | null = null;
  return {
    links,
    factory: {
      async createHost(onEvent, sessionId): Promise<{ link: LanGameSessionLink; signal: string }> {
        const link = new ProbeLink(sessionId ?? SESSION_ID, onEvent);
        pendingHost = link;
        links.push(link);
        return { link, signal: signal('offer') };
      },
      async createGuest(_offer, onEvent): Promise<{ link: LanGameSessionLink; signal: string }> {
        const link = new ProbeLink(SESSION_ID, onEvent);
        link.peer = pendingHost;
        if (pendingHost) pendingHost.peer = link;
        links.push(link);
        return { link, signal: signal('answer') };
      },
    },
  };
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

function handlers(attached: Array<{ role: 'host' | 'guest'; identity: GuestResumeCredential | null }>): FirebaseRemoteGameHandlers {
  return {
    attach: (role, _link, identity) => attached.push({ role, identity }),
    guestIdentity: () => ({ peerId: 'peer_probe', resumeToken: 'resume_token_probe_123456' }),
    linkState: () => undefined,
    detach: () => undefined,
  };
}

async function main(): Promise<void> {
  const backend = new FakeRoomBackend();
  const factory = createFactory();
  const hostAttached: Array<{ role: 'host' | 'guest'; identity: GuestResumeCredential | null }> = [];
  const guestAttached: Array<{ role: 'host' | 'guest'; identity: GuestResumeCredential | null }> = [];
  const host = new FirebaseRemoteGameSession(factory.factory, handlers(hostAttached), {
    connectClient: async () => backend.hostClient,
    inviteUrl: (code) => `https://beta.example.test/?join=${code}`,
    heartbeatIntervalMs: 60_000,
  });
  const guest = new FirebaseRemoteGameSession(factory.factory, handlers(guestAttached), {
    connectClient: async () => backend.guestClient,
    inviteUrl: (code) => `https://beta.example.test/?join=${code}`,
    heartbeatIntervalMs: 60_000,
  });
  await host.startHost(SESSION_ID);
  check('host setup creates one invite-only room with a session-pinned share link',
    host.current.role === 'host' && host.current.phase === 'waiting' && host.current.roomId === ROOM_ID &&
    host.current.sessionId === SESSION_ID && host.current.invites.length === 1 &&
    host.current.invites[0]?.inviteCode === FIRST_INVITE && host.current.invites[0]?.url.endsWith(FIRST_INVITE));

  await host.addInvite();
  check('host can mint an additional independent one-use invite',
    host.current.invites.length === 2 && host.current.invites[1]?.inviteCode === SECOND_INVITE);

  await guest.joinByInvite(host.current.invites[0]!.url);
  try {
    await waitFor(() => host.current.phase === 'connected' && guest.current.phase === 'connected', 'host and guest WebRTC setup');
  } catch (error) {
    console.error('Remote probe state at timeout:', { host: host.current, guest: guest.current, links: factory.links.map((link) => link.currentState) });
    await guest.leave();
    await host.leave();
    throw error;
  }
  check('guest redeems a pasted invite link, receives a peer-specific host offer, and returns an answer',
    guest.current.role === 'guest' && guest.current.roomId === ROOM_ID && guest.current.sessionId === SESSION_ID &&
    hostAttached.some((entry) => entry.role === 'host') && guestAttached.some((entry) => entry.role === 'guest') &&
    backend.roomSignal(ROOM_ID, 'guest_uid', 'offer') === signal('offer') &&
    backend.roomSignal(ROOM_ID, 'guest_uid', 'answer') === signal('answer'));
  check('room membership and advisory presence update the host roster without carrying gameplay data',
    backend.roomMemberCount(ROOM_ID) === 2 && host.current.guests.length === 1 &&
    host.current.guests[0]?.uid === 'guest_uid' && host.current.guests[0]?.online === true &&
    factory.links.length === 2);

  await guest.leave();
  check('explicit guest leave closes its peer and releases membership, presence, and signaling',
    guest.current.role === null && backend.roomMemberCount(ROOM_ID) === 1 && host.current.guests.length === 0 &&
    backend.roomSignal(ROOM_ID, 'guest_uid', 'offer') === null && backend.roomSignal(ROOM_ID, 'guest_uid', 'answer') === null);
  await host.leave();
  check('host leave stops signaling and closes the invite-only room', host.current.role === null && backend.roomMemberCount(ROOM_ID) === 0);

  let invalidGuestConnects = 0;
  const invalidGuest = new FirebaseRemoteGameSession(factory.factory, handlers([]), {
    connectClient: async () => { invalidGuestConnects++; throw new Error('must-not-connect'); },
  });
  await invalidGuest.joinByInvite('');
  check('empty invite input fails locally without creating room membership or connecting',
    invalidGuest.current.phase === 'failed' && invalidGuest.current.error === 'invalid-invite' &&
    invalidGuest.current.roomId === null && !invalidGuest.isActive && invalidGuestConnects === 0);
  await invalidGuest.joinByInvite('not-a-valid-code');
  check('malformed invite data fails before Firebase Auth or network access',
    invalidGuest.current.phase === 'failed' && invalidGuest.current.error === 'invalid-invite' && invalidGuestConnects === 0);
  invalidGuest.dispose();
  guest.dispose();
  host.dispose();
  console.log(`FIREBASE REMOTE SESSION PROBE: PASS (${checks.length} checks)`);
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
