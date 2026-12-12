# Phase 4.5 — Host authority, moderation surface, player presence and connection quality

**Status (2026-12-12):** design and telemetry primitives landed. The quality sampler, per-seat tracker, staleness handling and pacing policy are implemented and covered by `scripts/sessionQualityProbe.ts` (30 checks). The pacing policy is wired to the host's existing `setSpeed` command. Host-roster latency is rendered as band labels and the host notice is a confirmation in both host panels; moderation controls (chat, mute, removal) remain design work. Nothing in this plan changes the authoritative Worker, the save format, or the WebRTC transport.

## Goal

Give the host a legible role with tools that match it, give players a shared picture of who is connected and how well, and let the match pace itself down when the network cannot keep up — without turning any of those conveniences into a claim of enforcement or of guaranteed smoothness.

## Non-negotiables carried forward from Phases 4–4.4

- The host browser's Worker remains authoritative. Guests never write world state.
- Firebase stays the room, invite, presence and signaling control plane. Gameplay frames, snapshots, deltas, commands and saves stay on the authenticated WebRTC DataChannel.
- The LAN copy/paste offer/answer fallback and the single-player path are unchanged.
- `setSpeed` and `setPaused` remain host-only. `GuestGameplayCommand` still excludes `init`, `load`, `setSpeed`, `setPaused`, `save` and `sandbox`.
- Simulation time stays `world.tick`. `sessionNowMs()`/`Date.now()` remain lifecycle-only and are never used to derive pacing.
- All human-facing text and comments are English; only the `tr` locale and Turkish name tables contain Turkish.

## Part A — What the host owns, and saying so

The host is the match operator, not the game's referee of player intent. Concretely the host owns:

1. **Session lifecycle** — creating the room, admitting guests, starting the match, ending it, and choosing whether to resume a reclaimable seat.
2. **World authority** — the Worker's tick loop, speed, pause, realm assignment, save and snapshot admission.
3. **Conduct tooling** — mute, chat moderation and removal (Part B). These are host decisions; the software records the effect, not the justification.
4. **Quality policy** — whether adaptive pacing is active (Part D).

The host is not responsible for:

- What other players say or do outside the game surface.
- Third-party platform behaviour (browser, network, Firebase availability).
- Policing intent: a mute or a removal is an operational action, not a finding of wrongdoing.

**Notice.** The host UI shows a confirmation notice when the host seat opens — immediately before the invite controls, and again as a one-time line in the remote host panel once the room exists. It is dismissible; acknowledging it does not change any permission, it only records that the host has seen the limits. Draft copy (English source; `tr` translation belongs in `src/shared/i18n/locales/tr.ts`):

> You are the host. Your browser runs the simulation and decides who joins, how fast the match runs, and whether chat is visible. Muting or removing a player affects the live session; it is not a platform-level ban.

The notice must not promise moderation outcomes the transport cannot deliver (see Part B). It should also state the limits plainly: the host cannot see or control traffic outside this session, and guests can always leave the room themselves.

A separate, non-dismissible line belongs next to the leave control: leaving ends your live session; it does not delete the host's save.

## Part B — Mute, chat management and removal

### B.1 Chat is a control-plane feature, not simulation state

Any chat surface is a separate ephemeral channel alongside gameplay frames. It must not enter the authoritative Worker state, the save format, or the deterministic tick loop. Messages carry no ordering or durability guarantee from gameplay; they are best-effort and session-scoped. A chat layer is new work — none exists today.

### B.2 Mute

Two distinct meanings must be kept apart:

- **Local hide (cheap, honest):** the host stops rendering a player's messages. This is cosmetic; copies already delivered remain visible elsewhere.
- **Delivery mute (strong):** messages from that player are filtered before they reach other peers. In a peer-to-peer topology the host cannot unilaterally retract a message another peer already received, and guests talk to each other directly only if a separate peer-to-peer chat channel exists.

