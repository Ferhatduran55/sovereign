# Active Status

> This file is the **living** record: it is updated at the end of every phase/step. A new session or
> agent reads this first, then moves to `AGENTS.md` and the relevant skill file.

**Last updated:** 2026-12-09
**Active phase:** Phase 4.4, Firebase-backed invite-only remote multiplayer, is implemented and its backend is deployed; the live-client release gate remains open. Phase 4's LAN campaign foundation remains host-authoritative, supports up to five guests, and preserves the single-player Worker path. Firebase coordinates anonymous identity, room/invite lifecycle, presence, and WebRTC signaling; gameplay stays on peer-to-peer DataChannels. Public matchmaking and host migration remain out of scope. The architecture decision, phase plan and Firebase development skill are recorded in ADR-0007, plan 0006, and `.agents/skills/firebase-multiplayer/skill.json`. The implementation includes member-scoped RTDB rules, Functions, host/guest room orchestration, one-use invite codes/URLs with QR display, reconnect/resume, retry/leave, and LAN fallback. The Windows Auth/RTDB/Functions Emulator probe passed 20 checks, and Firebase RTDB rules plus nine Functions are deployed to `sovereign-c4016` in `europe-west1`. The guest panel's empty/invalid-invite Leave-state regression is fixed and covered by the panel/session probes; the latest `npm run verify` passes all 37 stages, including the full balance/determinism stages. The remote invite-panel fix was deployed as `dpl_8ofW73UbMU4EoyR87uxjU797UURU` (commit `689679b`). The later UI-QA-01/02 corrections (alpha-masked realm labels and lower-left contextual inspector) are now deployed to Vercel Production and confirmed READY/PROMOTED as `dpl_DshbFtDrTkqFg6npji2v25qCqPTp` from commit `b0139a5`, at `https://sovereign-mu-puce.vercel.app`. The latest full `npm run verify` passes all 37 stages; the mobile interaction probe passes 26 checks, UI-position and map-label probes pass 11 and 14 checks, the Chronicle event-filter probe passes, and i18n resolves all 348 data-composed labels. The latest realm-label correction fixes inverted glyph UVs, adds a 3× antialiased atlas, and caps long labels to 80% of the realm spine; code probes pass, but a fresh in-browser/phone screenshot is still needed because this sandbox has no compatible Chromium runtime. Live anonymous sign-in, room creation/join, gameplay and physical cross-network behavior remain unverified; current ICE config is STUN-only (`TURN_URLS` empty), so TURN relay/fallback is not ready to claim. Preserve open Phase 4.0/4.3 browser, physical-LAN/camera, Worker-lifecycle, full-campaign and gameplay-e2e gates; do not mark Phase 4.4 complete until production client and real network evidence exist.
**Next in this line:** plan 0007 adds host-scoped connection-quality telemetry — per-seat RTT measured with the existing `ping`/`pong` probes, staleness handling, and a host-only pacing policy that posts ordinary `setSpeed` commands (covered by `scripts/sessionQualityProbe.ts`, 28 checks). Host-roster latency now renders as band labels (`lanGame.quality.*`, `en`/`tr`) fed by a per-seat snapshot, and the host notice appears as a confirmation in both host panels; no Worker, save-format, or wire-protocol change is involved. The production single-file build succeeds (`dist/index.html`, 3,633.42 kB / 1,200.04 kB gzip) and `npm run verify -- --fast` passes all 21 stages.

**Branch:** `arena/8e6c4bae-sovereign`
**Save format:** v12 — `WORLD_VERSION` references the shared `CURRENT_SAVE_VERSION`; migration coverage includes v11 campaign roster credentials and connection-state reset.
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
| 4 | LAN-first WebRTC multiplayer; Firebase invite-only remote sessions | 🧪 **4.0 partial; 4.1 replication implemented; 4.2 broad functional e2e audit open; 4.3 campaign gate partial; 4.4 backend and fixed client deployed, live-client/network gates open** | Full `npm run verify` passes all 37 stages; the mobile interaction probe passes 26 checks, Firebase session and remote-panel probes pass 8 and 7 checks, UI-position and map-label probes pass 11 and 14 checks, the Chronicle event-filter probe passes, and i18n resolves all 348 data-composed labels. Windows Auth/RTDB/Functions Emulator probe passes 20 checks; Firebase RTDB rules and nine Functions are deployed to `sovereign-c4016` in `europe-west1`. The remote invite-panel fix is Vercel Production READY/PROMOTED (`dpl_8ofW73UbMU4EoyR87uxjU797UURU`, commit `689679b`); the separate UI-QA-01/02 corrections are also Production READY/PROMOTED (`dpl_DshbFtDrTkqFg6npji2v25qCqPTp`, commit `b0139a5`), with in-browser visual confirmation pending. Live testing is still required for anonymous sign-in, room creation/join, gameplay, separate-network behavior, and TURN relay. Keep supported-browser, physical LAN/camera, Worker lifecycle, campaign, gameplay-e2e, and network gates open · [Phase 4 plan](../plans/0005-multiplayer.md) · [Firebase plan](../plans/0006-firebase-remote-multiplayer.md) |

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

