# Active Status

> This file is the **living** record: it is updated at the end of every phase/step. A new session or
> agent reads this first, then moves to `AGENTS.md` and the relevant skill file.

**Last updated:** 2026-12-09
**Active phase:** Phase 4.1 multi-peer LAN hosting builds on the geometry/bootstrap and restricted guest-command slice. The host creates separate invites under one shared session for up to five guests; each peer receives an independent realm, session port, delta cursor, save routing and disconnect cleanup. The Worker returns a host-provided rejection reason when the roster is full or no realm is available. The in-memory multiplayer probe passes 81 checks, including five-invite capacity, peer routing/removal, save-result routing and both rejection reasons. `npm run multiplayerbrowserprobe` passed with three separate headless Chromium processes (one host, two guests): both guests received map data and a host-accepted move. This remains a partial session slice, not a complete LAN campaign or a physical-device/Chrome-Edge matrix. Do not mark the Phase 4.0 Worker lifecycle gate complete; camera/QR behavior and real-Worker lifecycle/disconnect checks remain pending.
**Branch:** `arena/05cc9a88-sovereign`
**Save format:** v9 — `WORLD_VERSION` references the shared `CURRENT_SAVE_VERSION`.
**Documentation language:** every instruction and documentation file is English, including code comments
and the skill contracts. The only Turkish text in the tree is the `tr` locale
(`src/shared/i18n/locales/tr.ts`) and the Turkish name tables (`src/shared/util/names.ts`) — both are game
content, not documentation.

---

## Phase status

| Phase | Scope | Status | Gate |
|---|---|---|---|
| 0 | AGENTS.md, skills, ADR, verify/determinism/arch, baseline | ✅ **Complete** | `verify` PASS |
| 1 | Data & balance extraction (registry, `data/`, `content/balance/`) | ✅ **Complete** | hash `7e6ce0bb…` unchanged |
| 2 | Directory/layer refactor (shared, render, worker bridge, shim removal) | ✅ **2.1–2.9 complete** | `verify`, determinism, architecture, migration and battle-resume probes PASS · [benchmark 0021](../benchmarks/0021-phase2-worker-bridge.md) |
| 3 | 5 gameplay moves + P1 | ✅ **3.1–3.9 complete**; follow-ups 0018–0020 delivered | `verify` + benchmarks 0003–0009 |
| 4 | LAN-first WebRTC multiplayer, online-ready architecture | 🧪 **4.0 partial; 4.1 multi-peer slice active; 4.2 foundation only** | Five-guest invite/session path, 81 in-memory checks and three-process/two-guest WebRTC smoke pass; full Worker lifecycle gate, lobby/realm selection, authoritative per-realm visibility, reconnect and complete campaign remain open · [plan](../plans/0005-multiplayer.md) |

## Phase 0 outputs

| File | Purpose |
|---|---|
| `AGENTS.md` | Binding contract: layers, determinism, standards, verification |
| `.agents/skills/balance-and-simulation/skill.json` | Harness usage + KPI table + protocol |
| `.agents/skills/architecture-boundaries/skill.json` | Decision tree, data flow, move procedure, arch rules |
| `.agents/skills/data-driven-assets/skill.json` | Unit/building/event/balance addition flow, registry, save migration |
| `docs/adr/0001…0006` + README | UI model, shared direction, data/balance split, system registry, determinism |
| `docs/benchmarks/0001-phase0-baseline.md` | Reference KPIs and the phase gate checklist |
| `docs/plans/0001-architecture-orchestration.md` | The approved four-phase plan |
| `scripts/verify.sh` | Single verification gate |
| `scripts/architecture-check.sh` | Layer/determinism/i18n/size audit (tests itself) |
| `scripts/determinism.ts` | Same seed → same world (a failing gate) |
| `scripts/reloadprobe.ts` | Save → resume in a separate process is equivalent |

### Verification commands (new)

