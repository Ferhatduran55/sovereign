/** Creates one browser Firebase runtime and connects only to explicitly enabled local emulators. */
import { getApps, initializeApp } from 'firebase/app';
import type { FirebaseApp, FirebaseOptions } from 'firebase/app';
import { browserLocalPersistence, connectAuthEmulator, getAuth, setPersistence, signInAnonymously } from 'firebase/auth';
import type { Auth, User } from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase } from 'firebase/database';
import type { Database } from 'firebase/database';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import type { Functions } from 'firebase/functions';
import { readFirebaseWebSettings } from './firebaseConfig';
import type { FirebaseEnvironment, FirebaseWebSettings } from './firebaseConfig';

export interface FirebaseClientRuntime {
  app: FirebaseApp;
  auth: Auth;
  database: Database;
  functions: Functions;
  emulatorHost: string | null;
}

/** SDK binding seam lets the emulator wiring be verified locally without a live Firebase project. */
export interface FirebaseSdkBindings {
  getApps: typeof getApps;
  initializeApp: typeof initializeApp;
  getAuth: typeof getAuth;
  connectAuthEmulator: typeof connectAuthEmulator;
  getDatabase: typeof getDatabase;
  connectDatabaseEmulator: typeof connectDatabaseEmulator;
  getFunctions: typeof getFunctions;
  connectFunctionsEmulator: typeof connectFunctionsEmulator;
}

export interface FirebaseAuthBindings {
  setPersistence: typeof setPersistence;
  signInAnonymously: typeof signInAnonymously;
}

const APP_NAME = 'sovereign-remote-multiplayer';
const AUTH_EMULATOR_PORT = 9099;
const DATABASE_EMULATOR_PORT = 9000;
const FUNCTIONS_EMULATOR_PORT = 5001;
const FIREBASE_SDK: FirebaseSdkBindings = {
  getApps,
  initializeApp,
  getAuth,
  connectAuthEmulator,
  getDatabase,
  connectDatabaseEmulator,
  getFunctions,
  connectFunctionsEmulator,
};
const FIREBASE_AUTH: FirebaseAuthBindings = { setPersistence, signInAnonymously };
let cachedRuntime: FirebaseClientRuntime | null | undefined;

function firebaseOptions(settings: FirebaseWebSettings): FirebaseOptions {
  return {
    apiKey: settings.apiKey,
    authDomain: settings.authDomain,
    databaseURL: settings.databaseURL,
    projectId: settings.projectId,
    appId: settings.appId,
  };
}

function sameFirebaseOptions(left: FirebaseOptions, right: FirebaseOptions): boolean {
  return left.apiKey === right.apiKey && left.authDomain === right.authDomain &&
    left.databaseURL === right.databaseURL && left.projectId === right.projectId && left.appId === right.appId;
}

/** Purely wires SDK services; callers choose whether to read build config or provide test fixtures. */
export function createFirebaseClientRuntime(
  settings: FirebaseWebSettings | null,
  isDevelopment: boolean,
  sdk: FirebaseSdkBindings = FIREBASE_SDK,
): FirebaseClientRuntime | null {
  if (!settings) return null;
  if (settings.emulatorHost && !isDevelopment) throw new Error('firebase-emulator-in-production-disabled');

  const options = firebaseOptions(settings);
  const existingApp = sdk.getApps().find((candidate) => candidate.name === APP_NAME);
  if (existingApp && !sameFirebaseOptions(existingApp.options, options)) throw new Error('firebase-app-config-mismatch');
  const app = existingApp ?? sdk.initializeApp(options, APP_NAME);
  const auth = sdk.getAuth(app);
  const database = sdk.getDatabase(app);
  const functions = sdk.getFunctions(app, settings.functionsRegion);
  if (settings.emulatorHost) {
    const host = settings.emulatorHost;
    sdk.connectAuthEmulator(auth, `http://${host}:${AUTH_EMULATOR_PORT}`, { disableWarnings: true });
    sdk.connectDatabaseEmulator(database, host, DATABASE_EMULATOR_PORT);
    sdk.connectFunctionsEmulator(functions, host, FUNCTIONS_EMULATOR_PORT);
  }
  return { app, auth, database, functions, emulatorHost: settings.emulatorHost };
}

function readBuildFirebaseEnvironment(): FirebaseEnvironment {
  return {
    VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
    VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    VITE_FIREBASE_DATABASE_URL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
    VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
    VITE_FIREBASE_FUNCTIONS_REGION: import.meta.env.VITE_FIREBASE_FUNCTIONS_REGION,
    VITE_FIREBASE_EMULATOR_HOST: import.meta.env.VITE_FIREBASE_EMULATOR_HOST,
  };
}

/** A missing project is a supported state: LAN and single-player must still work. */
export function getFirebaseClientRuntime(): FirebaseClientRuntime | null {
  if (cachedRuntime !== undefined) return cachedRuntime;
  const settings = readFirebaseWebSettings(readBuildFirebaseEnvironment());
  cachedRuntime = createFirebaseClientRuntime(settings, import.meta.env.DEV);
  return cachedRuntime;
}

/** Anonymous UID is enough for invite-only membership; persistence enables a same-browser reconnect. */
export async function ensureFirebaseAnonymousUser(auth: Auth, api: FirebaseAuthBindings = FIREBASE_AUTH): Promise<User> {
  if (auth.currentUser && !auth.currentUser.isAnonymous) throw new Error('firebase-anonymous-auth-required');
  await api.setPersistence(auth, browserLocalPersistence);
  const user = auth.currentUser ?? (await api.signInAnonymously(auth)).user;
  if (!user.isAnonymous) throw new Error('firebase-anonymous-auth-required');
  return user;
}
