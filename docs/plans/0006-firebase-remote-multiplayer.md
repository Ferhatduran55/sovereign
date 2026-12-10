# Phase 4.4 — Firebase-backed invite-only remote multiplayer

**Status (2026-12-09):** Implementation is integrated and locally verified; the release gate remains open.
Firebase is the authenticated room, invite, presence and WebRTC signaling control plane; the host browser
remains authoritative and game traffic stays on peer-to-peer WebRTC DataChannels. The client, trusted
Functions, member-scoped RTDB rules, host/guest session orchestration, invite-code/URL and QR UI, reconnect,
leave/retry, and LAN fallback are implemented. `npm run verify` passes all 30 stages, including the
7-check mocked remote room/signaling probe. An Auth/RTDB/Functions Emulator probe is checked in and
strictly typechecks, but could not run here because Java is absent; there is no emulator-green evidence.
The Firebase project and public web config have now been provided; values are in ignored `.env.local` and project-wide Vercel Preview variables (Production is untouched). The browser and Functions region are aligned to `europe-west1` (Belgium). Functions/rules are not deployed, and there is no emulator-green or cross-network/STUN/TURN validation.

## Goal

Let an invited player on another network join the host's existing campaign with a short code or QR scan.
Keep the current host-authoritative Worker model, LAN offer/answer copy-paste path, and single-player path.
Firebase coordinates connection setup; it does not run the simulation or carry per-tick game state.

## Product scope

- Invite-only rooms; one host plus at most five guests, subject to the existing campaign roster rules.
- Anonymous Firebase Auth identity for the first milestone. No permanent account or social login requirement.
- The host's browser Worker continues to own simulation, game clock, saves, authorization, and guest views.
- A guest joins by one-use invite code, then completes the existing session handshake and lobby flow.
- LAN manual offer/answer remains usable without Firebase configuration or Internet access.
- No public room browser, queue, random matchmaking, host migration, or dedicated authoritative game server.

## Architecture contract

```text
Host browser / Worker  <==== WebRTC DataChannels ====>  Guest browsers
        |                                                  |
        +---- Firebase RTDB: room, presence, SDP/ICE -----+
                         |
              Cloud Functions (trusted control)
```

- Use Firebase Realtime Database for short-lived room membership, presence, and connection setup data.
  Use Cloud Functions with the Admin SDK for room creation, invite mint/consume, capacity checks,
  lifecycle changes, expiry cleanup, and optional TURN credential minting.
- Use Firebase Authentication (anonymous sign-in) to bind each browser connection to a stable UID. Firebase
  web API configuration is public client configuration, not a secret. Never ship Admin credentials,
  invite-signing material, or TURN shared secrets to the browser.
- Store only control-plane state in Firebase. The existing versioned game-session frames, snapshots,
  deltas, commands, and saves stay on the existing authenticated WebRTC session path.
- Store invite codes as hashes server-side; return the raw high-entropy code only to its creator and
  accept it once. Enforce expiry and the five-guest limit in trusted code, not only in the UI.
- Scope RTDB reads/writes to authenticated room members and their own signaling branch. Default-deny rules;
  no public room reads. Presence uses `onDisconnect` and is advisory—the host's session heartbeat remains
  the authority for gameplay disconnect/reclaim.
- Start with complete SDP after ICE gathering, matching the existing LAN factory. Add trickle ICE only if
  setup latency or payload size requires it; if added, candidate writes must have separate per-peer rules.
- STUN helps establish direct paths but does not guarantee them. TURN is an independent relay service;
  Firebase/Blaze does not provide TURN. Keep TURN shared secrets in server-side secret storage and issue
  short-lived credentials. Test restrictive NATs and relay fallback before claiming Internet readiness.
- Firebase state is ephemeral and cleaned up by a scheduled trusted task. A host browser closing still ends
  the match; Firebase does not create host migration or keep the simulation alive.

## Delivery steps

