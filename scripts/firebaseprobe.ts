/** Tests public Firebase config, emulator wiring, anonymous Auth, and bounded ICE setup without a live project. */
import { readFirebaseWebSettings } from '../src/app/multiplayer/firebase/firebaseConfig';
import type { FirebaseEnvironment } from '../src/app/multiplayer/firebase/firebaseConfig';
import { createFirebaseClientRuntime, ensureFirebaseAnonymousUser } from '../src/app/multiplayer/firebase/firebaseClient';
import type { FirebaseAuthBindings, FirebaseSdkBindings } from '../src/app/multiplayer/firebase/firebaseClient';
import { IceServerConfigError, normalizeIceServers, toIceServerConfigs } from '../src/app/multiplayer/iceServers';
import type { Auth, User } from 'firebase/auth';
import type { Database } from 'firebase/database';
import type { FirebaseApp, FirebaseOptions } from 'firebase/app';
import type { Functions } from 'firebase/functions';

const checks: string[] = [];

function check(name: string, condition: boolean): void {
  if (!condition) throw new Error(`FAIL: ${name}`);
  checks.push(name);
}

function errorCode(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'unexpected-error';
  }
}

const validEnvironment: FirebaseEnvironment = {
  VITE_FIREBASE_API_KEY: 'public-web-api-key-for-test',
  VITE_FIREBASE_AUTH_DOMAIN: 'sovereign-test.firebaseapp.com',
  VITE_FIREBASE_DATABASE_URL: 'https://sovereign-test-default-rtdb.firebaseio.com',
  VITE_FIREBASE_PROJECT_ID: 'sovereign-test',
  VITE_FIREBASE_APP_ID: '1:123456789:web:abcdef012345',
};
const validSettings = readFirebaseWebSettings(validEnvironment);
if (!validSettings) throw new Error('valid Firebase fixture did not parse');

check('Firebase remains disabled when no public client configuration is supplied', readFirebaseWebSettings({}) === null);
const parsed = readFirebaseWebSettings({
  ...validEnvironment,
  VITE_FIREBASE_API_KEY: '  public-web-api-key-for-test  ',
  VITE_FIREBASE_FUNCTIONS_REGION: 'europe-west1',
});
check('valid Firebase browser configuration is trimmed and uses an explicit Functions region',
  parsed?.apiKey === 'public-web-api-key-for-test' && parsed.functionsRegion === 'europe-west1' && parsed.emulatorHost === null);
check('Firebase defaults the Functions region and accepts a local emulator hostname',
  validSettings.functionsRegion === 'europe-west1' &&
  readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_EMULATOR_HOST: '127.0.0.1' })?.emulatorHost === '127.0.0.1');
check('partial, insecure, path-bearing, or malformed Firebase config fails closed',
  errorCode(() => readFirebaseWebSettings({ VITE_FIREBASE_API_KEY: validEnvironment.VITE_FIREBASE_API_KEY })) === 'incomplete-config' &&
  errorCode(() => readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_DATABASE_URL: 'http://database.example' })) === 'invalid-config' &&
  errorCode(() => readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_DATABASE_URL: 'https://database.example/path' })) === 'invalid-config' &&
  errorCode(() => readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_DATABASE_URL: 'https://@database.example' })) === 'invalid-config' &&
  errorCode(() => readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_DATABASE_URL: 'https://database.example?' })) === 'invalid-config' &&
  errorCode(() => readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_AUTH_DOMAIN: 'https://user:pass@example.test/path' })) === 'invalid-config' &&
  errorCode(() => readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_PROJECT_ID: '../not-a-project' })) === 'invalid-config' &&
  errorCode(() => readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_APP_ID: 'not-a-web-app-id' })) === 'invalid-config');
check('emulator host rejects schemes, ports, paths, and malformed hosts',
  ['http://localhost', 'localhost:9000', 'localhost/path', 'bad host', '-invalid.test', 'invalid..test'].every((host) =>
    errorCode(() => readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_EMULATOR_HOST: host })) === 'invalid-emulator-host') &&
  errorCode(() => readFirebaseWebSettings({ VITE_FIREBASE_EMULATOR_HOST: 'localhost' })) === 'incomplete-config');

