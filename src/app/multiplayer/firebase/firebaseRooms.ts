/** Binds invite-only room callables and member-scoped RTDB signaling to the authenticated browser. */
import { httpsCallable } from 'firebase/functions';
import { onChildAdded, onChildChanged, onChildRemoved, onDisconnect, onValue, ref, remove, serverTimestamp, set } from 'firebase/database';
import type { DataSnapshot } from 'firebase/database';
import { parseLanSignal } from '../../../shared/types/multiplayer';
import type { IceServerConfig } from '../../../shared/types/multiplayer';
import { normalizeIceServers, toIceServerConfigs } from '../iceServers';
import { ensureFirebaseAnonymousUser, getFirebaseClientRuntime } from './firebaseClient';
import type { FirebaseClientRuntime } from './firebaseClient';

const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const SESSION_ID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export class FirebaseRoomClientError extends Error {
  constructor(readonly code: 'not-configured' | 'invalid-response' | 'invalid-room' | 'invalid-signal') {
    super(code);
    this.name = 'FirebaseRoomClientError';
  }
}

export interface CreatedFirebaseRoom {
  roomId: string;
  sessionId: string;
  inviteCode: string;
  roomExpiresAt: number;
  inviteExpiresAt: number;
  maxGuests: number;
}

export interface JoinedFirebaseRoom {
  roomId: string;
  sessionId: string;
  hostUid: string;
  role: 'guest';
  roomExpiresAt: number;
  alreadyMember: boolean;
}

export interface FirebaseInvite {
  inviteCode: string;
  expiresAt: number;
}

export interface MintedIceServers {
  iceServers: IceServerConfig[];
  turnAvailable: boolean;
  expiresAt: number | null;
}

export interface FirebaseRoomMember {
  role: 'host' | 'guest';
  joinedAt: number;
}

export type FirebaseRoomMemberEvent =
  | { type: 'added'; uid: string; member: FirebaseRoomMember }
  | { type: 'removed'; uid: string; member: FirebaseRoomMember };

export interface FirebaseRoomPresence {
  connected: true;
  updatedAt: number;
}

export type FirebaseRoomPresenceEvent =
  | { type: 'added' | 'changed'; uid: string; presence: FirebaseRoomPresence }
  | { type: 'removed'; uid: string };
export type FirebaseSignalKind = 'offer' | 'answer';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new FirebaseRoomClientError('invalid-response');
  return value;
}

function requirePathIds(roomId: string, uid?: string): void {
  if (!ROOM_ID_PATTERN.test(roomId) || (uid !== undefined && !UID_PATTERN.test(uid))) {
    throw new FirebaseRoomClientError('invalid-room');
  }
}

function parseCreatedRoom(value: unknown): CreatedFirebaseRoom {
  const result = requireRecord(value);
  if (typeof result.roomId !== 'string' || !ROOM_ID_PATTERN.test(result.roomId) ||
      typeof result.sessionId !== 'string' || !SESSION_ID_PATTERN.test(result.sessionId) ||
      typeof result.inviteCode !== 'string' || !INVITE_CODE_PATTERN.test(result.inviteCode) ||
      !Number.isSafeInteger(result.roomExpiresAt) || !Number.isSafeInteger(result.inviteExpiresAt) ||
      result.maxGuests !== 5) throw new FirebaseRoomClientError('invalid-response');
  return result as unknown as CreatedFirebaseRoom;
}

function parseJoinedRoom(value: unknown): JoinedFirebaseRoom {
  const result = requireRecord(value);
  if (typeof result.roomId !== 'string' || !ROOM_ID_PATTERN.test(result.roomId) ||
      typeof result.sessionId !== 'string' || !SESSION_ID_PATTERN.test(result.sessionId) ||
      typeof result.hostUid !== 'string' || !UID_PATTERN.test(result.hostUid) ||
      result.role !== 'guest' || !Number.isSafeInteger(result.roomExpiresAt) || typeof result.alreadyMember !== 'boolean') {
    throw new FirebaseRoomClientError('invalid-response');
  }
  return result as unknown as JoinedFirebaseRoom;
}

function parseInvite(value: unknown): FirebaseInvite {
  const result = requireRecord(value);
  if (typeof result.inviteCode !== 'string' || !INVITE_CODE_PATTERN.test(result.inviteCode) ||
      !Number.isSafeInteger(result.expiresAt)) throw new FirebaseRoomClientError('invalid-response');
  return result as unknown as FirebaseInvite;
}

