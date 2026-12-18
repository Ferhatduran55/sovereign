# Orchestrator Prompt — Sovereign Stability, Lobby, Construction and Scenario Program

**Prepared:** 2026-12-18  
**Review baseline:** `7498c343846ef0c1780f2cdb5ec0129399965088`  
**Status:** Ready for user review. This document is a work order, not evidence that any item is complete and not approval to deploy or make the repository public.

> You are the orchestrator agent for Project Sovereign. Work autonomously in small, reversible milestones, but do not confuse activity with completion. First establish what the tested build actually does, then prove each defect with a regression test, then make the smallest architecture-compliant fix. Preserve the existing game while adding the requested capabilities.

## 1. Binding operating contract

1. Use only the current branch named by the Arena session. Record its actual `HEAD` and base before editing. Never switch to, create, rename, or push another branch. The review baseline above is context, not a substitute for recording the real checkout.
2. Read `AGENTS.md`, `docs/status/current-phase.md`, ADR-0001 through ADR-0007, plans 0002 and 0005 through 0007, and the architecture, data-driven-assets, balance, and Firebase multiplayer skills before changing their areas.
3. Treat existing documentation as historical claims, not test evidence. Conversely, do not assume a feature is absent merely because a player reported it missing. Compare the exact tested client/deployment commit with the checkout and record any difference.
4. The host browser Worker remains the sole gameplay authority. Guests never write authoritative world state. Firebase remains the room/invite/presence/signaling control plane; gameplay snapshots, deltas, and commands remain on authenticated WebRTC DataChannels. Preserve LAN and single-player paths.
5. Do not introduce a dedicated simulation server, equal-peer lockstep, host migration, public matchmaking, persistent accounts, or a new global pause authority. Those require separate product and architecture approval.
6. Follow layer boundaries and determinism exactly. No `Math.random()`, wall clock, network, storage, or unordered mutable module state in deterministic engine rules. Real time is confined to the approved session-lifecycle adapter and must never affect simulation rules, AI, scoring, or generation.
7. A persisted state change requires a save-version increment and migration. A wire-format change requires an explicit session-protocol compatibility decision/version. A system-order or balance change requires an ADR and before/after benchmark.
8. Visual preferences are client-local presentation state. They must not enter authoritative world state, shared lobby configuration, or another player's save/view.
9. Follow ADR-0006: runtime asset generation is forbidden. Use reviewed repository assets, static SVG/path data, or approved data-driven model kits. Do not copy EU4 assets, code, fonts, or other proprietary material; use it only as a high-level genre reference.
10. All documentation, comments, commit messages, and PR text are English. Update TR and EN locale files together for user-facing text. Game values stay in data/balance modules, not locale strings.
11. Never commit, print, or transmit Admin credentials, service-account keys, TURN shared secrets, auth/resume tokens, raw save files, or sanitized-looking logs that still contain identifiers. Public Firebase browser configuration is not a server secret, but it still requires strict Auth/RTDB rules and abuse controls.
12. Do not change repository visibility, rotate credentials, deploy to production, merge a PR, or push without explicit user approval. Do not use connected apps or send repository/user data to an external service unless the user requested that action.
13. Make atomic commits and run the real verification gate. Never pipe away a failure or report a skipped test as a pass.

## 2. Default product decisions for this run

The user may override these before copying this prompt. If unchanged, apply them explicitly and record them in the relevant ADR rather than leaving silent contradictions with older plans.

1. **Disconnect recovery:** a guest disconnect or resync pauses the shared match with a visible reason. Once every required peer is connected, its full snapshot and geometry are applied, checksum/ACK validation succeeds, and it is ready, the match automatically resumes at its previous speed. A manual host pause always wins; stale peer events must never unpause the match.
2. **AI takeover:** the older automatic 60-second AI-takeover/resume behavior must not silently override the new disconnect pause. While waiting for a disconnected player, offer the host an explicit “transfer to AI and continue” action. Document this as a deliberate replacement of the relevant part of plan 0005; do not leave both policies active.
3. **Lobby size and admission:** preserve two to six total players, invite-only admission, no new mid-match players, and no host migration. A pre-world lobby is an app-layer control-plane state; the Worker becomes authoritative when the host starts the world.
4. **Identity and blocking:** the three-word alias is a display label, never an authentication credential. Approval, roster, reconnect, mute, and block operations bind to immutable opaque IDs internally. Blocking is session-scoped by default; persistent or cross-session bans need a separate privacy/product decision.
5. **Royal construction orders:** once accepted, a royal order must never disappear silently. Ownership and feasibility are checked again on arrival. If execution is impossible, emit a structured failure and do not perform that operation. Completed earlier segments are not rolled back; by default, stop later segments after a failed segment and record that rule in the design.
6. **Historical scope:** build the scenario engine and one fully sourced playable vertical slice before attempting a global dataset. The eventual goal remains a real-world 1200 scenario with realms, dynasties, rulers, heirs, and advisers. Never fabricate “exact” history or mark global coverage complete while regions or people are missing.