## Staging / Production UI QA observations (2026-12-09)

The user-reported screenshots confirm both visual regressions at 1568×938 desktop; browser/device details
are not recorded. The source corrections are deployed to Vercel Production as `dpl_DshbFtDrTkqFg6npji2v25qCqPTp`
(READY/PROMOTED, commit `b0139a5`). Code-level probes pass, but this sandbox lacks a compatible Chromium
runtime, so the deployed behavior still needs browser screenshot confirmation.

- **UI-QA-01 — Realm names render as box-like characters:** root cause was a one-channel `RedFormat` glyph
  atlas used as a diffuse color map, which discarded the atlas coverage as alpha and painted opaque tinted
  quads. The fix uses an RGBA diffuse texture with atlas coverage in alpha; unsupported glyphs now use the
  documented `?` fallback. The follow-up label correction maps the atlas baseline/cap in the right direction,
  uses a 3× antialiased atlas, and keeps long names within 80% of the spine. `maplabelprobe` passes 14 checks;
  production screenshot confirmation is pending.
- **UI-QA-02 — Context info panel belongs bottom-left:** the generic design rule `.panel { position: relative }`
  overrode the less-specific `.infobox`/`.citybox` absolute-position rule, leaving context cards in normal
  top-left flow. Anchors now use `.ui-root > .infobox` and `.ui-root > .citybox` selectors so they remain
  absolute at the bottom-left / adjacent city action position. The permanent realm/dynasty HUD was not
  changed. `uipositionprobe` passes 11 checks. Production is updated; visual confirmation is pending.

## Mobile compatibility update (2026-12-09)

- Touch users tap to interact/select; one-finger drags on the map are reserved for army marquee selection and never move the camera. Two fingers pan, pinch-zoom, and rotate; an on-screen toolbar provides army orders, zoom, capital focus, and pause/resume.
- Small/coarse-pointer layouts compact the HUD, reposition contextual panels above the toolbar, constrain dialogs to the dynamic viewport, enlarge touch targets, and respect display cutouts/safe areas. Desktop controls remain available.
- English and Turkish gesture hints describe the tap/drag and two-finger contract. `mobileprobe` passes 26 interaction/layout checks and `maplabelprobe` passes 14 checks, including upright atlas UVs, antialiased glyph coverage, left-to-right orientation, and a clear spine margin. The latest far-zoom label change still needs fresh in-browser screenshot confirmation. No physical-device screenshot or touch QA was possible in this sandbox; verify portrait and landscape on a real phone/tablet before considering mobile visual QA complete.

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

## Phase 4 implementation and verification — 2026-12-09

### Product scope and current implementation

Phase 4 remains LAN-first and host-authoritative: the host browser owns the simulation Worker, clock,
saves and match authority; up to five guests control separate realms. Single-player Worker play is
unchanged. Guests do not receive authoritative hidden state; host migration remains out of scope. LAN
copy/paste does not depend on a relay. Optional Internet signaling is the new Phase 4.4 work and will not
replace the LAN path or carry game state.

Campaign settings default to a 10-year preparation period, an 80-point standard target and a one-year
alliance cooldown. Short/standard/long presets currently suggest 50/80/120 points; the host may adjust
the target, preparation and cooldown. Capitals and the configured strategic objective accrue one point
per control-year, including during preparation. Permanent losses against hostile non-allies score by unit
weight; routed survivors and allied losses do not. Active human alliances pool their full scores and
scale the target by human member count; AI realms never earn multiplayer score or qualify as winners.

### 4.0 — Browser and WebRTC feasibility (partial)

