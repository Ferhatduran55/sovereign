/** Validates public Firebase browser config before any SDK service is initialized. */
export interface FirebaseWebSettings {
  apiKey: string;
  authDomain: string;
  databaseURL: string;
  projectId: string;
  appId: string;
  functionsRegion: string;
  emulatorHost: string | null;
}

export type FirebaseEnvironment = Readonly<Record<string, string | undefined>>;

export class FirebaseConfigError extends Error {
  constructor(readonly code: 'incomplete-config' | 'invalid-config' | 'invalid-emulator-host') {
    super(code);
    this.name = 'FirebaseConfigError';
  }
}

const REQUIRED_FIELDS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_DATABASE_URL',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

function trimmed(environment: FirebaseEnvironment, key: string): string {
  return environment[key]?.trim() ?? '';
}

function isHostname(value: string): boolean {
  if (value.length === 0 || value.length > 253) return false;
  return value.split('.').every((label) =>
    label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label));
}

function isAuthDomain(value: string): boolean {
  return !/[\s/:?#@]/.test(value) && isHostname(value);
}

function isDatabaseUrl(value: string): boolean {
  if (/[\s@?#\\]/.test(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '' &&
      parsed.port === '' && parsed.pathname === '/' && parsed.search === '' && parsed.hash === '' &&
      isHostname(parsed.hostname);
  } catch {
    return false;
  }
}

function parseEmulatorHost(environment: FirebaseEnvironment): string | null {
  const host = trimmed(environment, 'VITE_FIREBASE_EMULATOR_HOST');
  if (!host) return null;
  if (!isHostname(host)) throw new FirebaseConfigError('invalid-emulator-host');
  return host;
}

/** Returns null when Firebase is intentionally unconfigured and throws on partial/unsafe setup. */
export function readFirebaseWebSettings(environment: FirebaseEnvironment): FirebaseWebSettings | null {
  const values = REQUIRED_FIELDS.map((key) => trimmed(environment, key));
  if (values.every((value) => value === '')) {
    if (trimmed(environment, 'VITE_FIREBASE_EMULATOR_HOST')) throw new FirebaseConfigError('incomplete-config');
    return null;
  }
  if (values.some((value) => value === '')) throw new FirebaseConfigError('incomplete-config');

  const [apiKey, authDomain, databaseURL, projectId, appId] = values as [string, string, string, string, string];
  const functionsRegion = trimmed(environment, 'VITE_FIREBASE_FUNCTIONS_REGION') || 'europe-west1';
  const validApiKey = /^[A-Za-z0-9_-]{8,256}$/.test(apiKey);
  const validProjectId = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId);
  const validAppId = /^\d+:\d+:web:[A-Za-z0-9_-]+$/.test(appId);
  if (!validApiKey || !isAuthDomain(authDomain) || !isDatabaseUrl(databaseURL) ||
      !validProjectId || !validAppId || !/^[a-z0-9-]{2,64}$/.test(functionsRegion)) {
    throw new FirebaseConfigError('invalid-config');
  }

  return {
    apiKey,
    authDomain,
    databaseURL,
    projectId,
    appId,
    functionsRegion,
    emulatorHost: parseEmulatorHost(environment),
  };
}
