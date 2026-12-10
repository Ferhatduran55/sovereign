/**
 * Exercises callable auth, the Admin RTDB adapter, and member-scoped rules against the official suite.
 * Run: npm --prefix functions run build && npx firebase-tools emulators:exec --only auth,database,functions --project demo-sovereign-functions "npm run functionsemulatorprobe"
 */
import { deleteApp as deleteClientApp, initializeApp as initializeClientApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, inMemoryPersistence, initializeAuth, signInAnonymously } from 'firebase/auth';
import type { Auth } from 'firebase/auth';
import {
  connectDatabaseEmulator,
  get as clientGet,
  getDatabase as getClientDatabase,
  onDisconnect,
  ref as clientRef,
  serverTimestamp,
  set as clientSet,
} from 'firebase/database';
import type { Database as ClientDatabase } from 'firebase/database';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import type { Functions } from 'firebase/functions';
import { deleteApp as deleteAdminApp, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getDatabase as getAdminDatabase } from 'firebase-admin/database';
import { FirebaseRoomStore } from '../src/firebaseRoomStore';
import {
  MAX_GUESTS,
  RoomService,
  hashInviteCode,
} from '../src/roomService';
import { RequestAuthError, requireAnonymousUid } from '../src/requestAuth';

const PROJECT_ID = 'demo-sovereign-functions';
// Match Firebase CLI's default RTDB instance, where database.rules.json is loaded by the emulator.
const DATABASE_URL = `https://${PROJECT_ID}-default-rtdb.firebaseio.com`;
const SESSION_ID = '123e4567-e89b-12d3-a456-426614174000';
const checks: string[] = [];

interface EmulatorClient {
  app: ReturnType<typeof initializeClientApp>;
  auth: Auth;
  database: ClientDatabase;
  functions: Functions;
  uid: string | null;
}

interface CreatedRoom {
  roomId: string;
  sessionId: string;
  inviteCode: string;
  roomExpiresAt: number;
  inviteExpiresAt: number;
  maxGuests: number;
}

function check(name: string, condition: boolean): void {
  if (!condition) throw new Error(`FAIL: ${name}`);
  checks.push(name);
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('invalid-emulator-response');
  return value as Record<string, unknown>;
}

function readLoopbackEndpoint(envKey: string, fallback?: string): { host: string; port: number } {
  const raw = process.env[envKey] || fallback;
  if (!raw) throw new Error(`${envKey} is missing; start the Firebase Emulator Suite first.`);
  const endpoint = new URL(`http://${raw}`);
  const host = endpoint.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!['localhost', '127.0.0.1', '::1'].includes(host) || !endpoint.port) {
    throw new Error(`Refusing a non-loopback ${envKey} endpoint.`);
  }
  return { host, port: Number(endpoint.port) };
}

function callableErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error) || typeof error.code !== 'string') return null;
  return error.code.replace(/^functions\//, '');
}

async function expectCallableError(run: () => Promise<unknown>, code: string): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (error) {
    return callableErrorCode(error) === code;
  }
}

async function expectRulesDenied(run: () => Promise<unknown>, label = 'RTDB operation'): Promise<boolean> {
  try {
    const result = await run();
    const snapshotExists = typeof result === 'object' && result !== null && 'exists' in result &&
      typeof result.exists === 'function' ? result.exists() : undefined;
    console.warn(`Expected RTDB rules to deny ${label}, but the operation succeeded.`, { snapshotExists });
    return false;
  } catch (error) {
    const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
    const denied = /permission[-_ ]denied/i.test(`${code} ${message}`);
    if (!denied) console.warn(`Expected RTDB rules to deny ${label}, but got another error.`, { code, message });
    return denied;
  }
}

