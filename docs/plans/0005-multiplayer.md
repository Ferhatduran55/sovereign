# Phase 4 proposal — LAN-first WebRTC multiplayer

**Status:** Phase 4.0 feasibility is underway. Determinism and save/resume checks pass, and the app now includes a manual offer/answer LAN DataChannel diagnostic. No game-state replication or playable multiplayer has started; the real Chrome/Edge two-browser, secure-origin and QR/camera checks are still pending.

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
- **Victory targets:** the host chooses a short/standard/long preset at match creation. A preset suggests
  values, but the host can adjust preparation length and score target separately. Exact values remain to
  be balanced.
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
signals and verifies a direct reliable DataChannel with test pings. Still required: two desktop Chrome/Edge
browsers exchange messages over a LAN using the diagnostic with no STUN/TURN; confirm secure-origin and
QR/camera behavior and host Worker lifecycle before closing Phase 4.0. The diagnostic does not replicate
game state or start a multiplayer match.

#### Feasibility results — 2026-12-09

- The pre-networking `npm run verify` passed all 23 existing steps. With the diagnostic, the latest
  `npm run verify` passed all 24 steps, including 16 signaling/frame and UI-lifecycle checks. Determinism
  produced the same hash twice (`87c865124623331f`) and a different hash for another seed
  (`ce97b61b338b3a0d`); the mid-battle fresh-process resume probe passed. Scene smoke now shuts down
  cleanly without the esbuild deadlock trace previously emitted by its forced process exit.
- The main menu now exposes a manual LAN connection diagnostic. It gathers complete offer/answer SDP
  locally with `iceServers: []`, verifies a versioned host/guest DataChannel handshake, and exchanges test
  pings. It is deliberately diagnostic-only: no game state, commands or simulation authority are sent.
  `npm run multiplayerprobe` covers bounded signaling and frame validation; actual browser connectivity
  remains untested until the Chrome/Edge gate is run.
- `npm run reloadprobe -- --write 2 123456 /tmp/phase4-reload.json`, followed by two fresh-process
  continuations, produced the same continuation hash (`9751094397605ff3`).
- `Game.ts` already starts `workerEntry.ts` as an inline browser Worker. The simulation systems have no
  DOM or Node I/O dependencies; the Worker entry uses browser Worker APIs (`self`, `postMessage`, timer).
  This supports keeping the match authority in the host browser's Worker rather than adding a Node game
  server. However, the current Worker has one `SimContext` and one `DeltaBuilder`; per-peer session and
  replication work is still needed in 4.1/4.2.
- Vite's dev server binds `0.0.0.0` and accepts proxy hosts, but is HTTP-only as configured. The secure
  origin path for a LAN-hosted app and camera-based QR scanning remains unverified.
- This sandbox has no installed Chrome/Edge binary. A temporary Chromium package could not launch because
  OS libraries (`libnspr4`, `libnss3`, `libnssutil3`) are absent. Therefore no actual browser DataChannel,
  two-device LAN, secure-origin or QR test has passed yet; do not count the Phase 4.0 browser gate as green.

### 4.1 — Host session runtime and first guest

- Refactor worker message intake into a host session boundary that supports the local host player and
  multiple authenticated remote peers while preserving the existing single-player Worker behavior.
- Implement a versioned host/guest handshake and the selected signaling/bootstrap method; assign a host
  seat and one guest realm; use reliable ordered DataChannels for game commands and state.
- Send a full initial snapshot, then per-peer deltas. No Node simulation server is added.

**Gate:** host and one guest join a match in two browsers and receive correct snapshots; the host remains
sole simulation authority; single-player Worker mode remains green.

### 4.2 — Multi-realm authorization and visibility

- Add peer-authenticated command envelopes, per-peer sequence numbers, host tick ordering, acknowledgments
  and structured rejection reasons.
- Move command handlers off the global `world.playerRealm`; audit AI, diplomacy, victory and events for
  single-player assumptions.
- Add per-peer delta builders and authoritative per-realm visibility filtering for snapshots, deltas and
  last-known positions.

**Gate:** two realms can issue legal commands concurrently; one peer cannot command another realm or
change host-only pause/speed; hidden enemy state is absent from that peer's received packets.

### 4.3 — LAN MVP

- Provide host start/join flow, player/realm lobby, ready state, host start, invitations and clear
  connection/error status. The exact signaling/bootstrap UX is a prerequisite for this milestone.
- Support 2–6 total players through direct host-to-guest WebRTC links; AI fills unclaimed realms.
- Lock the roster at match start; support reconnect for seated players but no new mid-match joins.
- Add guest disconnect grace/reconnect and host-owned save/resume.

**Gate:** 2–6 clients on one LAN complete a campaign through start, play, pause/speed, save, guest
reconnect and victory; single-player remains green. A host loss ends the session as documented.

### 4.4 — Internet sessions

- Add or deploy an online signaling rendezvous and configure ICE with STUN; provide TURN fallback if
  direct connectivity is insufficient. The signaling/TURN services must not own simulation state.
- Use secure signaling, short-lived invite/session credentials, rate limits and bounded capacity. Test
  browser lifecycle, latency, packet loss, reconnect and relay behavior before public release.
- Keep online networking on the same WebRTC host-authoritative protocol; no dedicated Node game server
  is introduced by this plan.

**Gate:** internet guests can join through supported NAT configurations; filtered state, reconnect and
host-authority behavior remain correct through direct and relayed connections.

## Non-goals for the first LAN milestone

- A dedicated Node authoritative game/simulation server.
- Equal-peer lockstep, full-mesh game replication, rollback or client-authoritative state.
- Host migration or continuing a match after the host browser exits.
- Accounts, matchmaking, ranking, moderation or public game discovery.
- Voice chat or in-game text chat.

## Remaining decisions before LAN MVP implementation

The product rules are mostly confirmed. The roster locks at match start; only seated players may
reconnect. The remaining design and feasibility details are:

1. **Scoring map data:** identify realm capitals and author/map-mark strategic objectives; verify the maps
   support equal control-time scoring per in-game year.
2. **Preset balance:** set suggested short/standard/long preparation lengths and base targets; allow the
   host to adjust them independently, then test against realistic 2–6 player pacing.
3. **Battle balance:** map permanent unit losses from non-allied hostile realms (AI or human) to points
   using unit strength/value and add safeguards against farming. Allied losses never score; no separate
   battle victory bonus.
4. **Phase 4.0 feasibility:** verify desktop Chrome/Edge WebRTC, secure LAN hosting/origin behavior, QR
   with copy/paste fallback, and host Worker lifecycle while preserving deterministic and save-resume
   behavior.