```bash
npm run verify             # full gate: types, build, arch, boot/scene smoke, determinism, balance + probes
npm run verify -- --fast   # typecheck, build, arch, UI/multiplayer probes, boot/scene smoke, determinism
npm run arch               # layer audit only
npm run multiplayerprobe   # LAN diagnostic plus in-memory multi-peer snapshot/delta/geometry/command/save probes
CHROMIUM_PATH=... npm run multiplayerbrowserprobe # optional three-process smoke (host + two guest browsers)
npm run determinism        # same seed twice, different seed once (default 5 years / 123456)
```

> The `simprobe` script name was corrected: `tsx scripts/siegeprobe.ts` (the file is `siegeprobe.ts`,
> the command is `simprobe`).

---

## Open risks / known issues

| # | Risk | Status | Planned fix |
|---|---|---|---|
| R1 | `WarCouncil.sessions` and `CombatResolver.startOrg` were module state | **Closed (Phase 2.8)** — council sessions and active-battle opening organization are serialized in `WorldState`; a fresh-process mid-battle resume preserves the shattered verdict | v8 → v9 migration and `battleresumeprobe` are mandatory in `verify` |
| R2 | `types/protocol.ts` → `engine/sim/WorldState` reverse dependency | **Closed (2.1)** | — |
| R3 | `ClientWorld` in the wrong layer (`engine/render/`, zero three.js) | **Closed (2.3)** | — |
| R4 | HUD did a full DOM rebuild at 4 Hz | **Closed (2.5)** — clock/mode/drawer moved to selector subscriptions; 60 ticks → 0 panel rebuilds | `hudprobe` counts it |
| R5 | `shared/util/names.ts` `rollName()` uses `Math.random` | **Accepted** (UI-side name dice only; the simulation never calls it) | ADR-0005 allowlist |
| R6 | Save/world version constants had drifted (`WORLD_VERSION` 7 vs migration version 8) | **Closed (2026-12-09)** — engine version now derives from `CURRENT_SAVE_VERSION`; `migrateprobe` asserts the constants and new-world version agree | Keep the migration probe in `verify` |
| R7 | Balance constants still inside system files (12 locations) | **Closed (Phase 1)** | — |

## Staging preview QA observations (2026-12-09)

The user reported the following visual issues while reviewing the Vercel staging build. They have not yet
been reproduced or fixed; browser, device, and viewport details were not provided.

- **UI-QA-01 — Civilization names:** civilization name labels render as purple/black box-like characters
  and are unreadable. Reproduce and investigate the text/glyph rendering so all names are legible.
- **UI-QA-02 — Info panel position:** the info box for city, battle, region, and related details appears in
  the upper-left; the expected position is the lower-left. Reproduce and correct its placement without
  obscuring content.

## Phase 1 outputs

| File | Scope |
|---|---|
| `src/data/{registry,units,cultures,buildings,edicts,doctrines}.ts` | every game definition + boot validation |
| `src/engine/content/balance/{ai,siege,economy,supply,difficulty,victory}.ts` | every balance constant |
| `docs/benchmarks/0002-phase1-data-extraction.md` | proof of hash + KPI equality |

Details and the shim list: `docs/benchmarks/0002-phase1-data-extraction.md`.

## Phase 2.8 completion

`WorldState.battleStartOrg` now stores the opening organization for every participating army, keyed by
army id. `CombatResolver` records it when a battle starts or a reinforcement joins, then clears it when
an army leaves battle or is removed. Council sessions remain in `world.councils`.

Save format v9 adds the field. The v8 → v9 migration backfills active battles from each army's current
organization—the old format did not retain the original value—and leaves idle armies untracked.
`scripts/battleresumeprobe.ts` starts a real battle, joins an attached low-organization reinforcement,
saves before the decisive round, and compares continuation against a fresh Node process. Both paths
produce the same world hash; the reinforcement is overrun as shattered and all baseline entries clear.
The canonical `advance.ts` system order is unchanged.

Phase 2.7 remains complete: `workerEntry.ts` owns worker plumbing,
`engine/bridge/{commands,delta,sandbox}.ts` own the message boundary, and
`registry/systemRegistry.ts` is the sole ordered system registry.

## Next roadmap step

