# Phase 4 proposal — LAN-first WebRTC multiplayer

**Status (2026-12-09):** The requested LAN campaign feature set is implemented: a persisted campaign roster/session ID, up to five guests, live realm selection and host reassignment, ready/lock/start, 60-second reconnect grace, AI takeover and host-approved reclaim, host-owned saves/autosave and campaign resume, multiplayer scoring and alliance cooldowns. Save format is v12; session protocol is v3. Resume credentials stay host-side in the campaign save and guest-side in local storage, appear only in the matching join/welcome control frames, and are omitted from lobby/world projections and guest UI identity events. `npm run multiplayerprobe` passes 125 checks; migration, i18n and architecture probes pass; `npm run verify` passes all 25 steps (build 3,168.08 kB / 1,035.70 kB gzip; same-seed hash 810abe65f36ea6d7, alternate-seed hash c8108dc1c1b89b81). The latest three-process headless Chromium smoke passes localhost WebRTC with two distinct guest seats, readiness, host start, map delivery and one accepted move from each guest. The Phase 4.0 supported-browser/physical-LAN/QR and Worker-lifecycle matrix, full campaign-length 2–6 client save/reconnect/victory test, and broader end-to-end coverage of every permitted gameplay operation remain open; do not mark the complete Phase 4 release gate green.

## Goal

Allow several people to play one campaign from separate browsers. The first playable milestone should
work over a LAN; online play can follow on the same browser-to-browser networking model. The plan does
not include a dedicated Node simulation server. One player's browser hosts the match and remains authoritative.

## Confirmed product scope — 2026-12-09

- **Launch order:** LAN first; online play follows on the same architecture.
- **Game pace:** real-time simulation with a shared clock; the host controls global speed and pause.
- **Players:** 2–6 players total, each controlling a separate realm; players choose unclaimed realms and
  the host may reassign seats. AI fills unclaimed realms. Same-realm co-op is outside the first MVP.
- **Match format:** a preparation phase defaults to 10 in-game years and is host-configurable. Points
  accumulate during preparation, but victory checks begin only after it ends. Realm capitals and
  map-defined strategic objectives generate equal control-time points per in-game year. Battle points
  come only from enemy forces permanently killed/captured, not merely routed; there is no separate battle
  victory bonus. Permanent losses against any non-allied hostile realm (AI or human) score equally;
  allied losses do not. The first eligible realm or alliance/coalition to its target wins, with no hard end
  date if nobody reaches it.
- **Victory targets:** the host chooses a short/standard/long preset at match creation. Current suggested
  values are 50/80/120 points (standard is the default); the host can adjust preparation length and score
  target separately. The preset and permanent-loss weights remain provisional until campaign playtests.
- **Simultaneous victory:** if multiple candidates cross their target on the same tick, the one with the
  greatest score above its applicable target wins. If tied, compare strategic objectives controlled, then
  battle score; if still tied, declare a draw.
- **Alliance scoring:** at each victory check, active allies' full current scores are combined, including
  points earned before the alliance formed. The coalition target scales linearly with its active,
  non-eliminated human members (base target multiplied by member count); AI realms may be diplomatic
  allies but do not join victory-score pools. Alliances may form at any time. Any exit from an alliance
  (voluntary departure, expulsion or dissolution) starts a host-configurable cooldown measured in game
  years (default: one game year); during it, the player cannot form or join any alliance. If an alliance
  dissolves, members continue individually with their full scores.
- **Visibility:** the authoritative host filters state per realm before sending it. Clients must not
  receive hidden enemy state and rely only on renderer-side hiding.
- **Network topology:** browser-to-browser WebRTC DataChannels, with the host browser authoritative.
  Guest peers connect to the host in a star topology; they do not exchange authoritative game state
  directly with one another. No separate Node game/simulation host is planned.
