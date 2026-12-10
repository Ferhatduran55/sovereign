import { createHash, randomBytes } from 'node:crypto';

export const MAX_GUESTS = 5;
export const ROOM_LIFETIME_MS = 24 * 60 * 60 * 1_000;
export const INVITE_LIFETIME_MS = 30 * 60 * 1_000;
export const ROOM_HEARTBEAT_REFRESH_WINDOW_MS = 60 * 60 * 1_000;
export const MAX_INVITES_PER_ROOM = 100;
export const CLEANUP_BATCH_SIZE = 100;

const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const SESSION_ID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export type RoomServiceErrorCode =
  | 'invalid-argument'
  | 'permission-denied'
  | 'not-found'
  | 'failed-precondition'
  | 'resource-exhausted';

export class RoomServiceError extends Error {
  constructor(readonly code: RoomServiceErrorCode, message: string = code) {
    super(message);
    this.name = 'RoomServiceError';
  }
}

export interface RoomMember {
  role: 'host' | 'guest';
  joinedAt: number;
}

export interface RoomInviteHash {
  createdAt: number;
  expiresAt: number;
  consumedBy?: string;
  consumedAt?: number;
}

export interface RoomSignalRecord {
  offer?: string;
  answer?: string;
}

export interface RoomPresenceRecord {
  connected: true;
  updatedAt: number;
}

export interface RoomRecord {
  schemaVersion: 1;
  expiresAt: number;
  meta: {
    hostUid: string;
    sessionId: string;
    state: 'open';
    createdAt: number;
    expiresAt: number;
    maxGuests: number;
  };
  members: Record<string, RoomMember>;
  /** Invite hashes are server-only and are never included in client-facing room projections. */
  inviteHashes: Record<string, RoomInviteHash>;
  /** Guest-scoped signaling and advisory presence are deliberately separate from game state. */
  signals?: Record<string, RoomSignalRecord>;
  presence?: Record<string, RoomPresenceRecord>;
}

export interface InviteIndexRecord {
  roomId: string;
  createdAt: number;
  expiresAt: number;
  /** Mirrors the authoritative consumption stored transactionally inside the room record. */
  consumedBy?: string;
  consumedAt?: number;
}

export interface RoomTransactionResult {
  committed: boolean;
  value: RoomRecord | null;
}

export interface RoomStore {
  readRoom(roomId: string): Promise<RoomRecord | null>;
  transactionRoom(
    roomId: string,
    update: (current: RoomRecord | null) => RoomRecord | null | undefined,
  ): Promise<RoomTransactionResult>;
  reserveInviteIndex(hash: string, value: InviteIndexRecord): Promise<boolean>;
  readInviteIndex(hash: string): Promise<InviteIndexRecord | null>;
  markInviteConsumed(hash: string, roomId: string, uid: string, consumedAt: number): Promise<void>;
  removeInviteIndex(hash: string, expectedRoomId: string): Promise<void>;
  listExpiredRooms(now: number, limit: number): Promise<Array<{ roomId: string }>>;
  listExpiredInviteIndexes(now: number, limit: number): Promise<Array<{ hash: string; value: InviteIndexRecord }>>;
}

export interface RoomServiceOptions {
  now?: () => number;
  createRoomId?: () => string;
  createInviteCode?: () => string;
}

export interface CreatedRoom {
  roomId: string;
  sessionId: string;
  inviteCode: string;
  roomExpiresAt: number;
  inviteExpiresAt: number;
  maxGuests: number;
}

export interface CreatedInvite {
  inviteCode: string;
  expiresAt: number;
}

export interface JoinedRoom {
  roomId: string;
  sessionId: string;
  hostUid: string;
  role: 'guest';
  roomExpiresAt: number;
  alreadyMember: boolean;
}

function randomToken(bytes: number): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashInviteCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

function validateUid(uid: string): void {
  if (typeof uid !== 'string' || !UID_PATTERN.test(uid)) throw new RoomServiceError('permission-denied', 'invalid-authenticated-uid');
}

function validateRoomId(roomId: string): void {
  if (typeof roomId !== 'string' || !ROOM_ID_PATTERN.test(roomId)) throw new RoomServiceError('invalid-argument', 'invalid-room-id');
}

function guestLimit(room: RoomRecord): number {
  const configured = Number.isSafeInteger(room.meta.maxGuests) ? room.meta.maxGuests : MAX_GUESTS;
  return Math.max(0, Math.min(MAX_GUESTS, configured));
}