Phase 4 scope is confirmed: LAN-first WebRTC in a host-authoritative star, current desktop Chrome/Edge
first, real-time with host-controlled pause/speed, 2–6 separate realms, and host-side fog filtering. The
host browser runs the match; no Node simulation host or host migration. Single-player Worker play stays
unchanged.

Scoring accumulates during a host-configurable preparation phase (default 10 in-game years); afterward,
the first realm or alliance to target wins, with no hard time cap. Capitals and map-defined objectives
score equally per in-game year; permanent losses against non-allied AI or human enemies score by unit
value, while allied losses do not. Active human allies pool all current points and their target scales
linearly with member count. Presets suggest a target, while the host can adjust preparation and target
separately. A one-game-year, host-configurable cooldown follows any alliance exit and blocks joining or
forming another alliance. AI may be a diplomatic ally but does not enter the score pool.

Players choose available realms and the host may reassign them; the roster locks at match start, with
reconnect only for seated players. Guests may request saves, and the host autosaves every five real-time
minutes. Guest disconnects leave the clock running; AI takes over after 60 seconds, and host approval is
required to reclaim the realm. LAN invites prefer QR with copy/paste fallback; online play adds signaling
only.

Phase 4.0 remains open: the main-menu LAN diagnostic exchanges versioned manual offer/answer data,
validates a direct reliable DataChannel handshake and sends test pings; it does not start a match or send
game state. The user reports that the handshake test passed. The exact device/browser matrix was not
recorded; secure-origin, QR/camera and host Worker lifecycle checks still need confirmation. The sandbox
has no installed Chrome/Edge executable. A temporary headless Chromium was later provisioned with its
runtime libraries; its localhost secure context and separate-process host/guest WebRTC smoke passed, but
this is not a supported-browser/device matrix.

Phase 4.1 has a worker-owned multi-peer snapshot path, ongoing per-peer delta replication and live
Game/UI host and join flow. `HostSessionBoundary` handles up to five versioned guest joins, immutable
peer-to-realm assignment, bounded snapshot/delta transfer and exact snapshot/delta ACK gates.
`workerEntry.ts` accepts opt-in session start/frame/stop requests and broadcasts each guest-projected
update only after that peer's snapshot ACK; delta sequences advance on exact per-peer ACK, with a
fresh-snapshot rebase after delta failure. `LanDataChannel` implements the shared session-frame port;
`HostGameSessionClient` reuses one Worker session for the host's links and routes each peer's frames to
its own port. `LanHostInviteManager` creates one DataChannel offer per guest under that same session ID,
with a five-guest cap; failed/closed host links are removed independently and the Worker receives a
peer-scoped disconnect request. A host can start from the New Game wizard or Pause menu; guests join
from the main menu. The original single-player Worker route remains separate.

After snapshot ACK, the host now sends bounded gzip/base64 geometry frames with the original map seed
and starting ownership map removed/replaced. The guest checks identity, ordering, size, checksum and
geometry structure, restores typed arrays, reconstructs `GeoCore`, and installs it through
`SceneManager.loadGeometry`. The in-memory probe also exercises the compressed round-trip, corruption
rejection and reconstructed province lookup. A separate-process Chromium probe now verifies actual
WebRTC snapshot and geometry transfer plus guest map readiness. It does not measure browser memory or
backpressure, and is not a physical-device or Chrome/Edge release test.

The first command path is restricted to `move`, `stop`, `stance` and `order` for the assigned realm.
Commands carry per-peer sequence numbers, are queued by the Worker until its next loop boundary, and are
checked against current host-owned armies/targets before application. ACK/reject frames are sequenced;
host-only pause/speed, save/load, sandbox and unsupported commands are not accepted from guests. The
assigned realm is excluded from AI while seated and returns to AI when the session stops. Economy
recalculation applies player-side difficulty modifiers immediately on seat transitions; AI attack grace
also recognizes a nonzero human-controlled realm. Diplomacy now leaves peace/treaty proposals to any
human-controlled recipient pending, skips human seats during AI coalition recruitment/activation, and
rejects direct vassalization of human targets. War-call and conquest event severity also recognizes a
guest-controlled realm without changing host severity. Guests still cannot answer offers or issue
diplomacy commands in the restricted command slice. The world starts with the host at realm 0; full
viewer-specific event presentation and victory/defeat semantics remain broader Phase 4.2 audit items.
The guest map view hides unsupported interactive panels; it is not a complete campaign UI.