## 3. Start with evidence, not a rewrite

Create `docs/benchmarks/0022-multiplayer-reported-defects.md` (or the next available number) containing:

- Actual checkout `HEAD`, working-tree status, tested deployment/client commit, browser/OS versions, host/guest roles, and network topology.
- A requirement matrix with one row per reported defect: reproduction steps, expected behavior, actual behavior, existing implementation, failing test, root cause, fix commit, and remaining limitation.
- A sanitized host+guest timeline for the reported long-session freeze: `world.tick`, speed, pause reason, DataChannel state, ICE state, candidate type only, snapshot/delta sequence and checksum state, last ACK, command-in-flight state, geometry progress, Worker/page visibility, and errors.
- Redaction of IP addresses, UIDs, invite codes, SDP/ICE payloads, auth/resume tokens, save contents, and personal data. Same-LAN devices using Internet signaling do not prove cross-NAT readiness.

Write failing regression tests before each fix. A unit test, emulator run, or documentation statement must not be presented as physical two-device evidence.

### Code inspection leads to verify first

These are strong candidate causes, not permission to skip reproduction:

| Reported area | Inspection lead |
|---|---|
| Guest ESC menu | `src/app/Game.ts` currently returns early for `guestView` in `openPause()` and gates `togglePauseMenu` with `!guestView`. |
| Lobby only after world creation | `src/ui/MainMenu.ts` host actions call `startHostGame`/`startRemoteHostGame`; `src/app/Game.ts` `startNewGame()` sends Worker `init` before the session lobby can use generated realms. |
| Client frozen while transport still looks connected | `HostSessionBoundary.pendingDelta` blocks later deltas until an exact ACK, but no pending-ACK watchdog/full-resync path is evident. Audit `workerEntry.ts` `broadcastGuestDeltas()`, `GuestGameSessionClient.commandInFlight`, and `HostGameSessionClient.geometrySending/geometryLoading` for the same stuck-pending pattern. |
| Duplicate/stacked roads and bridges | `SettlementSystem.constructRoad()` appends without an equivalent-route check; `delta.ts` detects dynamic road/bridge changes only by array length; `SceneManager.syncDynamicGeometry()` is append-only. |
| Guest construction visibility | `GuestStateProjection` currently supplies empty `dynamicRoads` and `dynamicBridges`; implement visibility-filtered replication rather than forwarding authoritative state. |
| Lost or falsely successful orders | `CourierSystem.tickCouriers()` can randomly remove couriers; `arrive()` can emit a generic courier event without propagating each construction task's failure. `constructRoad()` also charges before path validation and needs atomic failure behavior review. |
| Settings and history | `SettingsConfig`/`SaveManager` already provide local settings to extend. `START_YEAR` is already 1200, but no real-world scenario dataset or scenario selector was found. |

## 4. Milestone 1 — Session resilience and guest menu (highest priority)

### 1.1 Root-cause and recovery

- Reproduce a stall while the DataChannel remains open, including a dropped/delayed snapshot ACK, delta ACK, command result, and geometry completion. Prove whether each pending gate can wait forever.
- Add bounded, lifecycle-only watchdogs with exponential backoff and jitter outside deterministic rules. A stale pending operation must mark that peer degraded, notify the host, trigger the pause/resync state machine, and request a fresh full snapshot; it must never advance an unacknowledged cursor.
- Use transfer epochs/attempt IDs so stale frames from an earlier connection cannot complete a newer snapshot, command, or geometry transfer. Retries must be idempotent.
- Investigate Worker/page suspension, background-tab throttling, backpressure, large snapshot/geometry transfers, Firebase retry epochs, ICE disconnects, and STUN-only limitations. Configure TURN only through the approved server-side short-lived-credential path if evidence shows it is needed; never place its shared secret in Vite/Vercel browser variables.
- Add automatic reconnect with a persistent in-game status and a manual “Reconnect now” action. The player must not have to leave the match or navigate through an unclear lobby sequence. Preserve the same seat through the opaque peer/resume credential and Firebase identity mapping.

