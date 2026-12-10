/** Shared contracts between the app-layer Firebase room controller and its DOM presentation. */
import type { IceServerConfig, LanGameSessionLink, LanLinkState } from './multiplayer';
import type { GuestResumeCredential } from './session';

export type FirebaseRemoteRole = 'host' | 'guest';
export type FirebaseRemotePhase =
  | 'idle'
  | 'connecting'
  | 'creating-room'
  | 'joining-room'
  | 'waiting'
  | 'negotiating'
  | 'connected'
  | 'failed'
  | 'closed';

export type FirebaseRemoteErrorCode =
  | 'not-configured'
  | 'invalid-invite'
  | 'invite-unavailable'
  | 'room-full'
  | 'permission-denied'
  | 'signaling-failed'
  | 'connection-failed'
  | 'invalid-response'
  | 'unknown';

export interface FirebaseRemoteInvite {
  inviteCode: string;
  expiresAt: number;
  url: string;
}

export interface FirebaseRemoteGuest {
  uid: string;
  online: boolean;
  phase: 'waiting' | 'negotiating' | 'connected' | 'failed' | 'closed';
}

export interface FirebaseRemoteGameSnapshot {
  role: FirebaseRemoteRole | null;
  phase: FirebaseRemotePhase;
  error: FirebaseRemoteErrorCode | null;
  roomId: string | null;
  sessionId: string | null;
  hostUid: string | null;
  roomExpiresAt: number | null;
  invites: FirebaseRemoteInvite[];
  guests: FirebaseRemoteGuest[];
}

/** UI-facing control surface; the implementation is owned by the app layer. */
export interface FirebaseRemoteGameSessionPort {
  readonly current: FirebaseRemoteGameSnapshot;
  readonly isActive: boolean;
  readonly canResumeLastRoom: boolean;
  subscribe(listener: (snapshot: FirebaseRemoteGameSnapshot) => void): () => void;
  startHost(sessionId?: string): Promise<void>;
  addInvite(): Promise<void>;
  joinByInvite(inviteInput: string): Promise<void>;
  resumeLastRoom(): Promise<void>;
  retryGuestConnection(): Promise<void>;
  retryGuest(uid: string): Promise<void>;
  leave(): Promise<void>;
  dispose(): void;
}

export interface FirebaseRemoteGameHandlers {
  attach(role: FirebaseRemoteRole, link: LanGameSessionLink, identity: GuestResumeCredential | null): void;
  guestIdentity(sessionId: string): GuestResumeCredential;
  linkState(role: FirebaseRemoteRole, link: LanGameSessionLink, state: LanLinkState): void;
  detach(): void;
}

/** Public shape of a minted network configuration; credentials are short-lived and never persisted. */
export interface FirebaseRemoteIceServers {
  iceServers: IceServerConfig[];
  turnAvailable: boolean;
  expiresAt: number | null;
}