| Step | Status | Deliverable / exit criterion |
|---|---|---|
| 4.4.0 | ✅ | Architecture decision, threat boundaries, scope, and development skill recorded. |
| 4.4.1 | ✅ | Public web config parser, emulator-aware Auth/RTDB/Functions bootstrap, anonymous Auth helper, and bounded host/guest ICE injection; mock config probes pass. The provided project config is set locally but has not been validated against live Firebase services. |
| 4.4.2 | ✅ | Node 22 Cloud Functions for anonymous room/invite APIs, one-use SHA-256-indexed codes, room-root transactional redemption/capacity, host lifecycle, and bounded scheduled cleanup; in-memory `functionsprobe` passes. An opt-in RTDB Emulator integration probe is added and typechecks, but was not run here because Java is unavailable. |
| 4.4.3 | 🧪 | Default-deny `database.rules.json` with member-scoped room, presence, offer/answer rules and expiry indexes is implemented; the Emulator probe covers allowed and denied operations but remains unrun because Java is unavailable. |
| 4.4.4 | ✅ | App-layer Firebase client/session adapter authenticates guests, creates one peer link per guest, resumes rooms, and routes SDP signaling/presence; gameplay remains on WebRTC and LAN/manual setup is preserved. |
| 4.4.5 | ✅ | Remote host/join UI supports one-use invite codes/URLs, QR display, lobby status, guest retry, room resume, explicit leave, and clean teardown. |
| 4.4.6 | 🧪 | Mocked remote signaling and full local verification pass. Run the Auth/RTDB/Functions Emulator probe, then validate HTTPS/WSS, separate physical networks, STUN and TURN relay fallback; none of those live/emulator checks has passed yet. |
| 4.4.7 | ⬜ | Release review: Firebase budgets/alerts and quotas, abuse limits, privacy/retention review, and Phase 4.4 gate evidence. |

## Data/API outline

The exact RTDB paths are finalized alongside the rules and Functions implementation. The intended shape is:

```text
rooms/{opaqueRoomId}/meta       # host UID, session ID, state, createdAt, expiresAt
rooms/{opaqueRoomId}/members    # server-assigned host/guest membership; no game realm authority
rooms/{opaqueRoomId}/presence   # per-UID advisory connected marker
rooms/{opaqueRoomId}/inviteHashes/{sha256(inviteCode)} # server-only use/expiry state
rooms/{opaqueRoomId}/signals/{guestUid}/offer
rooms/{opaqueRoomId}/signals/{guestUid}/answer
inviteIndex/{sha256(inviteCode)}  # server-only room lookup + expiry/consumption mirror
```

Invite use is authoritative under the room root: one RTDB transaction checks invite status and capacity,
adds the guest member, and marks that invite consumed. The top-level invite index is a server-only lookup
and consumption mirror; the raw code is never stored. `database.rules.json` defaults to deny and declares
`.indexOn` for `rooms.expiresAt` and `inviteIndex.expiresAt`, with explicit scoped rules for open-room
metadata, host member listing, each member's own record, owner/host presence access, host-written offers,
and guest-written answers. Invite hashes and the top-level index remain client-denied; no world/game-state
path is exposed. These rules still require an Emulator pass before deployment.

The host's campaign Worker remains the source of truth for seat-to-realm assignment, readiness, roster
lock, and game state. Firebase membership is only permission to negotiate a peer connection.

## Verification and release gates

- `npm run firebaseprobe`: pure validation for absent/partial/malformed public config, mocked local
  emulator wiring and anonymous Auth setup, plus bounded ICE server input; it does not prove Firebase or
  physical network connectivity.
- `npm run functionsprobe` and `npm --prefix functions run build`: test anonymous identity, invite secrecy,
  atomic redemption/capacity, host lifecycle and expiry cleanup, then compile the deployable Node 22
  Functions package. The in-memory store does not prove RTDB transaction or rules behavior in production.
- `npm run typecheck`, `npm run arch`, and `npm run verify`: preserve app compilation, layering,
  deterministic simulation, save migrations, and existing LAN/multiplayer tests; `verify` includes the
  Functions build and lifecycle probe.
- From a fresh checkout, install dependencies with `npm ci` and `npm --prefix functions ci`, then run
  `npm run firebase-emulator-probe`. This builds the Functions entry point before launching Auth, RTDB,
  and Functions emulators, then runs the opt-in probe. It covers anonymous identity, concurrent invite
  reservation/redemption, capacity, expiry queries, member-scoped room and signal rules, strict presence
  shape, host lifecycle, and denied outsider/unauthenticated access. Install a Java runtime and verify
  `java -version` works in the same terminal before running it. The full probe still needs a successful
  run; this sandbox has no Java runtime.
- Emulator-green will verify the configured local Firebase control plane, not live Firebase, HTTPS/WSS,
  physical cross-network connectivity, or TURN relay fallback.
- Browser integration must prove one host plus two guests join distinct seats, start, receive state, and
  send accepted commands. Repeat over separate networks; force TURN and verify the data channel still works.
- Do not mark Phase 4.0/4.3/4.4 release gates complete from unit tests or an emulator-only run.

## Blaze and operations

Blaze is a usage-based billing plan, not a TURN service. Use the Firebase Emulator Suite during development.
For a real project, set budget alerts, use server-side caps/rate limits, configure expiry cleanup, monitor
function/database usage, and keep development and production projects separate. Do not put billing,
project credentials, or service-account files in Git or chat.