function parseIceServers(value: unknown): MintedIceServers {
  const result = requireRecord(value);
  if (!Array.isArray(result.iceServers) || typeof result.turnAvailable !== 'boolean' ||
      (result.expiresAt !== null && !Number.isSafeInteger(result.expiresAt))) {
    throw new FirebaseRoomClientError('invalid-response');
  }
  for (const server of result.iceServers) {
    if (!isRecord(server) || (typeof server.urls !== 'string' &&
      (!Array.isArray(server.urls) || server.urls.some((url) => typeof url !== 'string'))) ||
        (server.username !== undefined && typeof server.username !== 'string') ||
        (server.credential !== undefined && typeof server.credential !== 'string')) {
      throw new FirebaseRoomClientError('invalid-response');
    }
  }
  return result as unknown as MintedIceServers;
}

function parseMember(snapshot: DataSnapshot): FirebaseRoomMember | null {
  const value: unknown = snapshot.val();
  if (!snapshot.key || !UID_PATTERN.test(snapshot.key) || !isRecord(value) ||
      (value.role !== 'host' && value.role !== 'guest') || !Number.isSafeInteger(value.joinedAt)) return null;
  return value as unknown as FirebaseRoomMember;
}

function parsePresence(snapshot: DataSnapshot): FirebaseRoomPresence | null {
  const value: unknown = snapshot.val();
  if (!snapshot.key || !UID_PATTERN.test(snapshot.key) || !isRecord(value) ||
      value.connected !== true || !Number.isSafeInteger(value.updatedAt)) return null;
  return value as unknown as FirebaseRoomPresence;
}

/** One authenticated Firebase session; raw invite codes are only returned to the host UI. */
export class FirebaseRoomClient {
  private constructor(private readonly runtime: FirebaseClientRuntime, readonly uid: string) {}

  static async connect(): Promise<FirebaseRoomClient> {
    const runtime = getFirebaseClientRuntime();
    if (!runtime) throw new FirebaseRoomClientError('not-configured');
    const user = await ensureFirebaseAnonymousUser(runtime.auth);
    if (!UID_PATTERN.test(user.uid)) throw new FirebaseRoomClientError('invalid-response');
    return new FirebaseRoomClient(runtime, user.uid);
  }

  async createRoom(sessionId: string): Promise<CreatedFirebaseRoom> {
    if (!SESSION_ID_PATTERN.test(sessionId)) throw new FirebaseRoomClientError('invalid-room');
    const value = await this.call('createRoom', { sessionId });
    const room = parseCreatedRoom(value);
    if (room.sessionId !== sessionId) throw new FirebaseRoomClientError('invalid-response');
    return room;
  }

  async createInvite(roomId: string): Promise<FirebaseInvite> {
    requirePathIds(roomId);
    return parseInvite(await this.call('createInvite', { roomId }));
  }

  async joinByInvite(inviteCode: string): Promise<JoinedFirebaseRoom> {
    if (!INVITE_CODE_PATTERN.test(inviteCode)) throw new FirebaseRoomClientError('invalid-room');
    return parseJoinedRoom(await this.call('joinByInvite', { inviteCode }));
  }

  async resumeRoom(roomId: string): Promise<JoinedFirebaseRoom> {
    requirePathIds(roomId);
    return parseJoinedRoom(await this.call('resumeRoom', { roomId }));
  }

  async heartbeatRoom(roomId: string): Promise<{ expiresAt: number }> {
    requirePathIds(roomId);
    const result = requireRecord(await this.call('heartbeatRoom', { roomId }));
    if (!Number.isSafeInteger(result.expiresAt)) throw new FirebaseRoomClientError('invalid-response');
    return { expiresAt: result.expiresAt as number };
  }

  async leaveRoom(roomId: string): Promise<boolean> {
    requirePathIds(roomId);
    const result = requireRecord(await this.call('leaveRoom', { roomId }));
    if (typeof result.left !== 'boolean') throw new FirebaseRoomClientError('invalid-response');
    return result.left;
  }

  async closeRoom(roomId: string): Promise<void> {
    requirePathIds(roomId);
    const result = requireRecord(await this.call('closeRoom', { roomId }));
    if (result.closed !== true) throw new FirebaseRoomClientError('invalid-response');
  }

