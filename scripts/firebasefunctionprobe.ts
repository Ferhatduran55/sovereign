/** Exercises room/invite lifecycle logic with an atomic in-memory RTDB stand-in; no Firebase project required. */
import { FirebaseRoomStore } from '../functions/src/firebaseRoomStore';
import {
  INVITE_LIFETIME_MS,
  MAX_GUESTS,
  ROOM_LIFETIME_MS,
  RoomService,
  RoomServiceError,
  hashInviteCode,
} from '../functions/src/roomService';
import type {
  InviteIndexRecord,
  RoomRecord,
  RoomServiceErrorCode,
  RoomStore,
  RoomTransactionResult,
} from '../functions/src/roomService';
import { RequestAuthError, requireAnonymousUid } from '../functions/src/requestAuth';

const SESSION_ID = '123e4567-e89b-12d3-a456-426614174000';
const checks: string[] = [];

function check(name: string, condition: boolean): void {
  if (!condition) throw new Error(`FAIL: ${name}`);
  checks.push(name);
}

function copy<T>(value: T): T {
  return structuredClone(value);
}

class MemoryRoomStore implements RoomStore {
  readonly rooms = new Map<string, RoomRecord>();
  readonly inviteIndexes = new Map<string, InviteIndexRecord>();

  async readRoom(roomId: string): Promise<RoomRecord | null> {
    const room = this.rooms.get(roomId);
    return room ? copy(room) : null;
  }

  async transactionRoom(
    roomId: string,
    update: (current: RoomRecord | null) => RoomRecord | null | undefined,
  ): Promise<RoomTransactionResult> {
    const stored = this.rooms.get(roomId);
    const current = stored ? copy(stored) : null;
    const next = update(current ? copy(current) : null);
    if (next === undefined) return { committed: false, value: current };
    if (next === null) {
      this.rooms.delete(roomId);
      return { committed: true, value: null };
    }
    this.rooms.set(roomId, copy(next));
    return { committed: true, value: copy(next) };
  }

  async reserveInviteIndex(hash: string, value: InviteIndexRecord): Promise<boolean> {
    if (this.inviteIndexes.has(hash)) return false;
    this.inviteIndexes.set(hash, copy(value));
    return true;
  }

  async readInviteIndex(hash: string): Promise<InviteIndexRecord | null> {
    const value = this.inviteIndexes.get(hash);
    return value ? copy(value) : null;
  }

  async markInviteConsumed(hash: string, roomId: string, uid: string, consumedAt: number): Promise<void> {
    const index = this.inviteIndexes.get(hash);
    if (!index || index.roomId !== roomId || (index.consumedBy && index.consumedBy !== uid)) {
      throw new Error('invite-index-consume-failed');
    }
    this.inviteIndexes.set(hash, { ...index, consumedBy: uid, consumedAt: index.consumedAt ?? consumedAt });
  }

  async removeInviteIndex(hash: string, expectedRoomId: string): Promise<void> {
    if (this.inviteIndexes.get(hash)?.roomId === expectedRoomId) this.inviteIndexes.delete(hash);
  }

  async listExpiredRooms(now: number, limit: number): Promise<Array<{ roomId: string }>> {
    return [...this.rooms.entries()]
      .filter(([, room]) => room.expiresAt <= now)
      .sort(([, left], [, right]) => left.expiresAt - right.expiresAt)
      .slice(0, limit)
      .map(([roomId]) => ({ roomId }));
  }

  async listExpiredInviteIndexes(now: number, limit: number): Promise<Array<{ hash: string; value: InviteIndexRecord }>> {
    return [...this.inviteIndexes.entries()]
      .filter(([, value]) => value.expiresAt <= now)
      .sort(([, left], [, right]) => left.expiresAt - right.expiresAt)
      .slice(0, limit)
      .map(([hash, value]) => ({ hash, value: copy(value) }));
  }
}

