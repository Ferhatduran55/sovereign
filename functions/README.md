# Firebase Cloud Functions

This package contains the trusted, short-lived room and invite control plane for Phase 4.4. It does not
run the game simulation or persist game state. The host browser remains authoritative; game frames stay
on WebRTC DataChannels. Default-deny RTDB rules with member-scoped room, presence, and signaling
permissions plus expiry indexes are checked in. The Firebase Production deploy completed for RTDB rules and
nine Functions in `europe-west1`; the Windows Emulator Suite probe passes 20 checks. Live client and network
validation remain separate release gates.

## Runtime and local verification

- Runtime target: Node.js 22 (`functions/package.json`).
- Functions deploy in `europe-west1` (Belgium); keep that aligned with `VITE_FIREBASE_FUNCTIONS_REGION`.
- `npm --prefix functions run build` compiles the deployable Functions entry point.
- `npm run functionsprobe` exercises the lifecycle service and auth guard against an atomic in-memory
  RTDB stand-in. It does not connect to Firebase or replace Emulator Suite tests.
- `npm run functionsemulatorprobe` exercises the service through the Admin RTDB adapter and callable
  clients against the Auth, Realtime Database, and Functions emulators. It covers transactions, expiry
  queries, member-scoped room/presence/signaling rules, and denied outsider/unauthenticated access.
  From the repository root, install dependencies once and launch the probe with:
  `npm ci`, `npm --prefix functions ci`, then `npm run firebase-emulator-probe` (run each command separately).
  The last command builds `functions/lib/index.js` before starting the emulators, then runs the probe. Its
  wrapper aligns the Functions Emulator namespace with the `<demo-project>-default-rtdb` instance that loads
  `database.rules.json`; it uses only the isolated demo project, not the live Firebase project. Do not run
  `npx firebase-tools emulators:exec` directly for this probe, as that bypasses the wrapper's namespace
  override and reproduces the mismatch. The probe refuses non-loopback emulator hosts and clears only the
  demo project's `rooms` and `inviteIndex` roots.
- The latest user-run Windows Auth/RTDB/Functions Emulator Suite probe passed: `FIREBASE EMULATOR PROBE:
  PASS (20 checks)`. Earlier runs exposed setup mismatches: RTDB rules do not support `numChildren()` (extra
  presence fields are instead rejected by a `$other` validation rule), Functions dependencies/build output
  must exist before startup, and the Functions Emulator's demo-project namespace must match the default RTDB
  instance receiving `database.rules.json`; the probe wrapper now aligns those namespaces. This sandbox has
  no Java runtime, so the emulator-green evidence is from the Windows run, not this sandbox.
- The `@firebase/database-types` override keeps the current Admin SDK dependency tree on the Node 22
  compatible `@firebase/util` release. Revisit/remove it when the Admin SDK dependency constraints move.
- `firebase.json` configures Functions plus the RTDB rules and emulator. Project-specific browser config
  belongs in ignored `.env.local` or Vercel environment settings, not committed source.

## Configure and deploy

- The user-facing browser values (`VITE_FIREBASE_*`) are public Firebase web config and are included in
  the built client. Never put Admin credentials or TURN secrets in these variables. This project currently
  targets `europe-west1` (Belgium) for both the client Functions SDK and server Functions.
- `TURN_URLS` is a non-secret Functions parameter that defaults to empty; empty means STUN-only.
  `TURN_SHARED_SECRET` is bound only to `getIceServers` and is stored by Firebase Secret Manager. The
  Firebase CLI may prompt for it at deploy; set it with `npx firebase-tools functions:secrets:set
  TURN_SHARED_SECRET --project <project-id>`. If TURN is not yet provisioned, use a unique random value
  in Secret Manager and keep `TURN_URLS` empty; replace it with the matching Coturn REST shared secret
  before configuring real TURN URLs. Never commit or put this secret in Vite/Vercel browser variables.
  For local emulators without Google credentials, a throwaway `TURN_SHARED_SECRET=emulator-only-placeholder`
  in `functions/.secret.local` suppresses Secret Manager lookup warnings; with `TURN_URLS` empty that
  value is not used. `.secret.local` is Git-ignored. Never put a production secret in the local override.
- Authenticate with `npx firebase-tools login`, then deploy the checked-in rules and Node 22 Functions
  from the repository root using `npx firebase-tools deploy --only database,functions --project <project-id>`.
  Functions deployment requires the project to have billing/API prerequisites enabled; set budget alerts.
- Vercel must receive the six public `VITE_FIREBASE_*` values for the deployment environment and be
  redeployed after they change. Do not set `VITE_FIREBASE_EMULATOR_HOST` on a deployed site.

## Callable API

Every callable requires Firebase Anonymous Auth. Client-supplied UIDs, roles, capacity, expiry, and room
state are ignored/rejected; the authenticated UID and server policy are authoritative.

| Callable | Behavior |
|---|---|
| `createRoom` | Validates the existing campaign session UUID, creates a 24-hour opaque room, and returns the first 30-minute, 192-bit invite code to the host. |
| `createInvite` | Host-only; reserves one of at most five guest slots and returns another one-use code. |
| `joinByInvite` | Resolves the SHA-256 invite index and atomically consumes the code plus inserts the guest in one room-root transaction. Same-UID retries are idempotent; another UID cannot replay it. |
| `resumeRoom` | Returns control metadata to an already-admitted guest after reconnect, without requiring the original invite to remain unexpired. |
| `heartbeatRoom` | Host-only; extends the 24-hour room lease at most once per hour while open. |
| `leaveRoom` | Removes only the caller's guest membership; its consumed invite remains spent. The host uses `closeRoom`. |
| `closeRoom` | Host-only; deletes the room and its invite index records. |
| `cleanupExpiredRooms` | Scheduled hourly; removes expired rooms and invite-index records in bounded batches. |

The authoritative invite-use state lives under the server-only `rooms/{roomId}/inviteHashes` branch so
capacity, membership, and single-use consumption commit atomically. `inviteIndex/{sha256(code)}` is a
server-only lookup/mirror and never stores the raw code. Cleanup queries sort on each record's
`expiresAt`; `database.rules.json` currently declares `.indexOn` for `rooms.expiresAt` and
`inviteIndex.expiresAt`. Rules default to deny, expose only member-scoped room/presence/signaling paths,
and deny client access to `inviteHashes`, `inviteIndex`, and arbitrary game-state paths. The Windows
Emulator Suite probe passes 20 checks, and these rules have been deployed to the Production RTDB. Live client
and network validation remain separate.

The in-memory probe is not proof of RTDB transaction behavior. The opt-in Auth/RTDB/Functions Emulator
Suite probe covers the Admin adapter, callables, and member-scoped rules; it passed 20 checks in the
latest Windows run. It has not run in this sandbox because Java is unavailable. Firebase Production deployment
is confirmed separately; live client flows and physical cross-network/STUN/TURN behavior remain unverified.