function countGuests(room: RoomRecord): number {
  return Object.values(room.members ?? {}).filter((member) => member?.role === 'guest').length;
}

function isExpiredInvite(invite: RoomInviteHash, now: number): boolean {
  return !Number.isSafeInteger(invite.expiresAt) || invite.expiresAt <= now;
}

function activeUnconsumedInvites(invites: Record<string, RoomInviteHash>, now: number): number {
  return Object.values(invites).filter((invite) =>
    !isExpiredInvite(invite, now) && invite.consumedBy === undefined && invite.consumedAt === undefined).length;
}

function roomJoinResult(roomId: string, room: RoomRecord, alreadyMember: boolean): JoinedRoom {
  return {
    roomId,
    sessionId: room.meta.sessionId,
    hostUid: room.meta.hostUid,
    role: 'guest',
    roomExpiresAt: room.expiresAt,
    alreadyMember,
  };
}

/** Server-owned invite/room lifecycle. All security-sensitive membership changes use RTDB transactions. */
export class RoomService {
  private readonly nowProvider: () => number;
  private readonly roomIdFactory: () => string;
  private readonly inviteCodeFactory: () => string;

  constructor(private readonly store: RoomStore, options: RoomServiceOptions = {}) {
    this.nowProvider = options.now ?? Date.now;
    this.roomIdFactory = options.createRoomId ?? (() => randomToken(18));
    this.inviteCodeFactory = options.createInviteCode ?? (() => randomToken(24));
  }

  async createRoom(uid: string, sessionId: string): Promise<CreatedRoom> {
    validateUid(uid);
    if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
      throw new RoomServiceError('invalid-argument', 'invalid-session-id');
    }
    const createdAt = this.readNow();
    const expiresAt = createdAt + ROOM_LIFETIME_MS;