- **LAN signaling:** use an out-of-band QR exchange for offer/answer setup, with copy/paste as a fallback
  if the payload is too large or scanning is unavailable. The LAN session does not depend on an external
  signaling service. Online sessions add a signaling relay for connection setup only; it does not own or
  process the game.
- **Guest disconnect:** keep the shared clock running; reserve the realm for 60 seconds, then let AI take
  over. A returning guest receives a fresh snapshot; after AI takeover, the host may approve the guest
  reclaiming the same non-eliminated realm.
- **Host loss:** end the session; do not migrate authority. The host can resume from its last local save
  if that host device/session is available.
- **Shared saves:** the host controls saving/loading; guests may request a save. The host autosaves every
  five real-time minutes.
- **Fog detail:** enemy armies are visible only while currently in a realm's vision; explored provinces
  retain last-known ownership. Enemy armies, garrisons, buildings, resources and event details are hidden
  outside current vision; live hidden values must never be sent to a guest.
- **Post-timeout return:** after AI takes over at 60 seconds, the host may approve a returning player to
  reclaim the same non-eliminated realm from its current state; AI actions are not rolled back.
- **Browser support:** target current desktop Chrome and Edge first; other desktop browsers and mobile are
  later compatibility work, not LAN MVP gates.
- **Roster:** lock the player roster when the host starts the match. Existing players may reconnect; new
  players cannot join an in-progress match in the MVP.
- **Single-player:** preserve the existing in-browser Worker path.

WebRTC is the transport choice, not a decision to use equal-authority simulation or deterministic
lockstep. The host browser remains the one source of truth so the existing deterministic simulation is
not independently advanced by every client.

## Proposed architecture

### Browser-hosted authority

- The host browser owns the authoritative `SimContext`, RNG, AI and global clock, preferably inside its
  existing simulation Worker. The host's local UI is one player/client; guests connect directly to the
  host browser.
- Each guest has a WebRTC `RTCDataChannel` to the host. Use a star rather than a full mesh: guests send
  commands to the host and receive only their authorized, visibility-filtered state from it.
- Validate every command on the host against the authenticated peer's assigned realm and permissions.
  The host assigns command ordering/ticks, applies commands at tick boundaries, and acknowledges or
  rejects them. Client-supplied ticks and realm IDs are never authoritative.
- Keep the canonical `advanceTick()` scheduler and system order. Do not duplicate or alter simulation
  rules for the network transport.
- A transport interface in `Game` keeps the Worker path for single-player and adds a host-local adapter
  plus a WebRTC guest adapter for multiplayer. The UI continues to consume `ClientWorld` and typed
  messages.
- Reuse `DeltaPacket` as a starting replication format: full snapshot on join/reconnect, then deltas.
  Each peer needs its own `DeltaBuilder`; one shared tracker would let the first peer consume changes
  before other peers receive them. Version the session protocol separately from the save format and
  include session identity, peer/realm assignment, command sequencing and a full-resync path.

### Signaling and connectivity

WebRTC does not discover peers or exchange connection setup data by itself. Peers must exchange SDP
offers/answers and ICE candidates through a signaling path. This control plane does not own or simulate
the match.

- For the LAN MVP, exchange SDP offer/answer and ICE details out of band, preferring QR and falling back
  to copy/paste. This avoids requiring internet access or a signaling service just to start a local match;
  Phase 4.0 must verify payload size and QR viability.
- For online play, add a lightweight signaling relay to exchange connection setup data. It is not an
  authoritative game server and does not process game commands or world state.
- Internet connectivity may need STUN; restrictive NATs may require TURN. TURN relays encrypted peer
  traffic but does not become the simulation authority. Deployment and operating cost remain to be
  decided.
- Phase 4.0 must verify the supported browsers, secure-origin requirements and LAN host-app delivery
  path. Do not assume that serving the client from an arbitrary HTTP LAN address is sufficient.

### Players, realms and authorization

