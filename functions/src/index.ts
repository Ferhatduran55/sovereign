import { createHmac } from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { logger } from 'firebase-functions';
import { defineSecret, defineString } from 'firebase-functions/params';
import { setGlobalOptions } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { FirebaseRoomStore } from './firebaseRoomStore';
import { RequestAuthError, requireAnonymousUid } from './requestAuth';
import { RoomService, RoomServiceError } from './roomService';

const FUNCTION_REGION = 'europe-west1';
const TURN_URLS = defineString('TURN_URLS', { default: '' });
const TURN_SHARED_SECRET = defineSecret('TURN_SHARED_SECRET');
const STUN_URL = 'stun:stun.l.google.com:19302';
setGlobalOptions({ region: FUNCTION_REGION, maxInstances: 10, memory: '256MiB', timeoutSeconds: 30 });

if (getApps().length === 0) initializeApp();
const roomService = new RoomService(new FirebaseRoomStore(getDatabase()));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readInput(value: unknown, expectedField: string): Record<string, unknown> {
  if (!isRecord(value) || Object.keys(value).length !== 1 || !Object.prototype.hasOwnProperty.call(value, expectedField)) {
    throw new HttpsError('invalid-argument', 'Invalid request data.');
  }
  return value;
}

function readStringField(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new HttpsError('invalid-argument', `Invalid ${field}.`);
  }
  return value;
}

function isValidTurnUrl(value: string): boolean {
  const match = /^(turns?):([a-z0-9.-]+)(?::([0-9]{1,5}))?(?:\?transport=(udp|tcp))?$/i.exec(value);
  if (!match || (match[3] && (Number(match[3]) < 1 || Number(match[3]) > 65_535))) return false;
  if (match[1].toLowerCase() === 'turns' && match[4]?.toLowerCase() === 'udp') return false;
  return match[2].split('.').every((label) => label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label));
}

function readTurnUrls(): string[] {
  const raw = TURN_URLS.value().trim();
  if (!raw) return [];
  const urls = raw.split(',').map((url) => url.trim());
  if (urls.length > 8 || urls.some((url) => !isValidTurnUrl(url))) {
    throw new HttpsError('failed-precondition', 'TURN relay configuration is invalid.');
  }
  return urls;
}

async function protect<T>(operation: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    if (error instanceof RequestAuthError || error instanceof RoomServiceError) {
      throw new HttpsError(error.code, error.message);
    }
    logger.error('Remote room operation failed.', {
      operation,
      errorName: error instanceof Error ? error.name : 'unknown',
    });
    throw new HttpsError('internal', 'Remote room operation failed.');
  }
}

/** Mints one-hour Coturn REST credentials; the shared secret remains in Cloud Secret Manager. */
export const getIceServers = onCall({ secrets: [TURN_SHARED_SECRET] }, async (request) => protect('getIceServers', async () => {
  requireAnonymousUid(request.auth);
  const turnUrls = readTurnUrls();
  if (turnUrls.length === 0) return { iceServers: [{ urls: STUN_URL }], turnAvailable: false, expiresAt: null };
  let sharedSecret = '';
  try {
    sharedSecret = TURN_SHARED_SECRET.value();
  } catch {
    throw new HttpsError('failed-precondition', 'TURN shared secret is not configured.');
  }
  if (!sharedSecret) throw new HttpsError('failed-precondition', 'TURN shared secret is not configured.');
  const expiresAt = Math.floor(Date.now() / 1_000) + 3_600;
  const username = `${expiresAt}:${request.auth!.uid}`;
  const credential = createHmac('sha1', sharedSecret).update(username).digest('base64');
  return { iceServers: [{ urls: STUN_URL }, { urls: turnUrls, username, credential }], turnAvailable: true, expiresAt: expiresAt * 1_000 };
}));

/** Creates a host room and its first high-entropy, single-use invite. */
export const createRoom = onCall(async (request) => protect('createRoom', async () => {
  const uid = requireAnonymousUid(request.auth);
  const input = readInput(request.data, 'sessionId');
  const sessionId = readStringField(input.sessionId, 'sessionId', 64);
  return roomService.createRoom(uid, sessionId);
}));

/** Mints another one-use invite only when a guest slot is not already occupied or reserved. */
export const createInvite = onCall(async (request) => protect('createInvite', async () => {
  const uid = requireAnonymousUid(request.auth);
  const input = readInput(request.data, 'roomId');
  const roomId = readStringField(input.roomId, 'roomId', 64);
  return roomService.createInvite(roomId, uid);
}));

/** Consumes an invite and admits its anonymous UID atomically with guest-capacity enforcement. */
export const joinByInvite = onCall(async (request) => protect('joinByInvite', async () => {
  const uid = requireAnonymousUid(request.auth);
  const input = readInput(request.data, 'inviteCode');
  const inviteCode = readStringField(input.inviteCode, 'inviteCode', 64);
  return roomService.joinByInvite(inviteCode, uid);
}));

/** Extends the room lease when its authenticated host is still active. */
/** Reconnects a currently admitted guest without replaying or reusing the original invite code. */
export const resumeRoom = onCall(async (request) => protect('resumeRoom', async () => {
  const uid = requireAnonymousUid(request.auth);
  const input = readInput(request.data, 'roomId');
  const roomId = readStringField(input.roomId, 'roomId', 64);
  return roomService.resumeRoom(roomId, uid);
}));

export const heartbeatRoom = onCall(async (request) => protect('heartbeatRoom', async () => {
  const uid = requireAnonymousUid(request.auth);
  const input = readInput(request.data, 'roomId');
  const roomId = readStringField(input.roomId, 'roomId', 64);
  return roomService.heartbeatRoom(roomId, uid);
}));

/** Removes only the caller's guest membership; a host must use closeRoom. */
export const leaveRoom = onCall(async (request) => protect('leaveRoom', async () => {
  const uid = requireAnonymousUid(request.auth);
  const input = readInput(request.data, 'roomId');
  const roomId = readStringField(input.roomId, 'roomId', 64);
  return roomService.leaveRoom(roomId, uid);
}));

/** Closes a room only when called by its authenticated host. */
export const closeRoom = onCall(async (request) => protect('closeRoom', async () => {
  const uid = requireAnonymousUid(request.auth);
  const input = readInput(request.data, 'roomId');
  const roomId = readStringField(input.roomId, 'roomId', 64);
  return roomService.closeRoom(roomId, uid);
}));

/** Removes expired rooms and stale invite index entries in bounded batches. */
export const cleanupExpiredRooms = onSchedule({
  schedule: 'every 60 minutes',
  timeZone: 'UTC',
  maxInstances: 1,
  timeoutSeconds: 120,
}, async () => {
  const result = await roomService.cleanupExpired();
  logger.info('Expired remote rooms cleaned up.', result);
});