function checkAnonymousAuthGuard(): void {
  const accepted = requireAnonymousUid({ uid: 'anonymous-host', token: { firebase: { sign_in_provider: 'anonymous' } } });
  let missingRejected = false;
  let permanentRejected = false;
  let malformedRejected = false;
  try { requireAnonymousUid(null); } catch (error) { missingRejected = error instanceof RequestAuthError && error.code === 'unauthenticated'; }
  try { requireAnonymousUid({ uid: 'account', token: { firebase: { sign_in_provider: 'password' } } }); }
  catch (error) { permanentRejected = error instanceof RequestAuthError && error.code === 'permission-denied'; }
  try { requireAnonymousUid({ uid: 'bad.uid', token: { firebase: { sign_in_provider: 'anonymous' } } }); }
  catch (error) { malformedRejected = error instanceof RequestAuthError && error.code === 'permission-denied'; }
  check('anonymous auth guard accepts only anonymous provider identities with a safe UID',
    accepted === 'anonymous-host' && missingRejected && permanentRejected && malformedRejected);
}

function createEmulatorClient(
  name: string,
  databaseEndpoint: { host: string; port: number },
  authEndpoint: { host: string; port: number },
  functionsEndpoint: { host: string; port: number },
): EmulatorClient {
  const app = initializeClientApp({
    apiKey: 'demo-api-key',
    appId: `1:123456789:web:${name.replace(/[^a-z0-9]/gi, '')}`,
    projectId: PROJECT_ID,
    authDomain: `${PROJECT_ID}.firebaseapp.com`,
    databaseURL: DATABASE_URL,
  }, name);
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuthEmulator(auth, `http://${authEndpoint.host}:${authEndpoint.port}`, { disableWarnings: true });
  const database = getClientDatabase(app);
  connectDatabaseEmulator(database, databaseEndpoint.host, databaseEndpoint.port);
  const functions = getFunctions(app, 'europe-west1');
  connectFunctionsEmulator(functions, functionsEndpoint.host, functionsEndpoint.port);
  return { app, auth, database, functions, uid: null };
}

async function call(client: EmulatorClient, name: string, data: Record<string, unknown>): Promise<unknown> {
  const callable = httpsCallable<Record<string, unknown>, unknown>(client.functions, name);
  return (await callable(data)).data;
}

async function clearProbeData(database: ReturnType<typeof getAdminDatabase>): Promise<void> {
  await Promise.all([database.ref('rooms').remove(), database.ref('inviteIndex').remove()]);
}