The current `WorldState.playerRealm` is a single-player assumption: command handlers, AI, diplomacy,
victory and event severity consult it. Multiplayer must replace that global authority with a host-owned
peer/realm registry and per-peer command and view context.

- Assign each connected peer one realm; authorize commands using the host's peer-to-realm assignment.
- Refactor command dispatch so handlers receive the authenticated actor realm instead of relying on
  `ctx.world.playerRealm`. Check ownership and eligibility on the host for every command.
- Treat all human-controlled realms as player-controlled for AI decisions. Audit every `playerRealm` use
  across commands, AI, diplomacy, victory and event generation before enabling multiple humans.
- Only the host peer can change global pause/speed. Disable sandbox commands in ordinary multiplayer or
  restrict them to an explicit host role.
- Make event presentation viewer-specific. The current event severity and `DeltaPacket.playerRealm` are
  calculated for one player; they cannot be shared unchanged among peers.
- Multiplayer victory checks begin after the host-configurable preparation phase (default 10 in-game
  years); scoring accumulates during preparation. The first realm or active coalition to its target wins,
  with no hard timeout if no one has reached the target.
- Only realm capitals and map-defined strategic objectives generate equal control-time points per
  in-game year. Battle points come only from permanently killed/captured units of a non-allied hostile
  realm, whether AI or human; routed units and a separate battle-win bonus do not score. The host chooses
  a short/standard/long target preset, then may adjust preparation length and target separately.
- At a victory check, active non-eliminated human alliance members pool all current points, including
  pre-alliance points; the coalition target is `base target × active human member count`. AI may be a
  normal diplomatic ally, but is not part of the victory-score pool. After an alliance dissolves, members
  continue individually with their full scores.
- Alliances may form at any time. Any exit (voluntary departure, expulsion or dissolution) starts a
  host-configurable cooldown measured in game years (default: one game year); during it, the player may
  neither form nor join another alliance.
- If multiple candidates cross their targets in the same tick, greatest score above target wins; if
  tied, compare strategic objectives controlled, then battle score; if still tied, declare a draw.
- Preserve the existing single-player victory and loss behavior unchanged.

### Visibility, saves and reconnects

- Host-side fog filtering is required. Today `FogGrid` and explored state are client-side, while full
  `DeltaPacket`s expose every province and army. Add an authoritative per-realm visibility model; filter
  both full snapshots and deltas before transmission. Hidden entities must not reach a guest client.
- Enemy armies are included only while currently visible to that realm; remove them from its view when
  they leave vision. Explored provinces retain last-known ownership, not current unseen ownership. Hide
  enemy garrisons, buildings, resources and event details outside current vision. Preserve each realm's
  explored/last-known state in the host's authoritative save.
- The host browser owns the authoritative multiplayer save and peer/realm assignments. The host controls
  save/load, guests may request a save, and the host autosaves every five real-time minutes. Keep camera
  and other personal UI preferences client-local; do not let one client's `SaveGame.client` extras
  overwrite another's.
- On guest disconnect, keep the shared clock running and reserve the realm for 60 seconds, then hand it
  to AI. On reconnect, authenticate the peer and send a fresh full snapshot. After AI takeover, the host
  may approve the guest reclaiming the same non-eliminated realm from its current state; do not roll back
  AI actions.
- If the host browser closes or loses its session, the match ends; host migration is out of scope. Resume
  is possible from the last local host save if the host device/session is available.

## Why not equal-peer lockstep

The existing game has a canonical `advanceTick()` scheduler, deterministic RNG, typed commands and a
`ClientWorld` mirror. A host-authoritative browser can run the simulation once and distribute validated,
filtered results over peer connections. Equal-peer lockstep would require every browser to remain
bit-for-bit synchronized across runtime differences and would need consensus, desync detection and
recovery. It is not needed for LAN play and would put more pressure on the determinism contract.

## Delivery plan and gates

### 4.0 — Browser and WebRTC feasibility

