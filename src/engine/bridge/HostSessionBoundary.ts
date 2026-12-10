/** Host-side seat, snapshot and ACK-gated delta boundary for up to five LAN guest sessions. */
import type { DeltaPacket } from '../../shared/types/protocol';
import { DEFAULT_MULTIPLAYER_VICTORY } from '../../shared/types/config';
import type { WorldState } from '../sim/WorldState';
import type { MultiplayerCampaignState, SessionLobbyState } from '../../shared/types/worldState';
import { projectWorldForGuest } from './GuestStateProjection';
import { DeltaBuilder } from './delta';
import {
  GAME_SESSION_PROTOCOL_VERSION,
  GUEST_RECONNECT_GRACE_MS,
  encodeGameSessionFrame,
  encodeGuestDeltaUpdate,
  encodeGuestInitialState,
  parseGameSessionFrame,
} from '../../shared/types/session';
import type { GameSessionFrame, GameSessionParseError, GuestCommandRejectReason, GuestGameplayCommand, GuestSaveRequestRejectReason } from '../../shared/types/session';

const SESSION_ID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MAX_REMOTE_GUESTS = 5;

export interface HostGuestSeat {
  readonly peerId: string;
  readonly role: 'guest';
  readonly realmId: number;
}

export type GuestJoinResult =
  | { ok: true; seat: HostGuestSeat; welcome: string; resumed: boolean; reclaimPending: boolean }
  | { ok: false; reason: 'invalid-handshake' | 'wrong-session' | 'guest-slot-full' | 'duplicate-peer' | 'realm-unavailable' | 'roster-locked' | 'authentication-failed' };

export type InitialStateSendResult =
  | { ok: true; frameCount: number; snapshotId: string; checksum: string }
  | { ok: false; reason: 'unknown-peer' | 'invalid-snapshot' | 'transport-error'; detail?: GameSessionParseError };

export type GuestDeltaSendResult =
  | { ok: true; frameCount: number; sequence: number; tick: number }
  | { ok: false; reason: 'invalid-delta' | 'delta-too-large' | 'transport-error'; detail?: GameSessionParseError };

export type GuestCommandAdmission =
  | { ok: true; peerId: string; sequence: number; command: GuestGameplayCommand }
  | { ok: false; reason: GuestCommandRejectReason };

export type GuestSaveRequestAdmission =
  | { ok: true; peerId: string; requestId: number }
  | { ok: false; reason: GuestSaveRequestRejectReason };

interface HostPeerState {
  seat: HostGuestSeat;
  /** Each peer advances its own delta cursor so one client's delivery cannot consume another's changes. */
  deltas: DeltaBuilder;
  /** Deltas stay blocked until the guest acknowledges a verified full snapshot. */
  needsFullResync: boolean;
  pendingSnapshot: { snapshotId: string; tick: number; checksum: string } | null;
  activeSnapshotId: string | null;
  lastDeltaSequence: number;
  lastCommandSequence: number;
  lastSaveRequestId: number;
  pendingSaveRequestId: number | null;
  pendingDelta: { snapshotId: string; sequence: number; tick: number; checksum: string } | null;
}

/**
 * Session boundary for one host and up to five guests. The caller owns WebRTC; this class owns seat
 * assignment, guest-scoped views and game-protocol handshakes. Only projected packets are serialized,
 * so raw authoritative Worker state cannot cross the transport boundary.
 */
export class HostSessionBoundary {
  private readonly peers = new Map<string, HostPeerState>();
  private readonly claimedRealms: Set<number>;
  private readonly availableRealms: Set<number>;
  readonly campaign: MultiplayerCampaignState;

