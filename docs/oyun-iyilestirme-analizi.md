# Project Sovereign — Improvement Analysis

> I read the code line by line and **measured instead of guessing**: I added a headless test harness that
> runs the same simulation (without the renderer or the worker), and ran it across seeds for 20–150 game
> years. Every claim below is backed by a measurement or a file/line reference.

---

## 0. Short verdict

The game is **technically impressive** (17k lines, zero external assets, deterministic worker simulation,
delta netcode, 8 cultures, war/siege/campaign/Divan systems, complete TR/EN translation). The problem is
not the engine, it is the **closed loop**: many systems do not feed each other. Concretely:

- After 40 game years **no province changes hands** (6 kingdoms, starting borders unchanged).
- 12 sieges start, **0 complete**.
- Kingdoms' treasuries reach 300–470 thousand gold in 30 years, but their armies **do not grow**
  (44/47 armies idle).
- The `throne` victory triggers **in year 5 with the player doing nothing** (in 4/4 seeds the starting
  owner wins).
- The `conquest` victory is unreachable **even in 150 years**.

In other words: **the content exists, the closure does not.** The priority is not "add a new system" but
connecting the existing links. Below, in P0 (broken) → P3 (structure) order, each item has evidence + a
concrete fix + effort.

---

## 1. Measurement infrastructure (added to the repo)

```bash
npm run simcheck    -- 40 123456 normal 5   # years seed difficulty rivals
npm run simprobe    -- 20                   # siege / ownership churn
npm run victoryprobe                        # time per victory kind
npm run armyprobe                           # army/garrison/siege maths
```

`tsx` runs `src/` directly and does not enter the bundle. **After every balance change, looking at these
three numbers is enough:** (a) the share of provinces changing hands in 10 years, (b) completed/uncompleted
sieges, (c) how many kingdoms survive 100 years.

The current baseline (`40y / seed 123456 / normal / 5 rivals`):

| Metric | Now | Reasonable target |
|---|---|---|
| Provinces changing hands / 10 years | ~1% | 8–15% |
| Sieges completed | 0/12 | >70% |
| Kingdoms alive after 100 years | 6/6 | 2–4 |
| Army strength / manpowerMax | 20–45% | 60–80% |
| Treasury / monthly income | 300× | 5–15× |
| `throne` victory | 5.0 years (free) | 25–60 years, contested |

---

## 2. P0 — Broken links (without these the game "is not playable")

### P0-1. Conquest is impossible: a siege only *occupies*, ownership never transfers
- **Evidence:** `CombatResolver.ts:487` writes only `p.controller` when a siege ends. `p.owner` changes
  only inside `DiplomacySystem.ts:68` (peace terms). But peace terms can only demand provinces that are
  *actually occupied* (`AISystem.ts:110`), and the budget is `ws * 0.9`; a city is 20 points, a castle 12.
  → Measurement: 4 ownership changes in 20 years (all four in the same month), 12 sieges started, 0
  completed.