- Verify WebRTC DataChannels in supported browsers and the secure-origin/access path for a host on a LAN.
- Prove two browsers can exchange a test message over a direct LAN WebRTC connection; identify the
  required SDP/ICE exchange flow and any browser/network blockers. This is a spike, not the final lobby.
- Verify the existing simulation Worker can remain the host authority without Node runtime changes.
- Keep current same-seed determinism and save/resume probes green; record browser-host timer/lifecycle
  assumptions and how a lost host session affects guests.

**Gate (partially complete):** existing determinism and save/resume checks pass, the browser-hosted
Worker architecture is viable, and the in-app LAN diagnostic creates versioned manual offer/answer
signals and verifies a direct reliable DataChannel with test pings. A separate-process Chromium gameplay
smoke now runs one host and two guest browsers and verifies secure-context WebRTC, separate guest seats,
snapshot/map delivery to both guests and an accepted move from each. The exact supported-browser/device/
network matrix is still missing. Still required: confirm desktop Chrome/Edge behavior without STUN/TURN,
LAN camera/QR behavior, and host Worker lifecycle before closing Phase 4.0. The main-menu diagnostic
remains separate and does not replicate game state or start a match.

#### Feasibility results — 2026-12-09

- The pre-networking `npm run verify` passed all 23 existing steps. At the Phase 4.0 diagnostic
  checkpoint, `npm run verify` passed 24 steps, including 16 signaling/frame and UI-lifecycle checks.
  Determinism produced the same hash twice (`87c865124623331f`) and a different hash for another seed
  (`ce97b61b338b3a0d`); the mid-battle fresh-process resume probe passed. Scene smoke now shuts down
  cleanly without the esbuild deadlock trace previously emitted by its forced process exit.
- The main menu exposes a manual LAN connection diagnostic. It gathers complete offer/answer SDP
  locally with `iceServers: []`, verifies a versioned host/guest DataChannel handshake, and exchanges test
  pings. It is deliberately diagnostic-only: no game state, commands or simulation authority are sent.
  The latest `npm run multiplayerbrowserprobe` passed on localhost with three separate headless Chromium
  processes (one host, two guests): secure context, offer/answer, two guest seats, map transfer to both,
  and one accepted guest move per peer. It is not an installed Chrome/Edge or physical-device matrix, so
  the formal browser and lifecycle gate remains open.
  `npm run multiplayerprobe` covers bounded signaling, game-session frame routing and UI lifecycle.
- `npm run reloadprobe -- --write 2 123456 /tmp/phase4-reload.json`, followed by two fresh-process
  continuations, produced the same continuation hash (`9751094397605ff3`).
- `Game.ts` already starts `workerEntry.ts` as an inline browser Worker. The simulation systems have no
  DOM or Node I/O dependencies; the Worker entry uses browser Worker APIs (`self`, `postMessage`, timer).
  This supports keeping match authority in the host browser's Worker rather than adding a Node game
  server. The Worker still owns one authoritative `SimContext`; the session boundary now maintains a
  guest-projected, ACK-gated `DeltaBuilder` per peer and admits up to five guests when realms are
  available. At that early checkpoint, separate invites, peer routing and disconnect requests were in
  place while lobby/realm selection, roster policy and per-realm fog remained open; the current visibility
  implementation is recorded under Phase 4.2 below.
- Vite's dev server binds `0.0.0.0` and accepts proxy hosts, but is HTTP-only as configured. The secure
  origin path for a LAN-hosted app and camera-based QR scanning remains unverified.
- This sandbox has no installed Chrome/Edge binary. The initial temporary Chromium package launch failed
  because OS libraries were missing; those libraries were provisioned and the optional browser smoke now
  passes against three separate Chromium processes (host plus two guests). The localhost secure-context
  path is verified, but no independent LAN-device/browser matrix, QR/camera result or real-Worker
  lifecycle/disconnect result is available; do not count the full Phase 4.0 browser gate as green.

