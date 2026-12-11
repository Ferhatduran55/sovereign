/** Bounds and validates ICE inputs before passing them to the browser WebRTC API. */
import type { IceServerConfig } from '../../shared/types/multiplayer';

const MAX_ICE_SERVERS = 8;
const MAX_ICE_URLS_PER_SERVER = 8;
const MAX_ICE_URL_CHARS = 512;
const MAX_TURN_USERNAME_CHARS = 256;
const MAX_TURN_CREDENTIAL_CHARS = 512;
const ALLOWED_ICE_FIELDS = new Set(['urls', 'username', 'credential']);

export class IceServerConfigError extends Error {
  constructor() {
    super('invalid-ice-server-config');
    this.name = 'IceServerConfigError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHostname(value: string): boolean {
  if (value.length === 0 || value.length > 253) return false;
  return value.split('.').every((label) =>
    label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label));
}

function isValidPort(value: string | undefined): boolean {
  if (value === undefined) return true;
  if (!/^\d{1,5}$/.test(value)) return false;
  const port = Number(value);
  return port >= 1 && port <= 65_535;
}

function isValidEndpoint(value: string): boolean {
  if (value.startsWith('[')) {
    const match = /^\[([0-9a-f:.]+)\](?::(\d{1,5}))?$/i.exec(value);
    if (!match || !isValidPort(match[2])) return false;
    try {
      return new URL(`http://[${match[1]}]/`).hostname.length > 2;
    } catch {
      return false;
    }
  }
  const match = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(value);
  return !!match && isHostname(match[1]) && isValidPort(match[2]);
}

function isValidIceUrl(value: string): boolean {
  if (value.length === 0 || value.length > MAX_ICE_URL_CHARS || /[\s@#%]/.test(value)) return false;
  const match = /^(stuns?|turns?):(.+)$/i.exec(value);
  if (!match) return false;
  const scheme = match[1].toLowerCase();
  const remainder = match[2];
  const queryIndex = remainder.indexOf('?');
  const endpoint = queryIndex < 0 ? remainder : remainder.slice(0, queryIndex);
  const query = queryIndex < 0 ? '' : remainder.slice(queryIndex + 1);
  if (!isValidEndpoint(endpoint)) return false;
  if (queryIndex >= 0) {
    if (!scheme.startsWith('turn') || !/^transport=(udp|tcp)$/i.test(query)) return false;
    if (scheme === 'turns' && !/^transport=tcp$/i.test(query)) return false;
  }
  return true;
}

function normalizeUrls(value: unknown): string[] {
  const urls = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
  if (urls.length === 0 || urls.length > MAX_ICE_URLS_PER_SERVER ||
      urls.some((url) => typeof url !== 'string' || !isValidIceUrl(url))) {
    throw new IceServerConfigError();
  }
  return urls as string[];
}

function validateCredentials(value: Record<string, unknown>, urls: readonly string[]): { username: string; credential: string } | null {
  const hasUsername = Object.prototype.hasOwnProperty.call(value, 'username');
  const hasCredential = Object.prototype.hasOwnProperty.call(value, 'credential');
  if (hasUsername !== hasCredential) throw new IceServerConfigError();
  const usesTurn = urls.some((url) => /^turns?:/i.test(url));
  if (usesTurn !== hasUsername) throw new IceServerConfigError();
  if (!usesTurn) return null;
  const { username, credential } = value;
  if (typeof username !== 'string' || username.length === 0 || username.length > MAX_TURN_USERNAME_CHARS || /[\u0000-\u001f\u007f]/.test(username) ||
      typeof credential !== 'string' || credential.length === 0 || credential.length > MAX_TURN_CREDENTIAL_CHARS || /[\u0000-\u001f\u007f]/.test(credential)) {
    throw new IceServerConfigError();
  }
  return { username, credential };
}

/** Rejects unbounded lists, malformed endpoints, embedded secrets, and incomplete TURN credentials. */
export function normalizeIceServers(input: unknown = []): RTCIceServer[] {
  if (!Array.isArray(input) || input.length > MAX_ICE_SERVERS) throw new IceServerConfigError();
  return input.map((item) => {
    if (!isRecord(item) || Object.keys(item).some((key) => !ALLOWED_ICE_FIELDS.has(key))) {
      throw new IceServerConfigError();
    }
    const urls = normalizeUrls(item.urls);
    const credentials = validateCredentials(item, urls);
    return credentials ? { urls, ...credentials } : { urls };
  });
}

/** Serializes validated browser ICE servers for the app-layer signaling adapter. */
export function toIceServerConfigs(servers: readonly RTCIceServer[]): IceServerConfig[] {
  return servers.map((server) => ({
    urls: typeof server.urls === 'string' ? server.urls : [...server.urls],
    ...(typeof server.username === 'string' ? { username: server.username } : {}),
    ...(typeof server.credential === 'string' ? { credential: server.credential } : {}),
  }));
}