function fakeFirebaseSdk(): { sdk: FirebaseSdkBindings; calls: string[]; apps: FirebaseApp[]; initCount: () => number } {
  const calls: string[] = [];
  const apps: FirebaseApp[] = [];
  const auth = {} as Auth;
  const database = {} as Database;
  const functions = {} as Functions;
  let initialized = 0;
  const sdk = {
    getApps: () => apps,
    initializeApp: (options: FirebaseOptions, name?: string) => {
      initialized++;
      calls.push(`initialize:${name}:${options.projectId}`);
      const app = { name: name ?? '[DEFAULT]', options } as FirebaseApp;
      apps.push(app);
      return app;
    },
    getAuth: () => { calls.push('get-auth'); return auth; },
    connectAuthEmulator: (_auth: Auth, url: string) => { calls.push(`auth-emulator:${url}`); },
    getDatabase: () => { calls.push('get-database'); return database; },
    connectDatabaseEmulator: (_database: Database, host: string, port: number) => { calls.push(`database-emulator:${host}:${port}`); },
    getFunctions: (_app: FirebaseApp, region?: string) => { calls.push(`get-functions:${region}`); return functions; },
    connectFunctionsEmulator: (_functions: Functions, host: string, port: number) => { calls.push(`functions-emulator:${host}:${port}`); },
  } as unknown as FirebaseSdkBindings;
  return { sdk, calls, apps, initCount: () => initialized };
}

const unconfiguredSdk = fakeFirebaseSdk();
check('unconfigured bootstrap returns null without touching the Firebase SDK',
  createFirebaseClientRuntime(null, true, unconfiguredSdk.sdk) === null && unconfiguredSdk.calls.length === 0);
const productionSdk = fakeFirebaseSdk();
const productionEmulatorSettings = readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_EMULATOR_HOST: 'localhost' });
check('production builds refuse emulator routing before initializing any Firebase service',
  !!productionEmulatorSettings &&
  errorCode(() => createFirebaseClientRuntime(productionEmulatorSettings, false, productionSdk.sdk)) === 'firebase-emulator-in-production-disabled' &&
  productionSdk.calls.length === 0);
const emulatorSdk = fakeFirebaseSdk();
const emulatorSettings = readFirebaseWebSettings({ ...validEnvironment, VITE_FIREBASE_EMULATOR_HOST: '127.0.0.1' });
if (!emulatorSettings) throw new Error('emulator fixture did not parse');
const runtime = createFirebaseClientRuntime(emulatorSettings, true, emulatorSdk.sdk);
check('development bootstrap connects Auth, Realtime Database, and Functions to their fixed local emulator ports',
  runtime?.emulatorHost === '127.0.0.1' && emulatorSdk.calls.includes('auth-emulator:http://127.0.0.1:9099') &&
  emulatorSdk.calls.includes('database-emulator:127.0.0.1:9000') &&
  emulatorSdk.calls.includes('functions-emulator:127.0.0.1:5001') && emulatorSdk.calls.includes('get-functions:europe-west1'));
const productionRuntimeSdk = fakeFirebaseSdk();
const productionSettings = createFirebaseClientRuntime(validSettings, false, productionRuntimeSdk.sdk);
check('production bootstrap uses cloud services without emulator calls',
  productionSettings?.emulatorHost === null && productionRuntimeSdk.calls.includes('get-functions:europe-west1') &&
  !productionRuntimeSdk.calls.some((call) => call.includes('emulator:')));
const reuseSdk = fakeFirebaseSdk();
const firstRuntime = createFirebaseClientRuntime(validSettings, true, reuseSdk.sdk);
const secondRuntime = createFirebaseClientRuntime(validSettings, true, reuseSdk.sdk);
check('bootstrap reuses its named Firebase app and rejects a same-name app with different public config',
  !!firstRuntime && secondRuntime?.app === firstRuntime.app && reuseSdk.initCount() === 1 &&
  errorCode(() => createFirebaseClientRuntime({ ...validSettings, projectId: 'different-project' }, true, reuseSdk.sdk)) === 'firebase-app-config-mismatch');