### 4.1 — Host session runtime and guest bootstrap

- Refactor worker message intake into a host session boundary that supports the local host player and
  multiple authenticated remote peers while preserving the existing single-player Worker behavior.
- Implement a versioned host/guest handshake and the selected signaling/bootstrap method; assign the host
  and each authenticated guest a realm; use reliable ordered DataChannels for game commands and state.
- Send a full initial snapshot, then per-peer deltas. No Node simulation server is added.

**Gate (first replication slice):** a host and guest join through WebRTC, receive the correct snapshot,
and keep the host as sole simulation authority; single-player Worker mode remains green. The current
smoke goes further and exercises two guests, but that does not close the broader Phase 4 or Phase 4.0
Worker lifecycle gates.

#### Session and first replication slice (implemented; campaign/lobby work continued in 4.3)

- `src/shared/types/session.ts` defines versioned game-session frames separately from the LAN diagnostic,
  including bounded snapshot/delta chunks, session/peer/realm checks, payload checksums, a snapshot ACK,
  and sequenced delta ACKs. Every delta names its snapshot baseline, `baseSequence` and next `sequence`.
  `GuestSessionBoundary` validates ordered chunks and complete nested packets before applying either a
  snapshot or the next contiguous delta to `ClientWorld`.
- `HostSessionBoundary` binds up to five guest peers to distinct host-approved realms. Returned seats are
  immutable; deltas remain blocked until an ACK matches the exact snapshot identity, tick and checksum.
  Each peer has its own `DeltaBuilder`, guest projection, outstanding-delta gate and sequence cursor;
  encoding or send failures invalidate that peer's incremental cursor and request a fresh full snapshot.
- `workerEntry.ts` accepts opt-in session start/frame/stop requests, creates the boundary from the
  worker-owned world, assigns the next available realm to each guest and sends welcome/snapshot frames
  back to the app. If the session has no guest seat or no realm remains, it sends a bounded `join-reject`
  frame with `session-full` or `realm-unavailable`; the guest surfaces that reason. Its simulation loop
  broadcasts each peer's projected delta after that peer's snapshot ACK and accepts exact delta ACKs.
  `LanDataChannel` implements the shared session-frame port; `HostGameSessionClient` bridges all guest
  ports to the single Worker session, while `GuestGameSessionClient` sends join, applies verified
  snapshots/deltas and automatically ACKs them. `Game.ts` opens the host offer flow after a host starts a
  new match and connects the adapters; the main menu also exposes guest offer/answer join. The host can
  reopen the session panel from Pause.
- `scripts/multiplayerprobe.ts` includes an in-memory route through the host and guest adapters, a fake
  Worker dispatcher, the real host boundary and paired session ports. It confirms welcome, snapshot
  assembly/application, ordered ongoing delta application, exact ACK gating and subsequent sequence
  advancement. This is not a real-browser/two-device test and does not prove WebRTC transfer in staging.
- `GuestStateProjection` uses authoritative per-realm vision and last-known ownership. The guest receives
  its private realm state, fully controlled lands and live foreign province details only for currently
  visible provinces; unseen provinces expose only a neutral or last-known owner. Foreign armies, sieges,
  battles and event history are filtered by current province visibility, while private foreign realm
  values, weather-change deadlines and host-local defeat status are redacted. Public match outcomes are
  rebuilt from public fields. Guest-owned couriers retain position and ETA, but their route geometry,
  reroute count and hidden-state-derived interception risk are omitted. Fog is transported with
  snapshots/deltas and rendered from the guest's visibility/exploration arrays; the static geometry's
  starting ownership map is neutralized.