`GuestStateProjection` still fails closed: only the assigned realm's private state and fully controlled
provinces are sent; foreign private values, foreign entities, battle/siege records, event history,
ownership history and dynamic geometry are omitted or redacted. Current weather kinds are public, but
change deadlines are hidden; host-local defeat status is omitted while public match outcomes are rebuilt.
This is not the planned per-realm current-vision/last-known fog model. Up to five guests can join when
realms are available, and the next unclaimed realm is assigned automatically; lobby selection and host
reassignment are not implemented.

The in-memory multiplayer probe routes peers through the host and guest adapters, a fake Worker
dispatcher, the real session boundaries and paired ports. It covers welcome, independent realm assignment,
six-seat capacity, per-peer snapshot/delta integrity and ACK gates, privacy projection, geometry decoding
and `GeoCore` reconstruction, AI/diplomacy assumptions, authorized command sequencing/ACKs, queue limits,
host-owned guest saves, peer-scoped save-result routing, disconnect requests, all-five invite creation and
cleanup, and host-provided `session-full` / `realm-unavailable` rejection reasons. Guest save requests are
single-flight per peer; the host saves to its autosave slot and returns the matching result. Host autosave
runs every five real-time minutes. `npm run multiplayerprobe` passes 81 checks.

The optional `npm run multiplayerbrowserprobe` starts a temporary Vite server and three separate
Chromium processes (one host and two guests). It passed secure-origin offer/answer WebRTC, two independent
guest seats in the same host session, map geometry delivery to both guests, and host-accepted moves from
both peers (sequence 1 each, three armies each), with no browser errors. Run with `CHROMIUM_PATH` pointing
to Chromium; this environment also needed `LD_LIBRARY_PATH=/tmp/al2023/lib`. The browser probe remains
outside `npm run verify`, which must stay portable and not require a browser binary. The latest full
`npm run verify` passed all 25 steps: build 3,103.81 kB (1,016.68 kB gzip), determinism hashes
`87c865124623331f` (same seed) and `ce97b61b338b3a0d` (alternate seed). These gates do not establish the
supported Chrome/Edge/device matrix, real-Worker lifecycle/disconnect gate, or a complete campaign.

Phase 4.2 is only partially started: complete command families and actor-context audits remain, as do
per-realm visibility and last-known state. The five-guest separate-invite/shared-session path is now
implemented and validated, including per-peer routing, saves, link removal and full/no-realm rejection;
this is not the broader roster/lobby or campaign gate. Phase 4.3 remains partial: guest save requests and
host-owned five-minute autosave work, while lobby/ready state, player-selected realms and host
reassignment, roster locking, reconnect/grace and campaign-level shared-save/resume remain open. Phase
4.4 has no online signaling rendezvous or STUN/TURN configuration. Phase 4.0's diagnostic handshake is
user-reported, but the exact browser/device matrix was not recorded; QR/camera and real-Worker
lifecycle/disconnect checks remain open. Numeric scoring sites/presets and battle balance remain
product/balance work. See
[`docs/plans/0005-multiplayer.md`](../plans/0005-multiplayer.md).

## Decision log (summary)

- **A** (UI): imperative + `ui/state` diff subscriptions; new panels in React → ADR-0001
- **B** (scope): full move → plan §2.2
- **C** (aliases): `@shared/@data/@engine/@render/@ui` → ADR-0002
- **D** (shims): kept through Phase 1, deleted in Phase 2.9
- **E** (determinism): a **failing** gate → ADR-0005
- **F** (`types/`): removed entirely in Phase 2.9


## Phase 2 progress (complete)