Because of this, the first shipped mute should be labelled **hide for me** unless a relay exists. A true delivery mute requires either (a) routing chat through the host (or a server relay), which changes latency and topology, or (b) withholding the message at send time, which only works if the sender's client cooperates — it cannot be enforced against a hostile client. The product wording must not imply a security boundary.

### B.3 Chat management

- **Visibility:** host can turn chat on/off for the session, or restrict it to a subset (e.g. host-only announcements).
- **Deletion:** deleting a message in the host UI removes the host's copy. Retracting copies on other clients requires a delivery-time control; otherwise the label should be "remove from my view".
- **History:** if a chat log is kept at all, it is short-lived, session-scoped and not part of the save. Persisting it creates retention and privacy obligations the current anonymous posture does not carry.

### B.4 Removal

A guest leaving is self-service and already exists. A host-initiated removal is different: it must clean up membership, presence and stale signaling together, or the removed peer can keep retrying against a room that still lists them.

Constraints found during design:

- `database.rules.json` denies the host direct writes to the authoritative `members` record. A host-only callable using the Admin SDK is the likely mechanism; the host client cannot do this with an ordinary RTDB write.
- `HostGameSessionClient.removePeerPort` tears down one peer port and posts `sessionDisconnect`. That is transport cleanup, not membership removal, and it does not touch the room record.
- `closeRoom` ends the room for everyone and is not equivalent to a kick.

Recommended sequence for a removal: admit the decision in the host UI → stop admitting that peer's frames → remove presence → remove membership via the callable → tear down the DataChannel → tell the departing guest only that the session ended (not that progress was deleted). The host's save is unaffected; a guest has no persistent save in a remote session, so "saved progress lost" must never be the message.

Removal is an operational act. The product should not describe it as a punishment or a safety guarantee, and the host notice should say that removal ends the session for that player.

## Part C — Player list and per-player latency

### C.1 What already exists

`SessionLobbyState` already projects one seat per realm with `peerId`, `realmId`, `connected`, `ready`, `reclaimPending` and `aiControlled`. Both LAN and Firebase panels render that roster. The `peerId` is a stable opaque identifier; it is not a display name and must not be presented as one.

### C.2 Measurement (implemented)

Latency is measured with the existing `ping`/`pong` probes rather than a new wire frame:

- `LanDataChannel.sendProbe()` records `performance.now()` in `pendingProbes`, sends a `ping`, and emits `probe-returned { roundTripMs }` when the matching `pong` arrives. The probe timer is cleared on teardown, so a disconnect mid-probe yields no sample rather than an invented one.
- `LanDataChannel.subscribeEvents(listener)` lets additional observers watch those events without replacing the callback the channel was created with. It is a new method on the concrete link; `LanTestLink` declares it optional so test doubles are unaffected.
- `SessionQualitySampler` binds a link to a `peerId`, refuses a new probe while one is outstanding, and converts `probe-returned` into a `SessionQualitySample { peerId, rttMs, band, sampledAtMs }`. The peer binding is the part the link could not provide: a raw RTT number has no seat.
- `SessionQualityTracker` keeps the newest plausible sample per seat and answers `summary()` with `maxRttMs`, `averageRttMs` and `degradedPeerIds`. A peer is degraded when it has no sample, an implausible one, a stale one (default 30 s) or a critical band.
- `HostGameSessionClient` starts a sampler when the guest's `join` frame names its `peerId` — the host cannot know a seat before that point — and stops it, and clears its tracker entry, when the port is removed. Periodic sampling is host-side only; guests never probe back.

Why the host measures: the host is the sender of every delta, so its observed round trip is the path that matters for pacing. A guest-measured number would have to be shipped over the wire and would trust a value the host cannot verify. The cost is that the host's own uplink is not directly measured; the sampled path is guest→host→guest.

### C.3 Display

