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
import type { LanConnectionFactory, LanFrame, LanGameConnectionFactory, LanGameSessionLink, LanLinkEvent, LanLinkState, LanSignal, LanTestLink } from '../src/shared/types/multiplayer';
import { LanConnectionTestPanel } from '../src/ui/LanConnectionTestPanel';
import { LanGameSessionPanel } from '../src/ui/LanGameSessionPanel';
import { LanHostInviteManager } from '../src/ui/LanHostInviteManager';
import { LanDataChannel } from '../src/app/multiplayer/LanDataChannel';
import { DiplomacyGovernanceModal } from '../src/ui/DiplomacyGovernanceModal';
import type { GameApi } from '../src/ui/GameApi';
import { GuestGameSessionClient, MAX_PENDING_GUEST_CLIENT_COMMANDS } from '../src/app/multiplayer/GuestGameSessionClient';
import type { GuestGameSessionEvent } from '../src/app/multiplayer/GuestGameSessionClient';
import { HostGameSessionClient } from '../src/app/multiplayer/HostGameSessionClient';
import { decodeGuestGeometryPacket, encodeGuestGeometryPacket } from '../src/app/multiplayer/geometryTransfer';
import type { HostGameSessionEvent } from '../src/app/multiplayer/HostGameSessionClient';
import type { GameSessionPort, GuestResumeCredential } from '../src/shared/types/session';
import type { WorkerMessage, WorkerRequest } from '../src/shared/types/protocol';
import { t } from '../src/shared/i18n';
import { HostSessionBoundary } from '../src/engine/bridge/HostSessionBoundary';
import { GuestSessionBoundary } from '../src/engine/bridge/GuestSessionBoundary';
import { DeltaBuilder } from '../src/engine/bridge/delta';
import { projectGeometryForGuest, projectWorldForGuest } from '../src/engine/bridge/GuestStateProjection';
import { applyGuestGameplayCommand, authorizeGuestGameplayCommand } from '../src/engine/bridge/guestCommands';
import { setOrder, tickArmies } from '../src/engine/combat/ArmyManager';
import { armyTotal } from '../src/engine/combat/ArmyTemplate';
import { GuestCommandQueue, MAX_PENDING_GUEST_COMMANDS } from '../src/engine/bridge/GuestCommandQueue';
import { ClientWorld } from '../src/engine/bridge/ClientWorld';
import { checkVictory, createWorldState } from '../src/engine/sim/WorldState';
import type { SimContext, WorldState } from '../src/engine/sim/WorldState';
import type { MultiplayerCampaignState } from '../src/shared/types/worldState';
import { DAYS_PER_YEAR, TICKS_PER_DAY } from '../src/engine/sim/advance';
import { awardPermanentLossToOpponents, evaluateMultiplayerVictory } from '../src/engine/sim/MultiplayerVictorySystem';
import { updateRealmVision } from '../src/engine/sim/VisionSystem';
import { interceptionRisk, riskGridFor } from '../src/engine/sim/CourierSystem';
import { FogGrid, FOG_N } from '../src/render/scene/TerrainShader';
import { isEntityCurrentlyVisible, updateBattleSiegeVisibility } from '../src/render/scene/FogUpdater';
import { RASTER_N, WORLD_SIZE } from '../src/shared/types/world';
import { projectedYield, recalcRealms, upkeepOf } from '../src/engine/sim/EconomySystem';
import { DIFFICULTY_PROFILES } from '../src/engine/content/balance/difficulty';
import { ECONOMY_BALANCE as ECONOMY } from '../src/engine/content/balance/economy';
import { tickAI } from '../src/engine/sim/AISystem';
import { breakTreaty, callCoalition, checkRealmDeath, declareWar, monthlyDiplomacy, proposePeace, proposeTreaty, vassalize } from '../src/engine/sim/DiplomacySystem';
import { fromPacket, generateWorld, provinceAt, toPacket } from '../src/engine/map/WorldGenerator';
import { defaultNewGame } from '../src/shared/types/config';
import { fmtNum, Rng, hashString } from '../src/shared/util/math';
import {
  GAME_SESSION_CHUNK_CHARS,
  GAME_SESSION_PROTOCOL_VERSION,
  GUEST_RECONNECT_GRACE_MS,
  MAX_GAME_SESSION_FRAME_CHARS,
  acceptGuestWelcome,
  decodeGuestDeltaUpdate,
  decodeGuestInitialState,
  encodeGuestCommandAck,
  encodeGuestCommandReject,
  encodeGuestDeltaAck,
  encodeGuestSnapshotAck,
  encodeGameSessionFrame,
  parseGameSessionFrame,
} from '../src/shared/types/session';
import type { GameSessionFrame, GuestGameplayCommand } from '../src/shared/types/session';
import { isFullDeltaPacket, isGuestDeltaPacket } from '../src/shared/types/sessionPacketValidation';
import { installDom, rootEl } from './smoke/dom';

const sessionId = '01234567-89ab-cdef-0123-456789abcdef';
const resumeTokenFor = (peerId: string): string => `resume-token-${peerId}-credential`;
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