- **Why it is critical:** the main feedback loop of a grand strategy game (war → land → power) never closes.
- **Proposal:**
  1. When a siege completes, mark the province as `controller` **and** start an "occupation timer"; a
     province held continuously for X months (e.g. 6–12) before the war ends transfers to `owner` (a
     simplified version of EU4's "occupied → annexed at peace").
  2. A **war goal** concept at the peace table: 1–3 target provinces are picked when war is declared, `ws`
     is computed against those targets, and the peace demand is limited to the targets.
  3. A "core / claim" field: a `claim` is written when ownership changes; an unclaimed province produces
     more unrest (the existing `loyalty/unrest` fields are ready).
- **Effort:** M (1–2 days). Impact: **highest.**

### P0-2. Siege maths does not fit war duration
- **Evidence:** `armyprobe` output — a capital siege with 200 strength takes **259 days**, with 400
  strength 203 days, with 1000 strength 81 days (`baseDays = 20 + fort*18 + garrison/25`,
  `CombatResolver.ts:471`). Meanwhile the AI auto-peaces at `war age > 4800 ticks (=480 days)`
  (`AISystem.ts:108`) **and** sends its armies elsewhere while a siege is running (`summonArmies`,
  `AISystem.ts:170`), which leads `startSieges` to delete the siege via `attackerGone`.
- **Measurement:** siege progress reached 100% once but there was no capture (the siege ended at that
  moment).
- **Proposal:** make `baseDays` more sensitive to the army/garrison ratio (e.g. 10 + fort*10 + garrison/60,
  and raise the `rate` floor from 0.4 to 1.0), add a "do not abandon the siege" lock for the AI (lift only
  if an enemy army comes within 26 units), and raise the auto-peace threshold from 480 to 900 days.
- **Effort:** S (a few hours).

### P0-3. The `throne` victory is free
- **Evidence:** `WorldGenerator.ts:1163-1172` — the throne is the **city** nearest the centre, but the
  `realmStarts.includes(c) ? 120 : 0` penalty is tiny at world scale (1600 units, 307 provinces). Result:
  in 4/4 seeds the throne is a kingdom capital. `checkVictory` counts 5 uninterrupted years as victory
  (`WorldState.ts:368`) → the AI wins as soon as the game starts. `victoryprobe`: **throne = 5.0 years**.
- **Proposal:** remove `realmStarts` from the throne candidates entirely; make the throne a
  **neutral/unowned** city (`owner = -1` at the start, or a small "throne guard" garrison). That makes it a
  real objective and the 5-year counter can only start with a conquest.
- **Effort:** S.

### P0-4. The `sovereignty` victory is nearly free too (the largest kingdom wins)
- **Evidence:** `victoryprobe`: **24.2 years**, and the winner is the kingdom that started largest
  (81 provinces). The main component of the score is province count, and since nobody fights, the ranking is
  decided at the start.
- **Proposal:** it becomes meaningful on its own once P0-1/P0-2 are fixed; in addition, make the threshold
  **relative** instead of a fixed `total*0.6` — e.g. "1.5× the runner-up" — and tie the 150-year decision to
  "highest score + at least 2 wars won" rather than a score tie.
- **Effort:** S (after P0-1).

### P0-5. The `conquest` victory is impossible by definition
- **Evidence:** the `alive.length === 1` condition; because of P0-1 ownership could not change, so 6
  kingdoms are still standing even in 150 years. Also `checkRealmDeath` only dies when the province count
  is 0.
- **Proposal:** either make conquest possible via P0-1, or define "hegemony": every capital captured **or**
  the remaining kingdoms are vassals. A vassal system already exists (`vassalOf`, `VassalGovernance`), it is
  just not wired into the victory condition.
- **Effort:** S–M.

### P0-6. AI difficulty is only "starting treasury + aggression"
- **Evidence:** `WorldState.ts:205` `const mul = DIFF_AI[cfg.difficulty]`; the only places it is used are
  the starting `gold` (`~241`) and `ai.aggression`. On normal 305k gold, on brutal 98k gold, but the
  **province counts are identical** → difficulty only touches the AI's first treasury, not the player.
- **Proposal:** a `DifficultyConfig` table: AI income, manpower refill rate, peace acceptance threshold,
  thinking frequency, upkeep tax for the player. A `--difficulty` flag already exists on the harness so it
  can be measured.
- **Effort:** S–M.

---

## 3. P1 — Balance: "everything exists but nobody uses it"

### P1-1. Money piles up, armies do not grow (the biggest "feel" problem)
- **Measurement (30 years):** 275k–315k gold per kingdom, monthly income +850…+1230, building levels
  ~2.1/3 (i.e. spendable), yet armies are 1,393–3,960 soldiers against `manpowerMax` 3,553–9,049.
  In other words **20–45% of the potential army** exists.
- **Root cause:** `AISystem.ts:152` `want = 2 + provinceCount/14 + (at war ? 1 : 0)` → a 76-province kingdom
  is capped at **7 armies**; `raiseArmy` also spends only 1% of income. There is no other spigot for gold.
- **Proposal:**
  1. Make `want` dynamic with war state: in peacetime `2 + prov/20`, at war `4 + prov/10`, and an extra
     army if **gold > 3× monthly income**. (One line, the highest-yield change.)
  2. Fill existing armies with `recruitUnits` (currently only `raiseArmy` exists).
  3. A gold spigot: upkeep (`upkeepOf`) exists but there are no armies in peacetime → make **building costs
     proportional to income** (`buildingCost` × income/300), or raise building level 3 → 5.
  4. A conversion for surplus gold into "prestige/honour" (festival, palace, gift) — spending and diplomacy
     at once.
- **Effort:** S–M.

### P1-2. Army usage is passive
- **Measurement:** **44 of 47** armies are idle (`path=[]`, no battle/siege). The AI thinking interval is
  40–90 ticks (`AISystem.ts:193`), but `manageArmies` only gives an order to a single "lead" army; the rest
  wait in their own province with `defend/patrol`.
- **Proposal:** separate army roles: **front army** (target province), **siege corps** (siege), **home
  guard** (patrol border provinces only), **raider** (raid). The existing `ORDER_KINDS`
  (`patrol/defend/hunt/raid/besiege/escort`) infrastructure is ready — only the assignment logic is missing.
- **Effort:** M.

### P1-3. The tax/prosperity loop is one-way
- **Measurement:** average prosperity **55**, average capacity **93** → the pool is permanently 40% short.
  `collectTax` takes 7% of the pool every month, and daily regeneration is around ~0.4 inside
  `dailyEconomy`.
- **Proposal:** tie regeneration more strongly to "no war + roads/market", make the `taxHeat` penalty
  visible (e.g. "this province has been heavily taxed for 3 months" in the info panel), and offer the
  player an **automatic tax policy** (low/normal/heavy). Right now the player feels that manual collection
  punishes themself (35 heat!).
- **Effort:** S–M.

### P1-4. Rebellions happen but have no consequences
- **Measurement:** 96–131 rebel events over 20 years, but no province ownership changes.
- **Proposal:** if a rebellion succeeds (when `rebelSiege` completes, `controller = -1`), the province
  should **join a neighbouring culture's kingdom** after a few months, or become independent; the same rule
  for the player. Also generate the rebel leader as a `Character` (the existing `makeCharacter`) → an
  "the old king's son has returned" kind of narrative later.
- **Effort:** M.

### P1-5. No feedback for sieges/war
- `Siege` has a `mode` (`starve/assault`) but the AI never uses `assault`; the player also sees no reason to
  use it. The war screen has no "how much is left, why is it slow" information.
- **Proposal:** a line in the siege card with "estimated days remaining + which factor (fort/garrison/
  weather) is responsible"; a HUD button to change `siegeMode` (the command already exists:
  `SimWorker.ts:494`).
