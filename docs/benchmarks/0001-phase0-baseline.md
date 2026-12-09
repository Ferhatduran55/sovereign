# 0001 — Phase 0 baseline

- **Date:** 2025-12-08
- **Commit:** Phase 0 close (`docs: record baseline benchmark`)
- **Purpose:** Reference numbers to prove that Phase 1 and Phase 2 **do not change behaviour**.
  Compare against this table after every refactor commit; a difference means a regression.
- **Environment:** Node 22.22.3, `tsx` 4.23.15, a single machine. Durations are approximate.

---

## 1. Determinism

| Test | Command | Result |
|---|---|---|
| Same process, same seed | `npm run determinism -- 5 123456` | **PASS** — run1 = run2 = `7e6ce0bb4e380b16`; a different seed gives `ca45b73e051c6c6e` |
| Durations | — | run1 2272 ms, run2 1773 ms, other 1889 ms (the first run pays JIT warm-up) |
| Save → resume **in a separate process** | `npm run reloadprobe -- --write 2 …` + `--continue 2 …` ×2 | **PASS** — two independent resumes give the same hash `f3e1c36211e8b0d7` (tick 14400) |

> At this Phase 0 checkpoint, module-level state (`WarCouncil.sessions`, `CombatResolver.startOrg`)
> remained a save/load risk scheduled for Phase 2.8.
>
> **Resolution (2026-12-09):** both values now live in `WorldState`; v8 → v9 migration and fresh-process
> mid-battle resume coverage pass. See [benchmark 0010](0010-phase2-save-migration.md).

## 2. Balance KPIs — `npm run simcheck -- 30 123456 normal 5`

| KPI | Value |
|---|---|
| Surviving kingdoms | 6 / 6 |
| Open wars (year 30) | 1 |
| Armies / idle | 47 / **44** |
| Treasury (per kingdom) | 274k – 313k gold |
| Monthly income | +851 … +1229 |
| Soldiers (per kingdom) | 1,393 – 3,960 |
| `manpowerMax` | 3,553 – 9,049 |
| **Army / manpowerMax** | **20% – 45%** (worst: realm 0 → 1393/6252 = 22%) |
| Avg. prosperity / capacity | **55.2 / 93.3** (59%) |
| taxHeat avg. | 5.9 |
| Unrest avg. / above 50 | 1.3 / 7 provinces |
| Occupied provinces | 6 / 307 |
| Total building levels | irrigation 703, roads 677, walls 671, watchtower 640, market 609 |
| Event counter (last 500) | invest 352, rebel 96, siegeStart 18, war 3, peace 2 |
| Sim duration | 30 years ≈ 6.2 s (0.6 ms/day) |

## 3. Siege / conquest — `npm run simprobe -- 15`

| KPI | Value |
|---|---|
| Ownership changes (monthly check) | **4 / 15 years** |
| Max. siege progress | reached 100% (once) |
| **Completed sieges** | **0** |
| `siegeStart` / `siegeEnd` events | 16 / 1 |
| `battle` / `rout` / `overrun` | 8 / 0 / 4 |

## 4. Time to victory — `npm run victoryprobe`

| Victory kind | Result | Comment |
|---|---|---|
| `sovereignty` | **24.2 years**, winner realm 5 (largest at start: 81 provinces) | with no war the ranking is decided at the start |
| `throne` | **5.0 years**, winner realm 5 | the throne is in a starting capital → free |
| `conquest` | **none within 150 years** | `owner` never changed hands |

## 5. Army / siege maths — `npm run armyprobe`

| Measurement | Value |
|---|---|
| Starting armies (kingdom) | 3 armies, 1909 – 2058 soldiers |
| Garrison avg. / max | 289 / 400 |
| Capital siege, 200 strength | 259 days (0.39%/day) |
| Capital siege, 400 strength | 203 days (0.49%/day) |
| Capital siege, 1000 strength | 81 days (1.23%/day) |
| Capital siege, 4000 strength | 35 days |
| AI automatic peace | ws < −22 \| exhaustion > 62 \| war age > 480 days \| ws > 35 |

## 6. Architecture / structure

| Measurement | Value |
|---|---|
| `tsc --noEmit` | 0 errors |
| `vite build` | 3,102 kB single file (gzip 886 kB), ~3.5 s |
| `npm run arch` | **PASS** (0 violations) |
| Layer line counts | shared/types 945, engine 7,461, ui 2,762, app/game 635, i18n 1,612 |
| Largest files | `SceneManager.ts` 1,419, `WorldGenerator.ts` 1,395, `en.ts`/`tr.ts` 766 |
| Delta diffing cost | 0.28 ms/tick ≈ 2.8 ms per sim-second (307 provinces + 18 armies) |

---

## Phase gate checklist (after every commit in Phase 1 and 2)

- [ ] `npm run typecheck` → 0
- [ ] `npm run build` → succeeds, size recorded
- [ ] `npm run arch` → PASS
- [ ] `npm run determinism` → PASS, **hash unchanged** (`7e6ce0bb…` for 5 years/123456)
- [ ] `simcheck` KPIs identical to §2 (±0)
- [ ] `simprobe` §3, `victoryprobe` §4, `armyprobe` §5 identical
- [ ] If anything differs: a justification + a new benchmark file
