/** Regression probe for empty guest invites and truthful room leave controls. */
import type {
  FirebaseRemoteGameSessionPort,
  FirebaseRemoteGameSnapshot,
} from '../src/shared/types/remoteMultiplayer';
import type { FirebaseRemoteGamePanelHandlers } from '../src/ui/FirebaseRemoteGameSessionPanel';
import type { GuestResumeCredential } from '../src/shared/types/session';
import { installDom } from './smoke/dom';

const checks: string[] = [];

function check(name: string, condition: boolean): void {
  if (!condition) throw new Error(`FAIL: ${name}`);
  checks.push(name);
}

const idleSnapshot = (): FirebaseRemoteGameSnapshot => ({
  role: null,
  phase: 'idle',
  error: null,
  roomId: null,
  sessionId: null,
  hostUid: null,
  roomExpiresAt: null,
  invites: [],
  guests: [],
});

class FakeSession implements FirebaseRemoteGameSessionPort {
  private snapshot = idleSnapshot();
  private readonly listeners = new Set<(snapshot: FirebaseRemoteGameSnapshot) => void>();
  lastInvite: string | null = null;

  get current(): FirebaseRemoteGameSnapshot { return this.snapshot; }
  get isActive(): boolean { return this.snapshot.role !== null && this.snapshot.phase !== 'idle' && this.snapshot.phase !== 'failed'; }
  get canResumeLastRoom(): boolean { return false; }

  subscribe(listener: (snapshot: FirebaseRemoteGameSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  async startHost(): Promise<void> {}
  async addInvite(): Promise<void> {}
  async joinByInvite(inviteInput: string): Promise<void> {
    this.lastInvite = inviteInput;
    this.update({ role: 'guest', phase: 'failed', error: 'invalid-invite' });
  }
  async resumeLastRoom(): Promise<void> {}
  async retryGuestConnection(): Promise<void> {}
  async retryGuest(): Promise<void> {}
  async leave(): Promise<void> { this.update(idleSnapshot()); }
  dispose(): void { this.listeners.clear(); }

  update(patch: Partial<FirebaseRemoteGameSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener(this.snapshot);
  }
}

function createHandlers(): FirebaseRemoteGamePanelHandlers {
  const identity: GuestResumeCredential = { peerId: 'probe-peer', resumeToken: 'probe-resume-token-123456' };
  return {
    attach: () => undefined,
    guestIdentity: () => identity,
    linkState: () => undefined,
    detach: () => undefined,
    requestSave: () => false,
    startMatch: () => false,
    assignRealm: () => false,
    approveReclaim: () => false,
    selectRealm: () => false,
    setReady: () => false,
  };
}

async function main(): Promise<void> {
  installDom();
  const { FirebaseRemoteGameSessionPanel } = await import('../src/ui/FirebaseRemoteGameSessionPanel');
  const session = new FakeSession();
  const panel = new FirebaseRemoteGameSessionPanel(document.body, () => session, createHandlers());
  panel.openGuest();

  const input = panel.root.querySelector<HTMLInputElement>('.remote-invite-input');
  const join = panel.root.querySelector<HTMLButtonElement>('.remote-game-modal .btn.primary');
  check('guest join starts disabled until an invite is entered', input !== null && join !== null && join.disabled);
  join?.click();
  check('empty input never calls join or renders a room-leave action', session.lastInvite === null &&
    panel.root.querySelector('.remote-game-modal .btn.danger') === null);

  if (!input || !join) throw new Error('Guest invite input or join button was not rendered.');
  input.value = 'malformed-invite';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  check('typing a non-empty invite enables the join action', !join.disabled);
  join.click();
  await Promise.resolve();
  check('a failed invite without room membership does not offer Leave Room',
    session.current.phase === 'failed' && session.current.roomId === null &&
    panel.root.querySelector('.remote-game-modal .btn.danger') === null);

  session.update({ role: 'guest', phase: 'joining-room', error: null });
  check('the leave action remains available as a cancel during an in-progress join',
    panel.root.querySelector('.remote-game-modal .btn.danger') !== null);
  session.update({ role: 'guest', phase: 'failed', error: 'invalid-invite', roomId: null });
  check('a failed invite without room membership does not offer Leave Room',
    panel.root.querySelector('.remote-game-modal .btn.danger') === null);

  session.update({ role: 'guest', phase: 'waiting', error: null, roomId: 'R'.repeat(24) });
  check('Leave Room appears after a room ID confirms membership',
    panel.root.querySelector('.remote-game-modal .btn.danger') !== null);

  panel.dispose();
  console.log(`FIREBASE REMOTE PANEL PROBE: PASS (${checks.length} checks)`);
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
