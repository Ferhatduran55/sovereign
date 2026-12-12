/**
 * Mounts the real LAN session panel in jsdom and asserts the two host-facing surfaces added for
 * plan 0007: the host confirmation notice and the per-seat quality band.
 *
 * Run: npx tsx scripts/lanGameQualityUiProbe.ts
 */
import type { SessionLobbyState } from '../src/shared/types/worldState';
import { installDom } from './smoke/dom';
installDom({ mode: 'ok' });

let failures = 0;
let checks = 0;
const check = (name: string, condition: boolean, detail = ''): void => {
  checks++;
  if (!condition) failures++;
  console.log(`  ${condition ? '✓' : '✗'} ${name}${!condition && detail ? ` — ${detail}` : ''}`);
};

async function main(): Promise<void> {
  const { LanGameSessionPanel } = await import('../src/ui/LanGameSessionPanel');
  const { t } = await import('../src/shared/i18n');

  const handlers = {
    attach: (): void => undefined,
    openRemoteHost: (): void => undefined,
    guestIdentity: (): never => { throw new Error('not used'); },
    linkState: (): void => undefined,
    requestSave: () => false,
    startMatch: () => false,
    assignRealm: () => false,
    approveReclaim: () => false,
    selectRealm: () => false,
    setReady: () => false,
    detach: (): void => undefined,
  };
  const factory = {
    createHost: (): Promise<never> => Promise.reject(new Error('not used')),
    createGuest: (): Promise<never> => Promise.reject(new Error('not used')),
  };

  const panel = new LanGameSessionPanel(document.body, factory, handlers);
  panel.openHost();
  const rootText = (): string => panel.root.textContent ?? '';
  const rootTextOf = (target: LanGameSessionPanel): string => target.root.textContent ?? '';

  check('the host confirmation appears when the host seat opens', rootText().includes(t('lanGame.hostNotice')));
  check('the confirmation carries the moderation limit, not a ban promise', rootText().includes('platform ban') || rootText().includes('platform düzeyinde'));

  const state: SessionLobbyState = {
    hostRealm: 0,
    rosterLocked: true,
    matchStarted: false,
    realms: [
      { id: 0, name: 'Host', color: 0, alive: true },
      { id: 1, name: 'Guest', color: 1, alive: true },
    ],
    seats: [
      { peerId: 'host-seat', realmId: 0, connected: true, ready: true, reclaimPending: false, aiControlled: false },
      { peerId: 'guest-seat', realmId: 1, connected: true, ready: false, reclaimPending: false, aiControlled: false },
    ],
  };
  panel.setLobbyState(state, { 'guest-seat': { band: 'poor', rttMs: 320 } });
  check('a measured seat renders its band label', rootText().includes(t('lanGame.quality.poor')));
  check('the label is band vocabulary, not a millisecond figure', !rootText().includes('320'));
  check('the host seat shows no invented latency', !rootText().includes(t('lanGame.quality.unknown')));

  panel.setLobbyState(state, { 'guest-seat': { band: 'excellent', rttMs: 42 } });
  check('a better sample replaces the label', rootText().includes(t('lanGame.quality.excellent')) && !rootText().includes(t('lanGame.quality.poor')));

  panel.setLobbyState(state, {});
  check('removing the sample removes the chip', !rootText().includes(t('lanGame.quality.excellent')));

  panel.setLobbyState(state, { 'guest-seat': { band: 'critical', rttMs: 900 } });
  const ack = Array.from(panel.root.querySelectorAll('button')).find((element) => (element.textContent ?? '').trim() === t('lanGame.hostNoticeAck'));
  check('the confirmation can be acknowledged', ack !== undefined);
  ack?.dispatchEvent(new (globalThis as unknown as { Event: new (type: string) => Event }).Event('click'));
  check('acknowledging dismisses the notice', !rootText().includes(t('lanGame.hostNotice')));
  check('acknowledgement does not disturb the roster', rootText().includes(t('lanGame.quality.critical')));

  panel.dispose();

  // Guests see roster state only: no host notice, no quality band, no raw numbers.
  const guestPanel = new LanGameSessionPanel(document.body, factory, handlers);
  guestPanel.openGuest();
  guestPanel.setLobbyState(state, { 'guest-seat': { band: 'poor', rttMs: 320 } });
  check('a guest never sees the host confirmation', !rootTextOf(guestPanel).includes(t('lanGame.hostNotice')));
  check('a guest never sees a quality band', !rootTextOf(guestPanel).includes(t('lanGame.quality.poor')));
  check('a guest never sees a raw latency figure', !rootTextOf(guestPanel).includes('320'));
  check('a guest still receives the roster lobby', rootTextOf(guestPanel).includes(t('lanGame.lobbyTitle')));
  guestPanel.dispose();

  console.log(`\nlan game quality ui: ${checks - failures}/${checks} checks passed`);
  if (failures > 0) process.exit(1);
}

void main();
