import type { Database, Reference } from 'firebase-admin/database';
import type { InviteIndexRecord, RoomRecord, RoomStore, RoomTransactionResult } from './roomService';

const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;
const SESSION_ID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRoomRecord(value: unknown): RoomRecord | null {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Number.isSafeInteger(value.expiresAt)) return null;
  if (!isRecord(value.meta) || !isRecord(value.members)) return null;
  const meta = value.meta;
  const members = value.members;
  // RTDB omits empty objects, so an unreserved room may have no inviteHashes node yet.
  const inviteHashes = value.inviteHashes === null || value.inviteHashes === undefined
    ? {}
    : isRecord(value.inviteHashes) ? value.inviteHashes : null;
  if (!inviteHashes) return null;
  const hostUid = meta.hostUid;
  if (typeof hostUid !== 'string' || !UID_PATTERN.test(hostUid) ||
      typeof meta.sessionId !== 'string' || !SESSION_ID_PATTERN.test(meta.sessionId) ||
      meta.state !== 'open' || !Number.isSafeInteger(meta.createdAt) ||
      !Number.isSafeInteger(meta.expiresAt) || meta.expiresAt !== value.expiresAt ||
      !Number.isSafeInteger(meta.maxGuests)) return null;
  for (const [uid, member] of Object.entries(members)) {
    if (!UID_PATTERN.test(uid) || !isRecord(member) || (member.role !== 'host' && member.role !== 'guest') || !Number.isSafeInteger(member.joinedAt)) return null;
  }
  const hostMember = members[hostUid];
  if (!isRecord(hostMember) || hostMember.role !== 'host') return null;
  for (const [hash, invite] of Object.entries(inviteHashes)) {
    if (!HASH_PATTERN.test(hash) || !isRecord(invite) || !Number.isSafeInteger(invite.createdAt) || !Number.isSafeInteger(invite.expiresAt) ||
        (invite.consumedBy !== undefined && (typeof invite.consumedBy !== 'string' || !UID_PATTERN.test(invite.consumedBy))) ||
        (invite.consumedAt !== undefined && !Number.isSafeInteger(invite.consumedAt))) return null;
  }
  if (value.signals !== undefined) {
    if (!isRecord(value.signals)) return null;
    for (const [uid, signals] of Object.entries(value.signals)) {
      if (!UID_PATTERN.test(uid) || !isRecord(members[uid]) || members[uid].role !== 'guest' || !isRecord(signals) ||
          Object.keys(signals).some((key) => key !== 'offer' && key !== 'answer') ||
          Object.values(signals).some((signal) => typeof signal !== 'string' || signal.length === 0 || signal.length > 65_536)) return null;
    }
  }
  if (value.presence !== undefined) {
    if (!isRecord(value.presence)) return null;
    for (const [uid, presence] of Object.entries(value.presence)) {
      if (!UID_PATTERN.test(uid) || !isRecord(members[uid]) || !isRecord(presence) ||
          Object.keys(presence).length !== 2 || presence.connected !== true || !Number.isSafeInteger(presence.updatedAt)) return null;
    }
  }
  return { ...value, inviteHashes } as unknown as RoomRecord;
}

function parseInviteIndex(value: unknown): InviteIndexRecord | null {
  if (!isRecord(value) || typeof value.roomId !== 'string' || !ROOM_ID_PATTERN.test(value.roomId) ||
      !Number.isSafeInteger(value.createdAt) || !Number.isSafeInteger(value.expiresAt) ||
      (value.consumedBy !== undefined && (typeof value.consumedBy !== 'string' || !UID_PATTERN.test(value.consumedBy))) ||
      (value.consumedAt !== undefined && !Number.isSafeInteger(value.consumedAt))) return null;
  return value as unknown as InviteIndexRecord;
}

/**
 * A cold RTDB transaction can call its updater with a local `null` before the server value arrives.
 * If an update callback uses `undefined` to abort on that provisional read, the server is never asked
 * for the authoritative value. Send a `null` write instead: a populated server node conflicts with its
 * hash and causes the SDK to replay the callback with that node. If the server also has no node, report
 * the no-op as uncommitted so callers can return their normal not-found result.
 */
