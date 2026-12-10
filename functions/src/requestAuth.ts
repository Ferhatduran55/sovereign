export type RequestAuthErrorCode = 'unauthenticated' | 'permission-denied';

export class RequestAuthError extends Error {
  constructor(readonly code: RequestAuthErrorCode, message: string = code) {
    super(message);
    this.name = 'RequestAuthError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Only Firebase Anonymous Auth identities may create or join ephemeral rooms. */
export function requireAnonymousUid(auth: unknown): string {
  if (!isRecord(auth) || typeof auth.uid !== 'string' || auth.uid.length === 0) {
    throw new RequestAuthError('unauthenticated', 'anonymous-auth-required');
  }
  const token = isRecord(auth.token) ? auth.token : null;
  const firebase = token && isRecord(token.firebase) ? token.firebase : null;
  if (firebase?.sign_in_provider !== 'anonymous') {
    throw new RequestAuthError('permission-denied', 'anonymous-auth-required');
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(auth.uid)) {
    throw new RequestAuthError('permission-denied', 'invalid-authenticated-uid');
  }
  return auth.uid;
}