  constructor(
    readonly sessionId: string,
    readonly hostRealm: number,
    availableRealmIds: readonly number[],
    campaign?: MultiplayerCampaignState,
  ) {
    if (!SESSION_ID_PATTERN.test(sessionId)) throw new Error('invalid-session-id');
    if (!Number.isInteger(hostRealm) || hostRealm < 0 || hostRealm > 7) throw new Error('invalid-host-realm');
    if (!availableRealmIds.includes(hostRealm)) throw new Error('host-realm-not-available');
    this.availableRealms = new Set(availableRealmIds.filter((id) => Number.isInteger(id) && id >= 0 && id <= 7));
    this.campaign = campaign ?? {
      sessionId, roster: [], rosterLocked: false, matchStarted: false, startedTick: -1,
      preparationYears: DEFAULT_MULTIPLAYER_VICTORY.preparationYears,
      targetScore: DEFAULT_MULTIPLAYER_VICTORY.targetScore,
      allianceCooldownYears: DEFAULT_MULTIPLAYER_VICTORY.allianceCooldownYears,
      objectiveProvinces: [],
      scoredThroughTick: -1, scores: new Array<number>(8).fill(0), battleScores: new Array<number>(8).fill(0),
      allianceCooldownUntil: new Array<number>(8).fill(0),
    };
    if (this.campaign.sessionId !== sessionId) throw new Error('session-campaign-mismatch');
    this.claimedRealms = new Set([hostRealm, ...this.campaign.roster.map((seat) => seat.realmId)]);
  }

  /** Authenticate a returning seat with its guest-held credential or admit a new guest before roster lock. */
  acceptGuestJoin(message: unknown, assignedRealm: number): GuestJoinResult {
    const parsed = parseGameSessionFrame(message);
    if (!parsed.ok || parsed.value.type !== 'join') return { ok: false, reason: 'invalid-handshake' };
    const frame = parsed.value;
    if (frame.sessionId !== this.sessionId) return { ok: false, reason: 'wrong-session' };
    if (frame.peerId === 'host') return { ok: false, reason: 'duplicate-peer' };

    let rosterSeat = this.campaign.roster.find((entry) => entry.peerId === frame.peerId);
    const resumed = !!rosterSeat;
    if (rosterSeat) {
      if (rosterSeat.resumeToken !== frame.resumeToken) return { ok: false, reason: 'authentication-failed' };
      if (this.peers.has(frame.peerId)) return { ok: false, reason: 'duplicate-peer' };
      if (!this.availableRealms.has(rosterSeat.realmId) || rosterSeat.realmId === this.hostRealm) return { ok: false, reason: 'realm-unavailable' };
      if (rosterSeat.connected) return { ok: false, reason: 'duplicate-peer' };
      rosterSeat.connected = true;
      rosterSeat.disconnectedAtMs = null;
      rosterSeat.ready = false;
      if (rosterSeat.aiControlled) rosterSeat.reclaimPending = true;
      else rosterSeat.reclaimPending = false;
    } else {
      if (this.campaign.rosterLocked || this.campaign.matchStarted) return { ok: false, reason: 'roster-locked' };
      if (this.campaign.roster.length >= Math.min(MAX_REMOTE_GUESTS, this.availableRealms.size - 1)) return { ok: false, reason: 'guest-slot-full' };
      if (!this.availableRealms.has(assignedRealm) || this.claimedRealms.has(assignedRealm)) return { ok: false, reason: 'realm-unavailable' };
      rosterSeat = {
        peerId: frame.peerId,
        realmId: assignedRealm,
        resumeToken: frame.resumeToken,
        connected: true,
        ready: false,
        aiControlled: false,
        reclaimPending: false,
        disconnectedAtMs: null,
      };
      this.campaign.roster.push(rosterSeat);
      this.claimedRealms.add(assignedRealm);
    }

    const seat: HostGuestSeat = Object.freeze({ peerId: rosterSeat.peerId, role: 'guest', realmId: rosterSeat.realmId });
    this.peers.set(seat.peerId, {
      seat,
      deltas: new DeltaBuilder(),
      needsFullResync: true,
      pendingSnapshot: null,
      activeSnapshotId: null,
      lastDeltaSequence: 0,
      lastCommandSequence: 0,
      lastSaveRequestId: 0,
      pendingSaveRequestId: null,
      pendingDelta: null,
    });
    const welcome: GameSessionFrame = {
      version: GAME_SESSION_PROTOCOL_VERSION,
      type: 'welcome',
      sessionId: this.sessionId,
      peerId: seat.peerId,
      role: 'host',
      hostRealm: this.hostRealm,
      assignedRealm: seat.realmId,
      resumeToken: rosterSeat.resumeToken,
    };
    return { ok: true, seat, welcome: encodeGameSessionFrame(welcome), resumed, reclaimPending: rosterSeat.reclaimPending };
  }