- Full snapshots are built from a real `WorldState` through a per-peer `DeltaBuilder`, then structurally
  validated before guest application. `scripts/multiplayerprobe.ts` covers redaction, frame routing,
  worker/client adapters, peer/session/realm identity, chunk ordering/integrity, nested-shape rejection,
  guest apply/ACK, host snapshot/delta ACK gates, privacy-projected deltas, contiguous sequences and
  subsequent updates. Its current check count and the latest full verification result are recorded in
  `docs/status/current-phase.md`.
- Guest geometry bootstrap is now wired end-to-end: after the exact snapshot ACK, the host projects
  geometry to replace the original ownership map and source seed, JSON-encodes the typed buffers,
  gzip/base64-compresses the packet and sends bounded geometry chunks. The guest verifies identity, order,
  total length and checksum, decompresses and structurally validates the packet, restores typed arrays,
  and `Game.ts` rebuilds `GeoCore` with `fromPacket` before `SceneManager.loadGeometry`. The in-memory
  probe verifies typed-buffer restoration and `GeoCore` lookup reconstruction; a separate-process,
  headless Chromium probe now verifies actual WebRTC snapshot/geometry delivery and guest map readiness.
  Browser memory use, backpressure, physical devices and a supported Chrome/Edge matrix remain untested.
- `guest-command` envelopes now cover the current `Command` gameplay families except host-global/lifecycle
  operations (`init`, `load`, speed/pause, direct save and sandbox). The Worker queues up to 64 commands,
  applies them at the next loop boundary and returns a sequence-matched ACK or structured rejection.
  `guestCommands.ts` verifies that the authenticated seat owns every referenced army/province/offer/siege
  before dispatching the shared handler with a guest-scoped `playerRealm`; it does not mutate the global
  host identity. Courier investment/order strings are restricted to valid enums, and War Council requests
  are checked against a real guest siege/battle and current enemy visibility to avoid hidden-information
leaks. Safest-route risk grids for remote seats use current or last-known province intel and omit hidden
armies/battles, with a separate cache from AI/full-information routes. The host remains authoritative and
the single-player command route is unchanged. The assigned realm is marked human-controlled while seated
so its AI does not overwrite guest orders; economy
  recalculation applies player-side difficulty modifiers on seat changes, and AI attack grace recognizes
  every human-controlled realm. Stopping the session returns the seat to AI control and recalculates its
  economy. Peace/treaty proposals to human-controlled recipients stay pending instead of resolving as if
  the recipient were AI; AI coalition recruitment skips human seats, and direct vassalization rejects
  human targets. War-call and conquest severity also recognize guest-controlled realms while preserving
  host behavior. End-to-end coverage of every command operation and full viewer-specific event/victory/
  defeat semantics remain broader Phase 4.2 audit work.
- A guest reconstructs and displays the map, can select its own armies and issue realm, diplomacy,
  economy, courier and army commands through host authorization. The in-game HUD and context panel are
  available; pause and speed controls remain host-only. Guests can choose a live unclaimed realm before
  roster lock, and the host can reassign a seated guest to another live open realm; assignment clears that
  guest's ready flag.

#### Multi-peer lobby and campaign extension (implemented; release gate partial, 2026-12-09)

- `LanHostInviteManager` creates up to five separate offers/DataChannels under one host session. The host
  adapter pins each port to its peer, routes saves/results per peer, removes failed links independently
  and sends peer-scoped disconnects to the Worker. The lobby exposes public realm/seat status only.
- The campaign roster and session ID persist in `WorldState.multiplayer`. New guests are admitted before
  roster lock; guests can select live open realms and the host can reassign their seats. Readiness gates
  roster lock/start. A locked campaign accepts reconnect only for the authenticated seated identity;
  unknown mid-match guests are rejected.
- Disconnects reserve a seat for 60 real-time seconds while the host Worker runs. After expiry the seat
  moves to AI; reconnect within grace regains control, while reclaim after AI takeover needs host approval.
  The host can leave the seat AI-controlled. Loading the host save reopens the same campaign/session,
  resets transport/readiness state and gives non-AI reservations a fresh grace period. Guests may request
  host-owned saves; host autosave runs every five real-time minutes.
