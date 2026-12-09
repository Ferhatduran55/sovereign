/** Proves that LAN signaling and DataChannel frames reject malformed or oversized input. */
import {
  LAN_PROTOCOL_VERSION,
  MAX_LAN_FRAME_CHARS,
  MAX_LAN_SIGNAL_CHARS,
  encodeLanFrame,
  encodeLanSignal,
  parseLanFrame,
  parseLanSignal,
} from '../src/shared/types/multiplayer';
import type { LanFrame, LanSignal } from '../src/shared/types/multiplayer';

const sessionId = '01234567-89ab-cdef-0123-456789abcdef';
const sdp = 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
const offer: LanSignal = { version: LAN_PROTOCOL_VERSION, kind: 'offer', sessionId, sdp };
const answer: LanSignal = { ...offer, kind: 'answer' };
let failures = 0;
let checks = 0;

function check(name: string, condition: boolean): void {
  checks++;
  if (!condition) failures++;
  console.log(`  ${condition ? '✓' : '✗'} ${name}`);
}

console.log('\nmultiplayer · bounded signaling and data frames');
const offerText = encodeLanSignal(offer);
check('accepts a versioned offer with an application data section', parseLanSignal(offerText, 'offer').ok);
check('accepts a matching answer', parseLanSignal(encodeLanSignal(answer), 'answer').ok);
check('rejects a mismatched offer/answer kind', !parseLanSignal(offerText, 'answer').ok);
check('rejects malformed JSON', !parseLanSignal('{', 'offer').ok);
check('rejects an unsupported signaling version', !parseLanSignal(JSON.stringify({ ...offer, version: 2 }), 'offer').ok);
check('rejects an invalid session identifier', !parseLanSignal(JSON.stringify({ ...offer, sessionId: 'x' }), 'offer').ok);
check('rejects an SDP body without a session description', !parseLanSignal(JSON.stringify({ ...offer, sdp: 'not sdp' }), 'offer').ok);
check('rejects signaling above the input limit', !parseLanSignal(' '.repeat(MAX_LAN_SIGNAL_CHARS + 1), 'offer').ok);

const frames: LanFrame[] = [
  { version: LAN_PROTOCOL_VERSION, type: 'hello', sessionId, role: 'host' },
  { version: LAN_PROTOCOL_VERSION, type: 'hello-ack', sessionId },
  { version: LAN_PROTOCOL_VERSION, type: 'ping', sessionId, id: 'probe-1' },
  { version: LAN_PROTOCOL_VERSION, type: 'pong', sessionId, id: 'probe-1' },
];
check('accepts the complete handshake and ping frame set', frames.every((frame) => parseLanFrame(encodeLanFrame(frame)).ok));
check('rejects frames from an unsupported version', !parseLanFrame(JSON.stringify({ ...frames[0], version: 7 })).ok);
check('rejects an unrecognized frame type', !parseLanFrame(JSON.stringify({ version: 1, type: 'command', sessionId })).ok);
check('rejects a malformed peer message identifier', !parseLanFrame(JSON.stringify({ ...frames[2], id: ' ' })).ok);
check('rejects non-text and oversized DataChannel messages', !parseLanFrame(new ArrayBuffer(4)).ok && !parseLanFrame(' '.repeat(MAX_LAN_FRAME_CHARS + 1)).ok);

console.log(`\nMULTIPLAYER PROBE: ${failures === 0 ? `PASS (${checks} checks)` : `FAIL (${failures}/${checks})`}\n`);
process.exitCode = failures === 0 ? 0 : 1;