  /** Lobby information is deliberately rebuilt from public realm labels and excludes resume credentials. */
  lobbyState(world: WorldState): SessionLobbyState {
    return {
      hostRealm: this.hostRealm,
      rosterLocked: this.campaign.rosterLocked,
      matchStarted: this.campaign.matchStarted,
      realms: world.realms.map((realm) => ({ id: realm.id, name: realm.name, color: realm.color, alive: realm.alive })),
      seats: this.campaign.roster.map(({ peerId, realmId, connected, ready, reclaimPending, aiControlled }) =>
        ({ peerId, realmId, connected, ready, reclaimPending, aiControlled })),
    };
  }

  selectGuestRealm(peerId: string, realmId: number, aliveRealmIds: readonly number[]): boolean {
    if (this.campaign.rosterLocked || this.campaign.matchStarted || !aliveRealmIds.includes(realmId) ||
        !this.availableRealms.has(realmId) || realmId === this.hostRealm) return false;
    const seat = this.campaign.roster.find((entry) => entry.peerId === peerId);
    if (!seat?.connected || seat.reclaimPending || this.campaign.roster.some((entry) => entry !== seat && entry.realmId === realmId)) return false;
    this.claimedRealms.delete(seat.realmId);
    this.claimedRealms.add(realmId);
    seat.realmId = realmId;
    seat.ready = false;
    const peer = this.peers.get(peerId);
    if (peer) peer.seat = Object.freeze({ ...peer.seat, realmId });
    return true;
  }

  setGuestReady(peerId: string, ready: boolean): boolean {
    if (this.campaign.rosterLocked || this.campaign.matchStarted) return false;
    const seat = this.campaign.roster.find((entry) => entry.peerId === peerId);
    if (!seat?.connected || seat.reclaimPending || seat.aiControlled) return false;
    seat.ready = ready;
    return true;
  }

  assignGuestRealm(peerId: string, realmId: number, aliveRealmIds: readonly number[]): boolean {
    if (this.campaign.rosterLocked || this.campaign.matchStarted || !aliveRealmIds.includes(realmId) ||
        !this.availableRealms.has(realmId) || realmId === this.hostRealm) return false;
    const seat = this.campaign.roster.find((entry) => entry.peerId === peerId);
    if (!seat || seat.reclaimPending || this.campaign.roster.some((entry) => entry !== seat && entry.realmId === realmId)) return false;
    this.claimedRealms.delete(seat.realmId);
    this.claimedRealms.add(realmId);
    seat.realmId = realmId;
    seat.ready = false;
    const peer = this.peers.get(peerId);
    if (peer) peer.seat = Object.freeze({ ...peer.seat, realmId });
    return true;
  }

  approveReclaim(peerId: string, approve: boolean): boolean {
    const seat = this.campaign.roster.find((entry) => entry.peerId === peerId);
    if (!seat) return false;
    if (!seat.connected && !this.campaign.rosterLocked && !this.campaign.matchStarted) {
      this.campaign.roster.splice(this.campaign.roster.indexOf(seat), 1);
      this.claimedRealms.delete(seat.realmId);
      return true;
    }
    if (!seat.connected || !seat.reclaimPending) return false;
    seat.reclaimPending = false;
    if (approve) {
      seat.aiControlled = false;
      seat.ready = true;
    } else {
      seat.aiControlled = true;
      seat.ready = false;
    }
    return true;
  }