- Multiplayer victory accumulates objective control during preparation, waits until preparation ends to
  check victory, excludes AI from score/winner pools, pools human alliance scores and enforces the
  configured alliance cooldown. Permanent-loss points go only to human hostile non-allied captors.
- Resume credentials are guest-held and stored locally, persist host-side in the campaign roster, and
  travel only in that guest's join/welcome frames. They are absent from lobby state, guest snapshots and
  deltas, projections, URLs and guest welcome metadata. Save v12 migration preserves valid credentials
  while resetting transport/readiness/reclaim-pending flags.
- `npm run multiplayerprobe` passes 125 checks, including roster/realm policy, readiness/start, saved
  campaign resume, reconnect and AI reclaim, scoring, migration-compatible credential privacy, guest
  projection, command authorization, saves and per-peer routing. The optional three-process Chromium
  smoke passes two independent guests through lobby-ready-start, map delivery and host-accepted moves.
  `npm run verify` passes all 25 steps.
- The 4.3 full campaign gate is still partial: no campaign-length 2–6-client run has exercised host
  pause/speed, save/load, guest reconnect and victory together. The browser smoke is localhost Chromium,
  not installed Chrome/Edge or a physical LAN/QR-camera compatibility matrix. Broad end-to-end coverage
  for every permitted gameplay command is also still open.

### 4.2 — Multi-realm authorization and visibility

- **Implemented:** peer-authenticated command envelopes, per-peer sequence numbers, Worker-loop ordering,
  ACKs and structured rejection reasons.
- **Implemented in the multiplayer boundary:** current guest gameplay commands execute through an
  actor-scoped `playerRealm` view without mutating global host identity. The broader AI, diplomacy,
  victory and event audit for single-player assumptions remains open.
- **Implemented:** per-peer delta builders and authoritative per-realm visibility filtering for snapshots,
  deltas and last-known ownership; save v12 persists current/explored vision, last-seen ticks and campaign state.

**Progress (partial):** the multi-peer Worker session accepts sequenced guest commands after each
peer's acknowledged snapshot. The current gameplay `Command` families are accepted except host-global/
lifecycle, save/load and sandbox operations; commands are queued to the next Worker loop boundary,
authorized against the host world and dispatched through shared handlers under the assigned realm context
without changing `world.playerRealm`. Host-only pause/speed controls remain disabled in the guest UI and
are rejected by the guest-command parser. The single-player route is unchanged. Diplomacy/economy/AI
assumptions have nonzero-human-seat coverage, but the broader actor-context, event and victory/defeat
audit is not complete. Save v12 persists current/explored visibility, last-known ownership, last-seen
ticks and campaign roster data. Guest snapshots/deltas are projected against that state, send visibility
updates and render fog from the host-provided view; static geometry does not expose live starting ownership.

**Gate (not met):** multiple realms must issue legal commands concurrently; negative authorization and
functional coverage must exercise every permitted command operation; host-only controls and unauthorized
realm actions must be rejected end-to-end; AI/diplomacy/victory/event assumptions must be audited for
multiple human realms; and each peer must receive only its authoritative current-vision/last-known view.
The core command and vision paths are implemented, but broad per-operation e2e coverage, the wider
single-player-assumption audit and real-Worker lifecycle/disconnect checks remain open.

### 4.3 — LAN MVP

**Status:** The requested LAN lobby/campaign feature set is implemented and the in-memory/browser smoke
checks pass. The release gate remains partial until a full 2–6 client campaign is exercised.

- Host/guest invite flow uses per-peer WebRTC links under one shared host session. The lobby lists seat
  state; guests choose live open realms, the host can reassign, readiness gates roster lock/start, and
  unknown guests cannot join after match start.
