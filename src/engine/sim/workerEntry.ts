/**
 * Worker entry point: boot/load, deterministic tick loop, delta transport and command routing.
 * Simulation rules live in engine systems; message mechanics live in the bridge layer.
 */
import type { SaveGame, WorkerMessage, WorkerRequest } from '../../shared/types/protocol';
import { Rng, clamp, hashString } from '../../shared/util/math';
import { generateWorld, toPacket } from '../map/WorldGenerator';
import type { WorldGeometry } from '../map/WorldGenerator';
import { setActiveHeightfield } from '../map/TerrainHeightfield';
import { WORLD_VERSION, createWorldState } from './WorldState';
import { advanceTick } from './advance';
import { migrateSave } from '../../shared/save/migrate';
import type { SimContext, WorldState } from './WorldState';
import { recalcRealms } from './EconomySystem';
import { validateDefinitions } from '../../data/registry';
import '../../data/units';
import '../../data/cultures';
import '../../data/buildings';
import '../../data/edicts';
import '../../data/doctrines';
import { DeltaBuilder } from '../bridge/delta';
import { HostSessionBoundary } from '../bridge/HostSessionBoundary';
import { GAME_SESSION_PROTOCOL_VERSION, GUEST_RECONNECT_GRACE_MS, encodeGameSessionFrame, encodeGuestCommandAck, encodeGuestCommandReject, parseGameSessionFrame } from '../../shared/types/session';
import { sessionNowMs } from '../../shared/util/sessionClock';
import { applyGuestGameplayCommand } from '../bridge/guestCommands';
import { GuestCommandQueue } from '../bridge/GuestCommandQueue';
import { handleCommand } from '../bridge/commands';
import { ensureRealmVision, updateRealmVision } from './VisionSystem';