  startMatch(world: WorldState): boolean {
    if (this.campaign.rosterLocked || this.campaign.matchStarted || this.campaign.roster.length < 1) return false;
    if (!this.campaign.roster.every((seat) => !seat.reclaimPending && (seat.aiControlled || (seat.connected && seat.ready)))) return false;
    if (this.campaign.roster.some((seat) => !world.realms[seat.realmId]?.alive || seat.realmId === this.hostRealm)) return false;
    this.campaign.rosterLocked = true;
    this.campaign.matchStarted = true;
    this.campaign.startedTick = world.tick;
    this.campaign.scoredThroughTick = world.tick;
    return true;
  }

  /** Mark expired reservations as AI-controlled; caller applies the isPlayer/economy changes. */
  expireDisconnectedSeats(nowMs: number, graceMs = GUEST_RECONNECT_GRACE_MS): number[] {
    const expired: number[] = [];
    for (const seat of this.campaign.roster) {
      if (seat.connected || seat.aiControlled || seat.disconnectedAtMs === null || nowMs - seat.disconnectedAtMs < graceMs) continue;
      seat.aiControlled = true;
      seat.ready = false;
      seat.reclaimPending = false;
      expired.push(seat.realmId);
    }
    return expired;
  }

  welcomeForPeer(peerId: string): string | null {
    const peer = this.peers.get(peerId);
    const rosterSeat = this.campaign.roster.find((entry) => entry.peerId === peerId);
    if (!peer || !rosterSeat) return null;
    return encodeGameSessionFrame({
      version: GAME_SESSION_PROTOCOL_VERSION,
      type: 'welcome',
      sessionId: this.sessionId,
      peerId,
      role: 'host',
      hostRealm: this.hostRealm,
      assignedRealm: rosterSeat.realmId,
      resumeToken: rosterSeat.resumeToken,
    });
  }

  /**
   * Project, encode, chunk and send a guest's initial full snapshot. The callback should be the
   * peer's reliable, ordered DataChannel `send`; completion here is not an application-level ACK.
   */
  sendInitialState(peerId: string, world: WorldState, send: (frame: string) => void): InitialStateSendResult {
    const peer = this.peers.get(peerId);
    if (!peer) return { ok: false, reason: 'unknown-peer' };
    peer.needsFullResync = true;
    peer.pendingSnapshot = null;
    peer.pendingDelta = null;

    let projected: DeltaPacket | null;
    try {
      if (world.playerRealm !== this.hostRealm || world.realms[this.hostRealm]?.id !== this.hostRealm) return { ok: false, reason: 'invalid-snapshot' };
      const guestView = projectWorldForGuest(world, peer.seat.realmId);
      projected = peer.deltas.build(guestView, true, true);
    } catch {
      return { ok: false, reason: 'invalid-snapshot' };
    }
    if (!projected) return { ok: false, reason: 'invalid-snapshot' };
    const encoded = encodeGuestInitialState({ sessionId: this.sessionId, peerId, realmId: peer.seat.realmId }, projected);
    if (!encoded.ok) return { ok: false, reason: 'invalid-snapshot', detail: encoded.error };

    const start = parseGameSessionFrame(encoded.value[0]);
    if (!start.ok || start.value.type !== 'snapshot-start') return { ok: false, reason: 'invalid-snapshot', detail: start.ok ? 'invalid-shape' : start.error };
    peer.pendingSnapshot = { snapshotId: start.value.snapshotId, tick: start.value.tick, checksum: start.value.checksum };
    try {
      encoded.value.forEach(send);
    } catch {
      peer.pendingSnapshot = null;
      return { ok: false, reason: 'transport-error' };
    }
    return { ok: true, frameCount: encoded.value.length, snapshotId: start.value.snapshotId, checksum: start.value.checksum };
  }