The host roster now carries a band label per seat (`Excellent link`, `Fair link`, `Poor link`, `Unstable link`; `Latency unknown` is reserved for surfaces that need it). The guest roster deliberately carries none: quality is host-side telemetry, and the guest lobby render path has no seat-quality branch at all, so a guest cannot see another player's latency from this surface. Only the band is shown: a bare millisecond figure invites comparisons the measurement cannot support, because one probe every few seconds on one path says nothing about jitter or loss. The label keys live in `lanGame.quality.*` in `en` and `tr`; `SESSION_QUALITY_LABEL_KEYS` in `sessionControl.ts` is the single mapping from band to key, so a surface cannot invent its own wording.

The chip appears once a sample exists and disappears when the seat is removed; a guest with no sample yet shows no chip rather than `unknown`. The LAN panel receives the per-seat map from `HostGameSessionClient.qualitySnapshot()` through `setLobbyState(state, quality)`.

One product choice remains open:

- **Who sees it.** The host roster shows bands; the guest roster does not. Publishing them to guests requires a new field on the lobby projection, which changes the session protocol version (`GAME_SESSION_PROTOCOL_VERSION` is 3 and `parseGameSessionFrame` rejects other versions). That is a deliberate compatibility decision, not a display tweak.

## Part D — Pacing against connection quality

### D.1 The constraint that shapes the design

`loop()` advances `clamp(Math.round(w.speed), 1, 5)` ticks per iteration while unpaused and not victorious. Tick count is the only simulation clock; `world.tick` is authoritative for deltas, snapshots and command acknowledgements. A speed change therefore changes how often ticks happen, not what a tick computes — determinism is preserved as long as every peer applies the same tick sequence, which it does because deltas are host-projected and ACK-gated.

`setSpeed` is already host-only, so a single global value is consistent by construction. There is no per-guest pacing path: giving one guest a different tick rate would desynchronise the world. Any proposal that adjusts speed per guest is out of bounds.

### D.2 Policy (implemented)

`nextAdaptiveSpeed()` maps quality to a cap and applies hysteresis:

| Worst tier | Cap |
|---|---|
| excellent (≤ 120 ms) | 5 |
| fair (≤ 250 ms) | 4 |
| poor (≤ 500 ms) | 2 |
| critical (> 500 ms) | 1 |

- **Downward is immediate.** Degradation is cheap to react to and expensive to ignore.
- **Upward is slow.** Eight consecutive improving samples plus a 30-second change cooldown, and at most one level per change. This prevents flapping between 1 and 5 on marginal links.
- **A hard cap** forces the lowest speed when any peer exceeds 1000 ms, regardless of average.
- **No peers means no change.** A host alone, or a lobby with no guest samples, keeps whatever speed the host chose.
- **Manual changes still work.** A host hotkey posts `setSpeed` directly; the next decision is recomputed from that new speed, so an explicit change stands until the link degrades further. A manual increase is not treated as a reset of the degradation streak.

`AdaptivePacingController` wraps the policy and is enabled when a host session opens; `Game.applyAdaptivePacing()` evaluates it every two seconds and posts a normal `setSpeed` command. Guests receive it through the Worker exactly as a manual change. The app remembers the last speed it posted (`lastAppliedSpeed`) so a local `cw.speed` that has not yet caught up cannot produce repeated identical commands; a manual hotkey update overwrites it with the chosen speed.

### D.3 What pacing cannot do

- It cannot reduce per-delta size or prevent a slow peer from holding a delta open; `sendGuestDelta` simply skips a peer that already has a pending delta, so one laggy guest does not stall the others, but the laggy guest still sees a slower update rate.
- It cannot fix loss, jitter or a symmetric-NAT path. Those are transport problems; a lower tick rate reduces the symptom, not the cause.
- It cannot promise smoothness. A band is a coarse statement about one round trip at one moment; it is not a frame-time or drop-rate guarantee.
- It must not run on the wall clock. `sessionNowMs()`/`Date.now()` exist for reconnect grace and presence; pacing decisions are applied through the tick loop, and the sampler's `sampledAtMs` is used only for staleness.