    for (let attempt = 0; attempt < 4; attempt++) {
      const roomId = this.roomIdFactory();
      if (!ROOM_ID_PATTERN.test(roomId)) throw new Error('room-id-generator-returned-invalid-value');
      const room: RoomRecord = {
        schemaVersion: 1,
        expiresAt,
        meta: { hostUid: uid, sessionId, state: 'open', createdAt, expiresAt, maxGuests: MAX_GUESTS },
        members: { [uid]: { role: 'host', joinedAt: createdAt } },
        inviteHashes: {},
      };
      const result = await this.store.transactionRoom(roomId, (current) => current === null ? room : undefined);
      if (!result.committed) continue;

      try {
        const invite = await this.createInvite(roomId, uid);
        return {
          roomId,
          sessionId,
          inviteCode: invite.inviteCode,
          roomExpiresAt: expiresAt,
          inviteExpiresAt: invite.expiresAt,
          maxGuests: MAX_GUESTS,
        };
      } catch (error) {
        await this.deleteRoom(roomId, uid).catch(() => undefined);
        throw error;
      }
    }
    throw new RoomServiceError('resource-exhausted', 'room-id-collision');
  }

  /** Mints one invite and reserves one of the room's five guest slots until use or expiry. */
  async createInvite(roomId: string, uid: string): Promise<CreatedInvite> {
    validateRoomId(roomId);
    validateUid(uid);
    const initialRoom = await this.store.readRoom(roomId);
    if (!initialRoom) throw new RoomServiceError('not-found', 'room-not-found');
    const initialNow = this.readNow();
    this.requireOpenHost(initialRoom, uid, initialNow);

    for (let attempt = 0; attempt < 5; attempt++) {
      const inviteCode = this.inviteCodeFactory();
      if (!INVITE_CODE_PATTERN.test(inviteCode)) throw new Error('invite-code-generator-returned-invalid-value');
      const hash = hashInviteCode(inviteCode);
      const now = this.readNow();
      const reservedExpiry = Math.min(initialRoom.expiresAt, now + INVITE_LIFETIME_MS);
      if (reservedExpiry <= now) throw new RoomServiceError('failed-precondition', 'room-expired');
      const reserved = await this.store.reserveInviteIndex(hash, {
        roomId,
        createdAt: now,
        expiresAt: reservedExpiry,
      });
      if (!reserved) continue;

      let failure: RoomServiceError | null = null;
      let hashCollision = false;
      let expiresAt = reservedExpiry;
      try {
        const result = await this.store.transactionRoom(roomId, (current) => {
          failure = null;
          hashCollision = false;
          if (!current) {
            failure = new RoomServiceError('not-found', 'room-not-found');
            return undefined;
          }
          if (current.meta.hostUid !== uid) {
            failure = new RoomServiceError('permission-denied', 'room-host-required');
            return undefined;
          }
          if (current.meta.state !== 'open' || current.expiresAt <= now) {
            failure = new RoomServiceError('failed-precondition', 'room-not-open');
            return undefined;
          }

          const currentInvites = current.inviteHashes ?? {};
          if (Object.prototype.hasOwnProperty.call(currentInvites, hash)) {
            hashCollision = true;
            return undefined;
          }
          const retained: Record<string, RoomInviteHash> = {};
          for (const [oldHash, invite] of Object.entries(currentInvites)) {
            if (!isExpiredInvite(invite, now)) retained[oldHash] = invite;
          }
          if (Object.keys(retained).length >= MAX_INVITES_PER_ROOM) {
            failure = new RoomServiceError('resource-exhausted', 'room-invite-limit-reached');
            return undefined;
          }
          const active = activeUnconsumedInvites(retained, now);
          if (countGuests(current) + active >= guestLimit(current)) {
            failure = new RoomServiceError('resource-exhausted', 'room-capacity-reserved');
            return undefined;
          }
          expiresAt = Math.min(current.expiresAt, reservedExpiry);
          if (expiresAt <= now) {
            failure = new RoomServiceError('failed-precondition', 'room-expired');
            return undefined;
          }
          return {
            ...current,
            inviteHashes: { ...retained, [hash]: { createdAt: now, expiresAt } },
          };
        });
        if (result.committed) return { inviteCode, expiresAt };
        if (hashCollision) {
          await this.store.removeInviteIndex(hash, roomId);
          continue;
        }
        await this.store.removeInviteIndex(hash, roomId);
        throw failure ?? new RoomServiceError('failed-precondition', 'invite-reservation-aborted');
      } catch (error) {
        await this.store.removeInviteIndex(hash, roomId).catch(() => undefined);
        throw error;
      }
    }
    throw new RoomServiceError('resource-exhausted', 'invite-code-collision');
  }

  /** Consumes a one-use code and adds its anonymous UID in the same room transaction. */
  async joinByInvite(inviteCode: string, uid: string): Promise<JoinedRoom> {
    validateUid(uid);
    if (typeof inviteCode !== 'string' || !INVITE_CODE_PATTERN.test(inviteCode)) {
      throw new RoomServiceError('invalid-argument', 'invalid-invite-code');
    }
    const hash = hashInviteCode(inviteCode);
    const now = this.readNow();
    const inviteIndex = await this.store.readInviteIndex(hash);
    if (!inviteIndex) throw new RoomServiceError('not-found', 'invite-not-found');
    if (inviteIndex.expiresAt <= now) throw new RoomServiceError('failed-precondition', 'invite-expired');
    validateRoomId(inviteIndex.roomId);

    let failure: RoomServiceError | null = null;
    let alreadyMember = false;
    let repairConsumedIndex = false;
    const result = await this.store.transactionRoom(inviteIndex.roomId, (current) => {
      failure = null;
      alreadyMember = false;
      repairConsumedIndex = false;
      if (!current) {
        failure = new RoomServiceError('not-found', 'room-not-found');
        return undefined;
      }
      if (current.meta.state !== 'open' || current.expiresAt <= now) {
        failure = new RoomServiceError('failed-precondition', 'room-not-open');
        return undefined;
      }
      if (current.meta.hostUid === uid) {
        failure = new RoomServiceError('permission-denied', 'host-cannot-join-own-room');
        return undefined;
      }
      const existingMember = current.members?.[uid];
      if (existingMember?.role === 'guest') {
        alreadyMember = true;
        const priorInvite = current.inviteHashes?.[hash];
        repairConsumedIndex = priorInvite?.consumedBy === uid && priorInvite.consumedAt !== undefined;
        return undefined;
      }

      const invite = current.inviteHashes?.[hash];
      if (!invite || invite.expiresAt <= now) {
        failure = new RoomServiceError('failed-precondition', 'invite-expired-or-invalid');
        return undefined;
      }
      if (invite.consumedBy !== undefined || invite.consumedAt !== undefined) {
        failure = new RoomServiceError('failed-precondition', 'invite-already-used');
        return undefined;
      }
      if (countGuests(current) >= guestLimit(current)) {
        failure = new RoomServiceError('resource-exhausted', 'room-full');
        return undefined;
      }

      return {
        ...current,
        members: { ...current.members, [uid]: { role: 'guest', joinedAt: now } },
        inviteHashes: {
          ...current.inviteHashes,
          [hash]: { ...invite, consumedBy: uid, consumedAt: now },
        },
      };
    });

    if (!result.committed) {
      if (alreadyMember && result.value?.members[uid]?.role === 'guest') {
        if (repairConsumedIndex) await this.store.markInviteConsumed(hash, inviteIndex.roomId, uid, now);
        return roomJoinResult(inviteIndex.roomId, result.value, true);
      }
      throw failure ?? new RoomServiceError('failed-precondition', 'invite-transaction-aborted');
    }
    const room = result.value;
    if (!room) throw new RoomServiceError('failed-precondition', 'room-transaction-returned-empty');
    await this.store.markInviteConsumed(hash, inviteIndex.roomId, uid, now);
    return roomJoinResult(inviteIndex.roomId, room, false);
  }

  /** Reconnects an already-admitted guest without requiring an invite that may have expired. */
  async resumeRoom(roomId: string, uid: string): Promise<JoinedRoom> {
    validateRoomId(roomId);
    validateUid(uid);
    const now = this.readNow();
    let failure: RoomServiceError | null = null;
    let eligible = false;
    const result = await this.store.transactionRoom(roomId, (current) => {
      failure = null;
      eligible = false;
      if (!current) {
        failure = new RoomServiceError('not-found', 'room-not-found');
        return undefined;
      }
      if (current.meta.state !== 'open' || current.expiresAt <= now) {
        failure = new RoomServiceError('failed-precondition', 'room-not-open');
        return undefined;
      }
      if (current.members?.[uid]?.role !== 'guest') {
        failure = new RoomServiceError('permission-denied', 'guest-membership-required');
        return undefined;
      }
      eligible = true;
      return undefined;
    });
    if (eligible && result.value?.members[uid]?.role === 'guest' && result.value.expiresAt > now && result.value.meta.state === 'open') {
      return roomJoinResult(roomId, result.value, true);
    }
    throw failure ?? new RoomServiceError('failed-precondition', 'room-resume-aborted');
  }

  /** Host heartbeat extends the ephemeral room lease at most once per hour. */
  async heartbeatRoom(roomId: string, uid: string): Promise<{ expiresAt: number }> {
    validateRoomId(roomId);
    validateUid(uid);
    const now = this.readNow();
    let failure: RoomServiceError | null = null;
    let noChange = false;
    let expiresAt = 0;
    const result = await this.store.transactionRoom(roomId, (current) => {
      failure = null;
      noChange = false;
      if (!current) {
        failure = new RoomServiceError('not-found', 'room-not-found');
        return undefined;
      }
      if (current.meta.hostUid !== uid) {
        failure = new RoomServiceError('permission-denied', 'room-host-required');
        return undefined;
      }
      if (current.meta.state !== 'open' || current.expiresAt <= now) {
        failure = new RoomServiceError('failed-precondition', 'room-not-open');
        return undefined;
      }
      if (current.expiresAt - now > ROOM_LIFETIME_MS - ROOM_HEARTBEAT_REFRESH_WINDOW_MS) {
        noChange = true;
        expiresAt = current.expiresAt;
        return undefined;
      }
      expiresAt = now + ROOM_LIFETIME_MS;
      return {
        ...current,
        expiresAt,
        meta: { ...current.meta, expiresAt },
      };
    });
    if (!result.committed) {
      if (noChange && result.value) return { expiresAt: result.value.expiresAt };
      throw failure ?? new RoomServiceError('failed-precondition', 'heartbeat-transaction-aborted');
    }
    return { expiresAt };
  }

  /** Guests explicitly leaving release a roster slot; the consumed invite remains permanently spent. */
  async leaveRoom(roomId: string, uid: string): Promise<{ left: boolean }> {
    validateRoomId(roomId);
    validateUid(uid);
    const now = this.readNow();
    let failure: RoomServiceError | null = null;
    let notMember = false;
    const result = await this.store.transactionRoom(roomId, (current) => {
      failure = null;
      notMember = false;
      if (!current) {
        failure = new RoomServiceError('not-found', 'room-not-found');
        return undefined;
      }
      if (current.expiresAt <= now || current.meta.state !== 'open') {
        failure = new RoomServiceError('failed-precondition', 'room-not-open');
        return undefined;
      }
      const member = current.members?.[uid];
      if (!member) {
        notMember = true;
        return undefined;
      }
      if (member.role === 'host') {
        failure = new RoomServiceError('failed-precondition', 'host-must-close-room');
        return undefined;
      }
      const members = { ...current.members };
      delete members[uid];
      const next: RoomRecord = { ...current, members };
      if (current.signals) {
        next.signals = { ...current.signals };
        delete next.signals[uid];
      }
      if (current.presence) {
        next.presence = { ...current.presence };
        delete next.presence[uid];
      }
      return next;
    });
    if (!result.committed) {
      if (notMember) return { left: false };
      throw failure ?? new RoomServiceError('failed-precondition', 'leave-transaction-aborted');
    }
    return { left: true };
  }

  /** Host closure deletes the room and all invite indexes in one serialized room transaction. */
  async closeRoom(roomId: string, uid: string): Promise<{ closed: true }> {
    validateRoomId(roomId);
    validateUid(uid);
    let failure: RoomServiceError | null = null;
    let inviteHashes: string[] = [];
    const result = await this.store.transactionRoom(roomId, (current) => {
      failure = null;
      inviteHashes = [];
      if (!current) {
        failure = new RoomServiceError('not-found', 'room-not-found');
        return undefined;
      }
      if (current.meta.hostUid !== uid) {
        failure = new RoomServiceError('permission-denied', 'room-host-required');
        return undefined;
      }
      inviteHashes = Object.keys(current.inviteHashes ?? {});
      return null;
    });
    if (!result.committed) throw failure ?? new RoomServiceError('failed-precondition', 'close-transaction-aborted');
    await Promise.all(inviteHashes.map((hash) => this.store.removeInviteIndex(hash, roomId)));
    return { closed: true };
  }

  /** Scheduled cleanup uses conditional transactions so a concurrent host heartbeat cannot lose its room. */
  async cleanupExpired(): Promise<{ roomsRemoved: number; invitesRemoved: number }> {
    const now = this.readNow();
    let roomsRemoved = 0;
    let invitesRemoved = 0;
    const expiredRooms = await this.store.listExpiredRooms(now, CLEANUP_BATCH_SIZE);
    for (const { roomId } of expiredRooms) {
      let inviteHashes: string[] = [];
      const result = await this.store.transactionRoom(roomId, (current) => {
        inviteHashes = [];
        if (!current || current.expiresAt > now) return undefined;
        inviteHashes = Object.keys(current.inviteHashes ?? {});
        return null;
      });
      if (!result.committed) continue;
      roomsRemoved++;
      await Promise.all(inviteHashes.map((hash) => this.store.removeInviteIndex(hash, roomId)));
    }

    const expiredInvites = await this.store.listExpiredInviteIndexes(now, CLEANUP_BATCH_SIZE);
    for (const { hash, value } of expiredInvites) {
      await this.store.transactionRoom(value.roomId, (current) => {
        if (!current) return undefined;
        const invite = current.inviteHashes?.[hash];
        if (!invite || invite.expiresAt > now) return undefined;
        const inviteHashes = { ...current.inviteHashes };
        delete inviteHashes[hash];
        return { ...current, inviteHashes };
      });
      await this.store.removeInviteIndex(hash, value.roomId);
      invitesRemoved++;
    }
    return { roomsRemoved, invitesRemoved };
  }

  private async deleteRoom(roomId: string, uid: string): Promise<void> {
    let inviteHashes: string[] = [];
    const result = await this.store.transactionRoom(roomId, (current) => {
      if (!current || current.meta.hostUid !== uid) return undefined;
      inviteHashes = Object.keys(current.inviteHashes ?? {});
      return null;
    });
    if (result.committed) await Promise.all(inviteHashes.map((hash) => this.store.removeInviteIndex(hash, roomId)));
  }

  private requireOpenHost(room: RoomRecord, uid: string, now: number): void {
    if (room.meta.hostUid !== uid) throw new RoomServiceError('permission-denied', 'room-host-required');
    if (room.meta.state !== 'open' || room.expiresAt <= now) throw new RoomServiceError('failed-precondition', 'room-not-open');
  }

  private readNow(): number {
    const now = Math.floor(this.nowProvider());
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('invalid-server-clock');
    return now;
  }
}