  /** Unblock this peer's delta cursor only after its ACK matches the exact state sent. */
  acceptSnapshotAck(message: unknown): boolean {
    const parsed = parseGameSessionFrame(message);
    if (!parsed.ok || parsed.value.type !== 'snapshot-ack') return false;
    const frame = parsed.value;
    if (frame.sessionId !== this.sessionId) return false;
    const peer = this.peers.get(frame.peerId);
    const pending = peer?.pendingSnapshot;
    if (!peer || !pending || frame.snapshotId !== pending.snapshotId || frame.tick !== pending.tick || frame.checksum !== pending.checksum) return false;
    peer.pendingSnapshot = null;
    peer.activeSnapshotId = pending.snapshotId;
    peer.lastDeltaSequence = 0;
    peer.pendingDelta = null;
    peer.needsFullResync = false;
    return true;
  }

  /** Build and send at most one delta at a time; the next cursor advances only on its exact ACK. */
  sendGuestDelta(peerId: string, world: WorldState, send: (frame: string) => void): GuestDeltaSendResult | null {
    const peer = this.peers.get(peerId);
    if (!peer || peer.needsFullResync || peer.pendingSnapshot || peer.pendingDelta || !peer.activeSnapshotId) return null;

    let packet: DeltaPacket | null;
    try {
      const guestView = projectWorldForGuest(world, peer.seat.realmId);
      packet = peer.deltas.build(guestView, false, true);
    } catch {
      peer.deltas.reset();
      peer.needsFullResync = true;
      return { ok: false, reason: 'invalid-delta' };
    }
    if (!packet) return null;

    const sequence = peer.lastDeltaSequence + 1;
    const encoded = encodeGuestDeltaUpdate({
      sessionId: this.sessionId,
      peerId,
      realmId: peer.seat.realmId,
      snapshotId: peer.activeSnapshotId,
      baseSequence: peer.lastDeltaSequence,
      sequence,
    }, packet);
    if (!encoded.ok) {
      peer.deltas.reset();
      peer.needsFullResync = true;
      return { ok: false, reason: encoded.error === 'delta-too-large' ? 'delta-too-large' : 'invalid-delta', detail: encoded.error };
    }

    const start = parseGameSessionFrame(encoded.value[0]);
    if (!start.ok || start.value.type !== 'delta-start') {
      peer.deltas.reset();
      peer.needsFullResync = true;
      return { ok: false, reason: 'invalid-delta', detail: start.ok ? 'invalid-shape' : start.error };
    }
    peer.pendingDelta = { snapshotId: start.value.snapshotId, sequence: start.value.sequence, tick: start.value.tick, checksum: start.value.checksum };
    try {
      encoded.value.forEach(send);
    } catch {
      peer.pendingDelta = null;
      peer.deltas.reset();
      peer.needsFullResync = true;
      return { ok: false, reason: 'transport-error' };
    }
    return { ok: true, frameCount: encoded.value.length, sequence, tick: packet.tick };
  }

  /** A delta cursor advances only after the peer confirms the exact sequence and payload. */
  acceptGuestDeltaAck(message: unknown): boolean {
    const parsed = parseGameSessionFrame(message);
    if (!parsed.ok || parsed.value.type !== 'delta-ack') return false;
    const frame = parsed.value;
    if (frame.sessionId !== this.sessionId) return false;
    const peer = this.peers.get(frame.peerId);
    const pending = peer?.pendingDelta;
    if (!peer || !pending || frame.snapshotId !== pending.snapshotId || frame.sequence !== pending.sequence ||
        frame.tick !== pending.tick || frame.checksum !== pending.checksum) return false;
    peer.pendingDelta = null;
    peer.lastDeltaSequence = pending.sequence;
    return true;
  }