The in-app LAN diagnostic and the separate-process Chromium smoke confirm localhost secure-context
WebRTC setup with manual offer/answer exchange and reliable DataChannels. The latest browser smoke used
three Chromium processes (one host, two guests), joined two distinct seats, readied both, started the
match, delivered both maps and accepted one guest move from each (sequence 1, three selected armies per
move). The probe passed with no browser errors. It exercises localhost only; the supported desktop
Chrome/Edge and physical-device/LAN network matrix, QR/camera behavior and real-Worker lifecycle through
suspension or termination remain unverified. Keep this gate partial.

### 4.1 — Host session and guest bootstrap (implemented)

`HostSessionBoundary` and `workerEntry.ts` keep a single host authority, separate peer ports, per-peer
snapshot/delta builders, exact ACK gates, command sequencing and a fresh-snapshot rebase after delivery
failure. Up to five guests receive bounded guest-projected snapshots/deltas and compressed public map
geometry. The host's original map seed/starting ownership and hidden simulation state are not sent as
geometry. The five-guest cap, peer-scoped save routing, rejection reasons and independent invite cleanup
are covered by `scripts/multiplayerprobe.ts` and the Chromium smoke.

### 4.2 — Authorization and per-realm visibility (implemented; broad gameplay e2e audit remains open)

Guest gameplay commands run at Worker loop boundaries under an actor-scoped realm context, with
host-side ownership/reference validation and sequenced ACKs or rejections. Host-global pause/speed,
save/load, sandbox and lifecycle commands remain host-only. The guest projection sends only its own
private realm, current-vision foreign details, last-known explored ownership and observable events; it
filters armies, sieges, battles, diplomacy, couriers and static geometry. The client renderer consumes
host-projected visibility. Save v12 persists the per-realm current/explored and last-known vision state;
protocol v3 rejects incompatible earlier session frames. Probe coverage is extensive, but not every
permitted gameplay command has an end-to-end browser test, so the wider 4.2 gate is not claimed complete.

### 4.3 — LAN lobby, campaign and resume features (implemented; full campaign gate partial)

The campaign roster is persisted in `WorldState.multiplayer`, not only in transient Worker memory.
Hosts can admit guests before roster lock, choose another live unclaimed realm for a seated guest, and
lock/start only after every connected human seat is ready (or a seat is under AI control). Guests can
select an available live realm and set readiness. After lock, only an authenticated seated peer can
reconnect; new mid-match guests are rejected. A reconnect within the 60-second reservation restores the
same seat directly. After AI takeover, the host may approve control reclaim or keep the seat AI-controlled.
Disconnected seats retain their realm; the shared clock keeps running while the host Worker is active.

Guest save requests are served by the host, and the host autosaves every five real-time minutes. Loading
the host's campaign reuses its saved session ID and roster; transport/readiness flags reset, the campaign
credential and AI ownership persist, and a non-AI seat receives a fresh grace window. The guest's own
opaque resume credential is stored locally and is not placed in SDP offer/answer strings or URLs. It is
sent only in that guest's join control frame and the corresponding welcome frame on that peer's channel.
Host roster credentials are omitted from lobby frames, snapshots, deltas and guest projections; welcome
metadata exposed to guest UI events contains no credential. Save format v12 migration preserves valid
credentials, resets connected/ready/reclaim-pending transport state, and retains the saved AI-control and
roster-lock state.

`scripts/multiplayerprobe.ts` passes 127 checks, including six-seat capacity, guest/host realm selection,
readiness, roster lock, stored-campaign resume, wrong-credential rejection, reconnect grace, AI takeover
and reclaim approval/denial, human-only scoring, objective fractions, preparation gating, alliance pooling
and cooldown, permanent-loss awards, redacted credentials, guest projections, command authorization,
ACK sequencing, saves and transport privacy. `scripts/migrateprobe.ts` verifies v3→v12 and the v11→v12
campaign-roster migration. `npm run i18nprobe` and `npm run arch` pass.

At the Phase 4.3 baseline, `npm run verify` passed all 28 then-current steps. That baseline emitted
`dist/index.html` at 3,170.64 kB (1,036.64 kB gzip); determinism produced `810abe65f36ea6d7` for both
repeated runs and `c8108dc1c1b89b81` for the alternate seed. The current 35-stage result is recorded in
Phase 4.4 above. The optional three-process Chromium smoke passes as described under 4.0. These checks
verify core lobby, replication, commands, scoring, migration and browser movement; they do not prove a
campaign-length 2–6-client run through pause/speed, save/load, guest reconnect and victory. Keep the 4.3
campaign release gate partial until that longer scenario is exercised.