function campaignForScore(targetScore: number, preparationYears = 0): MultiplayerCampaignState {
  return {
    sessionId,
    roster: [],
    rosterLocked: true,
    matchStarted: true,
    startedTick: 0,
    preparationYears,
    targetScore,
    allianceCooldownYears: 1,
    objectiveProvinces: [],
    scoredThroughTick: 0,
    scores: new Array<number>(8).fill(0),
    battleScores: new Array<number>(8).fill(0),
    allianceCooldownUntil: new Array<number>(8).fill(0),
  };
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
const guestCommandProbe: GameSessionFrame = {
  version: GAME_SESSION_PROTOCOL_VERSION,
  type: 'guest-command',
  sessionId,
  peerId: 'probe-guest',
  sequence: 1,
  command: { type: 'move', ids: [1], x: 12.5, z: 38, append: false, mode: 'fastest' },
};
check('session protocol accepts bounded guest army commands and rejects host-only pause commands',
  parseGameSessionFrame(encodeGameSessionFrame(guestCommandProbe)).ok && !parseGameSessionFrame(JSON.stringify({
    version: GAME_SESSION_PROTOCOL_VERSION,
    type: 'guest-command',
    sessionId,
    peerId: 'probe-guest',
    sequence: 1,
    command: { type: 'setPaused', paused: false },
  })).ok);
check('game-session parser rejects frames from the incompatible pre-vision schema version',
  !parseGameSessionFrame(JSON.stringify({ ...guestCommandProbe, version: GAME_SESSION_PROTOCOL_VERSION - 1 })).ok);
const parseGuestCommandFixture = (command: unknown): boolean => parseGameSessionFrame(JSON.stringify({
  version: GAME_SESSION_PROTOCOL_VERSION,
  type: 'guest-command',
  sessionId,
  peerId: 'probe-guest',
  sequence: 1,
  command,
})).ok;
const expandedGuestCommands: GuestGameplayCommand[] = [
  { type: 'split', id: 7, slotIds: [1] },
  { type: 'split', id: 7, slotIds: [] },
  { type: 'summon', leadId: 7, ids: [] },
  { type: 'recruit', province: 0, unit: 'spear', count: 100 },
  { type: 'courier', kind: 'gold', from: 0, to: 1, gold: 20, manpower: 0, armyId: -1, mode: 'fastest', invest: 'roads' },
  { type: 'courierBundle', from: 0, to: 1, mode: 'fastest', tasks: [{ kind: 'recruit', unit: 'spear', count: 50 }] },
  { type: 'diplomacy', action: 'proposePeace', target: 1, terms: { provinces: [], tribute: 0, vassalize: false } },
  { type: 'setDivanDirective', focus: 'balanced', autoTax: true, autoBuild: false, autoRecruit: false, budgetReserve: 100 },
  { type: 'councilOpen', context: 'campaign', armyId: 7, targetId: -1 },
  { type: 'siegeMode', id: 2, mode: 'starve' },
];
check('expanded guest gameplay commands parse while malformed courier payloads are rejected',
  expandedGuestCommands.every(parseGuestCommandFixture) &&
  !parseGuestCommandFixture({ ...expandedGuestCommands[2], invest: 'cmd:raiseArmy' }) &&
  !parseGuestCommandFixture({ ...expandedGuestCommands[2], gold: 20, manpower: 1 }) &&
  !parseGuestCommandFixture({ ...expandedGuestCommands[2], invest: 'invented-building' }));
const joinRejectProbe: GameSessionFrame = {
  version: GAME_SESSION_PROTOCOL_VERSION,
  type: 'join-reject',
  sessionId,
  peerId: 'probe-guest',
  reason: 'session-full',
};
const saveRequestProbe: GameSessionFrame = {
  version: GAME_SESSION_PROTOCOL_VERSION,
  type: 'guest-save-request',
  sessionId,
  peerId: 'probe-guest',
  requestId: 1,
};
const saveResultProbe: GameSessionFrame = {
  version: GAME_SESSION_PROTOCOL_VERSION,
  type: 'guest-save-result',
  sessionId,
  peerId: 'probe-guest',
  requestId: 1,
  outcome: 'saved',
  reason: null,
};
check('session protocol validates join rejection and host-owned guest save frames',
  parseGameSessionFrame(encodeGameSessionFrame(joinRejectProbe)).ok &&
  parseGameSessionFrame(encodeGameSessionFrame({ ...joinRejectProbe, reason: 'realm-unavailable' })).ok &&
  !parseGameSessionFrame(encodeGameSessionFrame({ ...joinRejectProbe, reason: 'private' } as unknown as GameSessionFrame)).ok &&
  parseGameSessionFrame(encodeGameSessionFrame(saveRequestProbe)).ok &&
  parseGameSessionFrame(encodeGameSessionFrame(saveResultProbe)).ok &&
  !parseGameSessionFrame(encodeGameSessionFrame({ ...saveResultProbe, outcome: 'saved', reason: 'save-failed' })).ok);
const boundedCommandQueue = new GuestCommandQueue();
const queuedCommandResults = Array.from({ length: MAX_PENDING_GUEST_COMMANDS }, (_, index) => boundedCommandQueue.enqueue({
  peerId: 'probe-guest', realmId: 1, sequence: index + 1, command: guestCommandProbe.command,
}));
const overflowQueued = boundedCommandQueue.enqueue({ peerId: 'probe-guest', realmId: 1, sequence: MAX_PENDING_GUEST_COMMANDS + 1, command: guestCommandProbe.command });
const drainedCommands = boundedCommandQueue.drain();
const queueRecovered = boundedCommandQueue.enqueue({ peerId: 'probe-guest', realmId: 1, sequence: MAX_PENDING_GUEST_COMMANDS + 2, command: guestCommandProbe.command });
check('Worker guest-command queue is FIFO, capped at 64 and reusable after a drain',
  queuedCommandResults.every(Boolean) && !overflowQueued && drainedCommands.length === MAX_PENDING_GUEST_COMMANDS &&
  drainedCommands.every((pending, index) => pending.sequence === index + 1) && boundedCommandQueue.size === 1 && queueRecovered);
boundedCommandQueue.clear();

console.log('\nmultiplayer · host session and initial guest snapshot');
const hostSession = new HostSessionBoundary(sessionId, 0, [0, 1, 2]);
const joinFrame: GameSessionFrame = { version: GAME_SESSION_PROTOCOL_VERSION, type: 'join', sessionId, peerId: 'guest-1', role: 'guest', resumeToken: resumeTokenFor('guest-1') };
check('host rejects a guest hello for another session', !hostSession.acceptGuestJoin(encodeGameSessionFrame({ ...joinFrame, sessionId: 'fedcba98-7654-3210-fedc-ba9876543210' }), 1).ok);
const joined = hostSession.acceptGuestJoin(encodeGameSessionFrame(joinFrame), 1);
check('host accepts a versioned guest hello and assigns an unclaimed realm', joined.ok && joined.seat.realmId === 1 && hostSession.guestCount === 1);
check('host welcome names the same session, peer and guest seat', joined.ok && (() => {
  const welcome = parseGameSessionFrame(joined.welcome);
  return welcome.ok && welcome.value.type === 'welcome' && welcome.value.sessionId === sessionId && welcome.value.peerId === 'guest-1' && welcome.value.assignedRealm === 1 && welcome.value.hostRealm === 0;
})());
check('guest accepts welcome only for the session and peer it joined as', joined.ok && (() => {
  const accepted = acceptGuestWelcome(joined.welcome, { sessionId, peerId: 'guest-1', resumeToken: resumeTokenFor('guest-1') });
  const wrongSession = acceptGuestWelcome(joined.welcome, { sessionId: 'fedcba98-7654-3210-fedc-ba9876543210', peerId: 'guest-1' });
  const wrongPeer = acceptGuestWelcome(joined.welcome, { sessionId, peerId: 'guest-2' });
  const wrongCredential = acceptGuestWelcome(joined.welcome, { sessionId, peerId: 'guest-1', resumeToken: resumeTokenFor('guest-2') });
  return accepted.ok && accepted.value.hostRealm === 0 && accepted.value.realmId === 1 &&
    !JSON.stringify(accepted.value).includes(resumeTokenFor('guest-1')) && !wrongSession.ok && !wrongPeer.ok && !wrongCredential.ok;
})());
check('peer-to-realm assignment cannot be mutated by a caller', joined.ok && Object.isFrozen(joined.seat) && Object.isFrozen(hostSession.guestSeat('guest-1')) && hostSession.guestSeat('guest-1')?.realmId === 1);
const secondJoined = hostSession.acceptGuestJoin(encodeGameSessionFrame({ ...joinFrame, peerId: 'guest-2', resumeToken: resumeTokenFor('guest-2') }), 2);
const thirdJoin = hostSession.acceptGuestJoin(encodeGameSessionFrame({ ...joinFrame, peerId: 'guest-3', resumeToken: resumeTokenFor('guest-3') }), 1);
check('host assigns a second peer an independent unclaimed realm and respects available seats',
  secondJoined.ok && secondJoined.seat.realmId === 2 && hostSession.guestCount === 2 &&
  !thirdJoin.ok && thirdJoin.reason === 'guest-slot-full');
const seatControlBoundary = new HostSessionBoundary(sessionId, 0, [0, 1, 2, 3]);
const seatControlPeer = 'assign-guest-01';
const seatControlJoin = seatControlBoundary.acceptGuestJoin(encodeGameSessionFrame({ ...joinFrame, peerId: seatControlPeer, resumeToken: resumeTokenFor(seatControlPeer) }), 1);
const occupiedControlJoin = seatControlBoundary.acceptGuestJoin(encodeGameSessionFrame({ ...joinFrame, peerId: 'assign-guest-02', resumeToken: resumeTokenFor('assign-guest-02') }), 2);
const rejectsHostSeat = !seatControlBoundary.selectGuestRealm(seatControlPeer, 0, [0, 1, 2, 3]);
const rejectsOccupiedSeat = !seatControlBoundary.selectGuestRealm(seatControlPeer, 2, [0, 1, 2, 3]);
const rejectsDeadSeat = !seatControlBoundary.selectGuestRealm(seatControlPeer, 3, [0, 1, 2]);
const acceptsLiveOpenSeat = seatControlBoundary.selectGuestRealm(seatControlPeer, 3, [0, 1, 2, 3]);
check('seat assignment rejects host, occupied and dead realms but accepts a live unclaimed realm',
  seatControlJoin.ok && occupiedControlJoin.ok && rejectsHostSeat && rejectsOccupiedSeat && rejectsDeadSeat &&
  acceptsLiveOpenSeat && seatControlBoundary.guestSeat(seatControlPeer)?.realmId === 3);
const hostAssignBoundary = new HostSessionBoundary(sessionId, 0, [0, 1, 2, 3]);
const hostAssignPeer = 'host-assign-guest';
const hostAssignJoin = hostAssignBoundary.acceptGuestJoin(encodeGameSessionFrame({ ...joinFrame, peerId: hostAssignPeer, resumeToken: resumeTokenFor(hostAssignPeer) }), 1);
const hostAssignmentReady = hostAssignBoundary.setGuestReady(hostAssignPeer, true);
const hostAssignmentRejectsDead = !hostAssignBoundary.assignGuestRealm(hostAssignPeer, 3, [0, 1, 2]);
const hostAssignmentRejectsHost = !hostAssignBoundary.assignGuestRealm(hostAssignPeer, 0, [0, 1, 2, 3]);
const hostAssignmentAccepted = hostAssignBoundary.assignGuestRealm(hostAssignPeer, 3, [0, 1, 2, 3]);
check('host may reassign a guest to a live open realm and the change clears readiness',
  hostAssignJoin.ok && hostAssignmentReady && hostAssignmentRejectsDead && hostAssignmentRejectsHost && hostAssignmentAccepted &&
  hostAssignBoundary.guestSeat(hostAssignPeer)?.realmId === 3 &&
  hostAssignBoundary.campaign.roster[0]?.realmId === 3 && hostAssignBoundary.campaign.roster[0]?.ready === false);
const sixSeatBoundary = new HostSessionBoundary(sessionId, 0, [0, 1, 2, 3, 4, 5, 6, 7]);
const fiveGuestsAccepted = Array.from({ length: 5 }, (_, index) => sixSeatBoundary.acceptGuestJoin(
  encodeGameSessionFrame({ ...joinFrame, peerId: `seat-${index + 1}`, resumeToken: resumeTokenFor(`seat-${index + 1}`) }), index + 1,
)).every((result) => result.ok);
const seventhPlayerRejected = sixSeatBoundary.acceptGuestJoin(encodeGameSessionFrame({ ...joinFrame, peerId: 'seat-6', resumeToken: resumeTokenFor('seat-6') }), 6);
check('host supports at most six total seats even when the world has more available realms',
  fiveGuestsAccepted && sixSeatBoundary.guestCount === 5 && !seventhPlayerRejected.ok && seventhPlayerRejected.reason === 'guest-slot-full');
check('host rejects reusing the host realm for a guest', !new HostSessionBoundary(sessionId, 0, [0, 1]).acceptGuestJoin(encodeGameSessionFrame(joinFrame), 0).ok);
const earlyReconnectBoundary = new HostSessionBoundary(sessionId, 0, [0, 1, 2]);
const earlyReconnectId = 'early-reconnect';
const earlyReconnectFrame: GameSessionFrame = { ...joinFrame, peerId: earlyReconnectId, resumeToken: resumeTokenFor(earlyReconnectId) };
const earlyJoin = earlyReconnectBoundary.acceptGuestJoin(encodeGameSessionFrame(earlyReconnectFrame), 1);
const earlyDisconnect = earlyReconnectBoundary.disconnectGuest(earlyReconnectId, 1_000);
const earlyRejoin = earlyReconnectBoundary.acceptGuestJoin(encodeGameSessionFrame(earlyReconnectFrame), 1);
check('a reconnect within grace restores the same seat without AI reclaim approval',
  earlyJoin.ok && earlyDisconnect && earlyRejoin.ok && earlyRejoin.resumed && !earlyRejoin.reclaimPending && earlyReconnectBoundary.canGuestControl(earlyReconnectId));
const reconnectBoundary = new HostSessionBoundary(sessionId, 0, [0, 1, 2]);
const reconnectPeerId = 'persistent-guest';
const reconnectFrame: GameSessionFrame = { ...joinFrame, peerId: reconnectPeerId, resumeToken: resumeTokenFor(reconnectPeerId) };
const reconnectJoin = reconnectBoundary.acceptGuestJoin(encodeGameSessionFrame(reconnectFrame), 1);
const wrongResume = reconnectBoundary.acceptGuestJoin(encodeGameSessionFrame({ ...reconnectFrame, resumeToken: resumeTokenFor('wrong-token') }), 1);
const disconnected = reconnectBoundary.disconnectGuest(reconnectPeerId, 1_000);
const beforeGraceExpiry = reconnectBoundary.expireDisconnectedSeats(60_999);
const expiredRealmIds = reconnectBoundary.expireDisconnectedSeats(61_000);
const reclaimJoin = reconnectBoundary.acceptGuestJoin(encodeGameSessionFrame(reconnectFrame), 1);
const blockedReclaimControl = reconnectBoundary.canGuestControl(reconnectPeerId);
const reclaimApproved = reconnectBoundary.approveReclaim(reconnectPeerId, true);
check('resume credentials authenticate reconnects, 60-second grace preserves the seat, and AI takeover requires host approval',
  reconnectJoin.ok && !wrongResume.ok && wrongResume.reason === 'authentication-failed' && disconnected &&
  beforeGraceExpiry.length === 0 && expiredRealmIds[0] === 1 && reclaimJoin.ok && reclaimJoin.resumed &&
  reclaimJoin.reclaimPending && !blockedReclaimControl && reclaimApproved && reconnectBoundary.canGuestControl(reconnectPeerId));
const savedRosterBoundary = new HostSessionBoundary(sessionId, 0, [0, 1, 2]);
const savedRosterPeer = 'saved-roster-guest';
const savedRosterFrame: GameSessionFrame = { ...joinFrame, peerId: savedRosterPeer, resumeToken: resumeTokenFor(savedRosterPeer) };
const savedRosterJoin = savedRosterBoundary.acceptGuestJoin(encodeGameSessionFrame(savedRosterFrame), 1);
savedRosterBoundary.disconnectGuest(savedRosterPeer, 10_000);
const resumedCampaign = structuredClone(savedRosterBoundary.campaign);
resumedCampaign.rosterLocked = true;
resumedCampaign.matchStarted = true;
resumedCampaign.startedTick = 400;
const reopenedBoundary = new HostSessionBoundary(sessionId, 0, [0, 1, 2], resumedCampaign);
reopenedBoundary.expireDisconnectedSeats(40_000);
const savedCampaignReconnect = reopenedBoundary.acceptGuestJoin(encodeGameSessionFrame(savedRosterFrame), 1);
const newMidMatchGuest = reopenedBoundary.acceptGuestJoin(encodeGameSessionFrame({ ...savedRosterFrame, peerId: 'late-campaign-guest', resumeToken: resumeTokenFor('late-campaign-guest') }), 2);
check('a saved campaign roster authenticates its seated guest after host resume but rejects new mid-match guests',
  savedRosterJoin.ok && reopenedBoundary.campaign.sessionId === sessionId && savedCampaignReconnect.ok && savedCampaignReconnect.resumed &&
  savedCampaignReconnect.seat.realmId === 1 && !savedCampaignReconnect.reclaimPending && !newMidMatchGuest.ok && newMidMatchGuest.reason === 'roster-locked');
const bigMemo = 'İstanbul 🙂 "reliable"\\\\ '.repeat(8);
const hostConfig = { ...defaultNewGame(), seed: '314159', rivals: 2, provinceCount: 48, cityCount: 8, villagesPerCity: 1 };
const hostSeed = hashString(hostConfig.seed);
const hostGeometry = generateWorld({
  seed: hostSeed,
  provinceCount: hostConfig.provinceCount,
  cityCount: hostConfig.cityCount,
  villagesPerCity: hostConfig.villagesPerCity,
  realmCount: hostConfig.rivals + 1,
  worldType: hostConfig.worldType,
  waterRatio: hostConfig.waterRatio,
  riverDensity: hostConfig.riverDensity,
  lakeDensity: hostConfig.lakeDensity,
  provinceScale: hostConfig.provinceScale,
  playerCulture: hostConfig.culture,
  light: true,
});
const hostWorld = createWorldState(hostConfig, hostGeometry, hostSeed);
const hostSimContext: SimContext = { world: hostWorld, geo: hostGeometry, rng: new Rng(hostWorld.rngState), pf: hostGeometry.pathfinder, riskCache: new Map() };
const aiTakeoverBoundary = new HostSessionBoundary(sessionId, 0, [0, 1]);
const aiTakeoverPeerId = 'ai-takeover-guest';
const aiTakeoverFrame: GameSessionFrame = { ...joinFrame, peerId: aiTakeoverPeerId, resumeToken: resumeTokenFor(aiTakeoverPeerId) };
const aiTakeoverJoin = aiTakeoverBoundary.acceptGuestJoin(encodeGameSessionFrame(aiTakeoverFrame), 1);
const aiTakeoverDisconnect = aiTakeoverBoundary.disconnectGuest(aiTakeoverPeerId, 0);
const aiTakeoverExpired = aiTakeoverBoundary.expireDisconnectedSeats(GUEST_RECONNECT_GRACE_MS + 1);
const aiReclaimJoin = aiTakeoverBoundary.acceptGuestJoin(encodeGameSessionFrame(aiTakeoverFrame), 1);
const aiReclaimDenied = aiTakeoverBoundary.approveReclaim(aiTakeoverPeerId, false);
const aiCannotBeMarkedReady = !aiTakeoverBoundary.setGuestReady(aiTakeoverPeerId, true);
const aiSeatMatchStarted = aiTakeoverBoundary.startMatch(hostWorld);
check('host may deny reclaim, keep the seat under AI control, and start without guest readiness',
  aiTakeoverJoin.ok && aiTakeoverDisconnect && aiTakeoverExpired[0] === 1 && aiReclaimJoin.ok && aiReclaimJoin.reclaimPending &&
  aiReclaimDenied && aiCannotBeMarkedReady && aiSeatMatchStarted && aiTakeoverBoundary.campaign.rosterLocked &&
  aiTakeoverBoundary.campaign.roster[0]?.aiControlled === true);
console.log('\nmultiplayer · campaign scoring');
const scoringWorld = structuredClone(hostWorld);
scoringWorld.realms[1]!.isPlayer = true;
scoringWorld.realms[2]!.isPlayer = false;
const scoringCampaign = campaignForScore(0.5, 1);
scoringCampaign.objectiveProvinces = scoringWorld.realms.map((realm) => realm.capital);
scoringWorld.multiplayer = scoringCampaign;
for (const realm of scoringWorld.realms) {
  const capital = scoringWorld.provinces[realm.capital]!;
  capital.owner = realm.id;
  capital.controller = realm.id;
}
scoringWorld.tick = TICKS_PER_DAY;
const scoringContext: SimContext = { ...hostSimContext, world: scoringWorld };
const beforePreparationVictory = evaluateMultiplayerVictory(scoringContext);
check('daily objective fractions accumulate during preparation without losing sub-cent scores',
  beforePreparationVictory === null && scoringCampaign.scores[0]! > 0 && scoringCampaign.scores[1]! > 0 && scoringCampaign.scores[2] === 0);
scoringWorld.tick = DAYS_PER_YEAR * TICKS_PER_DAY;
const afterPreparationVictory = evaluateMultiplayerVictory(scoringContext);
check('host/guest capitals score equally and victory checks begin only after the preparation phase',
  afterPreparationVictory?.kind === 'draw' && Math.abs(scoringCampaign.scores[0]! - 1) < 1e-9 &&
  Math.abs(scoringCampaign.scores[1]! - 1) < 1e-9 && scoringCampaign.scores[2] === 0);
const aiScoreWorld = structuredClone(hostWorld);
aiScoreWorld.multiplayer = campaignForScore(10);
aiScoreWorld.multiplayer.objectiveProvinces = [aiScoreWorld.realms[2]!.capital];
aiScoreWorld.multiplayer.scores[2] = 1_000;
aiScoreWorld.tick = TICKS_PER_DAY;
const aiCapital = aiScoreWorld.provinces[aiScoreWorld.realms[2]!.capital]!;
aiCapital.owner = 2;
aiCapital.controller = 2;
check('AI realms neither accumulate objective points nor qualify as multiplayer victory candidates',
  evaluateMultiplayerVictory({ ...hostSimContext, world: aiScoreWorld }) === null && aiScoreWorld.multiplayer.scores[2] === 1_000);
const coalitionScoreWorld = structuredClone(hostWorld);
coalitionScoreWorld.realms[1]!.isPlayer = true;
const coalitionScore = campaignForScore(10);
coalitionScore.scores[0] = 12;
coalitionScoreWorld.multiplayer = coalitionScore;
coalitionScoreWorld.diplomacy.treaties = [{ id: 77_777, kind: 'alliance', a: 0, b: 1, since: 0, until: -1 }];
coalitionScoreWorld.tick = 1;
const belowCoalitionTarget = evaluateMultiplayerVictory({ ...hostSimContext, world: coalitionScoreWorld });
coalitionScore.scores[1] = 8;
const pooledCoalitionWin = evaluateMultiplayerVictory({ ...hostSimContext, world: coalitionScoreWorld });
check('human allies pool prior and current scores against a target scaled by member count',
  belowCoalitionTarget === null && pooledCoalitionWin?.kind === 'score' && pooledCoalitionWin.winner === 0 &&
  pooledCoalitionWin.participants?.join(',') === '0,1');
const cooldownWorld = structuredClone(hostWorld);
cooldownWorld.multiplayer = campaignForScore(80);
cooldownWorld.realms[1]!.isPlayer = true;
cooldownWorld.diplomacy.treaties = [{ id: 77_779, kind: 'alliance', a: 0, b: 1, since: 0, until: -1 }];
const cooldownContext: SimContext = { ...hostSimContext, world: cooldownWorld };
breakTreaty(cooldownContext, 0, 1);
const allianceBlockedDuringCooldown = !proposeTreaty(cooldownContext, 'alliance', 0, 1);
const cooldownUntil = cooldownWorld.multiplayer.allianceCooldownUntil[0]!;
cooldownWorld.tick = cooldownUntil;
const allianceAllowedAfterCooldown = proposeTreaty(cooldownContext, 'alliance', 0, 1);
check('alliance exits apply the configured cooldown to human members and permit rejoining at expiry',
  cooldownUntil === cooldownWorld.multiplayer.startedTick + Math.round(DAYS_PER_YEAR * TICKS_PER_DAY) &&
  cooldownWorld.multiplayer.allianceCooldownUntil[1] === cooldownUntil && allianceBlockedDuringCooldown && allianceAllowedAfterCooldown);
const battleScoreWorld = structuredClone(hostWorld);
battleScoreWorld.multiplayer = campaignForScore(80);
battleScoreWorld.diplomacy.wars = [{ id: 77_778, attackers: [0], defenders: [2], started: 0, warscore: 0, battleScore: 0, leaderA: 0, leaderD: 2 }];
const battleScoreContext: SimContext = { ...hostSimContext, world: battleScoreWorld };
const humanLossPoints = awardPermanentLossToOpponents(battleScoreContext, { owner: 2, slots: [{ type: 'spear', count: 100 }] }, [0]);
const aiLossPoints = awardPermanentLossToOpponents(battleScoreContext, { owner: 0, slots: [{ type: 'spear', count: 100 }] }, [2]);
check('permanent hostile losses award human battle points but never award AI score',
  humanLossPoints === 0.55 && aiLossPoints === 0 && battleScoreWorld.multiplayer.scores[0] === 0.55 &&
  battleScoreWorld.multiplayer.battleScores[0] === 0.55 && battleScoreWorld.multiplayer.scores[2] === 0);
const hostGuest1Ready = hostSession.setGuestReady('guest-1', true);
const hostGuest2Ready = hostSession.setGuestReady('guest-2', true);
const hostMatchStarted = hostSession.startMatch(hostWorld);
check('host locks a multiplayer roster only after every connected guest is ready',
  hostGuest1Ready && hostGuest2Ready && hostMatchStarted && hostSession.campaign.rosterLocked &&
  hostSession.campaign.matchStarted && hostSession.campaign.startedTick === hostWorld.tick &&
  !hostSession.startMatch(hostWorld));
const resumedMatchStarted = reconnectBoundary.startMatch(hostWorld);
const lockedJoin = reconnectBoundary.acceptGuestJoin(encodeGameSessionFrame({ ...joinFrame, peerId: 'late-guest', resumeToken: resumeTokenFor('late-guest') }), 2);
check('an authenticated seated guest may reclaim after roster lock, but a new guest is rejected',
  resumedMatchStarted && !lockedJoin.ok && lockedJoin.reason === 'roster-locked');
const lobbyView = hostSession.lobbyState(hostWorld);
const publicLobbyFrame = encodeGameSessionFrame({ version: GAME_SESSION_PROTOCOL_VERSION, type: 'lobby-state', sessionId, peerId: 'guest-1', state: lobbyView });
check('lobby projection exposes seat state but never exposes resume credentials',
  parseGameSessionFrame(publicLobbyFrame).ok && !publicLobbyFrame.includes(resumeTokenFor('guest-1')) &&
  !publicLobbyFrame.includes(resumeTokenFor('guest-2')) && lobbyView.seats.find((seat) => seat.peerId === 'guest-1')?.ready === true &&
  lobbyView.realms[0]?.id === 0);
const deltaVisibilityWorld = projectWorldForGuest(hostWorld, 1);
const deltaVisibilityBuilder = new DeltaBuilder();
deltaVisibilityBuilder.build(deltaVisibilityWorld, true, true);
const highVisibilityProvince = deltaVisibilityWorld.provinces.length - 1;
const guestVision = deltaVisibilityWorld.vision[1]!;
guestVision.current[highVisibilityProvince] = true;
guestVision.explored[highVisibilityProvince] = true;
deltaVisibilityWorld.tick++;
const sparseVisibilityDelta = deltaVisibilityBuilder.build(deltaVisibilityWorld, false, true);
check('sparse delta validation accepts visibility IDs beyond its changed-province array',
  sparseVisibilityDelta !== null && sparseVisibilityDelta.provinces.length === 0 &&
  sparseVisibilityDelta.visibility?.visible.includes(highVisibilityProvince) === true &&
  isGuestDeltaPacket(sparseVisibilityDelta, 1));
const visionUpdateWorld = structuredClone(hostWorld);
const homeVisionProvince = visionUpdateWorld.provinces.find((province) => province.owner === 1 && province.controller === 1)!;
visionUpdateWorld.tick = 37;
updateRealmVision({ ...hostSimContext, world: visionUpdateWorld });
const updatedHomeVision = visionUpdateWorld.vision[1]!;
check('simulation refreshes current visibility and persists last-seen ownership for controlled sensor range',
  updatedHomeVision.current[homeVisionProvince.id] === true && updatedHomeVision.explored[homeVisionProvince.id] === true &&
  updatedHomeVision.lastKnownOwner[homeVisionProvince.id] === 1 && updatedHomeVision.lastSeenTick[homeVisionProvince.id] === 37);
const revealAllVisionWorld = structuredClone(hostWorld);
revealAllVisionWorld.sandbox.fogOfWar = false;
revealAllVisionWorld.tick = 38;
updateRealmVision({ ...hostSimContext, world: revealAllVisionWorld });
check('disabled fog marks every realm province visible and refreshes last-known ownership',
  revealAllVisionWorld.vision.every((memory) => memory.current.every(Boolean) && memory.explored.every(Boolean) &&
    memory.lastKnownOwner.every((owner, id) => owner === revealAllVisionWorld.provinces[id]?.owner)));
const movementVisibilityWorld = structuredClone(hostWorld);
const movementVisibilityArmy = movementVisibilityWorld.armies.find((army) => army.owner === 1)!;
const movementSourceGeo = hostGeometry.provinces.find((province) => province.neighbors.length > 0)!;
const movementTargetGeo = hostGeometry.provinces[movementSourceGeo.neighbors[0]!]!;
movementVisibilityWorld.armies = [movementVisibilityArmy];
movementVisibilityWorld.sandbox.speedMul = 200;
movementVisibilityArmy.x = movementSourceGeo.x;
movementVisibilityArmy.z = movementSourceGeo.z;
movementVisibilityArmy.lastProvince = movementSourceGeo.id;
movementVisibilityArmy.path = [{ x: movementTargetGeo.x, z: movementTargetGeo.z }];
movementVisibilityArmy.stance = 'march';
movementVisibilityArmy.order = { kind: 'none', province: -1, entity: -1, ax: 0, az: 0 };
movementVisibilityArmy.attachedTo = -1;
movementVisibilityArmy.summonTo = -1;
movementVisibilityArmy.battle = -1;
movementVisibilityArmy.siege = -1;
tickArmies({ ...hostSimContext, world: movementVisibilityWorld });
check('army last-province tracking follows its moved coordinates before guest fog projection',
  provinceAt(hostGeometry, movementVisibilityArmy.x, movementVisibilityArmy.z, movementVisibilityArmy.lastProvince) === movementVisibilityArmy.lastProvince &&
  movementVisibilityArmy.lastProvince === movementTargetGeo.id);
const makeRiskProbeWorld = (includeHiddenEnemy: boolean, guestSeated: boolean): WorldState => {
  const world = structuredClone(hostWorld);
  world.realms[1]!.isPlayer = guestSeated;
  world.vision[1]!.current.fill(false);
  world.vision[1]!.explored.fill(false);
  world.vision[1]!.lastKnownOwner.fill(-2);
  world.diplomacy.wars = [{ id: 901, attackers: [1], defenders: [0], started: 0, warscore: 0, battleScore: 0, leaderA: 1, leaderD: 0 }];
  const guestArmy = structuredClone(world.armies.find((army) => army.owner === 1)!);
  world.armies = [guestArmy];
  if (includeHiddenEnemy) {
    const hiddenEnemy = structuredClone(hostWorld.armies.find((army) => army.owner === 0)!);
    const hiddenProvince = hostGeometry.provinces.at(-1)!;
    hiddenEnemy.x = hiddenProvince.x;
    hiddenEnemy.z = hiddenProvince.z;
    hiddenEnemy.lastProvince = hiddenProvince.id;
    world.armies.push(hiddenEnemy);
  }
  return world;
};
const hiddenRiskGuestA = makeRiskProbeWorld(false, true);
const hiddenRiskGuestB = makeRiskProbeWorld(true, true);
const guestRiskGridA = riskGridFor({ ...hostSimContext, world: hiddenRiskGuestA, riskCache: new Map() }, 1);
const guestRiskGridB = riskGridFor({ ...hostSimContext, world: hiddenRiskGuestB, riskCache: new Map() }, 1);
const hiddenRiskAiA = makeRiskProbeWorld(false, false);
const hiddenRiskAiB = makeRiskProbeWorld(true, false);
const aiRiskGridA = riskGridFor({ ...hostSimContext, world: hiddenRiskAiA, riskCache: new Map() }, 1);
const aiRiskGridB = riskGridFor({ ...hostSimContext, world: hiddenRiskAiB, riskCache: new Map() }, 1);
check('guest safest-route risk grids ignore hidden enemy forces while authoritative routes still account for them',
  guestRiskGridA.every((risk, index) => risk === guestRiskGridB[index]) &&
  aiRiskGridA.some((risk, index) => risk !== aiRiskGridB[index]));
const hiddenCourierProvince = hostGeometry.provinces.at(-1)!;
const hiddenCourierProvinceId = hiddenCourierProvince.id;
const interceptionRiskProbe = (controller: number, development: number, watchtower: number, guestSeated: boolean): number => {
  const world = structuredClone(hostWorld);
  world.realms[1]!.isPlayer = guestSeated;
  world.vision[1]!.current[hiddenCourierProvinceId] = false;
  world.vision[1]!.explored[hiddenCourierProvinceId] = true;
  world.vision[1]!.lastKnownOwner[hiddenCourierProvinceId] = 0;
  world.diplomacy.wars = [{ id: 95_001, attackers: [1], defenders: [0], started: 0, warscore: 0, battleScore: 0, leaderA: 1, leaderD: 0 }];
  const province = world.provinces[hiddenCourierProvinceId]!;
  province.owner = controller;
  province.controller = controller;
  province.development = development;
  province.buildings.watchtower = watchtower;
  const courier = {
    id: 95_002, type: 'courier' as const, owner: 1, payload: 'gold' as const,
    x: hiddenCourierProvince.x, z: hiddenCourierProvince.z, heading: 0, path: [],
    origin: hiddenCourierProvinceId, dest: hiddenCourierProvinceId, gold: 0, manpower: 0, invest: '', armyId: -1,
    mode: 'fastest' as const, speed: 40, eta: 0, risk: 0, escort: 0, reroutes: 0,
    trade: false, tradePartner: -1, startTick: 0, tasks: [],
  };
  return interceptionRisk({ ...hostSimContext, world, riskCache: new Map() }, courier, hiddenCourierProvince.x, hiddenCourierProvince.z);
};
const guestHiddenInterceptionA = interceptionRiskProbe(0, 10, 2, true);
const guestHiddenInterceptionB = interceptionRiskProbe(2, 90, 20, true);
const aiHiddenInterceptionA = interceptionRiskProbe(0, 10, 2, false);
const aiHiddenInterceptionB = interceptionRiskProbe(2, 90, 20, false);
check('guest courier interception risk uses last-known ownership and generic hidden-territory details',
  guestHiddenInterceptionA === guestHiddenInterceptionB && aiHiddenInterceptionA !== aiHiddenInterceptionB);
const visibilityProjectionWorld = structuredClone(hostWorld);
const foreignProvinceIds = visibilityProjectionWorld.provinces.filter((province) => province.owner === 0).map((province) => province.id);
if (foreignProvinceIds.length < 3) throw new Error('visibility projection probe needs three foreign provinces');
const [liveProvinceId, staleProvinceId, unexploredProvinceId] = foreignProvinceIds;
const liveProvince = visibilityProjectionWorld.provinces[liveProvinceId]!;
const staleProvince = visibilityProjectionWorld.provinces[staleProvinceId]!;
const unexploredProvince = visibilityProjectionWorld.provinces[unexploredProvinceId]!;
liveProvince.garrison = 1_234;
staleProvince.owner = 2;
staleProvince.controller = 2;
staleProvince.garrison = 2_345;
unexploredProvince.owner = 2;
unexploredProvince.controller = 2;
unexploredProvince.garrison = 3_456;
const projectionMemory = visibilityProjectionWorld.vision[1]!;
projectionMemory.current[liveProvinceId] = true;
projectionMemory.explored[liveProvinceId] = true;
projectionMemory.lastKnownOwner[liveProvinceId] = 0;
projectionMemory.lastSeenTick[liveProvinceId] = 30;
projectionMemory.explored[staleProvinceId] = true;
projectionMemory.lastKnownOwner[staleProvinceId] = 0;
projectionMemory.lastSeenTick[staleProvinceId] = 12;
const visibleEnemyArmy = visibilityProjectionWorld.armies.find((army) => army.owner === 0)!;
const hiddenEnemyArmy = visibilityProjectionWorld.armies.find((army) => army.owner === 0 && army.id !== visibleEnemyArmy.id)!;
visibleEnemyArmy.lastProvince = liveProvinceId;
hiddenEnemyArmy.lastProvince = unexploredProvinceId;
visibleEnemyArmy.path = [{ x: hostGeometry.provinces[unexploredProvinceId]!.x, z: hostGeometry.provinces[unexploredProvinceId]!.z }];
visibleEnemyArmy.routeMode = 'safest';
visibleEnemyArmy.order = { kind: 'hunt', province: unexploredProvinceId, entity: -1, ax: 12, az: 34 };
visibleEnemyArmy.corps = 900_001;
visibleEnemyArmy.attachedTo = 900_002;
visibleEnemyArmy.summonTo = 900_003;
visibleEnemyArmy.locked = true;
const battleAt = (id: number, province: number): WorldState['battles'][number] => {
  const g = hostGeometry.provinces[province]!;
  const side = (): WorldState['battles'][number]['attacker'] => ({
    armyIds: [], strength: 0, startStrength: 0, sectors: [0, 0, 0], casualties: 0,
  });
  return {
    id, x: g.x, z: g.z, province, attacker: side(), defender: side(), round: 1, momentum: 0,
    startTick: hostWorld.tick, terrainMod: 0, weatherMod: 0, siegeProvince: -1,
  };
};
const siegeAt = (id: number, province: number): WorldState['sieges'][number] => ({
  id, province, attacker: 0, armyIds: [], progress: 12, wallHP: 10, startTick: hostWorld.tick,
  mode: 'starve', breached: false, graceUntil: hostWorld.tick + 10,
});
visibilityProjectionWorld.battles = [
  battleAt(91_001, liveProvinceId), battleAt(91_002, staleProvinceId), battleAt(91_003, unexploredProvinceId),
];
visibilityProjectionWorld.sieges = [
  siegeAt(92_001, liveProvinceId), siegeAt(92_002, staleProvinceId), siegeAt(92_003, unexploredProvinceId),
];
visibilityProjectionWorld.log.push(
  { id: 93_001, tick: hostWorld.tick, kind: 'tax', realm: 0, other: -1, province: liveProvinceId, severity: 'good', params: { gold: 99_999 } },
  { id: 93_002, tick: hostWorld.tick, kind: 'battle', realm: 0, other: 2, province: liveProvinceId, severity: 'bad', params: { a: 'North', d: 'South', province: 'Visible', phase: 'won', loss: 37, privateLedger: 88_888 } },
  { id: 93_003, tick: hostWorld.tick, kind: 'victory', realm: 2, other: -1, province: -1, severity: 'good', params: { kind: 'throne' } },
  { id: 93_004, tick: hostWorld.tick, kind: 'build', realm: 0, other: -1, province: staleProvinceId, severity: 'good', params: { kind: 'bridge', province: 'Hidden', privateNote: 'not-visible' } },
);
visibilityProjectionWorld.couriers.push({
  id: 90_001, type: 'courier', owner: 1, payload: 'gold', x: 100, z: 200, heading: 0,
  path: [{ x: 400, z: 500 }, { x: 700, z: 800 }], origin: visibilityProjectionWorld.provinces.find((province) => province.owner === 1)!.id, dest: liveProvinceId,
  gold: 500, manpower: 0, invest: '', armyId: -1, mode: 'safest', speed: 40, eta: 7.5, risk: 0.84,
  escort: 0, reroutes: 3, trade: false, tradePartner: -1, startTick: 0, tasks: [],
});
visibilityProjectionWorld.diplomacy.offers.push(
  { id: 90_002, from: 0, to: 1, action: 'proposePeace', terms: { provinces: [liveProvinceId], tribute: 150, vassalize: true }, expires: visibilityProjectionWorld.tick + 600 },
  { id: 90_003, from: 0, to: 1, action: 'proposePeace', terms: { provinces: [], tribute: -75, vassalize: false }, expires: visibilityProjectionWorld.tick + 600 },
);
const visibilityProjection = projectWorldForGuest(visibilityProjectionWorld, 1);
check('guest projection sends live visible details, stale explored ownership, neutral unknowns and only visible enemy armies',
  visibilityProjection.provinces[liveProvinceId]?.garrison === 1_234 &&
  visibilityProjection.provinces[staleProvinceId]?.owner === 0 && visibilityProjection.provinces[staleProvinceId]?.garrison === 0 &&
  visibilityProjection.provinces[unexploredProvinceId]?.owner === -1 && visibilityProjection.provinces[unexploredProvinceId]?.garrison === 0 &&
  visibilityProjection.armies.some((army) => army.id === visibleEnemyArmy.id) &&
  !visibilityProjection.armies.some((army) => army.id === hiddenEnemyArmy.id) &&
  visibilityProjection.vision[2]!.explored.every((explored) => !explored));
const projectedVisibleEnemy = visibilityProjection.armies.find((army) => army.id === visibleEnemyArmy.id);
const projectedVisibleBattleEvent = visibilityProjection.log.find((event) => event.id === 93_002);
const projectedPublicVictoryEvent = visibilityProjection.log.find((event) => event.id === 93_003);
check('visible enemy orders and references are stripped; public victory and observable battle events survive without private event params',
  !!projectedVisibleEnemy && projectedVisibleEnemy.path.length === 0 && projectedVisibleEnemy.order.kind === 'none' &&
  projectedVisibleEnemy.corps === -1 && projectedVisibleEnemy.attachedTo === -1 && projectedVisibleEnemy.summonTo === -1 &&
  !visibilityProjection.log.some((event) => event.id === 93_001 || event.id === 93_004) &&
  projectedVisibleBattleEvent?.params.loss === 37 && !('privateLedger' in (projectedVisibleBattleEvent?.params ?? {})) &&
  projectedPublicVictoryEvent?.severity === 'bad');
check('battle and siege state sent to a guest is limited to currently visible provinces',
  visibilityProjection.battles.length === 1 && visibilityProjection.battles[0]?.id === 91_001 &&
  visibilityProjection.sieges.length === 1 && visibilityProjection.sieges[0]?.id === 92_001);
const courierProjectionPacket = new DeltaBuilder().build(visibilityProjection, true, true);
check('guest courier projection hides hidden-state-derived route, risk and reroute details',
  visibilityProjection.couriers.length === 1 && visibilityProjection.couriers[0]!.path.length === 0 &&
  visibilityProjection.couriers[0]!.risk === -1 && visibilityProjection.couriers[0]!.reroutes === 0 &&
  courierProjectionPacket !== null && isFullDeltaPacket(courierProjectionPacket, 1));
const fogRaster = new Uint16Array(RASTER_N * RASTER_N);
for (let z = 0; z < RASTER_N; z++) for (let x = 0; x < RASTER_N; x++) fogRaster[z * RASTER_N + x] = x < RASTER_N / 2 ? 0 : 1;
const fogGrid = new FogGrid();
fogGrid.updateFromProvinces(fogRaster, [0], [0, 1], false);
check('guest fog renderer rasterizes current and explored province IDs into the texture grid',
  fogGrid.isVisible(WORLD_SIZE * 0.25, WORLD_SIZE * 0.5) && fogGrid.isExplored(WORLD_SIZE * 0.25, WORLD_SIZE * 0.5) &&
  !fogGrid.isVisible(WORLD_SIZE * 0.75, WORLD_SIZE * 0.5) && fogGrid.isExplored(WORLD_SIZE * 0.75, WORLD_SIZE * 0.5));
if (!courierProjectionPacket) throw new Error('guest projection packet is unavailable for scene-proxy checks');
const projectionMirror = new ClientWorld();
projectionMirror.apply(courierProjectionPacket);
const liveProvinceGeo = hostGeometry.provinces[liveProvinceId]!;
const staleProvinceGeo = hostGeometry.provinces[staleProvinceId]!;
const visibleBattleProxy = { group: { visible: false }, pick: { visible: false } };
const hiddenBattleProxy = { group: { visible: true }, pick: { visible: true } };
const visibleSiegeProxy = { visible: false };
const hiddenSiegeProxy = { visible: true };
updateBattleSiegeVisibility(
  fogGrid,
  projectionMirror,
  hostGeometry,
  true,
  new Map([[91_001, visibleBattleProxy], [91_002, hiddenBattleProxy]]),
  new Map([[92_001, visibleSiegeProxy], [92_002, hiddenSiegeProxy]]),
);
check('battle badges and battle/siege pick proxies use current guest vision, not merely explored state',
  isEntityCurrentlyVisible(fogGrid, projectionMirror, true, liveProvinceId, liveProvinceGeo.x, liveProvinceGeo.z) &&
  !isEntityCurrentlyVisible(fogGrid, projectionMirror, true, staleProvinceId, staleProvinceGeo.x, staleProvinceGeo.z) &&
  !isEntityCurrentlyVisible(fogGrid, projectionMirror, true, unexploredProvinceId, 0, 0) &&
  isEntityCurrentlyVisible(fogGrid, projectionMirror, false, unexploredProvinceId, 0, 0) &&
  visibleBattleProxy.group.visible && visibleBattleProxy.pick.visible && !hiddenBattleProxy.group.visible &&
  !hiddenBattleProxy.pick.visible && visibleSiegeProxy.visible && !hiddenSiegeProxy.visible);
const orderProvincePair = hostWorld.provinces
  .filter((province) => province.owner === 1 && province.controller === 1)
  .flatMap((homeProvince) => hostWorld.provinces
    .filter((province) => province.owner === 0 && province.controller === 0)
    .map((enemyProvince) => {
      const homeGeo = hostGeometry.provinces[homeProvince.id]!;
      const enemyGeo = hostGeometry.provinces[enemyProvince.id]!;
      return {
        homeProvince,
        enemyProvince,
        homeGeo,
        enemyGeo,
        distance: Math.hypot(enemyGeo.x - homeGeo.x, enemyGeo.z - homeGeo.z),
      };
    }))
  .filter(({ homeGeo, enemyGeo, distance }) => distance < 420 &&
    hostGeometry.pathfinder.findPath({ x: homeGeo.x, z: homeGeo.z }, { x: enemyGeo.x, z: enemyGeo.z }) !== null)
  .sort((a, b) => a.distance - b.distance)[0];
if (!orderProvincePair) throw new Error('guest order-visibility probe has no reachable nearby enemy province');
const orderHomeProvince = orderProvincePair.homeProvince;
const orderEnemyProvince = { province: orderProvincePair.enemyProvince, geo: orderProvincePair.enemyGeo };
const orderHomeGeo = orderProvincePair.homeGeo;
const makeOrderVisionProbe = (visible: boolean, kind: 'hunt' | 'raid') => {
  const world = structuredClone(hostWorld);
  world.realms[1]!.isPlayer = true;
  world.vision[1]!.current.fill(false);
  world.vision[1]!.explored.fill(false);
  world.vision[1]!.lastKnownOwner.fill(-2);
  world.vision[1]!.current[orderHomeProvince.id] = true;
  world.vision[1]!.explored[orderHomeProvince.id] = true;
  world.vision[1]!.lastKnownOwner[orderHomeProvince.id] = 1;
  if (visible) {
    world.vision[1]!.current[orderEnemyProvince.province.id] = true;
    world.vision[1]!.explored[orderEnemyProvince.province.id] = true;
    world.vision[1]!.lastKnownOwner[orderEnemyProvince.province.id] = 0;
  }
  world.diplomacy.wars = [{ id: 94_001, attackers: [1], defenders: [0], started: 0, warscore: 0, battleScore: 0, leaderA: 1, leaderD: 0 }];
  const army = structuredClone(world.armies.find((entry) => entry.owner === 1)!);
  const enemy = structuredClone(world.armies.find((entry) => entry.owner === 0)!);
  army.x = orderHomeGeo.x;
  army.z = orderHomeGeo.z;
  army.lastProvince = orderHomeProvince.id;
  army.path = [];
  army.battle = -1;
  army.siege = -1;
  army.corps = -1;
  army.attachedTo = -1;
  army.summonTo = -1;
  army.stance = kind === 'hunt' ? 'hunt' : 'march';
  army.order = { kind, province: orderHomeProvince.id, entity: -1, ax: orderHomeGeo.x, az: orderHomeGeo.z };
  enemy.x = orderEnemyProvince.geo.x;
  enemy.z = orderEnemyProvince.geo.z;
  enemy.lastProvince = orderEnemyProvince.province.id;
  enemy.path = [];
  enemy.order = { kind: 'none', province: -1, entity: -1, ax: 0, az: 0 };
  enemy.battle = -1;
  enemy.siege = -1;
  enemy.immuneUntil = 0;
  for (const slot of enemy.slots) {
    slot.count = 1;
    slot.maxCount = 1;
  }
  world.armies = [army, enemy];
  world.tick = (10 - (army.id % 10)) % 10;
  return { world, army, ctx: { ...hostSimContext, world, riskCache: new Map() } as SimContext };
};
const hiddenHunt = makeOrderVisionProbe(false, 'hunt');
const visibleHunt = makeOrderVisionProbe(true, 'hunt');
tickArmies(hiddenHunt.ctx);
tickArmies(visibleHunt.ctx);
const hiddenRaid = makeOrderVisionProbe(false, 'raid');
const visibleRaid = makeOrderVisionProbe(true, 'raid');
tickArmies(hiddenRaid.ctx);
tickArmies(visibleRaid.ctx);
check('guest hunt and raid orders cannot auto-route or retarget through hidden enemy information',
  hiddenHunt.army.path.length === 0 && visibleHunt.army.path.length > 0 &&
  hiddenRaid.army.order.province === orderHomeProvince.id &&
  visibleRaid.army.order.province === orderEnemyProvince.province.id);
const playerGuestEconomyWorld = structuredClone(hostWorld);
const aiGuestEconomyWorld = structuredClone(hostWorld);
playerGuestEconomyWorld.config.difficulty = 'hard';
aiGuestEconomyWorld.config.difficulty = 'hard';
playerGuestEconomyWorld.realms[1]!.isPlayer = true;
aiGuestEconomyWorld.realms[1]!.isPlayer = false;
const playerGuestEconomyContext: SimContext = { ...hostSimContext, world: playerGuestEconomyWorld };
const aiGuestEconomyContext: SimContext = { ...hostSimContext, world: aiGuestEconomyWorld };
const guestGrossYield = playerGuestEconomyWorld.provinces.reduce((sum, province) =>
  province.owner === 1 && province.controller === 1
    ? sum + projectedYield(playerGuestEconomyContext, province, ECONOMY.taxFractionAuto)
    : sum, 0);
const guestUpkeep = upkeepOf(playerGuestEconomyContext, 1);
recalcRealms(playerGuestEconomyContext);
recalcRealms(aiGuestEconomyContext);
const hardProfile = DIFFICULTY_PROFILES.hard;
check('nonzero seated guest receives player-side difficulty multipliers instead of AI economics',
  playerGuestEconomyWorld.realms[1]!.income === Math.round(guestGrossYield - guestUpkeep * hardProfile.playerUpkeepMul) &&
  aiGuestEconomyWorld.realms[1]!.income === Math.round(guestGrossYield * hardProfile.aiIncomeMul - guestUpkeep) &&
  playerGuestEconomyWorld.realms[1]!.manpowerMax < aiGuestEconomyWorld.realms[1]!.manpowerMax);
const graceWorld = structuredClone(hostWorld);
const graceGeometry = {
  ...hostGeometry,
  provinces: hostGeometry.provinces.map((province) => ({ ...province, neighbors: [...province.neighbors] })),
};
const graceGuestProvince = graceWorld.provinces.find((province) => province.owner === 1);
if (!graceGuestProvince || !graceWorld.realms[2]) throw new Error('AI grace probe has no guest or AI realm');
for (const province of graceWorld.provinces) {
  if (province.owner === 2) graceGeometry.provinces[province.id]!.neighbors = [graceGuestProvince.id];
}
graceWorld.realms[0]!.alive = false;
graceWorld.realms[1]!.isPlayer = true;
graceWorld.realms[2]!.ai.personality = 'defensive';
graceWorld.realms[2]!.ai.aggression = 100;
graceWorld.realms[2]!.ai.nextThink = 0;
graceWorld.realms[2]!.gold = 0;
graceWorld.armies = [];
graceWorld.tick = 1_000;
const graceContext: SimContext = {
  ...hostSimContext,
  world: graceWorld,
  geo: graceGeometry,
  rng: new Rng(0x91a7),
  pf: graceGeometry.pathfinder,
  riskCache: new Map(),
};
tickAI(graceContext);
check('AI attack grace also protects a nonzero seated guest realm', graceWorld.diplomacy.wars.length === 0);
graceWorld.tick = 1_600;
graceWorld.realms[2]!.ai.nextThink = 0;
tickAI(graceContext);
check('AI can consider the seated guest as a target after the shared player grace expires',
  graceWorld.diplomacy.wars.some((war) => war.attackers.includes(2) && war.defenders.includes(1)));
const diplomacyWorld = structuredClone(hostWorld);
diplomacyWorld.realms[1]!.isPlayer = true;
diplomacyWorld.diplomacy.wars.push({
  id: 77, attackers: [2], defenders: [1], started: 0, warscore: 0, battleScore: 0, leaderA: 2, leaderD: 1,
});
diplomacyWorld.diplomacy.relations[1 * diplomacyWorld.realms.length + 2] = 80;
diplomacyWorld.diplomacy.relations[2 * diplomacyWorld.realms.length + 1] = 80;
diplomacyWorld.diplomacy.infamy[0] = 1_000;
const diplomacyContext: SimContext = { ...hostSimContext, world: diplomacyWorld };
const guestPeaceOffered = proposePeace(diplomacyContext, 2, 1, { provinces: [], tribute: 0, vassalize: false });
const guestPeaceIsPending = diplomacyWorld.diplomacy.wars.length === 1 &&
  diplomacyWorld.diplomacy.offers.some((offer) => offer.from === 2 && offer.to === 1 && offer.action === 'proposePeace');
diplomacyWorld.diplomacy.wars = [];
const guestTreatyOffered = proposeTreaty(diplomacyContext, 'alliance', 2, 1);
const guestTreatyIsPending = diplomacyWorld.diplomacy.offers.some((offer) => offer.from === 2 && offer.to === 1 && offer.action === 'alliance') &&
  !diplomacyWorld.diplomacy.treaties.some((treaty) => treaty.kind === 'alliance' && ((treaty.a === 2 && treaty.b === 1) || (treaty.a === 1 && treaty.b === 2)));
callCoalition(diplomacyContext, 2, 0);
const coalition = diplomacyWorld.diplomacy.coalitions.find((entry) => entry.target === 0);
check('diplomacy routes peace and treaty offers to a nonzero human seat instead of auto-resolving them as AI',
  guestPeaceOffered && guestPeaceIsPending && guestTreatyOffered && guestTreatyIsPending);
check('AI coalitions do not enroll a seated guest realm automatically', !!coalition && coalition.members.includes(2) && !coalition.members.includes(1));
const monthlyCoalitionWorld = structuredClone(hostWorld);
monthlyCoalitionWorld.realms[1]!.isPlayer = true;
monthlyCoalitionWorld.diplomacy.infamy[2] = 40;
const monthlyRealmCount = monthlyCoalitionWorld.realms.length;
monthlyCoalitionWorld.diplomacy.relations[monthlyRealmCount + 2] = 0;
monthlyCoalitionWorld.diplomacy.relations[2 * monthlyRealmCount + 1] = 0;
const monthlyCoalitionContext: SimContext = { ...hostSimContext, world: monthlyCoalitionWorld };
monthlyDiplomacy(monthlyCoalitionContext);
check('monthly AI coalition formation does not select a human guest as its initiator',
  !monthlyCoalitionWorld.diplomacy.coalitions.some((entry) => entry.target === 2 && entry.members.includes(1)));
diplomacyWorld.diplomacy.wars.push({
  id: 78, attackers: [2], defenders: [0], started: 0, warscore: 0, battleScore: 0, leaderA: 2, leaderD: 0,
});
const hostPeaceOffered = proposePeace(diplomacyContext, 2, 0, { provinces: [], tribute: 0, vassalize: false });
const hostTreatyOffered = proposeTreaty(diplomacyContext, 'alliance', 2, 0);
const hostPeaceIsPending = diplomacyWorld.diplomacy.offers.some((offer) => offer.from === 2 && offer.to === 0 && offer.action === 'proposePeace');
const hostTreatyIsPending = diplomacyWorld.diplomacy.offers.some((offer) => offer.from === 2 && offer.to === 0 && offer.action === 'alliance') &&
  !diplomacyWorld.diplomacy.treaties.some((treaty) => treaty.kind === 'alliance' && ((treaty.a === 2 && treaty.b === 0) || (treaty.a === 0 && treaty.b === 2)));
const aiDiplomacyWorld = structuredClone(hostWorld);
const realmCount = aiDiplomacyWorld.realms.length;
aiDiplomacyWorld.diplomacy.relations[2] = 80;
aiDiplomacyWorld.diplomacy.relations[2 * realmCount] = 80;
const aiDiplomacyContext: SimContext = { ...hostSimContext, world: aiDiplomacyWorld };
const aiTreatyProposed = proposeTreaty(aiDiplomacyContext, 'alliance', 0, 2);
const aiTreatyAutoResolved = aiDiplomacyWorld.diplomacy.treaties.some((treaty) => treaty.kind === 'alliance' && treaty.a === 0 && treaty.b === 2) &&
  !aiDiplomacyWorld.diplomacy.offers.some((offer) => offer.to === 2 && offer.action === 'alliance');
check('host playerRealm continues to receive pending peace and treaty offers', hostPeaceOffered && hostPeaceIsPending && hostTreatyOffered && hostTreatyIsPending);
check('treaty proposals to AI realms still auto-resolve under the existing acceptance rules', aiTreatyProposed && aiTreatyAutoResolved);
const claimedPeaceProvinceId = hostWorld.provinces.find((province) => province.owner === 0)?.id;
if (claimedPeaceProvinceId === undefined) throw new Error('peace authorization probe has no enemy province');
const peaceAuthorizationWorld = structuredClone(hostWorld);
peaceAuthorizationWorld.realms[1]!.isPlayer = true;
peaceAuthorizationWorld.provinces[claimedPeaceProvinceId]!.controller = 1;
peaceAuthorizationWorld.diplomacy.wars = [{ id: 97_001, attackers: [1], defenders: [0], started: 0, warscore: 50, battleScore: 0, leaderA: 1, leaderD: 0 }];
peaceAuthorizationWorld.vision[1]!.current[claimedPeaceProvinceId] = true;
const peaceTermsCommand = {
  type: 'diplomacy' as const, action: 'proposePeace' as const, target: 0,
  terms: { provinces: [claimedPeaceProvinceId], tribute: 0, vassalize: false },
};
const occupiedVisiblePeaceTerms = authorizeGuestGameplayCommand({ ...hostSimContext, world: peaceAuthorizationWorld }, 1, peaceTermsCommand);
peaceAuthorizationWorld.vision[1]!.current[claimedPeaceProvinceId] = false;
peaceAuthorizationWorld.vision[1]!.explored[claimedPeaceProvinceId] = true;
const occupiedHiddenPeaceTerms = authorizeGuestGameplayCommand({ ...hostSimContext, world: peaceAuthorizationWorld }, 1, peaceTermsCommand);
peaceAuthorizationWorld.provinces[claimedPeaceProvinceId]!.controller = 0;
peaceAuthorizationWorld.vision[1]!.current[claimedPeaceProvinceId] = true;
const unoccupiedPeaceTerms = authorizeGuestGameplayCommand({ ...hostSimContext, world: peaceAuthorizationWorld }, 1, peaceTermsCommand);
check('guest peace demands may name visible enemy-owned provinces the guest occupies, never hidden or unoccupied ones',
  occupiedVisiblePeaceTerms === null && occupiedHiddenPeaceTerms === 'not-authorized' && unoccupiedPeaceTerms === 'not-authorized');
const peaceOfferWorld = structuredClone(hostWorld);
peaceOfferWorld.realms[1]!.isPlayer = true;
const demandedGuestProvince = peaceOfferWorld.provinces.find((province) => province.owner === 1)!;
demandedGuestProvince.controller = 0;
peaceOfferWorld.vision[1]!.current[demandedGuestProvince.id] = false;
peaceOfferWorld.vision[1]!.explored[demandedGuestProvince.id] = true;
peaceOfferWorld.vision[1]!.lastKnownOwner[demandedGuestProvince.id] = 1;
peaceOfferWorld.diplomacy.wars = [{ id: 97_002, attackers: [0], defenders: [1], started: 0, warscore: 40, battleScore: 0, leaderA: 0, leaderD: 1 }];
peaceOfferWorld.diplomacy.offers = [{
  id: 97_003, from: 0, to: 1, action: 'proposePeace',
  terms: { provinces: [demandedGuestProvince.id], tribute: 0, vassalize: false }, expires: peaceOfferWorld.tick + 100,
}];
const projectedPeaceOffer = projectWorldForGuest(peaceOfferWorld, 1).diplomacy.offers[0];
const unrelatedGuestWorld = structuredClone(peaceOfferWorld);
unrelatedGuestWorld.realms[2]!.isPlayer = true;
const unrelatedAccept = applyGuestGameplayCommand({ ...hostSimContext, world: unrelatedGuestWorld }, 2, { type: 'answerOffer', id: 97_003, accept: true });
const acceptedPeaceOffer = applyGuestGameplayCommand({ ...hostSimContext, world: peaceOfferWorld }, 1, { type: 'answerOffer', id: 97_003, accept: true });
check('incoming peace terms are recipient-scoped and an explicit guest acceptance can transfer an enemy-occupied demand',
  projectedPeaceOffer?.terms?.provinces.includes(demandedGuestProvince.id) === true && unrelatedAccept === 'not-authorized' &&
  acceptedPeaceOffer === null && peaceOfferWorld.provinces[demandedGuestProvince.id]?.owner === 0 &&
  peaceOfferWorld.diplomacy.wars.length === 0 && peaceOfferWorld.diplomacy.offers.length === 0);
const vassalWorld = structuredClone(hostWorld);
vassalWorld.armies = vassalWorld.armies.filter((army) => army.owner !== 1);
vassalWorld.realms[0]!.provinceCount = 100;
vassalWorld.realms[1]!.provinceCount = 1;
vassalWorld.realms[1]!.vassalOf = -1;
vassalWorld.realms[1]!.isPlayer = true;
const vassalContext: SimContext = { ...hostSimContext, world: vassalWorld };
const humanRealmProtected = !vassalize(vassalContext, 0, 1) && vassalWorld.realms[1]!.vassalOf === -1 &&
  !vassalWorld.diplomacy.treaties.some((treaty) => treaty.kind === 'vassal' && treaty.b === 1);
vassalWorld.realms[1]!.isPlayer = false;
const independentRealmVassalized = vassalize(vassalContext, 0, 1) && vassalWorld.realms[1]!.vassalOf === 0 &&
  vassalWorld.diplomacy.treaties.some((treaty) => treaty.kind === 'vassal' && treaty.a === 0 && treaty.b === 1);
check('host cannot vassalize a nonzero human seat, while independent AI vassalization remains available',
  humanRealmProtected && independentRealmVassalized);
const calledGuestWarWorld = structuredClone(hostWorld);
calledGuestWarWorld.realms[1]!.isPlayer = true;
calledGuestWarWorld.realms[1]!.vassalOf = 0;
calledGuestWarWorld.diplomacy.treaties.push({
  id: calledGuestWarWorld.diplomacy.nextId++, kind: 'vassal', a: 0, b: 1, since: 0, until: -1,
});
const calledGuestWarContext: SimContext = { ...hostSimContext, world: calledGuestWarWorld, rng: new Rng(0x4d31) };
const warStarted = declareWar(calledGuestWarContext, 2, 0);
const guestWarCallEvent = calledGuestWarWorld.log.find((event) => event.kind === 'war' && event.realm === 1 && event.params.called === 1);
const hostWarEvent = calledGuestWarWorld.log.find((event) => event.kind === 'war' && event.realm === 2 && event.params.called === undefined);
check('war notifications mark a nonzero human ally as called while preserving host-target severity',
  warStarted && guestWarCallEvent?.severity === 'warn' && hostWarEvent?.severity === 'bad');
function realmDeathEvent(realmId: number): string | undefined {
  const deathWorld = structuredClone(hostWorld);
  if (realmId !== 2) deathWorld.realms[realmId]!.isPlayer = realmId === 1;
  for (const province of deathWorld.provinces) {
    if (province.owner === realmId) {
      province.owner = realmId === 0 ? 1 : 0;
      province.controller = province.owner;
    }
  }
  const deathContext: SimContext = { ...hostSimContext, world: deathWorld };
  checkRealmDeath(deathContext);
  return deathWorld.log.find((event) => event.kind === 'conquest' && event.realm === realmId)?.severity;
}
check('conquest severity remains bad for the host and human guest, and warn for AI realms',
  realmDeathEvent(0) === 'bad' && realmDeathEvent(1) === 'bad' && realmDeathEvent(2) === 'warn');
hostWorld.tick = 240;
hostWorld.weather[0]!.kind = 'storm';
hostWorld.weather[0]!.until = 999999;
hostWorld.realms[0]!.gold = 98765;
hostWorld.realms[1]!.gold = 543;
const hiddenStatusRealm = hostWorld.realms[2]!;
hiddenStatusRealm.alive = false;
hostWorld.realms[1]!.ruler.name = bigMemo;
const hiddenProvince = hostWorld.provinces.find((province) => province.owner === 0)!;
const ownedProvince = hostWorld.provinces.find((province) => province.owner === 1)!;
hiddenProvince.garrison = 8765;
const hiddenArmy = hostWorld.armies.find((army) => army.owner === 0)!;
hiddenArmy.name = 'private enemy army';
hostWorld.diplomacy.relations[2] = 73;
hostWorld.diplomacy.relations[6] = -41;
hostWorld.diplomacy.infamy[0] = 89;
hostWorld.diplomacy.treaties.push({ id: 900, kind: 'trade', a: 0, b: 2, since: 1, until: 300 });
hostWorld.log.push({ id: 900, tick: 240, kind: 'tax', realm: 0, other: -1, province: hiddenProvince.id, severity: 'info', params: { memo: bigMemo } });
const wrongHostWorld = structuredClone(hostWorld);
wrongHostWorld.playerRealm = 1;
check('host refuses a snapshot when worker and host-seat realms disagree', !hostSession.sendInitialState('guest-1', wrongHostWorld, () => undefined).ok);
const guestSnapshotWorld: WorldState = { ...hostWorld, multiplayer: hostSession.campaign };
const outboundFrames: string[] = [];
const sent = joined.ok ? hostSession.sendInitialState('guest-1', guestSnapshotWorld, (frame) => outboundFrames.push(frame)) : { ok: false as const, reason: 'invalid-snapshot' as const };
check('host builds and sends a real DeltaBuilder snapshot in bounded chunks', sent.ok && outboundFrames.length > 2 && outboundFrames.every((frame) => frame.length <= MAX_GAME_SESSION_FRAME_CHARS));
const guestIdentity = { sessionId, peerId: 'guest-1', realmId: 1 };
const received = decodeGuestInitialState(outboundFrames, guestIdentity);
check('guest verifies session, assigned realm, tick, complete packet and checksum before apply', received.ok && received.value.packet.full && received.value.packet.tick === 240 && received.value.packet.playerRealm === 1 && received.value.checksum === (sent.ok ? sent.checksum : '') && received.value.snapshotId === (sent.ok ? sent.snapshotId : ''));
const guestPacket = received.ok ? received.value.packet : null;
if (!guestPacket) throw new Error('guest snapshot packet is unavailable');
const guestGeometryPacket = projectGeometryForGuest(
  toPacket(hostGeometry),
  guestPacket.provinces.map((province) => province.owner),
  guestPacket.throneProvince,
);
check('guest geometry preserves public map data but omits the source seed and starting ownership map',
  guestGeometryPacket.seed === (hostGeometry.checksum >>> 0) && guestGeometryPacket.realmStarts.length === 0 &&
  guestGeometryPacket.startOwners.every((owner, index) => owner === guestPacket.provinces[index]?.owner) &&
  guestGeometryPacket.throneProvince === guestPacket.throneProvince);
check('initial guest view redacts foreign treasury, provinces, armies, history and diplomacy', !!guestPacket &&
  guestPacket.realms.find((realm) => realm.id === 0)?.gold === 0 &&
  guestPacket.realms.find((realm) => realm.id === 2)?.alive === true &&
  guestPacket.realms.find((realm) => realm.id === 0)?.capital === -1 &&
  guestPacket.realms.find((realm) => realm.id === 0)?.ruler.name === 'Unknown' &&
  guestPacket.config?.seed === '' && guestPacket.config?.rulerName === bigMemo &&
  guestPacket.config?.kingdomName === hostWorld.realms[1]!.name &&
  guestPacket.provinces[hiddenProvince.id]?.owner === -1 && guestPacket.provinces[hiddenProvince.id]?.garrison === 0 &&
  guestPacket.provinces[ownedProvince.id]?.owner === 1 && guestPacket.armies.every((army) => army.owner === 1) &&
  guestPacket.diplomacy?.relations[2] === 0 && guestPacket.diplomacy?.relations[6] === 0 &&
  guestPacket.diplomacy?.infamy[0] === 0 && guestPacket.diplomacy?.treaties.length === 0 && guestPacket.events.length === 0 &&
  guestPacket.snapshots?.length === 0);
const privacyFixture = structuredClone(guestSnapshotWorld);
if (privacyFixture.multiplayer) {
  (privacyFixture.multiplayer as unknown as Record<string, unknown>).resumeToken = resumeTokenFor('unexpected-field');
  (privacyFixture.multiplayer as unknown as Record<string, unknown>).privateCredential = resumeTokenFor('private-credential');
}
const directGuestProjection = projectWorldForGuest(privacyFixture, 1);
const directGuestProjectionText = JSON.stringify(directGuestProjection);
const initialSnapshotText = outboundFrames.join('');
check('resume tokens and host roster credentials are absent from guest projections and snapshot frames',
  !directGuestProjectionText.includes('resumeToken') && !initialSnapshotText.includes('resumeToken') &&
  !directGuestProjectionText.includes(resumeTokenFor('guest-1')) && !directGuestProjectionText.includes(resumeTokenFor('guest-2')) &&
  !directGuestProjectionText.includes(resumeTokenFor('unexpected-field')) && !directGuestProjectionText.includes(resumeTokenFor('private-credential')) &&
  !initialSnapshotText.includes(resumeTokenFor('guest-1')) && !initialSnapshotText.includes(resumeTokenFor('guest-2')) &&
  directGuestProjection.multiplayer?.allianceCooldownUntil.every((deadline) => deadline === 0) === true &&
  directGuestProjection.multiplayer?.roster.length === 0);
check('guest gets current public weather but not the authoritative change deadline', !!guestPacket &&
  guestPacket.weather.length === hostWorld.weather.length &&
  guestPacket.weather.every((weather, index) => weather.kind === hostWorld.weather[index]?.kind && weather.until === 0) &&
  guestPacket.weather[0]?.kind === 'storm' && hostWorld.weather[0]?.until === 999999);
const sourceOutcome = { kind: 'conquest', winner: 2, tick: 239, hostNote: 'host-private' } as NonNullable<typeof hostWorld.victory>;
const publicOutcome = projectWorldForGuest({ ...hostWorld, victory: sourceOutcome }, 1).victory;
const hostDefeat = projectWorldForGuest({ ...hostWorld, victory: { kind: 'defeat', winner: -1, tick: 239 } }, 1).victory;
check('guest receives only public match-result fields, not a host-local defeat', !!publicOutcome &&
  publicOutcome.kind === 'conquest' && publicOutcome.winner === 2 && publicOutcome.tick === 239 &&
  !('hostNote' in publicOutcome) && hostDefeat === null);
const guestVictoryWorld = structuredClone(hostWorld);
guestVictoryWorld.victory = null;
guestVictoryWorld.realms[1]!.isPlayer = true;
guestVictoryWorld.config.victory = 'throne';
guestVictoryWorld.tick = 60_000;
guestVictoryWorld.throneProvince = orderEnemyProvince.province.id;
guestVictoryWorld.throneHolder = 1;
guestVictoryWorld.throneSince = 0;
guestVictoryWorld.provinces[guestVictoryWorld.throneProvince]!.owner = 1;
guestVictoryWorld.provinces[guestVictoryWorld.throneProvince]!.controller = 1;
checkVictory({ ...hostSimContext, world: guestVictoryWorld });
const guestVictoryProjection = projectWorldForGuest(guestVictoryWorld, 1);
const guestVictoryEvent = guestVictoryProjection.log.find((event) => event.kind === 'victory');
check('a nonzero human winner receives the public victory state and globally projected victory event without history snapshots',
  guestVictoryProjection.victory?.kind === 'throne' && guestVictoryProjection.victory.winner === 1 &&
  guestVictoryEvent?.severity === 'good' && guestVictoryProjection.snapshots.length === 0);
const guestEliminationWorld = structuredClone(hostWorld);
guestEliminationWorld.realms[1]!.isPlayer = true;
guestEliminationWorld.config.victory = 'endless';
for (const province of guestEliminationWorld.provinces) {
  if (province.owner === 1) {
    province.owner = 0;
    province.controller = 0;
  }
}
checkRealmDeath({ ...hostSimContext, world: guestEliminationWorld });
checkVictory({ ...hostSimContext, world: guestEliminationWorld });
const eliminatedGuestView = projectWorldForGuest(guestEliminationWorld, 1);
const uninvolvedGuestView = projectWorldForGuest(guestEliminationWorld, 2);
check('guest elimination is visible to its owner as a conquest defeat but does not end a live host match or leak to another seat',
  guestEliminationWorld.realms[1]!.alive === false && guestEliminationWorld.victory === null &&
  eliminatedGuestView.realms[1]?.alive === false &&
  eliminatedGuestView.log.some((event) => event.kind === 'conquest' && event.realm === 1 && event.severity === 'bad') &&
  uninvolvedGuestView.realms[1]?.alive === true && !uninvolvedGuestView.log.some((event) => event.kind === 'conquest' && event.realm === 1));
const hostDefeatWorld = structuredClone(hostWorld);
hostDefeatWorld.victory = { kind: 'defeat', winner: -1, tick: 239 };
hostDefeatWorld.log.push({ id: 94_001, tick: 239, kind: 'defeat', realm: 0, other: -1, province: -1, severity: 'bad', params: {} });
const hostDefeatView = projectWorldForGuest(hostDefeatWorld, 1);
check('host-local defeat remains absent from the guest result and event log',
  hostDefeatView.victory === null && !hostDefeatView.log.some((event) => event.kind === 'defeat'));
check('projection never mutates authoritative host state', hostWorld.playerRealm === 0 && hostWorld.realms[1]!.gold === 543 && hostWorld.realms[0]!.gold === 98765 && hiddenStatusRealm.alive === false && hiddenProvince.garrison === 8765);
const guestAck = received.ok ? encodeGuestSnapshotAck(received.value) : '';
const admissionArmyId = hostWorld.armies.find((army) => army.owner === 1)?.id;
if (admissionArmyId === undefined) throw new Error('command-admission probe has no guest army');
const commandFrame = (sequence: number): string => encodeGameSessionFrame({
  version: GAME_SESSION_PROTOCOL_VERSION,
  type: 'guest-command',
  sessionId,
  peerId: 'guest-1',
  sequence,
  command: { type: 'stop', ids: [admissionArmyId] },
});
const beforeSnapshotAckAdmission = hostSession.acceptGuestCommand(commandFrame(1));
const replayBeforeSnapshotAck = hostSession.acceptGuestCommand(commandFrame(1));
const guestMirror = new ClientWorld();
const expectedGuestIdentity = { sessionId, peerId: 'guest-1', resumeToken: resumeTokenFor('guest-1') };
const sessionPortSent: string[] = [];
const sessionPortListeners = new Set<(frame: string) => void>();
const sessionPort: GameSessionPort = {
  sendSessionFrame: (frame) => sessionPortSent.push(frame),
  subscribeSessionFrames: (listener) => {
    sessionPortListeners.add(listener);
    return () => { sessionPortListeners.delete(listener); };
  },
};
const sessionEvents: GuestGameSessionEvent[] = [];
const guestClient = new GuestGameSessionClient(sessionPort, guestMirror, expectedGuestIdentity, (event) => sessionEvents.push(event));
expectedGuestIdentity.peerId = 'guest-2';
const clientStarted = guestClient.start();
const sentJoin = parseGameSessionFrame(sessionPortSent[0]);
const deliverSessionFrame = (frame: string): void => {
  for (const listener of [...sessionPortListeners]) listener(frame);
};
const hostLobbyFrameForGuest = encodeGameSessionFrame({
  version: GAME_SESSION_PROTOCOL_VERSION,
  type: 'lobby-state',
  sessionId,
  peerId: 'guest-1',
  state: hostSession.lobbyState(hostWorld),
});
if (joined.ok) deliverSessionFrame(joined.welcome);
deliverSessionFrame(hostLobbyFrameForGuest);
for (const frame of outboundFrames) deliverSessionFrame(frame);
const clientAck = sessionPortSent.at(-1) ?? '';
const parsedClientAck = parseGameSessionFrame(clientAck);
check('guest client pins identity, sends join, applies only verified state and auto-ACKs', clientStarted && sentJoin.ok && sentJoin.value.type === 'join' &&
  sentJoin.value.sessionId === sessionId && sentJoin.value.peerId === 'guest-1' && parsedClientAck.ok && parsedClientAck.value.type === 'snapshot-ack' &&
  clientAck === guestAck && sessionEvents.some((event) => event.type === 'welcome') &&
  !sessionEvents.some((event) => event.type === 'welcome' && JSON.stringify(event).includes(resumeTokenFor('guest-1'))) &&
  sessionEvents.some((event) => event.type === 'ready' && event.tick === 240) &&
  guestClient.ready && guestMirror.ready && guestMirror.playerRealm === 1 && guestMirror.realms.get(1)?.gold === 543);
guestClient.dispose();
const [rejectionHostPort, rejectionGuestPort] = createMemoryPortPair();
const rejectionEvents: GuestGameSessionEvent[] = [];
const rejectedGuest = new GuestGameSessionClient(rejectionGuestPort, new ClientWorld(), { sessionId, peerId: 'rejected-guest', resumeToken: resumeTokenFor('rejected-guest') }, (event) => rejectionEvents.push(event));
const rejectedGuestStarted = rejectedGuest.start();
rejectionHostPort.sendSessionFrame(encodeGameSessionFrame({ ...joinRejectProbe, peerId: 'rejected-guest' }));
check('guest displays a host-provided full-session rejection without applying game state',
  rejectedGuestStarted && rejectionEvents.some((event) => event.type === 'join-rejected' && event.reason === 'session-full') && !rejectedGuest.ready);
rejectedGuest.dispose();
const [unavailableHostPort, unavailableGuestPort] = createMemoryPortPair();
const unavailableGuestEvents: GuestGameSessionEvent[] = [];
const unavailableGuest = new GuestGameSessionClient(unavailableGuestPort, new ClientWorld(), { sessionId, peerId: 'no-realm-guest', resumeToken: resumeTokenFor('no-realm-guest') }, (event) => unavailableGuestEvents.push(event));
const unavailableGuestStarted = unavailableGuest.start();
unavailableHostPort.sendSessionFrame(encodeGameSessionFrame({ ...joinRejectProbe, peerId: 'no-realm-guest', reason: 'realm-unavailable' }));
check('guest displays a host-provided no-realm rejection without applying game state',
  unavailableGuestStarted && unavailableGuestEvents.some((event) => event.type === 'join-rejected' && event.reason === 'realm-unavailable') && !unavailableGuest.ready);
unavailableGuest.dispose();
const queuedGuestFrames: string[] = [];
const queuedGuestListeners = new Set<(frame: string) => void>();
const queuedGuestPort: GameSessionPort = {
  sendSessionFrame: (frame) => queuedGuestFrames.push(frame),
  subscribeSessionFrames: (listener) => {
    queuedGuestListeners.add(listener);
    return () => { queuedGuestListeners.delete(listener); };
  },
};
const queuedGuestEvents: GuestGameSessionEvent[] = [];
const queuedGuestClient = new GuestGameSessionClient(queuedGuestPort, new ClientWorld(), { sessionId, peerId: 'guest-1', resumeToken: resumeTokenFor('guest-1') }, (event) => queuedGuestEvents.push(event));
queuedGuestClient.start();
for (const frame of [joined.ok ? joined.welcome : '', hostLobbyFrameForGuest, ...outboundFrames]) {
  for (const listener of [...queuedGuestListeners]) listener(frame);
}
const queuedGuestArmyId = hostWorld.armies.find((army) => army.owner === 1)?.id;
if (queuedGuestArmyId === undefined) throw new Error('guest command queue probe has no assigned army');
let locallyAcceptedCommands = 0;
for (let index = 0; index < MAX_PENDING_GUEST_CLIENT_COMMANDS + 1; index++) {
  if (queuedGuestClient.sendCommand({ type: 'stop', ids: [queuedGuestArmyId] })) locallyAcceptedCommands++;
}
const localOverflowRejected = !queuedGuestClient.sendCommand({ type: 'stop', ids: [queuedGuestArmyId] });
const localCommandFrames = (): Extract<GameSessionFrame, { type: 'guest-command' }>[] => queuedGuestFrames
  .map(parseGameSessionFrame)
  .filter((result): result is { ok: true; value: Extract<GameSessionFrame, { type: 'guest-command' }> } =>
    result.ok && result.value.type === 'guest-command')
  .map((result) => result.value);
const beforeCommandAck = localCommandFrames();
for (const listener of [...queuedGuestListeners]) listener(encodeGuestCommandAck({ sessionId, peerId: 'guest-1' }, 1, 240));
const afterCommandAck = localCommandFrames();
check('guest client caps its local backlog and sends exactly one command until its matching result',
  queuedGuestClient.ready && locallyAcceptedCommands === MAX_PENDING_GUEST_CLIENT_COMMANDS + 1 && localOverflowRejected &&
  beforeCommandAck.length === 1 && beforeCommandAck[0]?.sequence === 1 &&
  afterCommandAck.length === 2 && afterCommandAck[1]?.sequence === 2 &&
  queuedGuestEvents.some((event) => event.type === 'command-ack' && event.sequence === 1));
queuedGuestClient.dispose();
const hostPortSent: string[] = [];
const hostPortListeners = new Set<(frame: string) => void>();
const hostPort: GameSessionPort = {
  sendSessionFrame: (frame) => hostPortSent.push(frame),
  subscribeSessionFrames: (listener) => {
    hostPortListeners.add(listener);
    return () => { hostPortListeners.delete(listener); };
  },
};
const workerRequests: WorkerRequest[] = [];
const workerListeners = new Set<(event: MessageEvent<WorkerMessage>) => void>();
const fakeWorker = {
  postMessage: (message: WorkerRequest) => workerRequests.push(message),
  addEventListener: (_type: string, listener: (event: MessageEvent<WorkerMessage>) => void) => workerListeners.add(listener),
  removeEventListener: (_type: string, listener: (event: MessageEvent<WorkerMessage>) => void) => workerListeners.delete(listener),
} as unknown as Worker;
const hostEvents: HostGameSessionEvent[] = [];
const hostClient = new HostGameSessionClient(fakeWorker, hostPort, sessionId, null, (event) => hostEvents.push(event));
const deliverToHost = (frame: string): void => {
  for (const listener of [...hostPortListeners]) listener(frame);
};
const secondHostPortSent: string[] = [];
const secondHostPortListeners = new Set<(frame: string) => void>();
const secondHostPort: GameSessionPort = {
  sendSessionFrame: (frame) => secondHostPortSent.push(frame),
  subscribeSessionFrames: (listener) => {
    secondHostPortListeners.add(listener);
    return () => { secondHostPortListeners.delete(listener); };
  },
};
const deliverToSecondHost = (frame: string): void => {
  for (const listener of [...secondHostPortListeners]) listener(frame);
};
const deliverFromWorker = (message: WorkerMessage): void => {
  for (const listener of [...workerListeners]) listener({ data: message } as MessageEvent<WorkerMessage>);
};
deliverToHost(encodeGameSessionFrame(joinFrame));
if (joined.ok) deliverFromWorker({ type: 'session-frame', peerId: 'guest-1', frame: joined.welcome });
if (outboundFrames[0]) deliverFromWorker({ type: 'session-frame', peerId: 'guest-1', frame: outboundFrames[0] });
deliverToHost(guestAck);
deliverToHost(encodeGameSessionFrame({ ...joinFrame, peerId: 'guest-2' }));
deliverFromWorker({ type: 'session-status', state: 'guest-ready', peerId: 'guest-1' });
const secondPortAdded = hostClient.addPeerPort(secondHostPort);
deliverToSecondHost(encodeGameSessionFrame({ ...joinFrame, peerId: 'guest-2' }));
if (secondJoined.ok) deliverFromWorker({ type: 'session-frame', peerId: 'guest-2', frame: secondJoined.welcome });
const hostFramesValid = hostPortSent.length === 2 && hostPortSent.every((frame) => parseGameSessionFrame(frame).ok);
const secondHostFrameValid = secondHostPortSent.length === 1 && (() => {
  const frame = parseGameSessionFrame(secondHostPortSent[0]);
  return frame.ok && frame.value.type === 'welcome' && frame.value.peerId === 'guest-2' && frame.value.assignedRealm === 2;
})();
const secondSaveCompletionPosted = hostClient.completeGuestSaveRequest('guest-2', 1, true);
const secondSaveResultFrame = encodeGameSessionFrame({ ...saveResultProbe, peerId: 'guest-2' });
deliverFromWorker({ type: 'session-frame', peerId: 'guest-2', frame: secondSaveResultFrame });
const secondPeerSaveResult = parseGameSessionFrame(secondHostPortSent.at(-1) ?? '');
const secondPeerSaveRouted = secondSaveCompletionPosted && workerRequests.some((request) =>
  request.type === 'sessionSaveResult' && request.peerId === 'guest-2' && request.requestId === 1 && request.saved) &&
  secondPeerSaveResult.ok && secondPeerSaveResult.value.type === 'guest-save-result' && secondPeerSaveResult.value.peerId === 'guest-2';
const secondPeerRemoved = hostClient.removePeerPort(secondHostPort);
const forwardedWorkerFrames = workerRequests.filter((request) => request.type === 'sessionFrame').map((request) => request.frame);
const bridgeErrors = hostEvents.filter((event) => event.type === 'bridge-error');
hostClient.dispose();
check('host adapter pins independent peer ports, routes per-peer save results and disconnect cleanup',
  workerRequests[0]?.type === 'sessionStart' && forwardedWorkerFrames.length === 3 &&
  forwardedWorkerFrames[0] === encodeGameSessionFrame(joinFrame) && forwardedWorkerFrames[1] === guestAck &&
  forwardedWorkerFrames[2] === encodeGameSessionFrame({ ...joinFrame, peerId: 'guest-2' }) &&
  hostFramesValid && secondPortAdded && secondHostFrameValid && secondPeerSaveRouted && secondPeerRemoved &&
  workerRequests.some((request) => request.type === 'sessionDisconnect' && request.peerId === 'guest-2') &&
  bridgeErrors.length === 1 && hostEvents.some((event) => event.type === 'status' && event.status.state === 'guest-ready') &&
  workerRequests.at(-1)?.type === 'sessionStop');

function createMemoryPortPair(): [GameSessionPort, GameSessionPort] {
  const hostListeners = new Set<(frame: string) => void>();
  const guestListeners = new Set<(frame: string) => void>();
  const endpoint = (own: Set<(frame: string) => void>, peer: Set<(frame: string) => void>): GameSessionPort => ({
    sendSessionFrame: (frame) => [...peer].forEach((listener) => listener(frame)),
    subscribeSessionFrames: (listener) => {
      own.add(listener);
      return () => { own.delete(listener); };
    },
  });
  return [endpoint(hostListeners, guestListeners), endpoint(guestListeners, hostListeners)];
}

async function waitUntil(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  return predicate();
}

const e2eSessionId = '11111111-2222-3333-4444-555555555555';
const [e2eHostPort, e2eGuestPort] = createMemoryPortPair();
const e2eWorkerListeners = new Set<(event: MessageEvent<WorkerMessage>) => void>();
const e2eOutboundFrames: string[] = [];
let e2eBoundary: HostSessionBoundary | null = null;
const emitE2eWorkerMessage = (message: WorkerMessage): void => {
  if (message.type === 'session-frame') e2eOutboundFrames.push(message.frame);
  for (const listener of [...e2eWorkerListeners]) listener({ data: message } as MessageEvent<WorkerMessage>);
};
const e2eWorker = {
  addEventListener: (_type: string, listener: (event: MessageEvent<WorkerMessage>) => void) => e2eWorkerListeners.add(listener),
  removeEventListener: (_type: string, listener: (event: MessageEvent<WorkerMessage>) => void) => e2eWorkerListeners.delete(listener),
  postMessage: (request: WorkerRequest) => {
    const emit = emitE2eWorkerMessage;
    if (request.type === 'sessionStart') {
      hostWorld.realms[1]!.isPlayer = false;
      hostWorld.realms[2]!.isPlayer = false;
      e2eBoundary = new HostSessionBoundary(request.sessionId, hostWorld.playerRealm, hostWorld.realms.map((realm) => realm.id));
      hostWorld.multiplayer = e2eBoundary.campaign;
      emit({ type: 'session-status', state: 'ready' });
      emit({ type: 'session-status', state: 'lobby', lobby: e2eBoundary.lobbyState(hostWorld) });
    } else if (request.type === 'sessionFrame') {
      const parsed = parseGameSessionFrame(request.frame);
      const boundary = e2eBoundary;
      if (!parsed.ok || !boundary) {
        emit({ type: 'session-status', state: 'rejected', reason: 'session-not-ready' });
      } else if (parsed.value.type === 'join') {
        const seat = hostWorld.realms.find((realm) => realm.id !== hostWorld.playerRealm)?.id ?? -1;
        const joinedPeer = boundary.acceptGuestJoin(request.frame, seat);
        if (!joinedPeer.ok) emit({ type: 'session-status', state: 'rejected', reason: joinedPeer.reason });
        else {
          const assignedRealm = hostWorld.realms[joinedPeer.seat.realmId];
          if (assignedRealm) assignedRealm.isPlayer = true;
          emit({ type: 'session-frame', peerId: joinedPeer.seat.peerId, frame: joinedPeer.welcome });
          emit({ type: 'session-frame', peerId: joinedPeer.seat.peerId, frame: encodeGameSessionFrame({
            version: GAME_SESSION_PROTOCOL_VERSION,
            type: 'lobby-state',
            sessionId: e2eSessionId,
            peerId: joinedPeer.seat.peerId,
            state: boundary.lobbyState(hostWorld),
          }) });
        }
      } else if (parsed.value.type === 'set-ready') {
        boundary.setGuestReady(parsed.value.peerId, parsed.value.ready);
        emit({ type: 'session-frame', peerId: parsed.value.peerId, frame: encodeGameSessionFrame({
          version: GAME_SESSION_PROTOCOL_VERSION,
          type: 'lobby-state',
          sessionId: e2eSessionId,
          peerId: parsed.value.peerId,
          state: boundary.lobbyState(hostWorld),
        }) });
      } else if (parsed.value.type === 'realm-select') {
        boundary.selectGuestRealm(parsed.value.peerId, parsed.value.realmId, hostWorld.realms.filter((realm) => realm.alive).map((realm) => realm.id));
        emit({ type: 'session-frame', peerId: parsed.value.peerId, frame: encodeGameSessionFrame({
          version: GAME_SESSION_PROTOCOL_VERSION,
          type: 'lobby-state',
          sessionId: e2eSessionId,
          peerId: parsed.value.peerId,
          state: boundary.lobbyState(hostWorld),
        }) });
      } else if (parsed.value.type === 'snapshot-ack') {
        const accepted = boundary.acceptSnapshotAck(request.frame);
        emit(accepted
          ? { type: 'session-status', state: 'guest-ready', peerId: parsed.value.peerId }
          : { type: 'session-status', state: 'rejected', reason: 'snapshot-ack-mismatch', peerId: parsed.value.peerId });
      } else if (parsed.value.type === 'delta-ack') {
        if (!boundary.acceptGuestDeltaAck(request.frame)) emit({ type: 'session-status', state: 'rejected', reason: 'delta-ack-mismatch' });
      } else if (parsed.value.type === 'guest-save-request') {
        const admission = boundary.acceptGuestSaveRequest(request.frame);
        if (admission.ok) emit({ type: 'session-save-request', peerId: admission.peerId, requestId: admission.requestId });
        else emit({
          type: 'session-frame',
          peerId: parsed.value.peerId,
          frame: encodeGameSessionFrame({
            version: GAME_SESSION_PROTOCOL_VERSION,
            type: 'guest-save-result',
            sessionId: e2eSessionId,
            peerId: parsed.value.peerId,
            requestId: parsed.value.requestId,
            outcome: 'rejected',
            reason: admission.reason,
          }),
        });
      } else if (parsed.value.type === 'guest-command') {
        const admission = boundary.acceptGuestCommand(request.frame);
        const seat = admission.ok ? boundary.guestSeat(admission.peerId) : null;
        const reason = !admission.ok
          ? admission.reason
          : seat ? applyGuestGameplayCommand(hostSimContext, seat.realmId, admission.command) : 'not-authorized';
        const frame = reason
          ? encodeGuestCommandReject({ sessionId: e2eSessionId, peerId: parsed.value.peerId }, parsed.value.sequence, reason)
          : encodeGuestCommandAck({ sessionId: e2eSessionId, peerId: parsed.value.peerId }, parsed.value.sequence, hostWorld.tick);
        emit({ type: 'session-frame', peerId: parsed.value.peerId, frame });
      }
    } else if (request.type === 'sessionAdmin' && request.action === 'start-match') {
      const boundary = e2eBoundary;
      if (boundary?.startMatch(hostWorld)) {
        const peerId = boundary.guestPeerIds()[0]!;
        const welcome = boundary.welcomeForPeer(peerId);
        if (welcome) emit({ type: 'session-frame', peerId, frame: welcome });
        const snapshot = boundary.sendInitialState(peerId, hostWorld, (frame) => emit({ type: 'session-frame', peerId, frame }));
        emit(snapshot.ok
          ? { type: 'session-status', state: 'snapshot-sent', peerId }
          : { type: 'session-status', state: 'rejected', reason: snapshot.reason, peerId });
        emit({ type: 'session-frame', peerId, frame: encodeGameSessionFrame({
          version: GAME_SESSION_PROTOCOL_VERSION,
          type: 'lobby-state',
          sessionId: e2eSessionId,
          peerId,
          state: boundary.lobbyState(hostWorld),
        }) });
      }
    } else if (request.type === 'sessionSaveResult') {
      const frame = e2eBoundary?.completeGuestSaveRequest(request.peerId, request.requestId, request.saved);
      if (frame) emit({ type: 'session-frame', peerId: request.peerId, frame });
    } else if (request.type === 'sessionStop') {
      e2eBoundary = null;
      emit({ type: 'session-status', state: 'stopped' });
    }
  },
} as unknown as Worker;
const e2eHostEvents: HostGameSessionEvent[] = [];
const e2eHostClient = new HostGameSessionClient(e2eWorker, e2eHostPort, e2eSessionId, guestGeometryPacket, (event) => e2eHostEvents.push(event));
const e2eGuestMirror = new ClientWorld();
const e2eGuestEvents: GuestGameSessionEvent[] = [];
const e2eGuestClient = new GuestGameSessionClient(e2eGuestPort, e2eGuestMirror, { sessionId: e2eSessionId, peerId: 'e2e-guest', resumeToken: resumeTokenFor('e2e-guest') }, (event) => e2eGuestEvents.push(event));
const e2eStarted = e2eGuestClient.start();
const e2eLobbyReady = e2eGuestClient.setReady(true);
e2eWorker.postMessage({ type: 'sessionAdmin', action: 'start-match' });
const e2eReady = e2eGuestEvents.some((event) => event.type === 'ready' && event.tick === hostWorld.tick);
const e2eAcked = e2eHostEvents.some((event) => event.type === 'status' && event.status.state === 'guest-ready');
check('end-to-end first-guest snapshot crosses host adapter, Worker boundary, DataChannel port and guest mirror',
  e2eStarted && e2eLobbyReady && e2eReady && e2eAcked && e2eGuestMirror.ready && e2eGuestMirror.playerRealm === 1 &&
  e2eGuestMirror.tick === hostWorld.tick && e2eGuestMirror.realms.get(1)?.gold === hostWorld.realms[1]?.gold &&
  e2eBoundary?.guestCount === 1);
const e2eGeometryReceived = await waitUntil(() => e2eGuestEvents.some((event) => event.type === 'geometry-ready'), 10_000);
const e2eGeometry = e2eGuestEvents.find((event) => event.type === 'geometry-ready');
check('host sends compressed guest-safe geometry after snapshot ACK and guest rebuilds typed map buffers',
  e2eGeometryReceived && e2eGeometry?.type === 'geometry-ready' &&
  e2eGeometry.packet.hf.heights instanceof Float32Array && e2eGeometry.packet.raster instanceof Uint16Array &&
  e2eGeometry.packet.provinces.length === hostGeometry.provinces.length && e2eGeometry.packet.realmStarts.length === 0 &&
  e2eGeometry.packet.startOwners.every((owner, index) => owner === guestGeometryPacket.startOwners[index]) &&
  e2eGeometry.packet.seed === guestGeometryPacket.seed);
const rebuiltGuestGeometry = e2eGeometry?.type === 'geometry-ready' ? fromPacket(e2eGeometry.packet) : null;
check('decoded guest geometry reconstructs the heightfield and province lookup data used by rendering',
  rebuiltGuestGeometry !== null && rebuiltGuestGeometry.hf.data.heights.length === hostGeometry.hf.data.heights.length &&
  rebuiltGuestGeometry.provinces.length === hostGeometry.provinces.length && rebuiltGuestGeometry.delaunay.find(rebuiltGuestGeometry.provinces[0]!.x, rebuiltGuestGeometry.provinces[0]!.z) >= 0);
const e2eSaveRequestSent = e2eGuestClient.requestHostSave();
const e2eSaveRequest = e2eHostEvents.find((event) => event.type === 'save-request');
const e2eSaveReplySent = e2eSaveRequest?.type === 'save-request' &&
  e2eHostClient.completeGuestSaveRequest(e2eSaveRequest.peerId, e2eSaveRequest.requestId, true);
const e2eSaveResult = e2eGuestEvents.find((event) => event.type === 'save-result');
check('guest save request reaches the host app and receives a matching host-owned save result',
  e2eSaveRequestSent && e2eSaveRequest?.type === 'save-request' && e2eSaveRequest.peerId === 'e2e-guest' &&
  e2eSaveReplySent && e2eSaveResult?.type === 'save-result' && e2eSaveResult.saved && e2eSaveResult.reason === null);
const codecGeometry = await encodeGuestGeometryPacket({ sessionId: e2eSessionId, peerId: 'codec-guest' }, guestGeometryPacket);
const codecDecoded = codecGeometry.ok
  ? await decodeGuestGeometryPacket(codecGeometry.value, { sessionId: e2eSessionId, peerId: 'codec-guest' })
  : { ok: false as const, error: codecGeometry.error };
const damagedGeometryFrames = codecGeometry.ok ? [...codecGeometry.value] : [];
const lastGeometryFrame = damagedGeometryFrames.length > 1 ? parseGameSessionFrame(damagedGeometryFrames.at(-1)) : null;
if (lastGeometryFrame?.ok && lastGeometryFrame.value.type === 'geometry-chunk') {
  const chunk = lastGeometryFrame.value;
  damagedGeometryFrames[damagedGeometryFrames.length - 1] = encodeGameSessionFrame({ ...chunk, data: `${chunk.data[0] === 'A' ? 'B' : 'A'}${chunk.data.slice(1)}` });
}
const damagedGeometry = damagedGeometryFrames.length > 1
  ? await decodeGuestGeometryPacket(damagedGeometryFrames, { sessionId: e2eSessionId, peerId: 'codec-guest' })
  : { ok: false as const, error: 'geometry-mismatch' as const };
check('geometry codec round-trips bounded compressed frames and rejects tampered payload checksums',
  codecGeometry.ok && codecGeometry.value.every((frame) => frame.length <= MAX_GAME_SESSION_FRAME_CHARS) && codecDecoded.ok &&
  codecDecoded.value.provinces.length === guestGeometryPacket.provinces.length && !damagedGeometry.ok && damagedGeometry.error === 'geometry-integrity');
const e2eGuestArmy = hostWorld.armies.find((army) => army.owner === 1);
if (!e2eGuestArmy) throw new Error('end-to-end world has no guest army');
const commandSent = e2eGuestClient.sendCommand({ type: 'stance', ids: [e2eGuestArmy.id], stance: 'ambush' });
const commandResultReceived = await waitUntil(() => e2eGuestEvents.some((event) => event.type === 'command-ack' || event.type === 'command-rejected'), 2_000);
check('guest command crosses the adapters, is host-authorized for its assigned realm and returns an ordered ACK',
  commandSent && commandResultReceived && e2eGuestEvents.some((event) => event.type === 'command-ack' && event.sequence === 1 && event.tick === 240) &&
  e2eGuestArmy.stance === 'ambush' && hostWorld.playerRealm === 0);
hostWorld.tick = 241;
hostWorld.realms[1]!.gold += 2;
const e2eDeltaFirst = e2eBoundary?.sendGuestDelta('e2e-guest', hostWorld, (frame) => {
  emitE2eWorkerMessage({ type: 'session-frame', peerId: 'e2e-guest', frame });
});
hostWorld.tick = 242;
hostWorld.realms[1]!.gold += 3;
const e2eDeltaSecond = e2eBoundary?.sendGuestDelta('e2e-guest', hostWorld, (frame) => {
  emitE2eWorkerMessage({ type: 'session-frame', peerId: 'e2e-guest', frame });
});
check('end-to-end guest applies ordered ongoing deltas and ACKs before the host advances again',
  e2eDeltaFirst?.ok === true && e2eDeltaFirst.sequence === 1 && e2eDeltaSecond?.ok === true && e2eDeltaSecond.sequence === 2 &&
  e2eGuestEvents.some((event) => event.type === 'delta-applied' && event.sequence === 1 && event.tick === 241) &&
  e2eGuestEvents.some((event) => event.type === 'delta-applied' && event.sequence === 2 && event.tick === 242) &&
  e2eGuestMirror.tick === 242 && e2eGuestMirror.realms.get(1)?.gold === hostWorld.realms[1]?.gold);
const e2ePublicFrames = e2eOutboundFrames.filter((frame) => {
  const parsed = parseGameSessionFrame(frame);
  return parsed.ok && parsed.value.type !== 'welcome';
});
const e2ePublicFrameText = e2ePublicFrames.join('');
check('lobby, snapshot and delta transport frames never serialize a guest resume credential',
  e2ePublicFrames.length > 0 && !e2ePublicFrameText.includes('resumeToken') &&
  !e2ePublicFrameText.includes(resumeTokenFor('e2e-guest')));
e2eGuestClient.dispose();
e2eHostClient.dispose();
const parsedAck = parseGameSessionFrame(guestAck);
const wrongAckAccepted = parsedAck.ok && parsedAck.value.type === 'snapshot-ack'
  ? hostSession.acceptSnapshotAck(encodeGameSessionFrame({ ...parsedAck.value, checksum: parsedAck.value.checksum === '00000000' ? '00000001' : '00000000' }))
  : false;
const blockedBeforeSnapshotAck = hostSession.sendGuestDelta('guest-1', hostWorld, () => undefined) === null;
const exactSnapshotAckAccepted = hostSession.acceptSnapshotAck(guestAck);
const makeSaveRequest = (requestId: number): string => encodeGameSessionFrame({
  version: GAME_SESSION_PROTOCOL_VERSION,
  type: 'guest-save-request',
  sessionId,
  peerId: 'guest-1',
  requestId,
});
const admittedSave = hostSession.acceptGuestSaveRequest(makeSaveRequest(1));
const busySave = hostSession.acceptGuestSaveRequest(makeSaveRequest(2));
const savedResultText = admittedSave.ok
  ? hostSession.completeGuestSaveRequest(admittedSave.peerId, admittedSave.requestId, true)
  : null;
const savedResult = savedResultText ? parseGameSessionFrame(savedResultText) : null;
const nextSave = hostSession.acceptGuestSaveRequest(makeSaveRequest(3));
const failedResultText = nextSave.ok
  ? hostSession.completeGuestSaveRequest(nextSave.peerId, nextSave.requestId, false)
  : null;
const failedResult = failedResultText ? parseGameSessionFrame(failedResultText) : null;
check('host save requests are readiness-gated, sequenced, single-flight and report save success or failure',
  exactSnapshotAckAccepted && admittedSave.ok && !busySave.ok && busySave.reason === 'busy' &&
  savedResult?.ok === true && savedResult.value.type === 'guest-save-result' && savedResult.value.outcome === 'saved' &&
  nextSave.ok && failedResult?.ok === true && failedResult.value.type === 'guest-save-result' &&
  failedResult.value.outcome === 'rejected' && failedResult.value.reason === 'save-failed');
check('host keeps deltas blocked until the exact snapshot is acknowledged', !wrongAckAccepted && blockedBeforeSnapshotAck && exactSnapshotAckAccepted);
const afterSnapshotAckAdmission = hostSession.acceptGuestCommand(commandFrame(2));
check('host rejects pre-snapshot commands and keeps command sequencing aligned through readiness',
  !beforeSnapshotAckAdmission.ok && beforeSnapshotAckAdmission.reason === 'not-ready' &&
  !replayBeforeSnapshotAck.ok && replayBeforeSnapshotAck.reason === 'sequence-mismatch' &&
  afterSnapshotAckAdmission.ok && afterSnapshotAckAdmission.sequence === 2);
const overflowQueue = new GuestCommandQueue();
let queueFillAccepted = true;
for (let sequence = 3; sequence < 3 + MAX_PENDING_GUEST_COMMANDS; sequence++) {
  const admission = hostSession.acceptGuestCommand(commandFrame(sequence));
  if (!admission.ok || !overflowQueue.enqueue({
    peerId: admission.peerId, realmId: 1, sequence: admission.sequence, command: admission.command,
  })) queueFillAccepted = false;
}
const fullQueueAdmission = hostSession.acceptGuestCommand(commandFrame(3 + MAX_PENDING_GUEST_COMMANDS));
const queueFullReject = fullQueueAdmission.ok && !overflowQueue.enqueue({
  peerId: fullQueueAdmission.peerId, realmId: 1, sequence: fullQueueAdmission.sequence, command: fullQueueAdmission.command,
});
const overflowDrained = overflowQueue.drain().length === MAX_PENDING_GUEST_COMMANDS;
const afterOverflowAdmission = hostSession.acceptGuestCommand(commandFrame(4 + MAX_PENDING_GUEST_COMMANDS));
check('queue-full rejection consumes its admitted sequence and the host accepts the next command after drain',
  queueFillAccepted && queueFullReject && overflowDrained && afterOverflowAdmission.ok &&
  afterOverflowAdmission.sequence === 4 + MAX_PENDING_GUEST_COMMANDS);
hostWorld.realms[1]!.isPlayer = true;
const guestOwnedArmy = hostWorld.armies.find((army) => army.owner === 1);
const hostOwnedArmy = hostWorld.armies.find((army) => army.owner === 0);
if (!guestOwnedArmy || !hostOwnedArmy) throw new Error('probe world has no host/guest armies');
const hostArmyStanceBefore = hostOwnedArmy.stance;
const guestCommandApplied = applyGuestGameplayCommand(hostSimContext, 1, { type: 'stance', ids: [guestOwnedArmy.id], stance: 'camp' });
const crossRealmCommand = applyGuestGameplayCommand(hostSimContext, 1, { type: 'stance', ids: [hostOwnedArmy.id], stance: 'ambush' });
check('host applies a guest army command only to the assigned realm without changing global player identity',
  guestCommandApplied === null && guestOwnedArmy.stance === 'camp' && crossRealmCommand === 'not-authorized' &&
  hostOwnedArmy.stance === hostArmyStanceBefore && hostWorld.playerRealm === 0);
const authorizeOrder = (visible: boolean, kind: 'raid' | 'besiege') => {
  const world = structuredClone(hostWorld);
  world.realms[1]!.isPlayer = true;
  world.vision[1]!.current[orderEnemyProvince.province.id] = visible;
  world.vision[1]!.explored[orderEnemyProvince.province.id] = true;
  world.vision[1]!.lastKnownOwner[orderEnemyProvince.province.id] = 0;
  world.diplomacy.wars = [{ id: 96_001, attackers: [1], defenders: [0], started: 0, warscore: 0, battleScore: 0, leaderA: 1, leaderD: 0 }];
  const army = world.armies.find((entry) => entry.owner === 1)!;
  return applyGuestGameplayCommand({ ...hostSimContext, world }, 1, {
    type: 'order', ids: [army.id], kind, province: orderEnemyProvince.province.id, entity: -1,
  });
};
check('guest raid and besiege orders accept currently visible war targets but reject explored-only targets',
  authorizeOrder(true, 'raid') === null && authorizeOrder(true, 'besiege') === null &&
  authorizeOrder(false, 'raid') === 'not-authorized' && authorizeOrder(false, 'besiege') === 'not-authorized');
const splitGuestWorld = structuredClone(hostWorld);
const splitGuestArmy = splitGuestWorld.armies.find((army) => army.owner === 1 && !army.isHero)!;
const splitGuestContext: SimContext = { ...hostSimContext, world: splitGuestWorld, rng: new Rng(splitGuestWorld.rngState) };
const splitGuestArmyCount = splitGuestWorld.armies.length;
const emptySlotSplit = applyGuestGameplayCommand(splitGuestContext, 1, { type: 'split', id: splitGuestArmy.id, slotIds: [] });
check('guest empty-slot split command matches the UI and stays in the assigned realm',
  emptySlotSplit === null && splitGuestWorld.armies.length === splitGuestArmyCount + 1 &&
  splitGuestWorld.armies.at(-1)?.owner === 1 && splitGuestWorld.playerRealm === 0);
const summonGuestWorld = structuredClone(hostWorld);
const summonLead = summonGuestWorld.armies.find((army) => army.owner === 1 && !army.isHero)!;
const summonOwnArmy = summonGuestWorld.armies.find((army) => army.owner === 1 && !army.isHero && army.id !== summonLead.id)!;
const summonAlliedArmy = summonGuestWorld.armies.find((army) => army.owner === 2 && !army.isHero)!;
summonGuestWorld.diplomacy.treaties.push({ id: 900, kind: 'alliance', a: 1, b: 2, since: summonGuestWorld.tick, until: -1 });
for (const army of [summonOwnArmy, summonAlliedArmy]) {
  army.x = summonLead.x + 10;
  army.z = summonLead.z + 10;
  army.battle = -1;
}
const alliedSummonBefore = summonAlliedArmy.summonTo;
const summonGuestContext: SimContext = { ...hostSimContext, world: summonGuestWorld, rng: new Rng(summonGuestWorld.rngState) };
const emptySummon = applyGuestGameplayCommand(summonGuestContext, 1, { type: 'summon', leadId: summonLead.id, ids: [] });
check('guest summon-all shorthand moves only eligible armies from its own realm, not allied realms',
  emptySummon === null && summonOwnArmy.summonTo === summonLead.id && summonAlliedArmy.summonTo === alliedSummonBefore && summonGuestWorld.playerRealm === 0);
const councilCountBeforeUnauthorizedOpen = Object.keys(hostWorld.councils).length;
const guessedEnemyArmyId = hostOwnedArmy.id;
const unauthorizedSiegeCouncil = applyGuestGameplayCommand(hostSimContext, 1, {
  type: 'councilOpen', context: 'siege', armyId: guestOwnedArmy.id, targetId: hostWorld.provinces.find((province) => province.owner === 0)?.id ?? -1,
});
const unauthorizedCampaignIntel = applyGuestGameplayCommand(hostSimContext, 1, {
  type: 'councilOpen', context: 'campaign', armyId: guestOwnedArmy.id, targetId: guessedEnemyArmyId,
});
const hiddenCouncilWorld = structuredClone(hostWorld);
hiddenCouncilWorld.provinces.forEach((province) => {
  if (province.owner === 1) {
    province.owner = -1;
    province.controller = -1;
  }
});
const hiddenCouncilGuestArmy = hiddenCouncilWorld.armies.find((army) => army.owner === 1)!;
const hiddenCouncilEnemyArmy = hiddenCouncilWorld.armies.find((army) => army.owner === 0)!;
hiddenCouncilWorld.armies = [hiddenCouncilGuestArmy, hiddenCouncilEnemyArmy];
hiddenCouncilWorld.couriers = [];
hiddenCouncilGuestArmy.x = 100;
hiddenCouncilGuestArmy.z = 100;
hiddenCouncilGuestArmy.lastProvince = hiddenCouncilWorld.provinces
  .map((province) => ({ province, geo: hostGeometry.provinces[province.id]! }))
  .sort((a, b) => Math.hypot(b.geo.x - hiddenCouncilGuestArmy.x, b.geo.z - hiddenCouncilGuestArmy.z) -
    Math.hypot(a.geo.x - hiddenCouncilGuestArmy.x, a.geo.z - hiddenCouncilGuestArmy.z))[0]!.province.id;
hiddenCouncilGuestArmy.battle = -1;
hiddenCouncilGuestArmy.siege = -1;
hiddenCouncilEnemyArmy.x = 280;
hiddenCouncilEnemyArmy.z = 100;
hiddenCouncilWorld.diplomacy.wars = [{ id: 900, attackers: [1], defenders: [0], started: 0, warscore: 0, battleScore: 0, leaderA: 1, leaderD: 0 }];
const hiddenCouncilContext: SimContext = { ...hostSimContext, world: hiddenCouncilWorld };
let hiddenCouncilPreview: unknown;
const hiddenEnemyCouncil = applyGuestGameplayCommand(hiddenCouncilContext, 1, {
  type: 'councilOpen', context: 'campaign', armyId: hiddenCouncilGuestArmy.id, targetId: -1,
}, (message) => { if (message.type === 'council') hiddenCouncilPreview = message.session; });
const noEnemyCouncilWorld = structuredClone(hiddenCouncilWorld);
noEnemyCouncilWorld.armies = [noEnemyCouncilWorld.armies.find((army) => army.owner === 1)!];
const noEnemyCouncilContext: SimContext = { ...hostSimContext, world: noEnemyCouncilWorld };
let noEnemyCouncilPreview: unknown;
applyGuestGameplayCommand(noEnemyCouncilContext, 1, {
  type: 'councilOpen', context: 'campaign', armyId: noEnemyCouncilWorld.armies[0]!.id, targetId: -1,
}, (message) => { if (message.type === 'council') noEnemyCouncilPreview = message.session; });
const councilOptions = (session: unknown): unknown =>
  typeof session === 'object' && session !== null ? (session as { options?: unknown }).options : undefined;
check('guest council rejects arbitrary references and hidden nearby enemies do not affect its intel preview',
  unauthorizedSiegeCouncil === 'not-authorized' && unauthorizedCampaignIntel === 'not-authorized' &&
  hiddenEnemyCouncil === null && hiddenCouncilPreview !== undefined && noEnemyCouncilPreview !== undefined &&
  JSON.stringify(councilOptions(hiddenCouncilPreview)) === JSON.stringify(councilOptions(noEnemyCouncilPreview)) &&
  Object.keys(hostWorld.councils).length === councilCountBeforeUnauthorizedOpen);
const hiddenSiteIntelWorld = structuredClone(noEnemyCouncilWorld);
const hiddenSiteGuestArmy = hiddenSiteIntelWorld.armies.find((army) => army.owner === 1)!;
const hiddenSiteProvince = hiddenSiteIntelWorld.provinces[hiddenSiteGuestArmy.lastProvince]!;
hiddenSiteProvince.buildings.walls = 20;
hiddenSiteProvince.buildings.watchtower = 10;
hiddenSiteProvince.garrison = 0;
let hiddenSiteIntelPreview: unknown;
applyGuestGameplayCommand({ ...hostSimContext, world: hiddenSiteIntelWorld }, 1, {
  type: 'councilOpen', context: 'campaign', armyId: hiddenSiteGuestArmy.id, targetId: -1,
}, (message) => { if (message.type === 'council') hiddenSiteIntelPreview = message.session; });
check('guest council preview does not expose hidden target walls, watchtowers or garrison',
  hiddenSiteIntelPreview !== undefined &&
  JSON.stringify(councilOptions(hiddenSiteIntelPreview)) === JSON.stringify(councilOptions(noEnemyCouncilPreview)));
const battleCommandWorld = structuredClone(hostWorld);
const battleCommandContext: SimContext = { ...hostSimContext, world: battleCommandWorld };
const battleGuestArmy = battleCommandWorld.armies.find((army) => army.owner === 1);
if (!battleGuestArmy) throw new Error('battle-order probe has no guest army');
battleGuestArmy.battle = 0;
battleGuestArmy.corps = -1;
const orderBeforeBattleCommand = JSON.stringify(battleGuestArmy.order);
const stanceBeforeBattleCommand = battleGuestArmy.stance;
const guestBattleOrder = applyGuestGameplayCommand(battleCommandContext, 1, { type: 'order', ids: [battleGuestArmy.id], kind: 'raid', province: -1, entity: -1 });
setOrder(battleCommandContext, 1, [battleGuestArmy.id], 'raid', -1, -1);
check('guest and host order paths do not mutate a battle-engaged army',
  guestBattleOrder === 'not-authorized' && JSON.stringify(battleGuestArmy.order) === orderBeforeBattleCommand &&
  battleGuestArmy.stance === stanceBeforeBattleCommand);
hostWorld.tick = 245;
hostWorld.realms[0]!.gold += 111;
hostWorld.realms[1]!.gold += 1;
hiddenProvince.garrison += 1;
hiddenArmy.x += 50;
hostWorld.armies = hostWorld.armies.filter((army) => army.id !== hiddenArmy.id);
const deltaFrames: string[] = [];
const sentDelta = hostSession.sendGuestDelta('guest-1', hostWorld, (frame) => deltaFrames.push(frame));
const decodedDelta = sentDelta?.ok && sent.ok
  ? decodeGuestDeltaUpdate(deltaFrames, { ...guestIdentity, snapshotId: sent.snapshotId, lastSequence: 0 })
  : { ok: false as const, error: 'delta-mismatch' as const };
const guestDelta = decodedDelta.ok ? decodedDelta.value.packet : null;
check('post-bootstrap deltas include only the guest realm view and preserve host identity', guestDelta !== null && !guestDelta.full && guestDelta.playerRealm === 1 && hostWorld.playerRealm === 0 &&
  guestDelta.realms.every((realm) => realm.id === 1) && guestDelta.provinces.every((province) => province.id !== hiddenProvince.id) &&
  guestDelta.armies.every((army) => army.owner === 1) && !guestDelta.armiesRemoved.includes(hiddenArmy.id) && guestDelta.events.length === 0);
check('host delta frames remain bounded and guest validates the acknowledged baseline, sequence, realm and tick',
  sentDelta?.ok === true && sentDelta.sequence === 1 && deltaFrames.every((frame) => frame.length <= MAX_GAME_SESSION_FRAME_CHARS) &&
  decodedDelta.ok && decodedDelta.value.baseSequence === 0 && decodedDelta.value.sequence === 1 &&
  decodedDelta.value.tick === 245 && !decodedDelta.value.packet.full && decodedDelta.value.packet.playerRealm === 1);
const exactDeltaAck = decodedDelta.ok ? encodeGuestDeltaAck(decodedDelta.value) : '';
const badDeltaAck = decodedDelta.ok ? encodeGuestDeltaAck({
  sessionId: decodedDelta.value.sessionId,
  peerId: decodedDelta.value.peerId,
  snapshotId: decodedDelta.value.snapshotId,
  sequence: decodedDelta.value.sequence,
  tick: decodedDelta.value.tick,
  checksum: decodedDelta.value.checksum === '00000000' ? '00000001' : '00000000',
}) : '';
const badDeltaAckAccepted = badDeltaAck ? hostSession.acceptGuestDeltaAck(badDeltaAck) : false;
hostWorld.realms[1]!.gold += 5;
const expectedCoalescedGold = hostWorld.realms[1]!.gold + 1;
const blockedUntilDeltaAck = hostSession.sendGuestDelta('guest-1', hostWorld, () => undefined) === null;
const exactDeltaAckAccepted = exactDeltaAck ? hostSession.acceptGuestDeltaAck(exactDeltaAck) : false;
check('host advances its per-guest sequence only after the exact delta ACK', !badDeltaAckAccepted && blockedUntilDeltaAck && exactDeltaAckAccepted);
hostWorld.tick = 246;
hostWorld.realms[1]!.gold += 1;
const secondDeltaFrames: string[] = [];
const secondDeltaSent = hostSession.sendGuestDelta('guest-1', hostWorld, (frame) => secondDeltaFrames.push(frame));
const secondDecodedDelta = secondDeltaSent?.ok && sent.ok
  ? decodeGuestDeltaUpdate(secondDeltaFrames, { ...guestIdentity, snapshotId: sent.snapshotId, lastSequence: 1 })
  : { ok: false as const, error: 'delta-mismatch' as const };
check('the next host update is contiguous and coalesces changes made while the prior ACK was pending',
  secondDeltaSent?.ok === true && secondDeltaSent.sequence === 2 && secondDecodedDelta.ok &&
  secondDecodedDelta.value.baseSequence === 1 && secondDecodedDelta.value.sequence === 2 &&
  secondDecodedDelta.value.packet.tick === 246 && secondDecodedDelta.value.packet.realms.some((realm) => realm.id === 1 && realm.gold === expectedCoalescedGold));
if (secondDecodedDelta.ok) hostSession.acceptGuestDeltaAck(encodeGuestDeltaAck(secondDecodedDelta.value));
hostWorld.speed = 2;
hostWorld.paused = false;
const controlDeltaFrames: string[] = [];
const controlDeltaSent = hostSession.sendGuestDelta('guest-1', hostWorld, (frame) => controlDeltaFrames.push(frame));
const controlDelta = controlDeltaSent?.ok && sent.ok
  ? decodeGuestDeltaUpdate(controlDeltaFrames, { ...guestIdentity, snapshotId: sent.snapshotId, lastSequence: 2 })
  : { ok: false as const, error: 'delta-mismatch' as const };
check('paused and speed control changes replicate even when the simulation tick is unchanged',
  controlDeltaSent?.ok === true && controlDeltaSent.sequence === 3 && controlDelta.ok && controlDelta.value.tick === 246 &&
  controlDelta.value.packet.speed === 2 && controlDelta.value.packet.paused === false);
if (controlDelta.ok) hostSession.acceptGuestDeltaAck(encodeGuestDeltaAck(controlDelta.value));
const appliedDeltaMirror = new ClientWorld();
const appliedDeltaBoundary = new GuestSessionBoundary(appliedDeltaMirror, { sessionId, peerId: 'guest-1', resumeToken: resumeTokenFor('guest-1') });
appliedDeltaBoundary.receive(joined.ok ? joined.welcome : '');
for (const frame of outboundFrames) appliedDeltaBoundary.receive(frame);
const appliedDeltaResult = deltaFrames.map((frame) => appliedDeltaBoundary.receive(frame)).at(-1);
const appliedDeltaAck = appliedDeltaResult?.ok && appliedDeltaResult.type === 'delta-applied'
  ? parseGameSessionFrame(appliedDeltaResult.ack)
  : { ok: false as const, error: 'invalid-shape' as const };
check('guest applies a complete ordered delta and returns its exact sequence ACK',
  appliedDeltaResult?.ok === true && appliedDeltaResult.type === 'delta-applied' && appliedDeltaResult.sequence === 1 &&
  appliedDeltaAck.ok && appliedDeltaAck.value.type === 'delta-ack' && appliedDeltaAck.value.sequence === 1 &&
  appliedDeltaMirror.ready && appliedDeltaMirror.tick === 245 && appliedDeltaBoundary.ready);
const sequenceGapMirror = new ClientWorld();
const sequenceGapBoundary = new GuestSessionBoundary(sequenceGapMirror, { sessionId, peerId: 'guest-1', resumeToken: resumeTokenFor('guest-1') });
sequenceGapBoundary.receive(joined.ok ? joined.welcome : '');
for (const frame of outboundFrames) sequenceGapBoundary.receive(frame);
const deltaStartFrame = parseGameSessionFrame(deltaFrames[0]);
const sequenceGapResult = deltaStartFrame.ok && deltaStartFrame.value.type === 'delta-start'
  ? sequenceGapBoundary.receive(encodeGameSessionFrame({ ...deltaStartFrame.value, baseSequence: 1, sequence: 2 }))
  : { ok: false as const, error: 'delta-mismatch' as const };
check('guest rejects a delta with a sequence gap before changing its mirror', !sequenceGapResult.ok && sequenceGapResult.error === 'delta-mismatch' && sequenceGapMirror.tick === 240);
const corruptDeltaFrames = [...deltaFrames];
const finalDeltaChunk = parseGameSessionFrame(corruptDeltaFrames.at(-1));
if (finalDeltaChunk.ok && finalDeltaChunk.value.type === 'delta-chunk') {
  const data = finalDeltaChunk.value.data;
  const altered = `${data.slice(0, -1)}${data.at(-1) === 'x' ? 'y' : 'x'}`;
  corruptDeltaFrames[corruptDeltaFrames.length - 1] = encodeGameSessionFrame({ ...finalDeltaChunk.value, data: altered });
}
const corruptDeltaMirror = new ClientWorld();
const corruptDeltaBoundary = new GuestSessionBoundary(corruptDeltaMirror, { sessionId, peerId: 'guest-1', resumeToken: resumeTokenFor('guest-1') });
corruptDeltaBoundary.receive(joined.ok ? joined.welcome : '');
for (const frame of outboundFrames) corruptDeltaBoundary.receive(frame);
const corruptDeltaResult = corruptDeltaFrames.map((frame) => corruptDeltaBoundary.receive(frame)).at(-1);
check('guest rejects a checksum-invalid delta without applying it to the mirror',
  corruptDeltaResult?.ok === false && corruptDeltaResult.error === 'delta-integrity' && corruptDeltaMirror.tick === 240 &&
  corruptDeltaMirror.realms.get(1)?.gold === 543 && corruptDeltaBoundary.ready);
const reordered = decodeGuestInitialState([...outboundFrames].reverse(), guestIdentity);
check('guest rejects a reordered or incomplete snapshot transfer', !reordered.ok);
const corruptedFrames = [...outboundFrames];
const finalChunk = parseGameSessionFrame(corruptedFrames[corruptedFrames.length - 1]);
if (finalChunk.ok && finalChunk.value.type === 'snapshot-chunk') {
  corruptedFrames[corruptedFrames.length - 1] = encodeGameSessionFrame({ ...finalChunk.value, data: `${finalChunk.value.data}x` });
}
check('guest rejects a snapshot whose integrity checksum does not match', !decodeGuestInitialState(corruptedFrames, guestIdentity).ok);
const corruptMirror = new ClientWorld();
const corruptBoundary = new GuestSessionBoundary(corruptMirror, { sessionId, peerId: 'guest-1', resumeToken: resumeTokenFor('guest-1') });
corruptBoundary.receive(joined.ok ? joined.welcome : '');
const corruptDelivery = corruptedFrames.map((frame) => corruptBoundary.receive(frame)).at(-1);
check('guest boundary leaves ClientWorld untouched when a snapshot transfer is corrupted', corruptDelivery?.ok === false && !corruptMirror.ready && !corruptBoundary.ready);
check('guest refuses a full packet addressed to a different realm', !decodeGuestInitialState(outboundFrames, { ...guestIdentity, realmId: 2 }).ok);
const malformedFrames: string[] = [];
if (guestPacket) {
  const malformedPacket = { ...guestPacket, realms: guestPacket.realms.map((realm, index) => index === 0 ? { id: realm.id } : realm) };
  const payload = JSON.stringify(malformedPacket);
  const checksum = hashString(payload).toString(16).padStart(8, '0');
  const snapshotId = 'bad_shape';
  const chunkCount = Math.ceil(payload.length / GAME_SESSION_CHUNK_CHARS);
  malformedFrames.push(encodeGameSessionFrame({ version: GAME_SESSION_PROTOCOL_VERSION, type: 'snapshot-start', sessionId, peerId: 'guest-1', snapshotId, realmId: 1, tick: 240, chunkCount, totalChars: payload.length, checksum }));
  for (let index = 0; index < chunkCount; index++) {
    malformedFrames.push(encodeGameSessionFrame({ version: GAME_SESSION_PROTOCOL_VERSION, type: 'snapshot-chunk', sessionId, peerId: 'guest-1', snapshotId, index, data: payload.slice(index * GAME_SESSION_CHUNK_CHARS, (index + 1) * GAME_SESSION_CHUNK_CHARS) }));
  }
}
check('guest rejects checksum-valid snapshots with incomplete nested runtime objects', !decodeGuestInitialState(malformedFrames, guestIdentity).ok);

async function probeSessionFrameTransport(): Promise<void> {
  let channel: FakeDataChannel | null = null;
  let observedIceServers: RTCIceServer[] | undefined;

  class FakeDataChannel {
    label = '';
    readyState: RTCDataChannelState = 'connecting';
    sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;

    send(text: string): void { this.sent.push(text); }
    close(): void { this.readyState = 'closed'; this.onclose?.(); }
    open(): void { this.readyState = 'open'; this.onopen?.(); }
    deliver(data: unknown): void { this.onmessage?.({ data } as MessageEvent<unknown>); }
  }

  class FakePeerConnection extends EventTarget {
    connectionState: RTCPeerConnectionState = 'new';
    iceGatheringState: RTCIceGatheringState = 'complete';
    localDescription: RTCSessionDescription | null = null;

    constructor(configuration?: RTCConfiguration) {
      super();
      observedIceServers = configuration?.iceServers;
    }
    createDataChannel(label: string): RTCDataChannel {
      channel = new FakeDataChannel();
      channel.label = label;
      return channel as unknown as RTCDataChannel;
    }
    async createOffer(): Promise<RTCSessionDescriptionInit> {
      return { type: 'offer', sdp: 'v=0\\r\\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\\r\\n' };
    }
    async setRemoteDescription(_description: RTCSessionDescriptionInit): Promise<void> {}
    async createAnswer(): Promise<RTCSessionDescriptionInit> {
      return { type: 'answer', sdp: 'v=0\\r\\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\\r\\n' };
    }
    async setLocalDescription(description: RTCSessionDescriptionInit): Promise<void> {
      this.localDescription = description as RTCSessionDescription;
    }
    close(): void {
      this.connectionState = 'closed';
      this.dispatchEvent(new Event('connectionstatechange'));
    }
  }

  Object.defineProperty(globalThis, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(globalThis, 'RTCPeerConnection', { value: FakePeerConnection, configurable: true });
  const iceServers = [
    { urls: 'stun:stun.example.test:3478' },
    { urls: 'turns:relay.example.test:443?transport=tcp', username: 'expiry:probe', credential: 'short-lived-credential' },
  ];
  const setup = await LanDataChannel.createHost(() => undefined, undefined, iceServers);
  const signal = parseLanSignal(setup.signal, 'offer');
  if (!signal.ok || !channel) throw new Error('fake LAN host did not initialize');
  const observedIceUrls = (observedIceServers ?? []).map((server) => Array.isArray(server.urls) ? server.urls[0] : server.urls);
  check('LAN WebRTC accepts bounded per-session STUN/TURN settings without changing its SDP protocol',
    observedIceUrls.length === 2 && observedIceUrls[0] === 'stun:stun.example.test:3478' &&
    observedIceUrls[1] === 'turns:relay.example.test:443?transport=tcp' &&
    observedIceServers?.[1]?.username === 'expiry:probe' && observedIceServers?.[1]?.credential === 'short-lived-credential');

  const received: string[] = [];
  const unsubscribe = setup.link.subscribeSessionFrames((frame) => received.push(frame));
  channel.open();
  channel.deliver(encodeLanFrame({ version: LAN_PROTOCOL_VERSION, type: 'hello', sessionId: signal.value.sessionId, role: 'guest' }));
  channel.deliver(encodeLanFrame({ version: LAN_PROTOCOL_VERSION, type: 'hello-ack', sessionId: signal.value.sessionId }));
  const welcome: GameSessionFrame = {
    version: GAME_SESSION_PROTOCOL_VERSION,
    type: 'welcome',
    sessionId: signal.value.sessionId,
    peerId: 'guest-rtc',
    role: 'host',
    hostRealm: 0,
    assignedRealm: 1,
    resumeToken: resumeTokenFor('guest-rtc'),
  };
  const encodedWelcome = encodeGameSessionFrame(welcome);
  setup.link.sendSessionFrame(encodedWelcome);
  const join = encodeGameSessionFrame({ version: GAME_SESSION_PROTOCOL_VERSION, type: 'join', sessionId: signal.value.sessionId, peerId: 'guest-rtc', role: 'guest', resumeToken: resumeTokenFor('guest-rtc') });
  channel.deliver(join);
  let wrongSessionRejected = false;
  try {
    setup.link.sendSessionFrame(encodeGameSessionFrame({ ...welcome, sessionId: 'fedcba98-7654-3210-fedc-ba9876543210' }));
  } catch {
    wrongSessionRejected = true;
  }
  unsubscribe();
  setup.link.close();
  const hostIceServers = observedIceServers;
  const guestSetup = await LanDataChannel.createGuest(setup.signal, () => undefined, iceServers);
  const guestSignal = parseLanSignal(guestSetup.signal, 'answer');
  const guestIceServers = observedIceServers;
  guestSetup.link.close();
  let invalidIceRejected = false;
  try {
    await LanDataChannel.createHost(() => undefined, undefined, [{ urls: 'https://not-an-ice-server.example.test' }]);
  } catch (error) {
    invalidIceRejected = error instanceof Error && error.message === 'invalid-ice-config';
  }
  const sentLanAck = channel.sent.some((frame) => {
    const parsed = parseLanFrame(frame);
    return parsed.ok && parsed.value.type === 'hello-ack';
  });
  const hostIceUrls = (hostIceServers ?? []).map((server) => Array.isArray(server.urls) ? server.urls[0] : server.urls);
  const guestIceUrls = (guestIceServers ?? []).map((server) => Array.isArray(server.urls) ? server.urls[0] : server.urls);
  check('host and guest RTC connections receive the same bounded per-session STUN/TURN settings',
    hostIceUrls.length === 2 && guestIceUrls.length === 2 &&
    hostIceUrls[0] === 'stun:stun.example.test:3478' && guestIceUrls[0] === hostIceUrls[0] &&
    hostIceUrls[1] === 'turns:relay.example.test:443?transport=tcp' && guestIceUrls[1] === hostIceUrls[1] &&
    hostIceServers?.[1]?.username === 'expiry:probe' && guestIceServers?.[1]?.credential === 'short-lived-credential' &&
    guestSignal.ok && invalidIceRejected);
  check('LAN DataChannel carries bounded game-session frames alongside its diagnostic handshake',
    setup.link.currentState === 'closed' && received.length === 1 && received[0] === join &&
    channel.sent.includes(encodedWelcome) && sentLanAck && wrongSessionRejected);
}

async function probeGamePanelLifecycle(): Promise<void> {
  installDom({ mode: 'ok' });
  let linkState: 'negotiating' | 'waiting' | 'connected' | 'failed' | 'closed' = 'waiting';
  let closeCount = 0;
  let detachCount = 0;
  let saveRequests = 0;
  let lastIdentity: GuestResumeCredential | null = null;
  let stateCallback: ((event: LanLinkEvent) => void) | null = null;
  const sessionListeners = new Set<(frame: string) => void>();
  const link: LanGameSessionLink = {
    get currentState() { return linkState; },
    currentSessionId: '22222222-3333-4444-5555-666666666666',
    acceptAnswer: async () => undefined,
    sendProbe: () => undefined,
    close: () => { closeCount++; linkState = 'closed'; },
    sendSessionFrame: () => undefined,
    subscribeSessionFrames: (listener) => {
      sessionListeners.add(listener);
      return () => { sessionListeners.delete(listener); };
    },
  };
  const factory: LanGameConnectionFactory = {
    createHost: async () => { throw new Error('host setup is not part of this UI probe'); },
    createGuest: async (_offer, onEvent) => {
      stateCallback = onEvent;
      return { link, signal: 'mock-answer' };
    },
  };
  const panel = new LanGameSessionPanel(rootEl(), factory, {
    attach: (role, attachedLink, identity) => {
      if (role !== 'guest' || attachedLink !== link) throw new Error('unexpected game-session attachment');
      lastIdentity = identity;
    },
    guestIdentity: () => ({ peerId: 'guest-ui', resumeToken: resumeTokenFor('guest-ui') }),
    linkState: (role, linked, state) => {
      if (role === 'guest' && linked === link && state === 'connected') linkState = 'connected';
    },
    requestSave: () => { saveRequests++; return true; },
    startMatch: () => true,
    assignRealm: () => true,
    approveReclaim: () => true,
    selectRealm: () => true,
    setReady: () => true,
    detach: () => { detachCount++; },
  });
  const findButton = (label: string): HTMLButtonElement | undefined =>
    Array.from(panel.root.querySelectorAll('button')).find((item) => item.textContent?.trim() === label);
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  try {
    panel.openGuest();
    const offer = panel.root.querySelector('textarea');
    if (!offer) throw new Error('guest offer field was not rendered');
    offer.value = 'mock-offer';
    offer.dispatchEvent(new Event('input'));
    findButton(t('lanTest.createAnswer'))?.click();
    await flush();
    stateCallback?.({ type: 'state', state: 'connected' });
    const attached = lastIdentity?.peerId === 'guest-ui' && lastIdentity.resumeToken === resumeTokenFor('guest-ui');
    panel.close();
    const keptAliveWhileHidden = closeCount === 0;
    panel.openCurrent();
    const reopened = !panel.root.classList.contains('hidden');
    const connectedWhileActive = linkState === 'connected';
    findButton(t('lanGame.requestSave'))?.click();
    const saveButtonWorked = saveRequests === 1 && panel.root.querySelector('.lan-test-status')?.textContent === t('lanGame.status.saveRequested');
    findButton(t('lanGame.disconnect'))?.click();
    check('live session UI attaches a guest, requests a host save, keeps a hidden channel alive and disconnects explicitly',
      attached && connectedWhileActive && saveButtonWorked && keptAliveWhileHidden && reopened && closeCount === 1 && detachCount === 1 &&
      panel.root.querySelector('.lan-test-status')?.textContent === t('lanGame.status.disconnected'));
  } finally {
    panel.dispose();
  }
}

async function probeMultiGuestHostInviteUi(): Promise<void> {
  installDom({ mode: 'ok' });
  const inviteSessionId = '33333333-4444-5555-6666-777777777777';
  const sessionIds: (string | undefined)[] = [];
  const links: LanGameSessionLink[] = [];
  let answerApplications = 0;
  let closeCount = 0;
  const root = rootEl();
  let manager: LanHostInviteManager;
  const render = (): void => root.replaceChildren(manager.render());
  const factory: LanGameConnectionFactory = {
    createHost: async (onEvent, sessionId) => {
      sessionIds.push(sessionId);
      let state: LanLinkState = 'waiting';
      const link: LanGameSessionLink = {
        get currentState() { return state; },
        currentSessionId: sessionId ?? inviteSessionId,
        acceptAnswer: async () => {
          answerApplications++;
          state = 'connected';
          onEvent({ type: 'state', state });
        },
        sendProbe: () => undefined,
        close: () => { closeCount++; state = 'closed'; },
        sendSessionFrame: () => undefined,
        subscribeSessionFrames: () => () => undefined,
      };
      links.push(link);
      return { link, signal: `offer-${links.length}` };
    },
    createGuest: async () => { throw new Error('guest setup is not part of the host invite probe'); },
  };
  manager = new LanHostInviteManager(factory, {
    attach: () => undefined,
    linkEvent: () => render(),
    status: () => undefined,
    changed: render,
    failed: (error) => { throw error; },
  });
  const findButton = (label: string): HTMLButtonElement | undefined =>
    Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === label);

  try {
    manager.open();
    const firstReady = await waitUntil(() => links.length === 1, 1_000);
    render();
    const firstSession = links[0]?.currentSessionId;
    let allInvitesReady = firstReady;
    for (let count = 2; count <= 5; count++) {
      findButton(t('lanGame.addInvite'))?.click();
      allInvitesReady = await waitUntil(() => links.length === count, 1_000) && allInvitesReady;
      render();
    }
    const allSeatsShareSession = sessionIds.length === 5 && sessionIds[0] === undefined &&
      sessionIds.slice(1).every((id) => id === firstSession) && links.every((link) => link.currentSessionId === firstSession);
    const noSixthInvite = !findButton(t('lanGame.addInvite')) && root.textContent?.includes(t('lanGame.inviteLimit')) === true;
    const answers = root.querySelectorAll<HTMLTextAreaElement>(`textarea[aria-label="${t('lanTest.answer')}"]`);
    const accepts = root.querySelectorAll<HTMLButtonElement>(`button`);
    const firstAnswer = answers[0];
    if (firstAnswer) {
      firstAnswer.value = 'guest-answer';
      firstAnswer.dispatchEvent(new Event('input', { bubbles: true }));
      const accept = Array.from(accepts).find((item) => item.textContent?.trim() === t('lanTest.acceptAnswer'));
      accept?.click();
    }
    const answerAccepted = await waitUntil(() => answerApplications === 1, 1_000);
    check('host invite UI creates five independent peer links under one session and enforces the six-seat roster cap',
      allInvitesReady && allSeatsShareSession && noSixthInvite && answers.length === 5 && answerAccepted);
  } finally {
    manager.dispose();
    check('host invite reset closes every peer DataChannel', closeCount === links.length && links.length === 5);
  }
}

async function probePanelLifecycle(): Promise<void> {
  installDom({ mode: 'ok' });
  Object.defineProperty(globalThis, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(globalThis, 'RTCPeerConnection', { value: class TestPeerConnection {}, configurable: true });

  type HostSetup = Awaited<ReturnType<LanConnectionFactory['createHost']>>;
  let resolveStaleHost!: (setup: HostSetup) => void;
  let staleOnEvent: ((event: LanLinkEvent) => void) | null = null;
  let staleCloseCount = 0;
  let hostCalls = 0;
  let answerCalls = 0;
  let resolveAnswer: (() => void) | undefined;

  const staleLink: LanTestLink = {
    get currentState() { return 'negotiating'; },
    acceptAnswer: async () => undefined,
    sendProbe: () => undefined,
    close: () => {
      staleCloseCount++;
      staleOnEvent?.({ type: 'state', state: 'closed' });
    },
  };
  const activeLink: LanTestLink = {
    get currentState() { return 'negotiating'; },
    acceptAnswer: () => {
      answerCalls++;
      return new Promise<void>((resolve) => { resolveAnswer = resolve; });
    },
    sendProbe: () => undefined,
    close: () => undefined,
  };
  const factory: LanConnectionFactory = {
    createHost: (onEvent) => {
      hostCalls++;
      if (hostCalls === 1) {
        staleOnEvent = onEvent;
        return new Promise<HostSetup>((resolve) => { resolveStaleHost = resolve; });
      }
      return Promise.resolve({ link: activeLink, signal: 'mock-offer' });
    },
    createGuest: async () => { throw new Error('guest setup is not part of this UI probe'); },
  };

  const panel = new LanConnectionTestPanel(rootEl(), factory);
  const findButton = (label: string): HTMLButtonElement | undefined =>
    Array.from(panel.root.querySelectorAll('button')).find((item) => item.textContent?.trim() === label);
  const readStatus = (): string => panel.root.querySelector('.lan-test-status')?.textContent?.trim() ?? '';
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  try {
    panel.open();
    const firstHost = findButton(t('lanTest.host'));
    if (!firstHost) throw new Error('host role button was not rendered');
    firstHost.click();
    panel.close();
    panel.open();
    resolveStaleHost({ link: staleLink, signal: 'stale-offer' });
    await flush();
    check('reset ignores late setup and teardown events', staleCloseCount === 1 && readStatus() === t('lanTest.status.choose'));

    const secondHost = findButton(t('lanTest.host'));
    if (!secondHost) throw new Error('host role button was not rendered after reset');
    secondHost.click();
    await flush();
    const accept = findButton(t('lanTest.acceptAnswer'));
    if (!accept) throw new Error('host answer control was not rendered');
    accept.click();
    const pendingAccept = findButton(t('lanTest.acceptAnswer'));
    check('answer submission disables the control while pending', answerCalls === 1 && pendingAccept?.disabled === true);
    pendingAccept?.click();
    check('a pending answer cannot be submitted twice', answerCalls === 1);
    if (!resolveAnswer) throw new Error('answer application did not start');
    resolveAnswer();
    await flush();
  } finally {
    panel.dispose();
  }
}

async function probeGuestDiplomacyPresentation(): Promise<void> {
  installDom({ mode: 'ok' });
  const api = {
    cw: projectionMirror,
    geo: () => hostGeometry,
    subscribe: () => () => undefined,
    send: () => undefined,
    sfx: () => undefined,
  } as unknown as GameApi;
  const modal = new DiplomacyGovernanceModal(rootEl(), api);
  modal.open('diplomacy');
  const offerText = modal.root.querySelector('.offers')?.textContent ?? '';
  const provinceName = hostGeometry.provinces[liveProvinceId]!.name;
  check('incoming peace offers show cessions, payment direction, receipts and vassalization terms',
    offerText.includes(t('diplo.offerCede', { provinces: provinceName })) &&
    offerText.includes(t('diplo.offerPay', { amount: fmtNum(150) })) &&
    offerText.includes(t('diplo.offerReceive', { amount: fmtNum(75) })) &&
    offerText.includes(t('diplo.offerVassal')));

  const targetRow = Array.from(modal.root.querySelectorAll('.realm-row'))
    .find((row) => row.querySelector('.rr-name')?.textContent === hostWorld.realms[0]!.name);
  targetRow?.dispatchEvent(new Event('click'));
  const statChips = modal.root.querySelectorAll('.diplo-panel .stat-grid .chip');
  const visibleEnemyTroops = [...projectionMirror.armies.values()]
    .filter((army) => army.owner === 0)
    .reduce((sum, army) => sum + armyTotal(army), 0);
  check('diplomacy troop totals use only enemy armies present in the guest projected view',
    !!targetRow && !projectionMirror.armies.has(hiddenEnemyArmy.id) &&
    statChips[1]?.textContent === fmtNum(visibleEnemyTroops));
  modal.close();
  modal.root.remove();
}

await probeSessionFrameTransport();
await probeGamePanelLifecycle();
await probeMultiGuestHostInviteUi();
await probePanelLifecycle();
await probeGuestDiplomacyPresentation();

console.log(`\nMULTIPLAYER PROBE: ${failures === 0 ? `PASS (${checks} checks)` : `FAIL (${failures}/${checks})`}\n`);
process.exitCode = failures === 0 ? 0 : 1;