| Step | Status | Note |
|---|---|---|
| 2.1 `shared/` + breaking the cycle | ✅ | `types/` → `shared/types/`, `WorldState` type → `shared/types/worldState.ts`; arch allowlist deleted |
| 2.2 `util` + `i18n` → `shared` | ✅ | `shared/util/{math,names}.ts`, `shared/i18n/`; i18n is DOM-free (`document.lang` set in the app layer) |
| 2.3 `ClientWorld` → `engine/bridge/` | ✅ | wrong layer fixed |
| 2.4 `render/` layer | ✅ | `render/{scene,assets,camera,audio}`; `engine/render` removed |
| 2.5 `ui/state` store + HUD diff | ✅ | `ui/state/{store,uiState}.ts`; HUD clock/mode/drawer on selector subscriptions (`hudprobe`) |
| 2.6 `app/` (Game split, input) | ✅ | `game/`+`persistence/` → `app/`; selection rules in `app/input/selection.ts` |
| 2.7 worker + registry split | ✅ | `workerEntry.ts`, `bridge/{commands,delta,sandbox}.ts`, and `registry/systemRegistry.ts`; deterministic hash unchanged at `8e048d81fa2dd252` |
| 2.8 module state → WorldState | ✅ | `world.councils` and `world.battleStartOrg` are persisted; v8 → v9 migration and fresh-process battle-resume probe pass (R1) |
| 2.9 shim cleanup | ✅ | `src/types/` removed; layer gate is mandatory |

The 2.7 refactor preserved the 5-year hash `8e048d81fa2dd252`. The 2.7/v8 closeout hash was
`b0a82208eff90ac6` after aligning `WORLD_VERSION` with the shared v8 migration format. Phase 2.8 then
added the persisted field and advanced new worlds to v9; the current 5-year hash is `87c865124623331f`
(repeatable), with alternate-seed hash `ce97b61b338b3a0d`.

## Phase 3 progress

| Step | Status | KPI |
|---|---|---|
| 3.1 AI army demand + regiment reinforcement | ✅ | 47→74 armies, 3.4k→29.8k soldiers; also pathfinder 184s→8.3s |
| 3.2 War cycle + conquest | ✅ | ownerChanges 0→46 over 60 years, war 0→continuous; peace thresholds relaxed |
| 3.3 Siege cycle | ✅ | ownerChanges 0→58 over 30 years, completed sieges 0→15; rebel suppression added |
| 3.4 Victory conditions | ✅ | throne y5 free → y15.5 (free city + 15 years), sovereignty y19 → y32.7 (leadership requirement), conquest measurable |
| 3.5 Divan + HUD diff | ✅ | AI opens a Divan (tax/build/recruit), troop supply tied to manpower (59.5k→23.1k), HUD 4 Hz full rebuild → diff patch |
| 3.6/3.7 Peace recovery | ✅ | devastation/unrest fall in peacetime, prosperity and manpower return |
| 3.8/3.9 Pacing | ✅ | truce 1080→360 days, manpower refill 4.5%→7%; battles 6→115, manpower 4-8%→60-90% |


---

## Phase 3 summary (complete)