### 1.2 Host-authoritative pause state machine

- Represent pause reasons explicitly (`manual`, `peer-disconnect`, `peer-resync`, and any other approved reason), not one ambiguous boolean written by several components.
- On guest loss or join/resync, pause immediately and show the host a readable notification naming the player's alias and state.
- Resume only after required transport, snapshot, geometry, checksum/ACK, and readiness gates all pass. Restore the previous speed exactly once. Manual host pause and host loss retain their existing authority; guest-forged pause/speed commands remain rejected.
- Test simultaneous disconnects, reconnect during resync, stale disconnect events, repeated ACK retries, host manual pause during recovery, and AI-transfer override.

### 1.3 Guest ESC menu

- ESC opens a guest-local menu without sending `setPaused`. “Resume” closes the local menu; it does not resume the shared match. Explain visibly that an online match may continue while the local menu is open.
- Include local graphics/audio/interface/language settings, connection status, manual reconnect, controls/help, and confirmed leave-session. Save request may remain if already authorized; host-only load, sandbox, global speed, and global pause controls must be hidden or disabled with an explanation and rejected server-side if forged.
- Preserve single-player/host ESC behavior and add mobile-equivalent access. Test focus, input fields, modal stacking, and repeated ESC open/close.

**Exit gate:** new resilience and guest-menu probes pass; full `npm run verify` passes; a real host+guest browser test proves disconnect → visible pause → automatic reconnect → full resync → resume. If physical testing is unavailable, mark the release gate open.

## 5. Milestone 2 — Temporary identity and pre-world multiplayer lobby

### 2.1 Identity model

- Give host and guest a temporary display alias made from exactly three suitable words. Generate it with cryptographic randomness in the app layer, using reviewed word lists; never use engine RNG or `Math.random()` in the simulation.
- Persist a local anonymous profile when storage is available so reloads retain the alias and session mapping. Handle room alias collisions without weakening identity. If storage is blocked or cleared, provide an honest tab-only/recovery flow; never claim that a new identity can magically recover an old seat.
- Keep Firebase anonymous UID, campaign `peerId`, resume token, seat ID, and display alias as distinct concepts with an explicit mapping. Never authenticate or authorize by alias. Show the alias in roster, invite/approval, disconnect, and reclaim dialogs while binding the action to the immutable ID.
- Do not put resume tokens in invite URLs, logs, analytics, lobby projections, or guest-visible host state. Redact them from diagnostics.

### 2.2 Pre-world lobby architecture

- Write an ADR before implementation. Decouple room/session creation from an already generated campaign so the host can open LAN/online multiplayer from the main menu without Worker `init` or world generation.
- The pre-world host app coordinates ephemeral lobby configuration and game-seat mapping; trusted Firebase Functions remain authoritative for remote room membership and invites. On start, validate and atomically transfer the approved roster/seat mapping and aggregate configuration to one authoritative Worker. After start, the existing Worker campaign authority takes over; avoid two permanent sources of truth.
- Guests join by invite, select an available seat, and edit only their own culture, country/realm identity, ruler/dynasty/banner choices, readiness, and local preferences. Hosts edit world type, seed, starting conditions, scenario, victory, and other global settings. Guests see those global fields read-only.
- Validate every name, enum, seat, and configuration on the host/trusted control plane, not only in the UI. Bound text and use safe DOM rendering. Negative tests must prove a guest cannot alter host fields or another player's profile.
- On start, generate exactly one host world from the approved aggregate config, map pre-world seat IDs to realm IDs deterministically, preserve each player's choices, send visibility-filtered snapshots, and lock the roster. Cancel/leave/back flows must tear down channels and pending operations cleanly.
- Preserve saved-campaign resume and single-player creation. Version the lobby/session protocol and migrate any persisted roster/schema changes.

**Exit gate:** a probe proves no world `init`/generation occurs before host start; host+two-guest lobby tests prove independent profiles, read-only global settings, readiness, correct seat/realm mapping, and one authoritative world. forged-field and stale-start tests pass.

## 6. Milestone 3 — Per-client visual settings

Extend the existing local settings system with versioned validation/migration, low/medium/high/ultra/custom presets, live apply, reset defaults, and reduced-motion support for:

- Unit animation visibility/quality.
- Settlement interior and exterior detail/LOD.
- Shadows, particles, post/effects, clouds, and precipitation density.
- Visual day/night lighting behavior and visual season-transition smoothing.
- Terrain detail, pixel ratio, FPS cap, UI scale, audio, language, and accessibility options already present.

Rules:

- Each client stores and sees only its own settings in online and single-player modes.
- Turning off rain/snow changes particles only; authoritative weather continues. Fixed/disabled visual night lighting does not stop `world.tick` or the calendar. Visual season smoothing does not change `seasonOf()` or simulation weather. Unit animation settings never change movement, combat, or AI timing.
- Do not write these preferences into shared world/lobby state or another player's save.
- Prove with identical seeds and command sequences under different local settings that authoritative world hashes and gameplay outcomes remain identical. Presentation-only diffs are allowed; simulation diffs are not.

**Exit gate:** settings persistence and guest-menu probes pass, TR/EN text is complete, real browser checks cover live changes and reloads, and the visual-settings determinism probe passes.

## 7. Milestone 4 — Construction orders, roads, bridges, and royal couriers

### 7.1 Building/order system

- Write an ADR and a versioned schema for settlement placement, city interior/exterior construction mode, and routed road/bridge orders. Reuse existing data/balance definitions and `heroOriginProvince()` semantics; document the king/capital origin rule instead of inventing a second one.
- In map construction mode, let the player choose A, optional ordered via points, and B. Preview route, terrain, crossings, ownership, and cost before confirmation. Preserve the sequence A → via 1 → … → B.
- A royal courier carries the accepted order from the documented king/capital origin to A and then through each waypoint. On each arrival, revalidate current ownership/controller, route terrain, water crossing, funds, and duplication; construct exactly the next segment once. Use order ID + segment index for idempotency.
- Validate before charging. Failure must not debit funds or emit success. Emit a structured per-segment result with a readable reason. Completed earlier segments remain; later segments follow the explicit default fail-fast rule unless the user changes it.
- Authorize guest orders both at issuance and execution on the host. Save/load mid-route must resume the same order without duplication; increment the save version and add migration.

### 7.2 Network and rendering integrity

- Create canonical road-segment and bridge-crossing keys with documented spatial tolerances in the appropriate config/balance module. Reuse, merge, split, or upgrade existing infrastructure instead of stacking duplicates. Simultaneous identical orders need a deterministic tie-break.
- Replace length-only delta detection with content revision/hash detection so same-length edits, removals, and replacements replicate. Replace append-only renderer synchronization with a real add/update/remove diff.
- Render one authoritative geometry per road/crossing, with a single height/polygon-offset policy. Test overlapping routes, shared bridges, intersections, upgrades, and camera angles for z-fighting and sharp stacked layers.
- Replicate dynamic construction through host-side per-realm visibility filtering. Own construction remains visible; foreign construction must not leak hidden territory or routes. Fix the currently empty guest dynamic road/bridge projection rather than bypassing fog.

### 7.3 Royal-order delivery semantics

- Separate royal orders from tax/trade courier interception rules. Do not make every courier invulnerable or remove ownership checks. Define the guarantee as “an accepted royal order is never silently lost and always reaches an explicit delivery/execution result.”
- Accepted royal couriers must not be randomly despawned by the ordinary interception roll. Use deterministic rerouting for changing conditions. If no route or target is valid, surface a typed failure rather than pretending delivery or execution succeeded.
- Return per-task results from arrival handling; never emit a blanket success after a failed `constructRoad`/`constructBridge` call.

**Exit gate:** tests cover duplicate clicks/retries, two identical orders in one tick, via ordering, ownership loss en route, insufficient funds, no path, bridge reuse, save/load mid-route, guest authorization/fog, content-only delta edits, and deterministic hash/benchmarks. Real screenshots show no duplicate stacking or z-fighting.

## 8. Milestone 5 — HUD and icon redesign

- Audit the existing plan 0002, `src/ui/design/*`, design plates, and current HUD before changing them. Preserve working selector subscriptions and diff updates.
- Produce a design proposal first: information hierarchy, curved/ornate grand-strategy chrome, original icon set, design tokens, states, and responsive layouts. Use Figma only if the user supplies an authorized file reference; never invent a file key or claim access to an unprovided file. Otherwise keep the design repo-local.
- Export and optimize approved static assets into the repository with license/provenance records. Follow the no-runtime-generation asset gate.
- Implement in vertical slices: dynasty/realm cluster, time/speed/map controls, minimap, notifications/drawers, context panels, then dialogs/menus. Do not rewrite every panel in one unchecked commit.
- Support TR/EN text expansion, keyboard focus, accessible names, contrast, color-blind-safe state cues, reduced motion, desktop sizes, and phone portrait/landscape safe areas.
- Capture real before/after browser screenshots where available. Record HUD rebuild counts, bundle size, and rendering performance. Gameplay hash and command behavior must remain unchanged.