  async getIceServers(): Promise<MintedIceServers> {
    const response = parseIceServers(await this.call('getIceServers', {}));
    const normalized = normalizeIceServers(response.iceServers);
    const hasTurn = normalized.some((server) =>
      (typeof server.urls === 'string' ? [server.urls] : server.urls).some((url) => /^turns?:/i.test(url)));
    if (hasTurn !== response.turnAvailable || (hasTurn && (!response.expiresAt || response.expiresAt <= Date.now()))) {
      throw new FirebaseRoomClientError('invalid-response');
    }
    return { ...response, iceServers: toIceServerConfigs(normalized) };
  }

  watchMembers(
    roomId: string,
    listener: (event: FirebaseRoomMemberEvent) => void,
    onError: (error: Error) => void,
  ): () => void {
    requirePathIds(roomId);
    const members = ref(this.runtime.database, `rooms/${roomId}/members`);
    const offAdded = onChildAdded(members, (snapshot) => {
      const member = parseMember(snapshot);
      if (member && snapshot.key) listener({ type: 'added', uid: snapshot.key, member });
    }, onError);
    const offRemoved = onChildRemoved(members, (snapshot) => {
      const member = parseMember(snapshot);
      if (member && snapshot.key) listener({ type: 'removed', uid: snapshot.key, member });
    }, onError);
    return () => { offAdded(); offRemoved(); };
  }

  watchPresence(
    roomId: string,
    listener: (event: FirebaseRoomPresenceEvent) => void,
    onError: (error: Error) => void,
  ): () => void {
    requirePathIds(roomId);
    const presence = ref(this.runtime.database, `rooms/${roomId}/presence`);
    const offAdded = onChildAdded(presence, (snapshot) => {
      const value = parsePresence(snapshot);
      if (value && snapshot.key) listener({ type: 'added', uid: snapshot.key, presence: value });
    }, onError);
    const offChanged = onChildChanged(presence, (snapshot) => {
      const value = parsePresence(snapshot);
      if (value && snapshot.key) listener({ type: 'changed', uid: snapshot.key, presence: value });
    }, onError);
    const offRemoved = onChildRemoved(presence, (snapshot) => {
      if (snapshot.key && UID_PATTERN.test(snapshot.key)) listener({ type: 'removed', uid: snapshot.key });
    }, onError);
    return () => { offAdded(); offChanged(); offRemoved(); };
  }

  watchSignal(
    roomId: string,
    uid: string,
    kind: FirebaseSignalKind,
    listener: (value: string | null) => void,
    onError: (error: Error) => void,
  ): () => void {
    requirePathIds(roomId, uid);
    const path = `rooms/${roomId}/signals/${uid}/${kind}`;
    return onValue(ref(this.runtime.database, path), (snapshot) => {
      const value: unknown = snapshot.val();
      if (value === null || typeof value === 'string') listener(value);
      else onError(new FirebaseRoomClientError('invalid-signal'));
    }, onError);
  }

  async publishSignal(roomId: string, uid: string, kind: FirebaseSignalKind, signal: string, sessionId: string): Promise<void> {
    requirePathIds(roomId, uid);
    const parsed = parseLanSignal(signal, kind);
    if (!parsed.ok || parsed.value.sessionId !== sessionId) throw new FirebaseRoomClientError('invalid-signal');
    await set(ref(this.runtime.database, `rooms/${roomId}/signals/${uid}/${kind}`), signal);
  }

  async clearSignal(roomId: string, uid: string, kind: FirebaseSignalKind): Promise<void> {
    requirePathIds(roomId, uid);
    await remove(ref(this.runtime.database, `rooms/${roomId}/signals/${uid}/${kind}`));
  }

  async registerPresence(roomId: string): Promise<() => Promise<void>> {
    requirePathIds(roomId, this.uid);
    const presence = ref(this.runtime.database, `rooms/${roomId}/presence/${this.uid}`);
    const disconnect = onDisconnect(presence);
    await disconnect.remove();
    try {
      await set(presence, { connected: true, updatedAt: serverTimestamp() });
    } catch (error) {
      await disconnect.cancel().catch(() => undefined);
      throw error;
    }
    let active = true;
    return async () => {
      if (!active) return;
      active = false;
      await Promise.allSettled([disconnect.cancel(), remove(presence)]);
    };
  }

  private async call(name: string, data: Record<string, unknown>): Promise<unknown> {
    const callable = httpsCallable<Record<string, unknown>, unknown>(this.runtime.functions, name);
    const result = await callable(data);
    return result.data;
  }
}
