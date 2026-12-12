/** Proves quality sampling, staleness handling and host-only pacing stay deterministic. */
import { AdaptivePacingController } from '../src/app/multiplayer/AdaptivePacingController';
import { HostGameSessionClient } from '../src/app/multiplayer/HostGameSessionClient';
import { SessionQualitySampler } from '../src/app/multiplayer/SessionQualitySampler';
import { SessionQualityTracker } from '../src/app/multiplayer/SessionQualityTracker';
import { LanLinkError } from '../src/app/multiplayer/LanDataChannel';
import {
  isDegradedQuality,
  qualityBandFor,
  SESSION_QUALITY_HARD_CAP_MS,
  SESSION_QUALITY_LABEL_KEYS,
  SESSION_QUALITY_UNKNOWN_LABEL_KEY,
  SESSION_QUALITY_THRESHOLDS_MS,
} from '../src/shared/types/sessionControl';
import { encodeGameSessionFrame, GAME_SESSION_PROTOCOL_VERSION } from '../src/shared/types/session';
import type { GameSessionFrame } from '../src/shared/types/session';
import type { LanGameSessionLink, LanLinkEvent } from '../src/shared/types/multiplayer';

const sessionId = '01234567-89ab-cdef-0123-456789abcdef';
let failures = 0;
let checks = 0;

function check(name: string, condition: boolean): void {
  checks++;
  if (!condition) failures++;
  console.log(`  ${condition ? '✓' : '✗'} ${name}`);
}

class FakeLink implements LanGameSessionLink {
  readonly currentState = 'connected' as const;
  readonly currentSessionId = sessionId;
  readonly listeners: Array<(event: LanLinkEvent) => void> = [];
  readonly sessionListeners: Array<(frame: string) => void> = [];
  probes = 0;
  rejectProbes = false;
  closed = false;

  acceptAnswer(): Promise<void> { return Promise.resolve(); }
  sendProbe(): void {
    if (this.rejectProbes) throw new LanLinkError('not-connected');
    this.probes++;
    this.emit({ type: 'probe-sent' });
  }
  close(): void { this.closed = true; }
  sendSessionFrame(): void { /* not exercised here */ }
  subscribeSessionFrames(listener: (frame: string) => void): () => void {
    this.sessionListeners.push(listener);
    return () => {
      const index = this.sessionListeners.indexOf(listener);
      if (index >= 0) this.sessionListeners.splice(index, 1);
    };
  }
  subscribeEvents(listener: (event: LanLinkEvent) => void): () => void {
    this.listeners.push(listener);
    return () => {
      const index = this.listeners.indexOf(listener);
      if (index >= 0) this.listeners.splice(index, 1);
    };
  }