const authCalls: string[] = [];
const anonymousUser = { uid: 'anonymous-probe', isAnonymous: true } as User;
const auth = { currentUser: null } as Auth;
const authBindings = {
  setPersistence: async () => { authCalls.push('local-persistence'); },
  signInAnonymously: async () => { authCalls.push('anonymous-sign-in'); return { user: anonymousUser }; },
} as unknown as FirebaseAuthBindings;
const authenticatedUser = await ensureFirebaseAnonymousUser(auth, authBindings);
check('anonymous Auth setup persists the browser identity and returns a Firebase anonymous UID',
  authenticatedUser === anonymousUser && authCalls.join(',') === 'local-persistence,anonymous-sign-in');
const existingUserAuth = { currentUser: anonymousUser } as Auth;
const existingUser = await ensureFirebaseAnonymousUser(existingUserAuth, authBindings);
check('anonymous Auth reconnect reuses its persisted user without signing in twice',
  existingUser === anonymousUser && authCalls.join(',') === 'local-persistence,anonymous-sign-in,local-persistence');
let nonAnonymousRejected = false;
try {
  await ensureFirebaseAnonymousUser({ currentUser: { uid: 'signed-in', isAnonymous: false } as User } as Auth, authBindings);
} catch (error) {
  nonAnonymousRejected = error instanceof Error && error.message === 'firebase-anonymous-auth-required';
}
check('bootstrap rejects a non-anonymous identity for invite-only remote rooms', nonAnonymousRejected);

check('LAN-compatible ICE setup accepts an empty server list and bounded STUN entries',
  normalizeIceServers().length === 0 && normalizeIceServers([{ urls: 'stun:stun.example.test:3478' }]).length === 1 &&
  normalizeIceServers([{ urls: ['stun:stun.example.test:3478', 'stuns:secure.example.test:5349'] }])[0]?.urls instanceof Array);
const turn = normalizeIceServers([{ urls: 'turns:relay.example.test:443?transport=tcp', username: 'expiry:nonce', credential: 'short-lived-test-credential' }]);
check('TURN URLs and credentials normalize to the RTC configuration without altering temporary credentials',
  turn.length === 1 && turn[0]?.username === 'expiry:nonce' && turn[0]?.credential === 'short-lived-test-credential' &&
  toIceServerConfigs(turn)[0]?.credential === 'short-lived-test-credential');
check('ICE setup rejects malformed endpoints, embedded credentials, and incomplete TURN credentials',
  errorCode(() => normalizeIceServers([{ urls: 'https://relay.example.test' }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers([{ urls: 'turn:user:secret@relay.example.test:3478', username: 'user', credential: 'secret' }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers([{ urls: 'stun:bad..host' }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers([{ urls: 'turn:relay.example.test:65536', username: 'user', credential: 'secret' }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers([{ urls: 'turn:relay.example.test:3478?transport=udp&other=value', username: 'user', credential: 'secret' }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers([{ urls: 'turn:relay.example.test:3478', username: 'user' }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers([{ urls: 'stun:stun.example.test:3478', username: 'user', credential: 'secret' }])) === 'invalid-ice-server-config');
check('ICE setup rejects extra fields, empty/oversized URL lists, control characters, and overlong credentials',
  errorCode(() => normalizeIceServers([{ urls: 'stun:stun.example.test:3478', password: 'secret' }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers([{ urls: [] }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers([{ urls: 'stun:' + 'x'.repeat(520) }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers([{ urls: 'turn:relay.example.test', username: 'x\nuser', credential: 'secret' }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers([{ urls: 'turn:relay.example.test', username: 'x', credential: 'x'.repeat(513) }])) === 'invalid-ice-server-config' &&
  errorCode(() => normalizeIceServers(new Array(9).fill({ urls: 'stun:stun.example.test' }))) === 'invalid-ice-server-config');

console.log(`FIREBASE PROBE: PASS (${checks.length} checks)`);
