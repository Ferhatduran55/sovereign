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
import { GAME_SESSION_PROTOCOL_VERSION, encodeGameSessionFrame, encodeGuestCommandAck, encodeGuestCommandReject, parseGameSessionFrame } from '../../shared/types/session';
import { applyGuestGameplayCommand } from '../bridge/guestCommands';
import { GuestCommandQueue } from '../bridge/GuestCommandQueue';
import { handleCommand } from '../bridge/commands';

const scope = self as unknown as {
  postMessage: (message: WorkerMessage, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
};
const post = (message: WorkerMessage, transfer: Transferable[] = []): void => scope.postMessage(message, transfer);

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

function stopHostSession(): void {
  const session = hostSession;
  if (session && ctx) {
    let playerSeatReleased = false;
    for (const peerId of session.guestPeerIds()) {
      const seat = session.guestSeat(peerId);
      const realm = seat ? ctx.world.realms[seat.realmId] : undefined;
      if (realm && realm.id !== ctx.world.playerRealm && realm.isPlayer) {
        realm.isPlayer = false;
        playerSeatReleased = true;
      }
    }
    if (playerSeatReleased) recalcRealms(ctx);
  }
  hostSession = null;
  pendingGuestCommands.clear();
}

function disconnectGuest(peerId: string): void {
  const session = hostSession;
  const context = ctx;
  const seat = session?.guestSeat(peerId);
  if (!session || !context || !seat || !session.disconnectGuest(peerId)) return;
  pendingGuestCommands.removePeer(peerId);
  const realm = context.world.realms[seat.realmId];
  if (realm && realm.id !== context.world.playerRealm && realm.isPlayer) {
    realm.isPlayer = false;
    recalcRealms(context);
  }
}

function processPendingGuestCommands(): void {
  const world = ctx?.world;
  const session = hostSession;
  if (!world || !ctx || !session) {
    pendingGuestCommands.clear();
    return;
  }
  for (const pending of pendingGuestCommands.drain()) {
    const seat = session.guestSeat(pending.peerId);
    const reason = seat?.realmId === pending.realmId
      ? applyGuestGameplayCommand(ctx, seat.realmId, pending.command)
      : 'not-authorized';
    const frame = reason
      ? encodeGuestCommandReject({ sessionId: session.sessionId, peerId: pending.peerId }, pending.sequence, reason)
      : encodeGuestCommandAck({ sessionId: session.sessionId, peerId: pending.peerId }, pending.sequence, world.tick);
    post({ type: 'session-frame', peerId: pending.peerId, frame });
  }
}

function loop(): void {
  if (!ctx) return;
  processPendingGuestCommands();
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
    packet: { ...packet, hf, raster },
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
  for (const change of world.settlementChanges) {
    const province = geo.provinces[change.id];
    if (province) {
      province.settlement = change.settlement;
      province.x = change.x;
      province.z = change.z;
      if (change.name) province.name = change.name;
    }
  }
  if (!save) {
    recalcRealms(ctx);
    for (const realm of world.realms) realm.manpower = Math.round(realm.manpowerMax * 0.6);
    world.paused = true;
  }
  deltas.reset();
  const geometry = copyGeometry(geo);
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
  try {
    hostSession = new HostSessionBoundary(sessionId, ctx.world.playerRealm, ctx.world.realms.map((realm) => realm.id));
    post({ type: 'session-status', state: 'ready' });
  } catch {
    hostSession = null;
    post({ type: 'session-status', state: 'rejected', reason: 'invalid-session' });
  }
}

function rejectGuestJoin(session: HostSessionBoundary, peerId: string, reason: 'session-full' | 'realm-unavailable'): void {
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
    const guestRealm = world.realms.find((realm) => realm.id !== world.playerRealm && realm.alive && !realm.isPlayer);
    if (!guestRealm) {
      rejectGuestJoin(session, parsed.value.peerId, 'realm-unavailable');
      return;
    }
    const joined = session.acceptGuestJoin(message, guestRealm.id);
    if (!joined.ok) {
      rejectGuestJoin(session, parsed.value.peerId, joined.reason === 'guest-slot-full' ? 'session-full' : 'realm-unavailable');
      return;
    }
    const assignedGuestRealm = world.realms[joined.seat.realmId];
    if (!assignedGuestRealm || assignedGuestRealm.id !== joined.seat.realmId || !assignedGuestRealm.alive) {
      session.disconnectGuest(joined.seat.peerId);
      post({ type: 'session-status', state: 'rejected', reason: 'realm-unavailable' });
      return;
    }
    assignedGuestRealm.isPlayer = true;
    recalcRealms(context);
    post({ type: 'session-frame', peerId: joined.seat.peerId, frame: joined.welcome });
    const snapshot = session.sendInitialState(joined.seat.peerId, world, (frame) => {
      post({ type: 'session-frame', peerId: joined.seat.peerId, frame });
    });
    if (!snapshot.ok) {
      session.disconnectGuest(joined.seat.peerId);
      assignedGuestRealm.isPlayer = false;
      recalcRealms(context);
      post({ type: 'session-status', state: 'rejected', reason: snapshot.reason });
      return;
    }
    post({ type: 'session-status', state: 'snapshot-sent', peerId: joined.seat.peerId });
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