function createHarness(store: MemoryRoomStore, clock: { now: number }) {
  let roomCounter = 0;
  let inviteCounter = 0;
  const service = new RoomService(store, {
    now: () => clock.now,
    createRoomId: () => `R${(++roomCounter).toString(36).padStart(23, '0')}`,
    createInviteCode: () => `I${(++inviteCounter).toString(36).padStart(31, '0')}`,
  });
  return service;
}

async function expectServiceError(run: () => Promise<unknown>, code: RoomServiceErrorCode): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (error) {
    return error instanceof RoomServiceError && error.code === code;
  }
}

function expectAuthError(run: () => unknown, code: 'unauthenticated' | 'permission-denied'): boolean {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof RequestAuthError && error.code === code;
  }
}

function createColdTransactionDatabase(initialValue: unknown): {
  database: ConstructorParameters<typeof FirebaseRoomStore>[0];
  readValue: () => unknown;
} {
  let storedValue = structuredClone(initialValue);
  const reference = {
    transaction: async (update: (current: unknown) => unknown) => {
      const provisional = update(null);
      if (provisional === undefined) {
        return { committed: false, snapshot: { val: () => structuredClone(storedValue) } };
      }
      if (provisional === null && storedValue !== null) {
        const replayed = update(structuredClone(storedValue));
        if (replayed === undefined) {
          return { committed: false, snapshot: { val: () => structuredClone(storedValue) } };
        }
        storedValue = structuredClone(replayed);
      } else {
        storedValue = structuredClone(provisional);
      }
      return { committed: true, snapshot: { val: () => structuredClone(storedValue) } };
    },
  };
  return {
    database: { ref: () => reference } as unknown as ConstructorParameters<typeof FirebaseRoomStore>[0],
    readValue: () => structuredClone(storedValue),
  };
}

async function probeColdTransactionRefresh(): Promise<void> {
  const roomId = 'R'.repeat(24);
  const hostUid = 'cold-cache-host';
  const now = 1_800_000_000_000;
  const existingRoom = {
    schemaVersion: 1,
    expiresAt: now + ROOM_LIFETIME_MS,
    meta: {
      hostUid,
      sessionId: SESSION_ID,
      state: 'open',
      createdAt: now,
      expiresAt: now + ROOM_LIFETIME_MS,
      maxGuests: MAX_GUESTS,
    },
    members: { [hostUid]: { role: 'host', joinedAt: now } },
    // RTDB omits this empty branch when it stores the room.
  };
  const hash = 'a'.repeat(64);
  const populated = createColdTransactionDatabase(existingRoom);
  const store = new FirebaseRoomStore(populated.database);
  let updaterCalls = 0;
  const result = await store.transactionRoom(roomId, (current) => {
    updaterCalls++;
    if (!current) return undefined;
    return {
      ...current,
      inviteHashes: { ...current.inviteHashes, [hash]: { createdAt: now, expiresAt: now + INVITE_LIFETIME_MS } },
    };
  });
  check('cold RTDB transaction refreshes a provisional null before applying an update',
    result.committed && updaterCalls === 2 && result.value?.inviteHashes[hash]?.createdAt === now &&
    (populated.readValue() as { inviteHashes?: Record<string, unknown> }).inviteHashes?.[hash] !== undefined);

  const missing = createColdTransactionDatabase(null);
  const missingResult = await new FirebaseRoomStore(missing.database).transactionRoom(roomId, (current) =>
    current ? current : undefined);
  check('cold RTDB transaction reports a confirmed missing node as uncommitted',
    !missingResult.committed && missingResult.value === null);
}