  /** Accept only the next command sequence for an acknowledged guest seat. Application authorization remains in the Worker. */
  acceptGuestCommand(message: unknown): GuestCommandAdmission {
    const parsed = parseGameSessionFrame(message);
    if (!parsed.ok || parsed.value.type !== 'guest-command') return { ok: false, reason: 'not-authorized' };
    const frame = parsed.value;
    if (frame.sessionId !== this.sessionId) return { ok: false, reason: 'not-authorized' };
    const peer = this.peers.get(frame.peerId);
    if (!peer) return { ok: false, reason: 'not-authorized' };
    if (frame.sequence !== peer.lastCommandSequence + 1) return { ok: false, reason: 'sequence-mismatch' };
    peer.lastCommandSequence = frame.sequence;
    const rosterSeat = this.campaign.roster.find((entry) => entry.peerId === frame.peerId);
    if (!this.campaign.matchStarted || peer.needsFullResync || peer.pendingSnapshot || !peer.activeSnapshotId) return { ok: false, reason: 'not-ready' };
    if (!rosterSeat?.connected || rosterSeat.aiControlled || rosterSeat.reclaimPending) return { ok: false, reason: 'not-authorized' };
    return { ok: true, peerId: frame.peerId, sequence: frame.sequence, command: frame.command };
  }

  /** Admit one host-owned save request per peer at a time; request IDs cannot be replayed. */
  acceptGuestSaveRequest(message: unknown): GuestSaveRequestAdmission {
    const parsed = parseGameSessionFrame(message);
    if (!parsed.ok || parsed.value.type !== 'guest-save-request' || parsed.value.sessionId !== this.sessionId) {
      return { ok: false, reason: 'not-authorized' };
    }
    const frame = parsed.value;
    const peer = this.peers.get(frame.peerId);
    if (!peer) return { ok: false, reason: 'not-authorized' };
    const rosterSeat = this.campaign.roster.find((entry) => entry.peerId === frame.peerId);
    if (!this.campaign.matchStarted || !rosterSeat?.connected || rosterSeat.aiControlled || rosterSeat.reclaimPending) return { ok: false, reason: 'not-authorized' };
    if (frame.requestId !== peer.lastSaveRequestId + 1) return { ok: false, reason: 'sequence-mismatch' };
    peer.lastSaveRequestId = frame.requestId;
    if (peer.needsFullResync || peer.pendingSnapshot || !peer.activeSnapshotId) return { ok: false, reason: 'not-ready' };
    if (peer.pendingSaveRequestId !== null) return { ok: false, reason: 'busy' };
    peer.pendingSaveRequestId = frame.requestId;
    return { ok: true, peerId: frame.peerId, requestId: frame.requestId };
  }

  /** Complete only the pending request that was admitted for this peer. */
  completeGuestSaveRequest(peerId: string, requestId: number, saved: boolean): string | null {
    const peer = this.peers.get(peerId);
    if (!peer || peer.pendingSaveRequestId !== requestId) return null;
    peer.pendingSaveRequestId = null;
    const result: GameSessionFrame = {
      version: GAME_SESSION_PROTOCOL_VERSION,
      type: 'guest-save-result',
      sessionId: this.sessionId,
      peerId,
      requestId,
      outcome: saved ? 'saved' : 'rejected',
      reason: saved ? null : 'save-failed',
    };
    return encodeGameSessionFrame(result);
  }

  guestPeerIds(): string[] {
    return [...this.peers.keys()];
  }

  guestSeat(peerId: string): HostGuestSeat | null {
    const seat = this.peers.get(peerId)?.seat;
    return seat ? Object.freeze({ ...seat }) : null;
  }

  disconnectGuest(peerId: string, nowMs: number): boolean {
    const peer = this.peers.get(peerId);
    if (!peer) return false;
    this.peers.delete(peerId);
    const rosterSeat = this.campaign.roster.find((entry) => entry.peerId === peerId);
    if (rosterSeat) {
      rosterSeat.connected = false;
      rosterSeat.ready = false;
      rosterSeat.disconnectedAtMs = nowMs;
      rosterSeat.reclaimPending = false;
    }
    // Keep the realm claimed during its grace period and after AI takeover. The same credential can
    // reclaim it; a different guest cannot inherit a disconnected player's identity.
    return true;
  }

  canGuestControl(peerId: string): boolean {
    const seat = this.campaign.roster.find((entry) => entry.peerId === peerId);
    return !!seat?.connected && !seat.aiControlled && !seat.reclaimPending;
  }

  get guestCount(): number {
    return this.peers.size;
  }
}