async function transactionWithServerRefresh(
  reference: Reference,
  update: (current: unknown) => unknown | null | undefined,
) {
  let usedMissingFallback = false;
  let sawExistingValue = false;
  const result = await reference.transaction((current: unknown) => {
    if (current !== null && current !== undefined) sawExistingValue = true;
    const next = update(current);
    if ((current === null || current === undefined) && next === undefined) {
      usedMissingFallback = true;
      return null;
    }
    return next;
  }, undefined, false);
  const confirmedMissing = usedMissingFallback && !sawExistingValue && result.snapshot.val() === null;
  return { committed: result.committed && !confirmedMissing, snapshot: result.snapshot };
}

/** Admin-only RTDB adapter. Room membership and invite consumption share one transaction root. */
export class FirebaseRoomStore implements RoomStore {
  constructor(private readonly database: Database) {}

  async readRoom(roomId: string): Promise<RoomRecord | null> {
    const snapshot = await this.database.ref(`rooms/${roomId}`).get();
    return parseRoomRecord(snapshot.val());
  }

  async transactionRoom(
    roomId: string,
    update: (current: RoomRecord | null) => RoomRecord | null | undefined,
  ): Promise<RoomTransactionResult> {
    const result = await transactionWithServerRefresh(
      this.database.ref(`rooms/${roomId}`),
      (current: unknown) => update(parseRoomRecord(current)),
    );
    return { committed: result.committed, value: parseRoomRecord(result.snapshot.val()) };
  }

  async reserveInviteIndex(hash: string, value: InviteIndexRecord): Promise<boolean> {
    if (!HASH_PATTERN.test(hash)) throw new Error('invalid-invite-index-key');
    const result = await this.database.ref(`inviteIndex/${hash}`).transaction(
      (current: unknown) => current === null ? value : undefined,
      undefined,
      false,
    );
    return result.committed;
  }

  async readInviteIndex(hash: string): Promise<InviteIndexRecord | null> {
    if (!HASH_PATTERN.test(hash)) return null;
    const snapshot = await this.database.ref(`inviteIndex/${hash}`).get();
    return parseInviteIndex(snapshot.val());
  }

  async markInviteConsumed(hash: string, roomId: string, uid: string, consumedAt: number): Promise<void> {
    if (!HASH_PATTERN.test(hash) || !ROOM_ID_PATTERN.test(roomId)) throw new Error('invalid-invite-index-key');
    const result = await transactionWithServerRefresh(this.database.ref(`inviteIndex/${hash}`), (current: unknown) => {
      const index = parseInviteIndex(current);
      if (!index || index.roomId !== roomId || (index.consumedBy !== undefined && index.consumedBy !== uid)) return undefined;
      return { ...index, consumedBy: uid, consumedAt: index.consumedAt ?? consumedAt };
    });
    const index = parseInviteIndex(result.snapshot.val());
    if (!result.committed && !(index?.roomId === roomId && index.consumedBy === uid)) {
      throw new Error('invite-index-consume-failed');
    }
  }

  async removeInviteIndex(hash: string, expectedRoomId: string): Promise<void> {
    if (!HASH_PATTERN.test(hash) || !ROOM_ID_PATTERN.test(expectedRoomId)) return;
    await transactionWithServerRefresh(this.database.ref(`inviteIndex/${hash}`), (current: unknown) => {
      const index = parseInviteIndex(current);
      return index?.roomId === expectedRoomId ? null : undefined;
    });
  }

  async listExpiredRooms(now: number, limit: number): Promise<Array<{ roomId: string }>> {
    const snapshot = await this.database.ref('rooms').orderByChild('expiresAt').endAt(now).limitToFirst(limit).get();
    const expired: Array<{ roomId: string }> = [];
    snapshot.forEach((child) => {
      if (child.key && ROOM_ID_PATTERN.test(child.key) && parseRoomRecord(child.val())) expired.push({ roomId: child.key });
    });
    return expired;
  }

  async listExpiredInviteIndexes(now: number, limit: number): Promise<Array<{ hash: string; value: InviteIndexRecord }>> {
    const snapshot = await this.database.ref('inviteIndex').orderByChild('expiresAt').endAt(now).limitToFirst(limit).get();
    const expired: Array<{ hash: string; value: InviteIndexRecord }> = [];
    snapshot.forEach((child) => {
      const value = parseInviteIndex(child.val());
      if (child.key && HASH_PATTERN.test(child.key) && value && value.expiresAt <= now) {
        expired.push({ hash: child.key, value });
      }
    });
    return expired;
  }
}