### 4.4 — Firebase invite-only remote multiplayer (in progress)

The chosen control plane is Firebase Auth (anonymous), Realtime Database (ephemeral room/presence/SDP),
and trusted Cloud Functions (room/invite lifecycle, access checks, expiry, optional TURN credentials).
The host browser remains authoritative; the Firebase data plane must never carry game state. Public
matchmaking and host migration remain out of scope. LAN copy/paste stays available when Firebase is absent.

This branch starts from the merged LAN campaign base. The phase plan is [0006](../plans/0006-firebase-remote-multiplayer.md),
the accepted architectural decision is [ADR-0007](../adr/0007-firebase-control-plane.md), and the
implementation contract is [firebase-multiplayer skill](../../.agents/skills/firebase-multiplayer/skill.json).
The implementation includes anonymous Auth, public client config and ICE handling, trusted room/invite
Functions, member-scoped RTDB rules, client presence/signaling, authoritative host/guest peer orchestration,
one-use invite codes and URLs with QR display, lobby/retry/resume/leave UI, and preserved manual LAN and
single-player paths. The guest form now disables Join for blank/whitespace input, permits cancel during
connection setup, and shows Leave only for an established room or an in-progress setup; a failed invite
with no room no longer offers a misleading Leave action. The Firebase session probe passes 8 checks and the
panel regression probe passes 7; the Windows Auth/RTDB/Functions Emulator probe passes 20 checks. Firebase
RTDB rules and nine Functions are deployed to Production in `sovereign-c4016` (`europe-west1`). The fixed
web client is Vercel Production READY/PROMOTED as `dpl_8ofW73UbMU4EoyR87uxjU797UURU` from commit
`689679b`, alias `https://sovereign-mu-puce.vercel.app`. Live anonymous sign-in, room creation/join,
gameplay, and physical cross-network/STUN/TURN behavior remain unverified; `TURN_URLS` is empty, so no
TURN relay is configured. Keep Phase 4.4 open until the real browser/network gates pass; see plan 0006 for
the exact remaining gates.

## Decision log (summary)

- **A** (UI): imperative + `ui/state` diff subscriptions; new panels in React → ADR-0001
- **B** (scope): full move → plan §2.2
- **C** (aliases): `@shared/@data/@engine/@render/@ui` → ADR-0002
- **D** (shims): kept through Phase 1, deleted in Phase 2.9
- **E** (determinism): a **failing** gate → ADR-0005
- **F** (`types/`): removed entirely in Phase 2.9
- **G** (remote signaling): Firebase is an invite/presence/SDP control plane; host-authoritative WebRTC remains the game plane → ADR-0007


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

- `npm run verify`: **PASS, all 25 steps**, including typecheck, build, architecture, the 108-check
  multiplayer probe, bootcheck (4 modes), frame-loop, scene smoke, determinism, gameplay, migration and
  i18n probes. Build: 3,133.55 kB (1,025.88 kB gzip). The i18n call-site allowlist now records the
  incoming-offer province/payment placeholders; `npm run i18nprobe` passes standalone as well.
- `CHROMIUM_PATH=/tmp/chromium LD_LIBRARY_PATH=/tmp/al2023/lib npm run multiplayerbrowserprobe`:
  **PASS** — three separate Chromium processes (host + two guests), distinct guest realms, map delivery
  and one accepted move from each guest (sequence 1; three armies each), with no browser errors. This is
  not a Chrome/Edge or device matrix.
- Determinism: `039dcc23f2a861d3` on repeated runs; alternate seed `e375526b2ce18e78`.
- `migrateprobe`: engine/migration versions match at v10; new worlds start with an empty battle-baseline
  registry and initialized realm vision; v3 → v10 migration and the v8/v9 → v10 vision backfills,
  idempotence and held-tax preservation pass.
- `battleresumeprobe`: a fresh Node process resumed a mid-battle save with identical continuation hash,
  produced the expected shattered overrun for the low-org reinforcement, and cleared all baseline entries.
- The worker/registry split alone preserved the pre-existing hash `8e048d81fa2dd252`; the v8 and v9
  follow-up hashes reflect serialized version/state shape. Details: [benchmark 0021](../benchmarks/0021-phase2-worker-bridge.md).