const scope = self as unknown as {
  postMessage: (message: WorkerMessage, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
};
const post = (message: WorkerMessage, transfer: Transferable[] = []): void => scope.postMessage(message, transfer);

/** Real-time clock for multiplayer seat lifecycle only; deterministic simulation uses world.tick. */
function multiplayerWallClock(): number {
  return sessionNowMs();
}

const pendingGuestCommands = new GuestCommandQueue();
let ctx: SimContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let hostSession: HostSessionBoundary | null = null;
const deltas = new DeltaBuilder();

function flush(full = false): void {
  if (!ctx) return;
  const packet = deltas.build(ctx.world, full);
  if (packet) post({ type: 'delta', packet });
}

function stopHostSession(nowMs = multiplayerWallClock()): void {
  const session = hostSession;
  if (session) {
    for (const peerId of session.guestPeerIds()) session.disconnectGuest(peerId, nowMs);
  }
  hostSession = null;
  pendingGuestCommands.clear();
}

function disconnectGuest(peerId: string, nowMs = multiplayerWallClock()): void {
  const session = hostSession;
  if (!session || !session.disconnectGuest(peerId, nowMs)) return;
  pendingGuestCommands.removePeer(peerId);
  broadcastLobbyState();
}

function processPendingGuestCommands(): void {
  const world = ctx?.world;
  const session = hostSession;
  if (!world || !ctx || !session) {
    pendingGuestCommands.clear();
    return;
  }
  let appliedAny = false;
  for (const pending of pendingGuestCommands.drain()) {
    const seat = session.guestSeat(pending.peerId);
    const reason = seat?.realmId === pending.realmId
      ? applyGuestGameplayCommand(ctx, seat.realmId, pending.command, (message) => {
        if (message.type === 'council') {
          const frame = encodeGameSessionFrame({
            version: GAME_SESSION_PROTOCOL_VERSION,
            type: 'council-session',
            sessionId: session.sessionId,
            peerId: pending.peerId,
            session: message.session,
          });
          post({ type: 'session-frame', peerId: pending.peerId, frame });
        } else post(message);
      })
      : 'not-authorized';
    const frame = reason
      ? encodeGuestCommandReject({ sessionId: session.sessionId, peerId: pending.peerId }, pending.sequence, reason)
      : encodeGuestCommandAck({ sessionId: session.sessionId, peerId: pending.peerId }, pending.sequence, world.tick);
    post({ type: 'session-frame', peerId: pending.peerId, frame });
    if (!reason) appliedAny = true;
  }
  // A command can change ownership or diplomacy while the simulation is paused; refresh once per
  // admitted batch so a guest never waits for the next five-tick sensor pass to see the new boundary.
  if (appliedAny) updateRealmVision(ctx);
}

function broadcastLobbyState(): void {
  const session = hostSession;
  const context = ctx;
  if (!session || !context) return;
  const state = session.lobbyState(context.world);
  post({ type: 'session-status', state: 'lobby', lobby: state });
  for (const peerId of session.guestPeerIds()) {
    post({
      type: 'session-frame',
      peerId,
      frame: encodeGameSessionFrame({
        version: GAME_SESSION_PROTOCOL_VERSION,
        type: 'lobby-state',
        sessionId: session.sessionId,
        peerId,
        state,
      }),
    });
  }
}

function processSessionTimeouts(nowMs = multiplayerWallClock()): void {
  const context = ctx;
  if (!context?.world.multiplayer) return;
  const expired = hostSession
    ? hostSession.expireDisconnectedSeats(nowMs)
    : context.world.multiplayer.roster.filter((seat) => !seat.connected && !seat.aiControlled && seat.disconnectedAtMs !== null && nowMs - seat.disconnectedAtMs >= GUEST_RECONNECT_GRACE_MS)
      .map((seat) => {
        seat.aiControlled = true;
        seat.ready = false;
        seat.reclaimPending = false;
        return seat.realmId;
      });
  let changed = false;
  for (const realmId of expired) {
    const realm = context.world.realms[realmId];
    if (realm && realm.id !== context.world.playerRealm && realm.isPlayer) {
      realm.isPlayer = false;
      changed = true;
    }
  }
  if (changed) recalcRealms(context);
  if (expired.length > 0) broadcastLobbyState();
}

function loop(): void {
  if (!ctx) return;
  processPendingGuestCommands();
  processSessionTimeouts();
  const w = ctx.world;
  if (!w.paused && !w.victory) {
    const steps = clamp(Math.round(w.speed), 1, 5);
    for (let i = 0; i < steps; i++) advanceTick(ctx);
  }
  flush();
  broadcastGuestDeltas();
}

function copyGeometry(geo: WorldGeometry): { packet: ReturnType<typeof toPacket>; transfer: Transferable[] } {
  const packet = toPacket(geo);
  const hf = {
    ...packet.hf,
    heights: packet.hf.heights.slice(),
    moisture: packet.hf.moisture.slice(),
    forest: packet.hf.forest.slice(),
    waterSurface: packet.hf.waterSurface.slice(),
    flowX: packet.hf.flowX.slice(),
    flowZ: packet.hf.flowZ.slice(),
  };
  const raster = packet.raster.slice();
  return {
    packet: {
      ...packet,
      hf,
      raster,
      // The simulation applies saved settlement mutations to its live GeoCore after this snapshot.
      // Give the renderer a separate baseline so a later peer cannot receive hidden mutations via geometry.
      provinces: structuredClone(packet.provinces),
      roads: structuredClone(packet.roads),
      bridges: structuredClone(packet.bridges),
      realmStarts: packet.realmStarts.slice(),
      startOwners: packet.startOwners.slice(),
    },
    transfer: [hf.heights.buffer, hf.moisture.buffer, hf.forest.buffer, hf.waterSurface.buffer, hf.flowX.buffer, hf.flowZ.buffer, raster.buffer],
  };
}

function boot(config: SaveGame['config'], save: SaveGame | null): void {
  stopHostSession();
  validateDefinitions(import.meta.env?.DEV ?? false);
  const seed = hashString(config.seed);
  const geo = generateWorld(
    {
      seed,
      provinceCount: config.provinceCount,
      cityCount: config.cityCount,
      villagesPerCity: config.villagesPerCity,
      realmCount: config.rivals + 1,
      worldType: config.worldType,
      waterRatio: config.waterRatio,
      riverDensity: config.riverDensity,
      lakeDensity: config.lakeDensity,
      provinceScale: config.provinceScale,
      playerCulture: config.culture,
    },
    (stage, pct) => post({ type: 'progress', stage, pct }),
  );
  setActiveHeightfield(geo.hf);
  let world: WorldState;
  if (save) {
    if (save.checksum !== geo.checksum) post({ type: 'error', message: 'checksum' });
    world = save.world;
    if (!world.dynamicRoads) world.dynamicRoads = [];
    if (!world.dynamicBridges) world.dynamicBridges = [];
    if (!world.settlementChanges) world.settlementChanges = [];
  } else {
    world = createWorldState(config, geo, seed);
  }
  ctx = { world, geo, rng: new Rng(world.rngState), pf: geo.pathfinder, riskCache: new Map() };
  for (const mod of world.terrainMods) ctx.pf.applyMod(mod);
  for (const road of world.dynamicRoads) ctx.pf.markRoad(road.points, road.major);
  for (const bridge of world.dynamicBridges) ctx.pf.markBridge(bridge.x, bridge.z, bridge.length * 0.5 + 10);
  const playerRealm = world.realms[world.playerRealm];
  const capitalName = world.config.capitalName?.trim();
  if (capitalName && playerRealm && geo.provinces[playerRealm.capital]) geo.provinces[playerRealm.capital]!.name = capitalName;
  const geometry = copyGeometry(geo);
  for (const change of world.settlementChanges) {
    const province = geo.provinces[change.id];
    if (province) {
      province.settlement = change.settlement;
      province.x = change.x;
      province.z = change.z;
      if (change.name) province.name = change.name;
    }
  }
  ensureRealmVision(world);
  updateRealmVision(ctx);
  if (!save) {
    recalcRealms(ctx);
    for (const realm of world.realms) realm.manpower = Math.round(realm.manpowerMax * 0.6);
    world.paused = true;
  }
  deltas.reset();
  post({ type: 'geometry', packet: geometry.packet }, geometry.transfer);
  flush(true);
  if (!timer) timer = setInterval(loop, 100);
}

function startHostSession(sessionId: string): void {
  if (!ctx) {
    post({ type: 'session-status', state: 'rejected', reason: 'world-not-ready' });
    return;
  }
  stopHostSession();
  const world = ctx.world;
  const now = multiplayerWallClock();
  try {
    let campaign = world.multiplayer?.sessionId === sessionId ? world.multiplayer : null;
    if (!campaign) {
      const victory = world.config.multiplayerVictory;
      const objectives = [...new Set([...world.realms.map((realm) => realm.capital), world.throneProvince])]
        .filter((provinceId) => Number.isSafeInteger(provinceId) && provinceId >= 0 && provinceId < world.provinces.length);
      campaign = {
        sessionId,
        roster: [],
        rosterLocked: false,
        matchStarted: false,
        startedTick: -1,
        preparationYears: victory.preparationYears,
        targetScore: victory.targetScore,
        allianceCooldownYears: victory.allianceCooldownYears,
        objectiveProvinces: objectives,
        scoredThroughTick: -1,
        scores: new Array<number>(8).fill(0),
        battleScores: new Array<number>(8).fill(0),
        allianceCooldownUntil: new Array<number>(8).fill(0),
      };
      world.multiplayer = campaign;
    }
    for (const seat of campaign.roster) {
      // The host clock stops while its browser is closed; give each non-AI reservation a fresh
      // 60-second real-time grace period when the saved campaign opens again.
      if (!seat.aiControlled) seat.disconnectedAtMs = now;
      seat.connected = false;
      seat.ready = false;
      seat.reclaimPending = false;
      const realm = world.realms[seat.realmId];
      if (realm && realm.alive && !seat.aiControlled && realm.id !== world.playerRealm) realm.isPlayer = true;
    }
    hostSession = new HostSessionBoundary(sessionId, world.playerRealm, world.realms.map((realm) => realm.id), campaign);
    recalcRealms(ctx);
    updateRealmVision(ctx);
    post({ type: 'session-status', state: 'ready' });
    processSessionTimeouts();
    broadcastLobbyState();
  } catch {
    hostSession = null;
    post({ type: 'session-status', state: 'rejected', reason: 'invalid-session' });
  }
}

function rejectGuestJoin(session: HostSessionBoundary, peerId: string, reason: 'session-full' | 'realm-unavailable' | 'roster-locked' | 'authentication-failed'): void {
  const frame = encodeGameSessionFrame({
    version: GAME_SESSION_PROTOCOL_VERSION,
    type: 'join-reject',
    sessionId: session.sessionId,
    peerId,
    reason,
  });
  post({ type: 'session-frame', peerId, frame });
  post({ type: 'session-status', state: 'rejected', reason, peerId });
}

function sendGuestSnapshot(session: HostSessionBoundary, peerId: string, world: WorldState): void {
  const snapshot = session.sendInitialState(peerId, world, (frame) => {
    post({ type: 'session-frame', peerId, frame });
  });
  if (snapshot.ok) post({ type: 'session-status', state: 'snapshot-sent', peerId });
  else post({ type: 'session-status', state: 'rejected', reason: snapshot.reason });
}

/** Each peer owns an ACK-gated cursor, so a slow channel cannot consume another guest's changes. */
function broadcastGuestDeltas(): void {
  const world = ctx?.world;
  const session = hostSession;
  if (!world || !session) return;

  for (const peerId of session.guestPeerIds()) {
    const result = session.sendGuestDelta(peerId, world, (frame) => {
      post({ type: 'session-frame', peerId, frame });
    });
    if (!result || result.ok) continue;

    post({ type: 'session-status', state: 'rejected', reason: result.reason });
    // A packet that cannot be encoded/sent invalidates that peer's incremental cursor. Rebase it
    // from a fresh projected snapshot rather than allowing later deltas to build on unknown state.
    sendGuestSnapshot(session, peerId, world);
  }
}

function setRealmPlayerControl(context: SimContext, realmId: number, player: boolean): void {
  const realm = context.world.realms[realmId];
  if (!realm || realm.id === context.world.playerRealm || !realm.alive) return;
  realm.isPlayer = player;
  recalcRealms(context);
}

function applySessionAdmin(action: WorkerRequest & { type: 'sessionAdmin' }): void {
  const session = hostSession;
  const context = ctx;
  if (!session || !context) {
    post({ type: 'session-status', state: 'rejected', reason: 'session-not-ready' });
    return;
  }
  const world = context.world;
  if (action.action === 'start-match') {
    if (!session.startMatch(world)) {
      post({ type: 'session-status', state: 'rejected', reason: 'lobby-not-ready' });
      return;
    }
    updateRealmVision(context);
    for (const peerId of session.guestPeerIds()) {
      const welcome = session.welcomeForPeer(peerId);
      if (welcome) post({ type: 'session-frame', peerId, frame: welcome });
      sendGuestSnapshot(session, peerId, world);
    }
    broadcastLobbyState();
    flush();
    return;
  }
  if (action.action === 'assign-realm') {
    const before = session.campaign.roster.find((seat) => seat.peerId === action.peerId);
    const oldRealmId = before?.realmId ?? -1;
    if (!before || !session.assignGuestRealm(action.peerId, action.realmId, world.realms.filter((realm) => realm.alive).map((realm) => realm.id))) {
      post({ type: 'session-status', state: 'rejected', reason: 'realm-unavailable', peerId: action.peerId });
      return;
    }
    setRealmPlayerControl(context, oldRealmId, false);
    setRealmPlayerControl(context, action.realmId, true);
    updateRealmVision(context);
    broadcastLobbyState();
    return;
  }
  const before = session.campaign.roster.find((seat) => seat.peerId === action.peerId);
  const realmId = before?.realmId ?? -1;
  if (!session.approveReclaim(action.peerId, action.approve)) {
    post({ type: 'session-status', state: 'rejected', reason: 'reclaim-not-pending', peerId: action.peerId });
    return;
  }
  const current = session.campaign.roster.find((seat) => seat.peerId === action.peerId);
  setRealmPlayerControl(context, realmId, !!current && !current.aiControlled && !current.reclaimPending);
  updateRealmVision(context);
  broadcastLobbyState();
}

function receiveHostSessionFrame(message: string): void {
  const context = ctx;
  const world = context?.world;
  const session = hostSession;
  if (!context || !world || !session) {
    post({ type: 'session-status', state: 'rejected', reason: 'session-not-ready' });
    return;
  }
  const parsed = parseGameSessionFrame(message);
  if (!parsed.ok) {
    post({ type: 'session-status', state: 'rejected', reason: parsed.error });
    return;
  }

  if (parsed.value.type === 'join') {
    // A throttled or suspended Worker may not have run its interval exactly at the grace deadline;
    // enforce expiry before deciding whether a reconnect needs host reclaim approval.
    processSessionTimeouts();
    const existingSeat = world.multiplayer?.roster.find((seat) => seat.peerId === parsed.value.peerId);
    const guestRealm = existingSeat
      ? world.realms[existingSeat.realmId]
      : world.realms.find((realm) => realm.id !== world.playerRealm && realm.alive && !realm.isPlayer && !world.multiplayer?.roster.some((seat) => seat.realmId === realm.id));
    if (!guestRealm) {
      rejectGuestJoin(session, parsed.value.peerId, 'realm-unavailable');
      return;
    }
    const joined = session.acceptGuestJoin(message, guestRealm.id);
    if (!joined.ok) {
      const reason = joined.reason === 'guest-slot-full' ? 'session-full'
        : joined.reason === 'roster-locked' ? 'roster-locked'
          : joined.reason === 'authentication-failed' ? 'authentication-failed' : 'realm-unavailable';
      rejectGuestJoin(session, parsed.value.peerId, reason);
      return;
    }
    const assignedGuestRealm = world.realms[joined.seat.realmId];
    if (!assignedGuestRealm || assignedGuestRealm.id !== joined.seat.realmId || !assignedGuestRealm.alive) {
      session.disconnectGuest(joined.seat.peerId, multiplayerWallClock());
      post({ type: 'session-status', state: 'rejected', reason: 'realm-unavailable' });
      return;
    }
    if (!joined.reclaimPending) assignedGuestRealm.isPlayer = true;
    recalcRealms(context);
    updateRealmVision(context);
    post({ type: 'session-frame', peerId: joined.seat.peerId, frame: joined.welcome });
    broadcastLobbyState();
    if (session.campaign.matchStarted) {
      sendGuestSnapshot(session, joined.seat.peerId, world);
      if (joined.reclaimPending) post({ type: 'session-status', state: 'rejected', peerId: joined.seat.peerId, reason: 'reclaim-approval-required' });
    }
    return;
  }

  if (parsed.value.type === 'realm-select') {
    const seat = session.guestSeat(parsed.value.peerId);
    const oldRealmId = seat?.realmId ?? -1;
    if (!seat || !session.selectGuestRealm(parsed.value.peerId, parsed.value.realmId, world.realms.filter((realm) => realm.alive).map((realm) => realm.id))) {
      post({ type: 'session-status', state: 'rejected', peerId: parsed.value.peerId, reason: 'realm-unavailable' });
      return;
    }
    const oldRealm = world.realms[oldRealmId];
    const newRealm = world.realms[parsed.value.realmId];
    if (oldRealm && oldRealm.id !== world.playerRealm) oldRealm.isPlayer = false;
    if (newRealm && newRealm.id !== world.playerRealm) newRealm.isPlayer = true;
    recalcRealms(context);
    updateRealmVision(context);
    broadcastLobbyState();
    return;
  }

  if (parsed.value.type === 'set-ready') {
    if (!session.setGuestReady(parsed.value.peerId, parsed.value.ready)) {
      post({ type: 'session-status', state: 'rejected', peerId: parsed.value.peerId, reason: 'not-ready' });
    } else broadcastLobbyState();
    return;
  }

  if (parsed.value.type === 'snapshot-ack') {
    const accepted = session.acceptSnapshotAck(message);
    if (accepted) post({ type: 'session-status', state: 'guest-ready', peerId: parsed.value.peerId });
    else post({ type: 'session-status', state: 'rejected', reason: 'snapshot-ack-mismatch' });
    return;
  }

  if (parsed.value.type === 'delta-ack') {
    if (!session.acceptGuestDeltaAck(message)) {
      post({ type: 'session-status', state: 'rejected', reason: 'delta-ack-mismatch' });
    }
    return;
  }

  if (parsed.value.type === 'guest-save-request') {
    const admission = session.acceptGuestSaveRequest(message);
    if (!admission.ok) {
      post({
        type: 'session-frame',
        peerId: parsed.value.peerId,
        frame: encodeGameSessionFrame({
          version: GAME_SESSION_PROTOCOL_VERSION,
          type: 'guest-save-result',
          sessionId: session.sessionId,
          peerId: parsed.value.peerId,
          requestId: parsed.value.requestId,
          outcome: 'rejected',
          reason: admission.reason,
        }),
      });
      return;
    }
    post({ type: 'session-save-request', peerId: admission.peerId, requestId: admission.requestId });
    return;
  }

  if (parsed.value.type === 'guest-command') {
    const admission = session.acceptGuestCommand(message);
    if (!admission.ok) {
      post({
        type: 'session-frame',
        peerId: parsed.value.peerId,
        frame: encodeGuestCommandReject({ sessionId: session.sessionId, peerId: parsed.value.peerId }, parsed.value.sequence, admission.reason),
      });
      return;
    }
    const seat = session.guestSeat(admission.peerId);
    if (!seat) {
      post({
        type: 'session-frame',
        peerId: admission.peerId,
        frame: encodeGuestCommandReject({ sessionId: session.sessionId, peerId: admission.peerId }, admission.sequence, 'not-authorized'),
      });
      return;
    }
    if (!pendingGuestCommands.enqueue({ peerId: admission.peerId, realmId: seat.realmId, sequence: admission.sequence, command: admission.command })) {
      // Admission has already consumed this sequence, so a queue-full rejection keeps the next
      // client command in sync instead of leaving a permanent sequence gap.
      post({
        type: 'session-frame',
        peerId: admission.peerId,
        frame: encodeGuestCommandReject({ sessionId: session.sessionId, peerId: admission.peerId }, admission.sequence, 'queue-full'),
      });
      return;
    }
    return;
  }

  post({ type: 'session-status', state: 'rejected', reason: 'unsupported-frame' });
}

function handle(command: WorkerRequest): void {
  if (command.type === 'sessionStart') {
    startHostSession(command.sessionId);
    return;
  }
  if (command.type === 'sessionAdmin') {
    applySessionAdmin(command);
    return;
  }
  if (command.type === 'sessionFrame') {
    receiveHostSessionFrame(command.frame);
    return;
  }
  if (command.type === 'sessionSaveResult') {
    if (!Number.isSafeInteger(command.requestId) || command.requestId < 1 || typeof command.saved !== 'boolean') {
      post({ type: 'session-status', state: 'rejected', reason: 'invalid-save-result', peerId: command.peerId });
      return;
    }
    const frame = hostSession?.completeGuestSaveRequest(command.peerId, command.requestId, command.saved);
    if (frame) post({ type: 'session-frame', peerId: command.peerId, frame });
    else post({ type: 'session-status', state: 'rejected', reason: 'save-request-mismatch', peerId: command.peerId });
    return;
  }
  if (command.type === 'sessionDisconnect') {
    disconnectGuest(command.peerId);
    return;
  }
  if (command.type === 'sessionStop') {
    stopHostSession();
    post({ type: 'session-status', state: 'stopped' });
    return;
  }
  if (command.type === 'init') {
    boot(command.config, null);
    return;
  }
  if (command.type === 'load') {
    let save = command.save;
    try {
      save = migrateSave(command.save).save;
      if (save.world.version < WORLD_VERSION) save.world.version = WORLD_VERSION;
    } catch {
      post({ type: 'error', message: 'version' });
      return;
    }
    boot(save.config, save);
    return;
  }
  if (!ctx) return;
  handleCommand(ctx, command, post, flush);
  // Host commands can change a paused world's territory or vision-sharing treaties too.
  updateRealmVision(ctx);
}

scope.onmessage = (event: MessageEvent<WorkerRequest>): void => {
  try {
    handle(event.data);
  } catch (error) {
    post({
      type: 'error',
      message: error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error),
    });
  }
};

export {};