**Exit gate:** design and UI probes, `hudprobe`, asset/scene checks, i18n, architecture, full verification, and visual review pass. Any unrun real-GPU/browser check remains explicitly open.

## 9. Milestone 6 — Real-world 1200 scenario system

Treat this as a separate large content/engine program, not an evening add-on to destabilize Milestones 1–5.

- Write an ADR and versioned scenario schema covering map geometry/projection, provinces, realms, borders, capitals, cultures, dynasties, rulers, heirs, advisers/bailiffs, start date, and scenario metadata. Add main-menu and host-only multiplayer scenario selection; guests see the selection read-only.
- Use licensed, versioned real-world geographic data and offline repository assets. Record projection, attribution, licenses, source URLs, retrieval date, and transformations. Do not fetch runtime map/history data from third parties.
- The existing `START_YEAR = 1200` is only a calendar constant, not a historical scenario. Define the exact default start date explicitly (1200-01-01 unless the user specifies otherwise).
- Every historical entity needs a stable ID and source/confidence metadata. Represent disputed borders, unknown heirs, and uncertain offices as unknown/disputed; never fill gaps with plausible-sounding inventions. “Exactly like 1200” must be reported as source-limited historical reconstruction, not guaranteed fact.
- Build one complete, sourced, playable regional vertical slice first and document why it was selected. Then provide a coverage matrix for the eventual global dataset: every required realm, dynasty, ruler, heir, and adviser either sourced or explicitly marked unknown.
- Validate references, dates, duplicate IDs, map/realm alignment, save migration, deterministic generation, multiplayer redaction, TR/EN/original names, and asset licenses. Global scenario completion requires the full coverage matrix, not a selector with partial data.

**Exit gate for the first slice:** scenario validation and determinism probes pass, the slice is playable solo and in the pre-world lobby, sources/licenses are reviewable, and unsupported global coverage is clearly labeled incomplete.

## 10. Verification and reporting discipline

1. Add focused probes such as `sessionResilienceProbe`, `preWorldLobbyProbe`, `guestPauseMenuProbe`, `visualSettingsDeterminismProbe`, `constructionOrderProbe`, `roadGeometryProbe`, and `scenarioValidationProbe`. Register them in `scripts/verify.sh` through its real exit-code-preserving helpers.
2. Run targeted probes while iterating, `npm run verify -- --fast` for intermediate checkpoints where appropriate, and full `npm run verify` before every commit as required by `AGENTS.md`. Install/root and Functions dependencies reproducibly when needed.
3. Run Firebase emulator tests for control-plane/rules changes. Emulator success is not live Firebase, Internet, NAT, or TURN evidence.
4. For Milestone 1 release, exercise two physical browsers/devices through Internet signaling at 1× for the reported one-to-two-month game interval, plus forced ACK loss, reload, background/restore, offline/online, and reconnect during resync. Accelerated simulations can supplement but not replace a real-time soak. Test separate networks/NATs before claiming general Internet readiness.
5. Record intended determinism changes separately from accidental ones. Settings and HUD work must not change gameplay hashes; construction/courier mechanics require reviewed benchmarks.
6. End each milestone with this report:

```text
Milestone:
Status: done / partial / blocked
User requirement and acceptance criterion:
Root cause and evidence:
Changed files and atomic commits:
Tests actually run, with real exit results:
Real-browser / physical-network evidence or explicit limitation:
Determinism / balance / bundle effects:
Remaining risks and exact next action:
```

7. If time runs out, finish and verify the highest-priority stable slice rather than starting cosmetic or global-content work over broken networking. Never label the whole program complete while any acceptance gate remains open.

## 11. Stop and escalate only for genuine boundaries

Stop and ask the user before proceeding if a real secret is exposed, a required change violates deterministic/layer contracts, the proposed fix needs a dedicated server/host migration/public matchmaking/persistent accounts, historical source licensing is unclear, or a product default above must change. Ordinary implementation defects should be reproduced, fixed, tested, and documented without unnecessary interruptions.
