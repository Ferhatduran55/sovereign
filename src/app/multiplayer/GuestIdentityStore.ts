/** Keeps a guest's opaque resume credential local to that browser; it is never put in invite URLs. */
const STORAGE_PREFIX = 'sovereign.multiplayer.guest.v1.';
const SAFE_ID = /^[a-zA-Z0-9_-]{16,128}$/;
const memory = new Map<string, GuestResumeIdentity>();

export interface GuestResumeIdentity {
  peerId: string;
  resumeToken: string;
}

function valid(value: unknown): value is GuestResumeIdentity {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 2 && SAFE_ID.test(String(record.peerId ?? '')) && SAFE_ID.test(String(record.resumeToken ?? ''));
}

function randomId(): string {
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function guestResumeIdentity(sessionId: string): GuestResumeIdentity {
  const existingMemory = memory.get(sessionId);
  if (existingMemory) return { ...existingMemory };
  const key = `${STORAGE_PREFIX}${sessionId}`;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (valid(parsed)) {
      memory.set(sessionId, parsed);
      return { ...parsed };
    }
  } catch {
    // Private browsing can deny storage; the in-memory credential still supports reconnects in-tab.
  }
  const identity = { peerId: randomId(), resumeToken: randomId() };
  memory.set(sessionId, identity);
  try {
    localStorage.setItem(key, JSON.stringify(identity));
  } catch {
    // In-memory fallback is intentionally tab-local and does not affect normal guest play.
  }
  return { ...identity };
}

export function clearGuestResumeIdentity(sessionId: string): void {
  memory.delete(sessionId);
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${sessionId}`);
  } catch {
    // A denied local storage API does not prevent the guest from leaving the current session.
  }
}