| Step | What was done | Measurable result |
|---|---|---|
| 3.1 | AI army demand tied to war/treasury, reinforcement into an existing regiment | 44 → 74 armies, 3.4k → 29.8k soldiers |
| — | `Pathfinder` component index (side finding) | 30-year sim **184 s → 8.3 s** |
| 3.2 | War gate tied to aggression, peace thresholds | ownership changes 0 → 46 over 60 years, war continuous |
| 3.3 | Siege cycle: order completion, radius, grace, rebel suppression, local threat | ownership changes 0 → 58 over 30 years, completed sieges 0 → 15 |
| 3.4 | Throne = independent free city, sovereignty needs leadership | throne y5 (free) → y59.7 · sovereignty y19 → y40.7 |
| 3.5 | Divan automation + troop supply tied to manpower + HUD diff | soldiers 59.5k → 23.1k, HUD 4 Hz full rebuild → patch |
| 3.6/3.7 | Peace recovery (devastation/unrest/prosperity/manpower) | rebels 8 → 2, unrest 18.3 → 4.8 |
| 3.8/3.9 | Truce 1080 → 360 days, manpower refill 4.5% → 7% | battles 6 → 115, manpower 4-8% → 60-90% |
| 2.9 | Phase-1 shims deleted, `shared/types` → `data/` banned | determinism bit-for-bit identical (`696f872e…`) |
| 2.8 | Council sessions and battle-opening organization moved into `WorldState`; save version v9 | v8 → v9 migration and fresh-process mid-battle resume probe pass; low-org reinforcement retains the shattered verdict |
| 2.7 | Canonical scheduler plus worker/bridge split (`workerEntry`, delta, commands, sandbox, system registry) | worker and harnesses share the order; hash unchanged by the refactor (`8e048d81…`) |
| 2.6 | `app/hotkeys.ts`: the keyboard resolver is a pure function, `Game` only applies the intent | `hotkeyprobe` 19 checks, `verify` 10 steps |
| 2.6b | `game/` → `app/`, `persistence/` → `app/`, selection rules in `app/input/selection.ts` | 2 real selection bugs fixed; `selectionprobe` 23 checks |
| 2.5 | `ui/state/{store,uiState}.ts`; HUD clock/mode/drawer on selector subscriptions | 60 ticks → 0 panel rebuilds (`hudprobe`) |
| 2.10b | Difficulty multipliers actually applied; `peaceRecoveryDays` + `lastWarTick` (save v4→v5) | unrest 4.8 → 2.3, rebels 7 → 3, `verify` 15 steps |
| 2.10 | Boot resilience: typed `RenderInitError`, `FatalScreen` (TR/EN), `FrameLoop`, `attempt()` on teardown | readable screen instead of a blank one when WebGL is missing; `verify` 12 steps (4 boot modes + 11 `FrameLoop` checks) |
| 2.11 | Siege lock-up: besieger presence is the single source of truth, one-shot `graceDays`, `claimantRealm` hand-over, `siegeLift`; `process.env` out of the engine (save v5→v6) | worst frozen province **1,131 days → 3.9 days**; completed sieges over 15 years **0 → 108**; `verify` 16 steps · benchmark 0015 |
| 2.12 | Runtime generation removed from the Asset Factory (ADR-0006): models in `assets/kits.ts`, text in `assets/font.ts`, heraldry in `heraldry.ts` SVG, one `banner.png` | `dist` **3.20 → 2.76 MB**; runtime canvas **0**; `assetprobe` 10 + `scene smoke` 12 checks; `verify` 18 steps · benchmark 0016 |
| 2.13 | River crossing: water is a barrier, crossings are places (`crossing`), march hijack gone, `MARCH_MAX_*` single source, save v6→v7 | reachable province pairs **84.99% → 100.00%**; routes crossing a deep river without a crossing **5 → 0**; hijack **3/22 → 0/22**; `rivercrossingprobe` 7 checks; `verify` 19 steps · benchmark 0017 |
| R-0018 | Coastline: the sea ends at the true waterline, beach distance-based; `Coastline.ts` is the single source | coastline error **9.58 → 2.19 m**; water above land **0**; coverage **4,782/4,782**, overflow **0**; river ribbon overflow **85.6% → 8.3%**; `scene smoke` 5 coastline checks; `verify` 20 steps · benchmark 0018 |

### 2.13 note

- **A river is now a barrier and a crossing is a place.** A deep river with no bridge and no ford
  blocks an army; there are fords (8), bridges (2) and ferries (18) where needed. Fords are placed at
  natural narrow points first, then `repairCrossings()` connects every remaining cut-off region to the
  mainland with **at least one new crossing** — reachability is a rule, not a heuristic.
- **A march is no longer hijacked by a siege.** An army with a route does not get converted into a
  siege just because it passes near an undefended enemy seat (`isPassingThrough`). This was the real
  cause of "the army is stuck at the river" (castles ~30 units apart, hijack radius was 16).