  emit(event: LanLinkEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  deliver(frame: string): void {
    for (const listener of [...this.sessionListeners]) listener(frame);
  }
}

function sample(peerId: string, rttMs: number, sampledAtMs: number) {
  return { peerId, rttMs, band: qualityBandFor(rttMs), sampledAtMs };
}

console.log('\nsession quality · bands, staleness and pacing');

check('bands follow the documented thresholds',
  qualityBandFor(0) === 'excellent' &&
  qualityBandFor(SESSION_QUALITY_THRESHOLDS_MS.excellent) === 'excellent' &&
  qualityBandFor(SESSION_QUALITY_THRESHOLDS_MS.excellent + 1) === 'fair' &&
  qualityBandFor(SESSION_QUALITY_THRESHOLDS_MS.fair + 1) === 'poor' &&
  qualityBandFor(SESSION_QUALITY_THRESHOLDS_MS.poor + 1) === 'critical');
check('non-finite measurements never look healthy', qualityBandFor(Number.NaN) === 'critical' && qualityBandFor(-1) === 'critical');
check('every band has a distinct, player-facing label', new Set(Object.values(SESSION_QUALITY_LABEL_KEYS)).size === 4
  && !Object.values(SESSION_QUALITY_LABEL_KEYS).includes(SESSION_QUALITY_UNKNOWN_LABEL_KEY));
check('the hard cap sits above the poor threshold', SESSION_QUALITY_HARD_CAP_MS > SESSION_QUALITY_THRESHOLDS_MS.poor);
check('a missing sample is degraded', isDegradedQuality(null, 1_000, 30_000));
check('a stale sample is degraded', isDegradedQuality(sample('peer-1', 20, 0), 31_001, 30_000));
check('a fresh excellent sample is not degraded', !isDegradedQuality(sample('peer-1', 20, 1_000), 1_500, 30_000));

const tracker = new SessionQualityTracker({ staleAfterMs: 30_000 });
tracker.record(sample('peer-1', 40, 1_000));
tracker.record(sample('peer-2', 600, 1_000));
const summary = tracker.summary(2_000);
check('the summary reports the aggregate range', summary.averageRttMs === 320 && summary.maxRttMs === 600);
check('a critical peer is named as degraded', summary.degradedPeerIds.includes('peer-2') && !summary.degradedPeerIds.includes('peer-1'));
tracker.record(sample('peer-2', 60, 40_000));
check('a fresh recovery clears the degraded flag', !tracker.summary(40_000).degradedPeerIds.includes('peer-2'));
tracker.remove('peer-2');
check('leaving a seat drops its sample', tracker.peerIds().join(',') === 'peer-1' && tracker.summary(40_000).maxRttMs === null);

const pacing = new AdaptivePacingController({ changeCooldownMs: 0 });
pacing.setEnabled(true);
const degraded = { maxRttMs: 900, averageRttMs: 700, degradedPeerIds: ['peer-1'] };
const recovered = { maxRttMs: 60, averageRttMs: 45, degradedPeerIds: [] };
const idle = pacing.evaluate(5, { maxRttMs: null, averageRttMs: null, degradedPeerIds: [] }, 10_000);
check('no measured peers leaves the host speed untouched', idle?.changed === false && idle.speed === 5 && idle.reason === 'no-peers');
const first = pacing.evaluate(5, degraded, 10_000);
check('a critical peer steps the host down immediately', first?.changed === true && first.speed === 1 && first.reason === 'degraded');
const held = pacing.evaluate(1, recovered, 11_000);
check('recovery is deliberately gradual', held?.changed === false && held.speed === 1 && held.reason === 'recovering');
let now = 11_000;
let speed = 1;
for (let index = 0; index < 8; index++) {
  const decision = pacing.evaluate(speed, recovered, now);
  if (decision?.changed) speed = decision.speed;
  now += 1_000;
}
check('sustained improvement restores one level at a time', speed === 2 && speed <= 5);
pacing.setEnabled(false);
check('pacing can be switched off without touching speed', pacing.evaluate(2, degraded, now + 1) === null);

const broken = new FakeLink();
broken.rejectProbes = true;
const sampler = new SessionQualitySampler(broken, 'peer-1', { clock: () => 5_000 });
check('a probe is refused while the channel is not ready', !sampler.sampleNow());
check('no sample exists before the pong arrives', sampler.currentSample === null);

const ready = new FakeLink();
const liveSampler = new SessionQualitySampler(ready, 'peer-1', { clock: () => 5_000 });
check('a ready channel accepts a probe', liveSampler.sampleNow());
check('a second probe is refused while the first is outstanding', !liveSampler.sampleNow());
ready.emit({ type: 'probe-returned', roundTripMs: 128 });
check('the round trip is recorded once it returns', liveSampler.currentSample?.rttMs === 128 && liveSampler.currentSample?.band === 'fair');
ready.emit({ type: 'probe-returned', roundTripMs: 32 });
check('the newest sample replaces the previous one', liveSampler.currentSample?.rttMs === 32 && liveSampler.currentSample?.band === 'excellent');

// Host client wiring: a join frame binds a sampler to the seat, and probe responses feed the tracker.
class FakeWorker {
  private readonly listeners = new Set<(event: MessageEvent) => void>();
  messages: unknown[] = [];
  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    if (type === 'message') this.listeners.add(listener);
  }
  removeEventListener(type: string, listener: (event: MessageEvent) => void): void {
    if (type === 'message') this.listeners.delete(listener);
  }
  postMessage(message: unknown): void { this.messages.push(message); }
  deliver(message: unknown): void {
    for (const listener of [...this.listeners]) listener({ data: message } as MessageEvent);
  }
}

const worker = new FakeWorker();
const link = new FakeLink();
const hostEvents: Array<{ type: string; peerId?: string; rttMs?: number }> = [];
const host = new HostGameSessionClient(worker as unknown as Worker, link, sessionId, null, (event) => {
  hostEvents.push(event as { type: string; peerId?: string; rttMs?: number });
});
check('the host client subscribes to the peer port', link.sessionListeners.length === 1);
link.deliver(encodeGameSessionFrame({
  version: GAME_SESSION_PROTOCOL_VERSION,
  type: 'join',
  sessionId,
  peerId: 'peer-guest',
  role: 'guest',
  resumeToken: 'resume-token-guest',
} satisfies GameSessionFrame));
check('a join frame binds quality sampling to that seat', host.peerQuality('peer-guest') === null && host.qualitySummary().maxRttMs === null);
check('the lobby snapshot is empty before the first sample', Object.keys(host.qualitySnapshot()).length === 0);
link.emit({ type: 'probe-returned', roundTripMs: 75 });
check('probe responses populate the host tracker', host.qualitySummary().maxRttMs === 75 && host.peerQuality('peer-guest')?.band === 'excellent');
check('quality changes are surfaced to the app layer', hostEvents.some((event) => event.type === 'quality' && event.peerId === 'peer-guest' && event.rttMs === 75));
check('the lobby snapshot carries the band for that seat', host.qualitySnapshot()['peer-guest']?.band === 'excellent');
host.removePeerPort(link);
check('removing a seat clears its sample', host.qualitySummary().maxRttMs === null);
check('disposal stops sampling', link.listeners.length === 0);

console.log(`\nsession quality: ${checks - failures}/${checks} checks passed`);
if (failures > 0) throw new Error('session quality probe failed');