async function main(): Promise<void> {
  const anonymousUid = requireAnonymousUid({
    uid: 'anonymous-host-1',
    token: { firebase: { sign_in_provider: 'anonymous' } },
  });
  check('callable auth guard accepts a Firebase anonymous identity and rejects missing or permanent accounts',
    anonymousUid === 'anonymous-host-1' &&
    expectAuthError(() => requireAnonymousUid(null), 'unauthenticated') &&
    expectAuthError(() => requireAnonymousUid({ uid: 'account', token: { firebase: { sign_in_provider: 'google.com' } } }), 'permission-denied') &&
    expectAuthError(() => requireAnonymousUid({ uid: 'bad.uid', token: { firebase: { sign_in_provider: 'anonymous' } } }), 'permission-denied'));

  await probeColdTransactionRefresh();

  const store = new MemoryRoomStore();
  const clock = { now: 1_800_000_000_000 };
  const service = createHarness(store, clock);
  const created = await service.createRoom(anonymousUid, SESSION_ID);
  const createdRoom = store.rooms.get(created.roomId);
  const createdHash = hashInviteCode(created.inviteCode);
  check('room creation binds the host and session, sets server-side limits/expiry, and returns one high-entropy invite',
    !!createdRoom && createdRoom.meta.hostUid === anonymousUid && createdRoom.meta.sessionId === SESSION_ID &&
    createdRoom.meta.maxGuests === MAX_GUESTS && createdRoom.expiresAt === clock.now + ROOM_LIFETIME_MS &&
    created.inviteExpiresAt === clock.now + INVITE_LIFETIME_MS && /^[A-Za-z0-9_-]{32}$/.test(created.inviteCode));
  check('only the invite hash is stored; the raw one-use code is never persisted in room or index data',
    !!createdRoom && createdHash.length === 64 &&
    !JSON.stringify(createdRoom).includes(created.inviteCode) &&
    !JSON.stringify(store.inviteIndexes.get(createdHash)).includes(created.inviteCode));
  check('room creation rejects a malformed session identifier',
    await expectServiceError(() => service.createRoom(anonymousUid, 'not-a-session'), 'invalid-argument'));
  check('only the authenticated host can mint additional invites',
    await expectServiceError(() => service.createInvite(created.roomId, 'other-user'), 'permission-denied'));

  const joined = await service.joinByInvite(created.inviteCode, 'anonymous-guest-1');
  const afterJoin = store.rooms.get(created.roomId);
  check('invite consumption atomically adds a guest and returns only control-plane room metadata',
    joined.roomId === created.roomId && joined.sessionId === SESSION_ID && joined.hostUid === anonymousUid &&
    joined.role === 'guest' && !joined.alreadyMember && afterJoin?.members['anonymous-guest-1']?.role === 'guest' &&
    afterJoin.inviteHashes[createdHash]?.consumedBy === 'anonymous-guest-1' &&
    store.inviteIndexes.get(createdHash)?.consumedBy === 'anonymous-guest-1');
  const indexMirror = store.inviteIndexes.get(createdHash);
  if (indexMirror) {
    const unconsumedIndex = { ...indexMirror };
    delete unconsumedIndex.consumedBy;
    delete unconsumedIndex.consumedAt;
    store.inviteIndexes.set(createdHash, unconsumedIndex);
  }
  const retry = await service.joinByInvite(created.inviteCode, 'anonymous-guest-1');
  check('same-UID retries are idempotent and repair the invite-index mirror; a different UID cannot replay',
    retry.alreadyMember && store.inviteIndexes.get(createdHash)?.consumedBy === 'anonymous-guest-1' &&
    await expectServiceError(() => service.joinByInvite(created.inviteCode, 'anonymous-guest-2'), 'failed-precondition') &&
    Object.values(store.rooms.get(created.roomId)?.members ?? {}).filter((member) => member.role === 'guest').length === 1);
  const resumed = await service.resumeRoom(created.roomId, 'anonymous-guest-1');
  check('an admitted guest can resume without an invite while a non-member cannot claim the room',
    resumed.alreadyMember && resumed.roomId === created.roomId &&
    await expectServiceError(() => service.resumeRoom(created.roomId, 'anonymous-guest-2'), 'permission-denied'));

  const capacityStore = new MemoryRoomStore();
  const capacityClock = { now: 1_800_100_000_000 };
  const capacityService = createHarness(capacityStore, capacityClock);
  const capacityRoom = await capacityService.createRoom('capacity-host', SESSION_ID);
  const capacityCodes = [capacityRoom.inviteCode];
  for (let index = 1; index < MAX_GUESTS; index++) {
    capacityCodes.push((await capacityService.createInvite(capacityRoom.roomId, 'capacity-host')).inviteCode);
  }
  check('host cannot reserve more active invite slots than five guests; failed minting leaves no orphan index',
    capacityCodes.length === MAX_GUESTS &&
    await expectServiceError(() => capacityService.createInvite(capacityRoom.roomId, 'capacity-host'), 'resource-exhausted') &&
    capacityStore.inviteIndexes.size === MAX_GUESTS &&
    Object.keys(capacityStore.rooms.get(capacityRoom.roomId)?.inviteHashes ?? {}).length === MAX_GUESTS);

  const forcedExtraCode = 'Z'.repeat(32);
  const forcedExtraHash = hashInviteCode(forcedExtraCode);
  const capacityRecord = capacityStore.rooms.get(capacityRoom.roomId);
  if (!capacityRecord) throw new Error('capacity room missing');
  capacityRecord.inviteHashes[forcedExtraHash] = { createdAt: capacityClock.now, expiresAt: capacityClock.now + INVITE_LIFETIME_MS };
  capacityStore.inviteIndexes.set(forcedExtraHash, {
    roomId: capacityRoom.roomId,
    createdAt: capacityClock.now,
    expiresAt: capacityClock.now + INVITE_LIFETIME_MS,
  });
  const capacityAttempts = await Promise.allSettled([
    ...capacityCodes.map((code, index) => capacityService.joinByInvite(code, `capacity-guest-${index}`)),
    capacityService.joinByInvite(forcedExtraCode, 'capacity-guest-overflow'),
  ]);
  const admittedCount = capacityAttempts.filter((result) => result.status === 'fulfilled').length;
  const fullRoom = capacityStore.rooms.get(capacityRoom.roomId);
  check('concurrent invite joins never exceed five guests, even with an extra valid-looking index entry',
    admittedCount === MAX_GUESTS &&
    Object.values(fullRoom?.members ?? {}).filter((member) => member.role === 'guest').length === MAX_GUESTS &&
    capacityAttempts.some((result) => result.status === 'rejected' && result.reason instanceof RoomServiceError && result.reason.code === 'resource-exhausted'));

  const raceStore = new MemoryRoomStore();
  const raceClock = { now: 1_800_200_000_000 };
  const raceService = createHarness(raceStore, raceClock);
  const raceRoom = await raceService.createRoom('race-host', SESSION_ID);
  const raceResults = await Promise.allSettled([
    raceService.joinByInvite(raceRoom.inviteCode, 'race-guest-a'),
    raceService.joinByInvite(raceRoom.inviteCode, 'race-guest-b'),
  ]);
  check('simultaneous redemption of a single invite admits exactly one different anonymous UID',
    raceResults.filter((result) => result.status === 'fulfilled').length === 1 &&
    raceResults.filter((result) => result.status === 'rejected' && result.reason instanceof RoomServiceError && result.reason.code === 'failed-precondition').length === 1);

  const leaveStore = new MemoryRoomStore();
  const leaveClock = { now: 1_800_300_000_000 };
  const leaveService = createHarness(leaveStore, leaveClock);
  const leaveRoom = await leaveService.createRoom('leave-host', SESSION_ID);
  await leaveService.joinByInvite(leaveRoom.inviteCode, 'leaving-guest');
  const leaveResult = await leaveService.leaveRoom(leaveRoom.roomId, 'leaving-guest');
  check('guest leave releases capacity but does not recycle its consumed invite; host must close rather than leave',
    leaveResult.left &&
    await expectServiceError(() => leaveService.joinByInvite(leaveRoom.inviteCode, 'leaving-guest'), 'failed-precondition') &&
    !(await leaveService.leaveRoom(leaveRoom.roomId, 'not-a-member')).left &&
    await expectServiceError(() => leaveService.leaveRoom(leaveRoom.roomId, 'leave-host'), 'failed-precondition') &&
    (await leaveService.createInvite(leaveRoom.roomId, 'leave-host')).inviteCode.length === 32);

  const heartbeatStore = new MemoryRoomStore();
  const heartbeatClock = { now: 1_800_400_000_000 };
  const heartbeatService = createHarness(heartbeatStore, heartbeatClock);
  const heartbeatRoom = await heartbeatService.createRoom('heartbeat-host', SESSION_ID);
  heartbeatClock.now += ROOM_LIFETIME_MS - 2 * 60 * 60 * 1_000;
  const renewed = await heartbeatService.heartbeatRoom(heartbeatRoom.roomId, 'heartbeat-host');
  const firstRenewal = renewed.expiresAt;
  heartbeatClock.now += 60_000;
  const noOpRenewal = await heartbeatService.heartbeatRoom(heartbeatRoom.roomId, 'heartbeat-host');
  check('host-only heartbeat extends the 24-hour lease and avoids excess writes inside the refresh window',
    firstRenewal === heartbeatClock.now - 60_000 + ROOM_LIFETIME_MS && noOpRenewal.expiresAt === firstRenewal &&
    await expectServiceError(() => heartbeatService.heartbeatRoom(heartbeatRoom.roomId, 'heartbeat-guest'), 'permission-denied'));

  const expiryStore = new MemoryRoomStore();
  const expiryClock = { now: 1_800_500_000_000 };
  const expiryService = createHarness(expiryStore, expiryClock);
  const expiringRoom = await expiryService.createRoom('expiry-host', SESSION_ID);
  expiryClock.now += INVITE_LIFETIME_MS + 1;
  check('expired invites are rejected and bounded cleanup removes their index and room-side hash',
    await expectServiceError(() => expiryService.joinByInvite(expiringRoom.inviteCode, 'expired-guest'), 'failed-precondition'));
  const inviteCleanup = await expiryService.cleanupExpired();
  check('scheduled cleanup prunes an expired invite while preserving its still-live room',
    inviteCleanup.roomsRemoved === 0 && inviteCleanup.invitesRemoved === 1 &&
    !expiryStore.inviteIndexes.has(hashInviteCode(expiringRoom.inviteCode)) &&
    !expiryStore.rooms.get(expiringRoom.roomId)?.inviteHashes[hashInviteCode(expiringRoom.inviteCode)]);

  const roomCleanupStore = new MemoryRoomStore();
  const roomCleanupClock = { now: 1_800_600_000_000 };
  const roomCleanupService = createHarness(roomCleanupStore, roomCleanupClock);
  const expiredRoom = await roomCleanupService.createRoom('cleanup-host', SESSION_ID);
  const oldHash = hashInviteCode(expiredRoom.inviteCode);
  roomCleanupClock.now += ROOM_LIFETIME_MS + 1;
  const liveRoom = await roomCleanupService.createRoom('cleanup-host-2', SESSION_ID);
  const roomCleanup = await roomCleanupService.cleanupExpired();
  check('scheduled cleanup removes expired rooms and all their invite indexes without touching live rooms',
    roomCleanup.roomsRemoved === 1 && !roomCleanupStore.rooms.has(expiredRoom.roomId) &&
    !roomCleanupStore.inviteIndexes.has(oldHash) && roomCleanupStore.rooms.has(liveRoom.roomId));

  const closeStore = new MemoryRoomStore();
  const closeClock = { now: 1_800_700_000_000 };
  const closeService = createHarness(closeStore, closeClock);
  const closeRoom = await closeService.createRoom('close-host', SESSION_ID);
  check('only the host may close a room; host close removes the room and its invitation index',
    await expectServiceError(() => closeService.closeRoom(closeRoom.roomId, 'close-guest'), 'permission-denied') &&
    (await closeService.closeRoom(closeRoom.roomId, 'close-host')).closed &&
    !closeStore.rooms.has(closeRoom.roomId) && !closeStore.inviteIndexes.has(hashInviteCode(closeRoom.inviteCode)));

  check('invite SHA-256 keys are fixed-length lowercase hex and invalid codes fail before database lookup',
    /^[a-f0-9]{64}$/.test(hashInviteCode(created.inviteCode)) &&
    await expectServiceError(() => service.joinByInvite('short-code', 'another-guest'), 'invalid-argument'));

  console.log(`FIREBASE FUNCTIONS PROBE: PASS (${checks.length} checks)`);
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