async function main(): Promise<void> {
  const databaseEndpoint = readLoopbackEndpoint('FIREBASE_DATABASE_EMULATOR_HOST');
  const authEndpoint = readLoopbackEndpoint('FIREBASE_AUTH_EMULATOR_HOST');
  // The CLI exports Auth and Database endpoints to `emulators:exec`, but not the Functions endpoint.
  // Keep this fallback aligned with firebase.json's Functions Emulator port.
  const functionsEndpoint = readLoopbackEndpoint('FIREBASE_FUNCTIONS_EMULATOR_HOST', '127.0.0.1:5001');
  if (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== PROJECT_ID) {
    throw new Error(`Expected demo project ${PROJECT_ID}; got ${process.env.GCLOUD_PROJECT}.`);
  }

  const adminApp = initializeAdminApp({ projectId: PROJECT_ID, databaseURL: DATABASE_URL }, `admin-probe-${Date.now()}`);
  const adminDatabase = getAdminDatabase(adminApp);
  const store = new FirebaseRoomStore(adminDatabase);
  const clients: EmulatorClient[] = [];
  if (functionsEndpoint.port !== 5001) throw new Error(`Expected Functions Emulator on 5001, found ${functionsEndpoint.port}.`);
  const makeClient = (name: string): EmulatorClient => {
    const client = createEmulatorClient(name, databaseEndpoint, authEndpoint, functionsEndpoint);
    clients.push(client);
    return client;
  };

  try {
    await clearProbeData(adminDatabase);
    checkAnonymousAuthGuard();

    const adapterProbeService = new RoomService(store);
    let adapterProbeRoomId: string | null = null;
    try {
      const adapterProbeRoom = await adapterProbeService.createRoom('adapter-probe-host', SESSION_ID);
      adapterProbeRoomId = adapterProbeRoom.roomId;
      const roundTrip = await store.readRoom(adapterProbeRoom.roomId);
      check('FirebaseRoomStore round-trips a fresh room when RTDB omits its empty inviteHashes map',
        roundTrip !== null && roundTrip.meta.hostUid === 'adapter-probe-host' &&
        Object.keys(roundTrip.inviteHashes).length === 1);
    } finally {
      if (adapterProbeRoomId) {
        await adapterProbeService.closeRoom(adapterProbeRoomId, 'adapter-probe-host').catch(() => undefined);
      }
    }

    const host = makeClient('host');
    const guests = Array.from({ length: MAX_GUESTS }, (_, index) => makeClient(`guest-${index}`));
    const outsider = makeClient('outsider');
    const unauthenticated = makeClient('unauthenticated');
    const permanent = makeClient('permanent-account');
    const signInResults = await Promise.all([
      signInAnonymously(host.auth),
      ...guests.map((client) => signInAnonymously(client.auth)),
      signInAnonymously(outsider.auth),
    ]);
    host.uid = signInResults[0]!.user.uid;
    guests.forEach((client, index) => { client.uid = signInResults[index + 1]!.user.uid; });
    outsider.uid = signInResults[signInResults.length - 1]!.user.uid;
    await createUserWithEmailAndPassword(permanent.auth, 'beta-user@example.test', 'emulator-only-password');

    const turnConfig = requireRecord(await call(host, 'getIceServers', {}));
    check('authenticated callable returns bounded STUN-only ICE config when no TURN secret/provider is provisioned',
      turnConfig.turnAvailable === false && Array.isArray(turnConfig.iceServers) && turnConfig.iceServers.length === 1);
    check('unauthenticated and permanent-account callables are rejected by the deployed auth guard',
      await expectCallableError(() => call(unauthenticated, 'createRoom', { sessionId: SESSION_ID }), 'unauthenticated') &&
      await expectCallableError(() => call(permanent, 'createRoom', { sessionId: SESSION_ID }), 'permission-denied'));

    const created = requireRecord(await call(host, 'createRoom', { sessionId: SESSION_ID })) as unknown as CreatedRoom;
    const firstHash = hashInviteCode(created.inviteCode);
    const firstRoom = await store.readRoom(created.roomId);
    const firstIndex = await store.readInviteIndex(firstHash);
    check('callable room creation uses the authenticated host and stores only the invite hash',
      firstRoom?.meta.hostUid === host.uid && firstRoom.meta.sessionId === SESSION_ID &&
      created.roomExpiresAt === firstRoom.expiresAt && !!firstIndex &&
      !JSON.stringify({ room: firstRoom, index: firstIndex }).includes(created.inviteCode));

    const mintResults = await Promise.allSettled(
      Array.from({ length: MAX_GUESTS + 3 }, () => call(host, 'createInvite', { roomId: created.roomId })),
    );
    const minted = mintResults.flatMap((result) => result.status === 'fulfilled' ? [requireRecord(result.value)] : []);
    const expectedMintFailures = mintResults.every((result) => result.status === 'fulfilled' ||
      (result.status === 'rejected' && callableErrorCode(result.reason) === 'resource-exhausted'));
    const reservedRoom = await store.readRoom(created.roomId);
    check('concurrent Functions calls reserve exactly five guest slots in Admin RTDB transactions',
      minted.length === MAX_GUESTS - 1 && expectedMintFailures &&
      Object.keys(reservedRoom?.inviteHashes ?? {}).length === MAX_GUESTS &&
      (await adminDatabase.ref('inviteIndex').get()).numChildren() === MAX_GUESTS);

    const inviteCodes = [created.inviteCode, ...minted.map((invite) => String(invite.inviteCode))];
    const joinResults = await Promise.allSettled(inviteCodes.map((inviteCode, index) =>
      call(guests[index]!, 'joinByInvite', { inviteCode })));
    const joinedCount = joinResults.filter((result) => result.status === 'fulfilled').length;
    const joinedRoom = await store.readRoom(created.roomId);
    check('concurrent callable redemptions consume single-use invites and admit exactly five distinct UIDs',
      joinedCount === MAX_GUESTS &&
      Object.values(joinedRoom?.members ?? {}).filter((member) => member.role === 'guest').length === MAX_GUESTS &&
      inviteCodes.every((code) => joinedRoom?.inviteHashes[hashInviteCode(code)]?.consumedBy !== undefined));

    const resumed = requireRecord(await call(guests[0]!, 'resumeRoom', { roomId: created.roomId }));
    check('admitted guests can resume without their expired invite, while a non-member cannot claim membership',
      resumed.alreadyMember === true &&
      await expectCallableError(() => call(outsider, 'resumeRoom', { roomId: created.roomId }), 'permission-denied') &&
      await expectCallableError(() => call(outsider, 'joinByInvite', { inviteCode: created.inviteCode }), 'failed-precondition'));

    const members = await clientGet(clientRef(host.database, `rooms/${created.roomId}/members`));
    const ownMeta = await clientGet(clientRef(guests[0]!.database, `rooms/${created.roomId}/meta`));
    const ownMember = await clientGet(clientRef(guests[0]!.database, `rooms/${created.roomId}/members/${guests[0]!.uid}`));
    check('member-scoped rules let the host list every room member',
      Object.keys(members.val() ?? {}).length === MAX_GUESTS + 1);
    check('member-scoped rules let a guest read room metadata and its own membership',
      ownMeta.exists() && ownMember.exists());
    check('member-scoped rules deny a guest access to another guest membership',
      await expectRulesDenied(
        () => clientGet(clientRef(guests[0]!.database, `rooms/${created.roomId}/members/${guests[1]!.uid}`)),
        'a guest reading another guest membership',
      ));

    const offer = JSON.stringify({ version: 1, kind: 'offer', sessionId: SESSION_ID, sdp: 'v=0\r\ns=-\r\nt=0 0\r\n' });
    const answer = JSON.stringify({ version: 1, kind: 'answer', sessionId: SESSION_ID, sdp: 'v=0\r\ns=-\r\nt=0 0\r\n' });
    const offerPath = `rooms/${created.roomId}/signals/${guests[0]!.uid}/offer`;
    const answerPath = `rooms/${created.roomId}/signals/${guests[0]!.uid}/answer`;
    await clientSet(clientRef(host.database, offerPath), offer);
    const guestOffer = await clientGet(clientRef(guests[0]!.database, offerPath));
    await clientSet(clientRef(guests[0]!.database, answerPath), answer);
    const hostAnswer = await clientGet(clientRef(host.database, answerPath));
    check('only the room host writes offers, the assigned guest reads that offer and writes its answer, and the host reads it',
      guestOffer.val() === offer && hostAnswer.val() === answer &&
      await expectRulesDenied(() => clientGet(clientRef(guests[1]!.database, offerPath))) &&
      await expectRulesDenied(() => clientGet(clientRef(guests[0]!.database, answerPath))) &&
      await expectRulesDenied(() => clientSet(clientRef(guests[0]!.database, offerPath), offer)) &&
      await expectRulesDenied(() => clientSet(clientRef(host.database, answerPath), answer)));

    const presencePath = `rooms/${created.roomId}/presence/${guests[0]!.uid}`;
    await clientSet(clientRef(guests[0]!.database, presencePath), { connected: true, updatedAt: serverTimestamp() });
    const disconnect = onDisconnect(clientRef(guests[0]!.database, presencePath));
    await disconnect.remove();
    const hostPresence = await clientGet(clientRef(host.database, presencePath));
    check('presence is advisory and readable only to its owner and host; other guests cannot spoof it',
      hostPresence.child('connected').val() === true &&
      await expectRulesDenied(() => clientGet(clientRef(guests[1]!.database, presencePath))) &&
      await expectRulesDenied(() => clientSet(clientRef(guests[1]!.database, presencePath), { connected: true, updatedAt: serverTimestamp() })) &&
      await expectRulesDenied(() => clientSet(clientRef(guests[0]!.database, presencePath), {
        connected: true,
        updatedAt: serverTimestamp(),
        extra: 'not-allowed',
      })));

    const inviteIndexPath = `inviteIndex/${firstHash}`;
    const inviteHashPath = `rooms/${created.roomId}/inviteHashes/${firstHash}`;
    check('invite indexes, invite hashes, and arbitrary game-state paths remain client-inaccessible',
      await expectRulesDenied(() => clientGet(clientRef(host.database, inviteIndexPath))) &&
      await expectRulesDenied(() => clientGet(clientRef(guests[0]!.database, inviteHashPath))) &&
      await expectRulesDenied(() => clientSet(clientRef(host.database, `rooms/${created.roomId}/gameState`), { tick: 1 })) &&
      await expectRulesDenied(() => clientGet(clientRef(unauthenticated.database, `rooms/${created.roomId}/meta`))));

    const heartbeat = requireRecord(await call(host, 'heartbeatRoom', { roomId: created.roomId }));
    check('only the authenticated host can refresh the room lease',
      Number.isSafeInteger(heartbeat.expiresAt) &&
      await expectCallableError(() => call(guests[0]!, 'heartbeatRoom', { roomId: created.roomId }), 'permission-denied'));

    const firstGuestUid = guests[0]!.uid;
    if (firstGuestUid === null) throw new Error('missing-guest-uid');
    const leave = requireRecord(await call(guests[0]!, 'leaveRoom', { roomId: created.roomId }));
    const afterLeave = await store.readRoom(created.roomId);
    check('guest leave removes membership, signaling and presence without making its consumed invite reusable',
      leave.left === true && !afterLeave?.members[firstGuestUid] && !afterLeave?.signals?.[firstGuestUid] &&
      !afterLeave?.presence?.[firstGuestUid] &&
      await expectCallableError(() => call(guests[0]!, 'joinByInvite', { inviteCode: created.inviteCode }), 'failed-precondition') &&
      await expectCallableError(() => call(guests[0]!, 'resumeRoom', { roomId: created.roomId }), 'permission-denied'));

    await clearProbeData(adminDatabase);
    const expiringRoom = requireRecord(await call(host, 'createRoom', { sessionId: '123e4567-e89b-12d3-a456-426614174001' })) as unknown as CreatedRoom;
    const expiringHash = hashInviteCode(expiringRoom.inviteCode);
    const expiration = Date.now() - 1;
    await adminDatabase.ref(`rooms/${expiringRoom.roomId}`).update({
      expiresAt: expiration,
      'meta/expiresAt': expiration,
      [`inviteHashes/${expiringHash}/expiresAt`]: expiration,
    });
    await adminDatabase.ref(`inviteIndex/${expiringHash}/expiresAt`).set(expiration);
    check('expired invitations are rejected by the callable before a guest can be admitted',
      await expectCallableError(() => call(outsider, 'joinByInvite', { inviteCode: expiringRoom.inviteCode }), 'failed-precondition'));
    const cleanup = new RoomService(store, { now: () => Date.now() + 1 }).cleanupExpired();
    const cleanupResult = await cleanup;
    check('bounded expiry cleanup queries the real RTDB index and removes expired room and invite data',
      cleanupResult.roomsRemoved === 1 && (await store.readRoom(expiringRoom.roomId)) === null &&
      (await store.readInviteIndex(expiringHash)) === null);

    await clearProbeData(adminDatabase);
    const closeRoom = requireRecord(await call(host, 'createRoom', { sessionId: '123e4567-e89b-12d3-a456-426614174002' })) as unknown as CreatedRoom;
    const closeHash = hashInviteCode(closeRoom.inviteCode);
    check('only the authenticated host may close a room; close removes its room and invite index',
      await expectCallableError(() => call(outsider, 'closeRoom', { roomId: closeRoom.roomId }), 'permission-denied'));
    const closed = requireRecord(await call(host, 'closeRoom', { roomId: closeRoom.roomId }));
    check('host close removes all stored control-plane data',
      closed.closed === true && (await store.readRoom(closeRoom.roomId)) === null &&
      (await store.readInviteIndex(closeHash)) === null);

    console.log(`FIREBASE EMULATOR PROBE: PASS (${checks.length} checks)`);
  } finally {
    await Promise.allSettled([
      ...clients.map((client) => deleteClientApp(client.app)),
      deleteAdminApp(adminApp),
    ]);
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