- **Seats are where armies can walk.** 6 province seats sat on peaks above 70 m (one on a filled
  city); `MARCH_MAX_SLOPE`/`MARCH_MAX_HEIGHT` are now the single source and `chooseSeat` honours them.
- Call sites: `Pathfinder.findPath` (lazy repair for queries off the road), `WorldGenerator` (once,
  after the road/bridge phase). Detail: benchmark 0017.

### 2.11–2.12 notes

- **Siege:** the armies at the foot of the wall are now the sole owners of the "under siege" state.
  `a.siege` is only a hint; `claimantRealm` picks the realm that deserves the siege, and if nobody does
  it is removed with a `siegeLift` event. A province stays army-less for at most `graceDays` (3 days);
  that is the ceiling measured across a 30-year sim.
- **Assets:** the render layer builds no meshes and paints no textures. `scripts/assetprobe.ts` and
  `scripts/smoke/scene.ts` enforce this permanently; `architecture-check.sh` guards the same contract
  with two new rules (`assets-not-generated`, `assets-no-canvas`). Detail: ADR-0006, benchmark 0016.

### Current gameplay snapshot

The latest full gate after the tax-caravan delivery measured the 30-year / seed `123456` world at:

- 99 armies, 82 idle, 53 rebel armies; 30 occupied provinces.
- End-state world treasury: 558,148 gold; average prosperity 38.6; average unrest 21.2.
- `victoryprobe`: sovereignty at year 65.6, throne at year 15.7, no conquest within 150 years
  (largest realm 157/307 provinces, six realms alive).

These are the post-0020 values. The older Phase 3 timings (sovereignty 40.7 / throne 59.7) predate the
tax-caravan economy and are not the current victory baseline. Benchmark 0020 did not capture victory
pacing, so the new measurements are recorded here for follow-up.

### Known open points

- **Rebel churn:** the 12-year liveness probe saw 29,935 siege starts, 29,834 associated with rebels.
  The 30-year world ends with 53 rebel armies and average unrest 21.2. Review how quickly suppressed
  provinces can rebel again before further balance tuning.
- `conquest` does not complete within 150 years (largest realm reaches 51%); shortening it by raising
  `peaceMaxBorderClaims` or adjusting peace thresholds remains a balance choice.
- `InfoBoxPanel.refresh()` still compares a signature every 0.5 s (Phase 2.5b follow-up).
- `aiWarArmyBonus` is defined but unused; decide whether to wire it into AI recruitment or remove it.
- `bootcheck` does not run a real GPU: shader compilation is skipped on fake GL. If compilation fails
  on real hardware, the app now shows a "3D view is not responding" warning rather than a blank screen.

### Latest validation — 2026-12-09

- `npm run verify`: **PASS, all 25 steps**, including the 81-check multiplayer probe, typecheck, build,
  architecture, bootcheck (4 modes), frame-loop, scene smoke, determinism and all gameplay probes. Build:
  3,103.81 kB (1,016.68 kB gzip).
- `CHROMIUM_PATH=/tmp/chromium LD_LIBRARY_PATH=/tmp/al2023/lib npm run multiplayerbrowserprobe`:
  **PASS** — three separate Chromium processes (host + two guests), distinct guest realms, map delivery
  and one accepted move from each guest, with no browser errors. This is not a Chrome/Edge or device matrix.
- Determinism: `87c865124623331f` on repeated runs; alternate seed `ce97b61b338b3a0d`.
- `migrateprobe`: engine/migration versions match at v9; new worlds start with an empty battle-baseline
  registry; v3 → v9 and v8 → v9 migrations, idempotence and held-tax preservation pass.
- `battleresumeprobe`: a fresh Node process resumed a mid-battle save with identical continuation hash,
  produced the expected shattered overrun for the low-org reinforcement, and cleared all baseline entries.
- The worker/registry split alone preserved the pre-existing hash `8e048d81fa2dd252`; the v8 and v9
  follow-up hashes reflect serialized version/state shape. Details: [benchmark 0021](../benchmarks/0021-phase2-worker-bridge.md).