- **Effort:** S.

---

## 4. P2 — Player feel / learnability (we are losing the new player)

### P2-1. In the first 10 minutes there is no answer to "what should I do?"
- The menu has a 7-line guide (`MainMenu.ts` `renderGuide`), but in-game there is **no objective at all**.
  The player starts with 3 armies in the capital, tax is automatic, war is forbidden for 150 days
  (`AISystem.ts:135` does not touch the player for 150 days) → the first 5 minutes are empty.
- **Proposal (the highest-yield UX work): a "Divan advice" panel.** Produce 2–3 concrete, clickable
  suggestions per month: "Province #12 prosperity is low → build a market (240 gold)", "Manpower 5000,
  army 1200 → raise a new regiment", "Relations with neighbour X are -18, send a gift". The data is already
  there; only a rule set is missing. This panel becomes the tutorial, the "what should I do", and the
  solution to P1-1 at once.
- **Effort:** M. **Impact: the second highest.**

### P2-2. The character system exists, the drama does not
- `Character` (age, 10 traits, loyalty/authority/martial/stewardship/diplomacy) is fully modelled; its uses
  are: ruler death + vassal rebellion. Most traits are never read.
- **Proposal:** cheap content: (a) heir upbringing (pick a focus → stat growth), (b) 3–4 court events
  (banquet, duel, plot — using the `just/cruel/schemer` traits), (c) marriage alliance (tie it to the
  existing `alliance` treaty). Each is one file, the same event infrastructure (`emit`).
- **Effort:** M. Impact: a sense of "story", replayability.

### P2-3. Information readability
- The HUD `update()` rebuilt itself completely every 250 ms (`clear(this.topLeft)` + fresh DOM). A 4 Hz DOM
  rebuild means GC and FPS fluctuation; values also "jump".
- **Proposal:** key-based updates (`bu.textContent = ...`) with a short animation on number transitions.
  The info panel also redraws every 0.5 s because of a `Math.floor(tick/5)` signature.
- **Effort:** S–M. Impact: perceived quality (more "premium feel" than FPS).

### P2-4. No mobile / touch support
- Right click = order, `edgePan` is mouse-based, HUD panels have fixed widths (560px / 370px), and there is
  no `@media (pointer: coarse)` anywhere.