### D.3 Behavioural detail

- **Manual speed is not a ceiling.** A host hotkey still posts `setSpeed` immediately; the controller keeps running afterwards and may lower the speed again if the link degrades. Setting 5× does not opt out of pacing, it only sets the starting point.
- **One global value.** Pacing never adjusts per guest: speed is a single host-only command and every peer must apply the same tick sequence.
- **Host's own uplink is not sampled.** The measured path is guest→host→guest; the host's outbound capacity is not directly observable from inside the host browser.

### D.4 Product decision still open

Adaptive pacing changes difficulty as well as responsiveness. It is currently enabled by default for host sessions because the user asked for speed to follow connection quality; a host-facing toggle (and a way to see why speed dropped) is the safer long-term shape. That toggle belongs with the other host controls in Part A, not inside the simulation.

## Integrity versus conduct

The design keeps two ledgers apart:

- **Game-session integrity** — authentication, sequence numbers, snapshot checksums, ACK-gated deltas, realm admission, disconnect grace. These are technical invariants enforced by the protocol; a violation is a protocol error, not a moderation matter.
- **Player conduct** — chat content, mutes, removals. These are host decisions recorded as session events; they do not change world state and they do not retroactively alter ticks already simulated.

Nothing in Part B should be described as protecting the simulation's integrity, and nothing in Part C/D should be described as protecting players from each other. A host removal ends a live session; it is not a rollback.

## Privacy and scope

The current posture — invited, closed, anonymous rooms with no chat and no persistent public identity — keeps moderation and privacy obligations modest. Adding chat, display names, voice, random pairing or ranking would each materially increase those obligations (retention, abuse handling, identity persistence). This plan deliberately keeps chat optional and ephemeral and does not introduce public profiles. Latency samples are per-session telemetry; they are not written to saves and should not become a persistent reputation signal.

## Verification

- `scripts/sessionQualityProbe.ts` (30 checks) covers band thresholds, staleness, aggregation, degraded-set membership, seat removal, immediate step-down, gradual recovery, pause/resume of the controller, probe refusal while disconnected, single-outstanding-probe behaviour, host-client binding of a sampler to a `join` frame, the band-to-label mapping, and the no-peers case where pacing must leave the host's speed alone.
- `scripts/lanGameQualityUiProbe.ts` (14 checks) mounts the real LAN session panel in jsdom and asserts the host confirmation appears on host open, that a measured seat renders its band label (and not a millisecond figure), that a better sample replaces the label, that removing the seat removes the chip, that acknowledging the confirmation dismisses it without disturbing the roster, and that a guest panel renders no host notice, no band label and no raw figure even when a quality map is supplied.
- `scripts/multiplayerprobe.ts` continues to cover frame bounds and LAN signalling; the quality path adds no new frame type, so `MAX_LAN_FRAME_CHARS` and the parser are unchanged.
- `scripts/architecture-check.sh` passes; the new modules sit in `src/app/multiplayer` and `src/shared/types`, with no Worker or save-format imports.
- A production build succeeds (`vite build` with the single-file plugin: `dist/index.html`, 3,633.42 kB / 1,200.04 kB gzip), and `npm run verify -- --fast` passes all 21 stages, including the DOM boot matrix and the real-DOM probes.
- Not covered by unit tests: real RTT behaviour across NATs, the effect of pacing on perceived responsiveness, and whether guests accept an automatically lowered speed. Those need physical separate-network sessions, which this environment cannot provide.

## Explicitly not claimed

- That a muted player cannot communicate outside the muted surface.
- That a removed player's already-delivered messages can be retracted.
- That the host's moderation actions are audited or appealable; no such system exists.
- That adaptive pacing keeps the simulation "in sync" in a network sense. Synchronisation is guaranteed by tick sequencing and ACK gating; pacing only changes how fast ticks are produced.
- That any of this has been validated on mobile data networks. The remote handshake investigation is still open, and current deployments are STUN-only.