- Campaign roster/session ID persist in the host save. Seated guests authenticate reconnects; a 60-second
  reservation precedes AI takeover, and the host can approve reclaim or keep AI control. Host-owned saves,
  guest save requests and five-minute host autosaves are implemented.
- Multiplayer scoring/victory, preparation, alliance pooling/cooldown and save migration are implemented
  as described in the confirmed product scope. Resume credentials are kept out of guest projections and
  lobby state.

**Gate (partial):** the 127-check in-memory multiplayer probe, current 35-stage `npm run verify` and optional
three-process localhost Chromium smoke pass. They do not yet prove a campaign-length 2–6-client run
through host pause/speed, save/load, guest reconnect and victory. The exact installed Chrome/Edge and
physical LAN/QR-camera matrix and the real-Worker lifecycle/disconnect gate are also still open.

### 4.4 — Firebase-backed invite-only remote multiplayer

**Status:** implementation and Firebase backend deployment are verified; the live-client release gate remains
open. The remote client, room/session orchestration, member-scoped rules, invite-code/URL and QR UI,
reconnect/retry/leave flow, and preserved LAN/single-player paths pass the latest 35-stage verification
gate. UI-position and map-label probes pass 11 and 14 checks, the Chronicle event-filter probe passes, and
i18n resolves all 348 data-composed labels. Detailed milestones, security boundaries, emulator plan, and release
gates are recorded in [plan 0006](0006-firebase-remote-multiplayer.md) and
[ADR-0007](../adr/0007-firebase-control-plane.md).

Firebase Auth, Realtime Database and trusted Cloud Functions coordinate ephemeral rooms, invites, presence
and WebRTC setup only. The host browser remains authoritative; game state stays on WebRTC DataChannels.
LAN copy/paste remains independent. This does not add public matchmaking or host migration. Firebase RTDB
rules plus nine Functions are deployed to `sovereign-c4016` in `europe-west1`, and the Windows Auth/RTDB/
Functions Emulator Suite probe passes 20 checks. The fixed web client is READY/PROMOTED as Vercel deployment
`dpl_DshbFtDrTkqFg6npji2v25qCqPTp` from commit `b0139a5`, alias
`https://sovereign-mu-puce.vercel.app`; the guest invite-panel fix is separately deployed as
`dpl_8ofW73UbMU4EoyR87uxjU797UURU` from commit `689679b`. Live anonymous sign-in, room creation/join,
gameplay, and cross-network/STUN/TURN validation remain open. `TURN_URLS` is empty (STUN-only); keep Phase
4.4 and the overall Phase 4 release gate open.

## Non-goals for the first LAN milestone

- A dedicated Node authoritative game/simulation server.
- Equal-peer lockstep, full-mesh game replication, rollback or client-authoritative state.
- Host migration or continuing a match after the host browser exits.
- Permanent accounts, matchmaking, ranking, moderation or public game discovery in the first remote milestone.
- Voice chat or in-game text chat.

## Remaining validation and balance before LAN MVP release

The roster, reconnect policy, score model and defaults are implemented. Remaining work is validation,
compatibility and tuning rather than missing campaign/lobby plumbing:

1. **Full campaign browser test:** run 2–6 clients through host pause/speed, save/load, a seated guest
   disconnect/reconnect, AI takeover/reclaim and a multiplayer victory; verify the host save resumes the
   same session and roster.
2. **Supported browser/device matrix:** verify current desktop Chrome and Edge, secure LAN-origin access,
   real-Worker suspension/termination and direct LAN connectivity. Test QR/camera exchange plus the
   copy/paste fallback on a physical device.
3. **Gameplay e2e breadth:** exercise every permitted guest command and negative authorization across
   multiple human realms; complete the broader actor-context, event, victory/defeat and AI assumption
   audit.
4. **Score balance:** playtest the current 50/80/120 targets, 10-year standard preparation, one-point
   objective rate and unit-loss weights for realistic 2–6 player pacing; tune safeguards against farming.