- **Proposal:** (a) select → tap the map = order (the right-click alternative), (b) two-finger pinch zoom,
  (c) the info panel becomes a bottom sheet on small screens, (d) `edgePan` off by default on touch.
- **Effort:** M–L. Impact: market reach (30–40% of web games are mobile).

### P2-5. The save version is strict
- `WORLD_VERSION = 3`; a different version rejects the save (`SimWorker.ts:346`). Every balance patch kills
  old saves and playtest feedback is lost.
- **Proposal:** a `migrate(world, fromVersion)` function; fill defaults for unknown fields (`dynamicRoads`
  and similar fields were already added this way — the same pattern can be applied to the whole schema).
- **Effort:** S.

---

## 5. P3 — Structure and technical debt (for later)

| Topic | Finding | Proposal | Effort |
|---|---|---|---|
| File sizes | `SceneManager.ts` 1419, `WorldGenerator.ts` 1395, `en.ts` 766 lines | `SceneManager` → `WorldView`/`EntityView`/`MapModeView`; i18n to JSON | M |
| Dead code | `collectAll`, `wartimeRisk`, `computeScore` (duplicated verbatim inside `monthlyEconomy`), the `lastCollect` field is never used | Delete or use; compute the score in one place | S |
| Delta diffing | `JSON.stringify` for every entity every tick (`SimWorker.ts:44` `Track`) | Field-based dirty flags; a significant saving at 307 provinces × 10 Hz | M |
| No tests | `tsc` is clean, the build is 3.1 MB (~886 KB gzip), but there is not a single test | Wire `simcheck` into CI: a golden-rule test "at least N provinces must change hands in 10 years" | S |
| Bundle | One file, 886 KB gzip | `three` tree-shaking / lazy `CityInteriorView`; split the first load and the menu map into separate chunks | M |
| Difficulty/settings data | Settings are scattered inside `SettingsConfig`, balance constants are hardcoded in `AISystem`/`EconomySystem` | One `balance.ts` file: all constants + the difficulty table (also groundwork for mods) | S |
| Seed/replay | A deterministic RNG exists, but `Math.random()` appears in two places (`SoundEngine` noise — harmless) | Verify in CI that no `Math.random` is used inside the sim | S |

---

## 6. "Five moves to start today" (high yield / low risk)

1. **AI army demand + filling** (P1-1) — `AISystem.ts:152`: dynamic `want`, roster completion with
   `recruitUnits`. → Treasuries start draining, armies start growing.
2. **Siege speed + not abandoning** (P0-2) — `baseDays` and the `rate` floor; a siege lock in
   `summonArmies`. → Sieges start finishing.
3. **Occupation → annexation** (P0-1) — a province held for N months after a siege changes ownership;
   target provinces at the peace table. → The map starts changing. *(the biggest impact)*
4. **Neutralise the throne** (P0-3) — `WorldGenerator.ts:1167`. → The free victory ends.
5. **Divan advice panel** (P2-1) — 2–3 clickable suggestions per month. → The new player stays in the game.

After each one, check with `npm run simprobe` and `npm run victoryprobe` whether you are approaching the
"target table" (section 1). The changes can be applied independently; 1+2 together make the fastest
difference.

---

## 7. Things that are already good (do not break them)

- **Architecture:** the sim (worker, 10 TPS, deterministic RNG) / render (three.js, LOD tier) / UI split is
  clean; delta packets and the `structuredClone`-based save flow are solid.
- **Procedural generation:** continent/mountain/river/road/bridge/province/army banner from a single `seed`
  — zero assets.
- **Combat depth:** lane/shield-wall/flank, shattered retreat + immunity, overrun preventing endless
  chase-and-flee; War Council doctrines with risk measurement. This part is genuinely good.
- **Logistics:** courier routing (fast/safe), supply, seasonal attrition — conceptually strong.
- **i18n:** TR/EN line for line (766/766), the `t()`/`tt()` split and typed keys are well done.
- **Settings:** quality presets are genuinely wired into the renderer (`terrainDetail`, `clouds`,
  `weatherDensity`).

---

*The report is based on the output of `npm run simcheck/simprobe/victoryprobe/armyprobe`; numbers come from
seed 123456 (unless stated otherwise), normal difficulty, 5 rivals, 30–40 game-year runs.*
