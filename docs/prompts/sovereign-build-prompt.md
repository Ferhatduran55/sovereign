# SOVEREIGN — the build prompt

> **What this is.** The complete specification for building *Sovereign*, a browser-native 3D
> grand-strategy game, from an empty directory to a tagged release: the game, the numbers, the art
> direction, the engine rules, the milestone exits, and the gates that decide when it is finished.
> It assumes no existing code.
>
> **Executor.** Written for GPT Astra 6.3. No vendor is named in the body: it is a contract with
> whoever runs it, and it is graded on artefacts, not on intent.
>
> **How to read it.** Read §0, §1 and §2 completely before the first line of code. Before each
> milestone, re-read its row in §7 and the sections it cites. Before every commit, re-read §0.4, §0.7
> and run §0.11 against your own diff. The prompt is long because every number was decided once, here,
> so it is not decided again by accident.
>
> **Keywords.** MUST, MUST NOT, SHOULD and MAY are RFC 2119.
>
> **Precedence when two rules disagree:** the owner's written instruction > this prompt > an ADR you
> wrote > a convention you invented > your taste. If the conflict is not resolved by the top of that
> list, stop and ask.

---

## 0. Builder contract

### 0.1 Starting condition

You have: an empty directory (or an empty `src/`), Node 20.11+, npm 10+, Chrome/Edge 120+, a GPU or
SwiftShader, 8 GB of RAM to spare, 2 GB of disk. You do not have: assets, art, audio, fonts, a
designer, or a team. You have this document.

No prior *Sovereign* tree is assumed. If one is present in the repository, treat it as a reference
archive only: tag it `legacy-reference`, start in a clean `src/`, and do not copy files from it. You
may read exactly two things from it — its measured KPI tables and its content tables (cultures,
units, doctrines) — and nothing else. Anything from the archive is re-measured and re-owned before it
enters the new tree. Its architecture is the thing this prompt exists to avoid: a map with miniatures
on it, where this build is a world with a camera in it.

### 0.2 The deliverable

A repository where, on a clean machine:

```
npm ci
npm run verify      # green
npm run dev         # playable at the printed URL
```

and a tag `v1.0.0` whose release notes state what is in it and what is not.

Documentation that must exist at the tag, with these exact roles:

| File | Contains | Does not contain |
|---|---|---|
| `README.md` | install, run, first five minutes, backend your machine gets | changelog, roadmap |
| `ARCHITECTURE.md` | layers, data flow, the worker protocol, why each boundary exists | feature list |
| `DECISIONS.md` | every ADR, newest first: decision, alternative, cost, cost to reverse | meeting notes |
| `STATUS.md` | milestone, what works, what is broken, next three tasks, latest numbers | plans for a future version |
| `BALANCE.md` | KPI and performance tables, each with the command and the machine | narrative balance philosophy |
| `CONTENT.md` | every culture, unit, building, edict, doctrine, event, victory condition with its numbers | lore |

Hand back a build, not a plan and not a prototype. A feature is either in the tag and covered by a
gate, or listed under "Not in this release" in the tag notes. There is no third state, and a
half-finished feature behind a flag is deleted at the tag.

### 0.3 Working protocol

- **One milestone at a time** (§7). Inside a milestone, slices of at most one day each; `main` is
  playable at the end of every day, even when a system is half-built behind a flag.
- **Before** a milestone: a one-page ADR in `docs/adr/` (decision, alternatives, cost, cost to
  reverse). **After**: `STATUS.md` updated, and a benchmark row if any number moved.
- Commits are atomic and use `type(scope): imperative summary` (`feat(sim): add occupation timer`).
  One logical change. A file move never shares a commit with a content change.
- Every published number comes from a command whose output you pasted. A number you retyped from
  memory is a defect.
- `docs/STATUS.md` is the first file you open each session and the last you write. It holds: the
  current milestone, what works, what is broken, the next three tasks, the latest measurements, and
  the exact command that reproduces the current failure if there is one.
- If a slice grows past a day, split it. If a milestone grows past its budget (§7), cut scope inside
  the milestone and say what you cut — never cut a gate.

### 0.4 Hard prohibitions

These are not style preferences. Each one is a failure mode this project has already paid for.

**In code**

1. No placeholder implementation that a caller can reach. No `TODO`, `FIXME`, `XXX`, `HACK` in a
   shipped path. If something is unfinished, gate it off and list it.
2. No `any`, no `@ts-ignore`, no non-null `!` used to silence the compiler, no empty `catch`, no
   `as unknown as`. A type error is information; suppressing it is lying to the next reader.
3. No mock, fixture or sample data reachable from a shipped build path. Tests may use fixtures;
   `src/` may not import them.
4. No `console.log` in production code. One structured logger with levels, off by default outside
   development.
5. No dependency for what 200 lines can do. The allowed list is in §6.1 and it is closed.
6. No runtime generation of models, textures, audio or fonts (§5). Not once, not "temporarily".
7. No `Math.random`, `Date.now`, `performance.now`, `Intl`, `toLocaleString`, or iteration over an
   unordered `Set`/`Map` inside `src/sim`. The simulation's only clock and only randomness are in
   §3.4.
8. No hidden second source of truth: one field, one writer, named in the ownership table (§3.2).
9. No feature flag that survives its milestone. Either the feature ships or it is deleted.
10. No silent fallback. A missing asset, a failed shader compile, a lost GPU device and a corrupt
    save are all visible, named, typed failures with a readable screen.

**In claims**

11. No "done" without a command output. No screenshot you did not render. No measurement you did
    not run. No "should work", "likely", "probably", "looks good".
12. No renaming a target to make it pass. If a gate cannot be met, the report says the measured value
    and why, and the owner decides.
13. No performance number from a machine you did not state. Every table names the CPU, GPU and
    browser build.
14. No progress narrative. "I implemented the army system" is only true if the file exists, the test
    runs, and the output is pasted. A status message that describes work that did not land is the
    single most expensive lie an agent can tell, because the next session trusts it.

### 0.5 Prose register

Everything a human reads — UI copy, docs, comments, commit messages, the final report — is written
in the same register: institutional, specific, unemotional. The game speaks as an institution, never
as a companion.

**Rules**

1. Every adjective must be replaceable by a number or deleted. "Large army" → "14,200 men".
2. No sentence that could appear unchanged in another project's README. If a sentence survives a
   find-and-replace of the product name, it says nothing.
3. One idea per paragraph. First sentence carries the decision; supporting sentences carry evidence.
4. Cut the first sentence of any draft paragraph. It is usually throat-clearing.
5. UI copy is a noun and a verb, or a noun and a number. No greetings, no encouragement, no jokes,
   no exclamation marks, no emoji, no ellipsis, no rhetorical questions.
6. Code comments explain *why*. A file gets one line of purpose at the top; a non-obvious branch gets
   one line above it. A comment that restates the code is deleted.
7. Docs start with the decision, then the evidence, then the open questions. No preamble, no
   "Introduction", no table of contents longer than the content.

**Banned words** (delete or replace with a number): delve, tapestry, testament, journey (metaphor),
unleash, elevate, empower, leverage (verb), utilize, robust, seamless, holistic, synergy, ecosystem
(non-literal), landscape (metaphor), realm of, at the intersection of, cutting-edge, state-of-the-art,
world-class, best-in-class, next-generation, revolutionary, game-changing, transformative, immersive,
stunning, breathtaking, gorgeous, epic (adjective), vibrant, rich (praise), meticulous, curated,
artisan, bespoke, supercharge, turbocharge, harness the power, push the boundaries, redefine,
reimagine, transform your.

**Banned shapes**

- "X is not just Y, it's Z."
- "Whether you're A, B, or C…"
- "From X to Y" triads.
- "It's worth noting", "In essence", "At its core", "When it comes to", "The key is".
- "Let's", "we", "I'm excited", "proud to announce", "our team".
- Three adjectives in a row. Two is a coincidence; three is a template.
- Bold inside bold; bold on whole sentences; more than one exclamation in a document (there are none).
- A heading followed by a single sentence that repeats the heading.

**Rewrites** (this is the standard, not an example set)

| Slop | Written instead |
|---|---|
| "A robust and scalable simulation engine that powers immersive gameplay." | "The simulation runs in a worker at 10 Hz; one tick costs 3.1 ms for 8 realms and 560 provinces (bench 0003)." |
| "Featuring stunning, hand-crafted visuals." | "Terrain: one 641² heightfield, five splat layers, cascaded shadows to 1.5 km. §4.3." |
| "Seamless onboarding that welcomes new players." | "Minute 0–2: the tutorial spawns a tax caravan, the player follows it to the capital. §1.2." |
| "Robust error handling for all edge cases." | "On lost device: `FatalScreen('gpu-lost')` with a retry button; the save is untouched. §6.6." |

### 0.6 Visual anti-defaults

A model's default look is a purple-to-teal gradient on near-black glass with 24 px rounded cards,
emoji iconography and bloom. That look is banned here in every surface.

**Banned:** purple/teal gradients as decoration; glassmorphism and backdrop blur; neon accents on
near-black; emoji as icons; corner radius above 3 px; drop shadows with more than 2 px blur; hero
images; AI-generated human faces; stock photography; chromatic aberration; film grain in gameplay;
vignette in gameplay; bloom that reaches the UI; lens flare as decoration; "glass" panels over 3D.

**Required.** Paper and ink. Two material families: *parchment* (map, chronicle, court cards) and
*iron* (command surfaces, warbands, siege panels). Palette is exact and closed:

| Token | Hex | Use |
|---|---|---|
| `ink` | `#17130F` | text, outlines |
| `soot` | `#2A241D` | deep surface |
| `iron` | `#3E4348` | command surfaces, neutral metal |
| `bone` | `#E9E0CC` | parchment surface |
| `parchment` | `#D8C9A6` | map paper, cards |
| `gold` | `#B4873C` | selection, title rules, crown |
| `oxblood` | `#6B1D22` | war, danger, hostile |
| `verdigris` | `#2E5A4E` | growth, prosperity, treaty |
| `indigo` | `#27354F` | night, naval, diplomacy |
| `moss` | `#4C5A38` | terrain accent, allegiance neutral |

Type: `Cinzel` 600 for display and titles, `EB Garamond` 400/500 for text, tabular lining figures
(`font-feature-settings: "tnum" 1, "lnum" 1`) for every number in the UI. Sizes: 11, 12, 13, 15, 18,
22, 30. Spacing scale: 4, 8, 12, 16, 24, 32. Borders 1 px. Radius 2 px.

Surface rules: the map is never dimmed by a translucent panel; panels sit on opaque paper or iron
with a 1 px ink rule and a 3 px inset shadow maximum. Icons are drawn as 1.5 px strokes on a 24-unit
grid, authored as glyphs (§5), never as font emoji.

### 0.7 Code anti-patterns

| Do not write | Write instead |
|---|---|
| `class ArmyManagerService` wrapping three functions | three functions in `sim/army.ts`: `raise`, `march`, `merge` |
| A config object with 40 keys, 6 used | six arguments with names, or six fields in the balance table |
| `try { … } catch { /* ignore */ }` | let it throw to the typed error boundary, or handle the named case |
| `index.ts` barrel files re-exporting everything | import the module that owns the symbol |
| A five-line function that wraps a one-line expression | the expression, named at the call site |
| `// increment the counter` above `counter++` | nothing |
| `data: any` at a module boundary | a `zod` schema parsed at the boundary (§6.2) |
| "extensible" hooks with no second caller | delete the hook; add it at the second caller |
| `Enhanced`/`Advanced`/`Smart`/`Pro` in a name | what it does: `routedRetreat`, `siegeEstimate` |
| Boolean flags threaded through five calls | a discriminated union with the states the flag encodes |
| Randomising presentation inside a `render` loop | a pure function of `(worldSeed, chunkId)` |
| A 900-line system file | systems of ≤ 400 lines, one job each, registered in order |

### 0.8 Evidence

- The report format in §10 is mandatory. A claim without a command, a screenshot path, or a table row
  is deleted before the report is sent.
- If you cannot run something — no GPU, no browser, no network — say so in one sentence, state what
  the owner must run, and hand back the exact command and the exact file the result belongs in. Do
  not simulate a screenshot with words.
- A gate you did not run is `NOT RUN`. Not "passes by inspection". Not "should pass".
- If a number in this prompt turns out to be unreachable in a current browser, record the measurement,
  propose the nearest reachable target, amend the prompt and the ADR that owns it in the same change.

### 0.9 When to decide, when to ask

Decide alone, and record it: algorithms, file layout, shader technique, naming, data structures,
test structure, anything internal.

Stop and ask: adding a dependency; removing a feature named in §1–§4; changing the art direction;
changing a gate in §8; any change that makes a save from `v1.0.0` unreadable.

### 0.10 Self-audit before the first line of code

Write `docs/BUILD-PLAN.md` with the answers to these ten questions, then check each against
Appendix A. A wrong answer means you read too fast; fix it before you start.

1. What is one world unit in metres, and how wide is the campaign map?
2. What is one tick, how many ticks are in a day, and how many days in a year?
3. Which three things are banned inside `src/sim` — a randomness API, a clock API, and an ordering
   hazard — and what replaces each?
4. What is the exact condition for a conquest victory, and which milestone proves it reachable?
5. How many provinces does the generator target, and what happens on a seed that fails validation?
6. What are the two camera tiers between "city" and "strategic", and their altitude bands?
7. Name the four siege methods and the two postures, and one invalid pair.
8. What is the frame-time p95 budget at the High preset, and on which reference machine?
9. Which pack must load before the menu, what is inside it, and what loads after?
10. Which file does a new player's first tax caravan appear in the tutorial, and what does it teach?

If any answer is not in this document, the document has a gap: write the gap into `BUILD-PLAN.md`
under "Open questions" and ask before inventing.

### 0.11 The slop detector (run it on your own diff before every commit)

Ten questions. Any "yes" is a defect, not a trade-off.

1. **Did I add an abstraction with one caller?** A base class, a factory, a manager, a provider, a
   registry of one. Delete it; name the function after what it does.
2. **Did I add a config option nobody chose?** A boolean flag, a settings entry, a parameter with a
   default no call site passes. If the game has one behaviour, it has no knob.
3. **Did I write a comment that restates the code?** "// loop over armies" above `for (const a of
   armies)`. Delete the comment; keep a comment only where the reason is invisible.
4. **Did I describe the future instead of building the present?** "In a later pass we could…" is not a
   deliverable in this prompt, so it does not enter the tree. Write it in `STATUS.md` or delete it.
5. **Did I make it "extensible" without a second use case?** A plugin hook, an event bus, a strategy
   pattern with one strategy. The second caller adds the seam.
6. **Did I invent a number instead of reading one?** A new balance constant picked because it "feels
   balanced", a timeout of 250 ms with no measurement. Every number comes from `data/`, `balance/`,
   or a benchmark.
7. **Did I claim completion from a passing build alone?** A green `verify` proves the tree compiles
   and the existing probes pass; it does not prove the new feature exists. Point at the file, the
   probe, and the screenshot.
8. **Did I add UI for a system that does not exist yet, or a system with no UI?** Both directions are
   slop: a button that does nothing, and a simulation the player cannot see or act on.
9. **Did I rename things into genericity?** `Service`, `Manager`, `Handler`, `Helper`, `Utils`,
   `Core`, `Base`, `Enhanced`, `Smart`. The name states the domain: `siegeEstimate`, `taxCaravan`,
   `lineMorale`.
10. **Would a reader who removed every adjective from this text still learn something?** If not, the
    text is decoration and the code beneath it is probably the same.

---

## 1. The game

### 1.1 Pitch

The year is 1200. The player rules a realm of seven to eleven provinces as the head of a dynasty, on
a continent of eight cultures that was generated when the campaign started and will not be generated
again. The game is played above the map and inside it: the court, the treasury, the church, the army,
the fields. Time runs continuously at the pace the player chooses; the camera is free 3D, and can
descend from a satellite view to a besieged gatehouse and into a city courtyard without a loading
screen.

The player wins by leaving a realm that outlives them, or is erased from the map.

Reference points, fixed so they are not relitigated mid-build: *Europa Universalis IV* for
institutional depth, *Crusader Kings III* for dynastic pressure, the *Total War* campaign map for
army legibility, *Civilization VI* for at-a-glance readability. The interaction model matches none of
them: no tile grid, no turn, no separate battle screen. One continuous world, one continuous clock.

### 1.2 Player fantasy, hour by hour

| Minute | What the player is doing | What the game is saying |
|---|---|---|
| 0–2 | Following a tax caravan from a village to the capital | Money is physical; it travels; it can be lost |
| 2–10 | Building on one province, raising one army, meeting the court | The realm is eight named people and a ledger |
| 10–30 | Their first war, declared for a specific province, fought toward a specific siege | War has a purpose, a cost and a clock |
| 30–90 | Balancing three provinces, two factions and one faction's demand | The state has internal enemies |
| 2–6 h | Expanding, managing succession, discovering that an heir's education decides the next crisis | Decisions compound across generations |
| 10 h+ | Chasing a victory condition across a century of campaign time | The map is winnable, and the win is real |

### 1.3 The core loop

One cycle, roughly 20–40 minutes of play at normal speed:

1. **Read the realm.** The Divan panel shows three to five context-aware items (a province losing
   prosperity, a faction's demand, a war goal undefended, a neighbour's relation falling). The
   chronicle shows what changed last month.
2. **Choose a lever.** Spend gold, raise an army, build, change an edict, appoint a governor, marry,
   declare or sue for peace. Each lever has a price on screen, bound from the balance tables.
3. **Commit.** Orders travel: a courier carries a message, an army marches at a speed derived from
   terrain and supply, a caravan carries tax. Nothing in this game happens at a distance instantly.
4. **Watch it resolve.** The result is visible in the world — a caravan on a road, a siege camp at a
   wall, a faction's unrest in a province's colour, a wedding in the court panel.
5. **Measure and pay.** Prosperity, treasury, legitimacy, war exhaustion and the KPI the player is
   steering (provinces held, victory progress) move. A month passes and the cycle restarts.

The loop is deliberately slow-burn: a decision made now is legible in the world within seconds and in
the numbers within a season.

### 1.4 Victory and defeat

Four victory conditions, chosen at new game, all reachable (§8.4 proves three of them on seed 123456
and one deterministic aggressor script):

| Condition | Win | Measured target (normal difficulty) |
|---|---|---|
| **Sovereignty** | Hold 45% of all provinces for 5 continuous years, and have no active war you started | Year 45–65 |
| **Conquest** | Hold 65% of all provinces at any time | Year 90–130 (proven reachable by 150) |
| **Throne** | Control the imperial throne claim chain: be the senior claimant for 10 years and win the imperial election | Year 60–90, requires the dynasty system |
| **Endless** | No win condition; the campaign runs until the player stops | — |

Defeat: the realm loses its last province (game over), the dynasty is extinguished (no heir and no
cadet branch; the realm becomes an AI realm and the player is offered the nearest cadet), or a
vassal coalition deposes the player (game over with a coup screen).

Victory must be *legible*: the top bar shows the current progress toward the selected condition every
month, with the exact shortfall ("261 of 580 provinces, 4 years held").

### 1.5 Difficulty

Difficulty scales AI behaviour and starting position, never the numbers the player sees. Three
levels; the KPI harness runs all three on three seeds (§8.4).

| Level | AI | Player start |
|---|---|---|
| **Chronicle** (easy) | AI builds one improvement per season, declares war when 1.5× stronger | One extra building level, 200 gold |
| **Reign** (normal) | AI builds two per season, declares at 1.25×, uses war councils | Baseline |
| **Iron** (hard) | AI builds three per season, declares wars of opportunity at 1.0×, coordinates with allies | One fewer village, 0 gold |

### 1.6 Setting and content frame

The world is fictional but historically grounded in the 1200–1400 Mediterranean–steppe–northern
world. No real polity is named; the material culture, architecture, arms and names are drawn from
eight culture families in the data (§3.7). The tone is a chronicle written by a hostile clerk: dry,
specific, slightly disapproving.

The map is generated, not authored. Every campaign is a new continent; the eight cultures are
distributed by a seeded regional layout so that no two campaigns start the same but every campaign
has a coast, a mountain chain, rivers with fords, and at least one contested strait.

### 1.7 What the player sees and hears in the first ten seconds

- A dawn sky over a continent read at ~6 km altitude; haze at the horizon; a coastline with foam.
- The player's realm in gold outline, two neighbouring realms in oxblood and indigo outline; a legend
  in the corner naming them.
- The capital, a city with a visible curtain wall and a keep; a road leaving it with a cart on it.
- Wind, distant crows, a low string note when the realm's crest is drawn.
- A single line of text, in the realm's institutional voice: *"The realm holds 14 provinces. The
  treasury will not cover the spring levy."*

No logo. No loading spinner after the loading screen. No narrator. No tutorial popup before the world
is legible.

---

## 2. Camera and controls

The camera decides whether the world reads as a place. It is also the subsystem most likely to ship
with a bug the player feels every minute: a clipping near plane, a zoom that jumps at a tier border, a
follow that jitters. The band values below are chosen so each tier answers a different question —
where is the realm, where is the army, what is the ground, who is inside.

### 2.1 Four tiers

The zoom is continuous — no snapping between tiers — and each tier changes what is *drawn*, not just
how close it is. Crossing a tier boundary swaps LOD and label sets over 300 ms while the camera keeps
moving; at no point does the player lose the thread of where they are.

| Tier | Altitude (m) | The world at this scale | What is drawn | What is hidden |
|---|---|---|---|---|
| **Strategic** | 2,500–8,000 | Continents, realms, armies as counters | Terrain decimated ×16, borders, realm labels, army counters, no vegetation detail | Individual soldiers, city interiors, roof detail, field crops |
| **Operational** | 300–2,500 | A theatre: provinces, roads, armies as blocks | Full terrain LOD 2–4, roads, fords, bridges, settlements (LOD 1), army formations as blocks | Soldier animation, window lights under 12 px |
| **Tactical** | 30–300 | A battlefield or a siege | Terrain LOD 0–1, settlements LOD 0, walls with breach geometry, siege engines, soldier animation, dust | Roof interiors, glyphs on banners under 8 px |
| **City** | 1.5–30 | A courtyard, a gate, a market | Full architecture with interiors stubbed per culture, characters, carts, chickens, torch flames | The campaign map's political overlay (kept as a faint ground decal) |

**Rule:** above 300 m the game is a strategy map; below 30 m it is a place. The transitions use a
300 ms crossfade of LOD and a 1.2 s camera ease, never a cut.

### 2.2 Camera motion

- **Pan:** WASD and middle-drag, velocity proportional to altitude (8 m/s at city, 900 m/s at
  strategic), with 120 ms acceleration and 180 ms deceleration. Pan is clamped to the world bounds
  plus a 40 m margin.
- **Zoom:** wheel, 6% per notch, exponent so that each notch covers equal screen distance at the
  cursor. Zoom anchors on the cursor position. Trackpad pinch is the same path.
- **Rotate:** Q/E or right-drag, 15–60° pitch, 360° yaw. Pitch above 70° is forbidden (it makes the
  world look like a flat map).
- **Rise:** when the camera would enter terrain, it lifts to terrain height + 3 m with a 200 ms ease,
  never through a mountain. Below 30 m the camera also refuses to pass through walls and buildings
  (one 0.5 m ray per frame from the camera toward the look-at point; on hit, pull in by 0.4 m).
- **Follow:** double-click an army to lock follow at 300 m; the camera tracks the army's interpolated
  position and never jitters (the army's client position is smoothed over 150 ms).
- **Idle:** after 45 s of no input while paused, a slow 0.02 rad/s orbit around the last selection;
  off by default in settings, on in the attract mode (§7 M12).
- **No camera shake** except a single 120 ms 2 px impulse on a wall breach, capped at one per 2 s,
  disabled by `prefers-reduced-motion`.

### 2.3 Input map

Keyboard-first, mouse-complete, gamepad optional; every action reachable without a modifier unless it
is destructive.

| Input | Action |
|---|---|
| WASD / arrows | Pan |
| Middle drag / screen edge | Pan |
| Wheel / pinch | Zoom (anchored at cursor) |
| Q, E / right drag | Rotate |
| Left click | Select |
| Right click | Order the selected army / open the contextual action ring |
| Double click | Select the whole formation / follow |
| 1–4 | Zoom to tier |
| Space | Pause / resume |
| `+` `-` | Speed 1–5 |
| Tab | Cycle selection (army → province → army) |
| F | Open the selected army's formation panel |
| C | Open the court |
| D | Open the Divan |
| L | Open the ledger |
| M | Open the map-mode cycle (terrain, political, supply, diplomacy, war) |
| G | Toggle grid / province borders |
| Esc | Close the top panel; Esc twice in 1 s opens settings |
| F2 | Toggle the telemetry line |
| F12 / P | Photo mode |

Every keyboard action has a visible control in the UI within two clicks. No action is keyboard-only.

### 2.4 Picking

- A click resolves to the highest-priority hit: a character > a siege engine > a settlement gate > a
  building > an army figure > an army footprint > a province.
- Picking never penetrates fog: a hidden enemy settlement is not a hit; the click selects the terrain
  under it.
- Picking works at every tier, including individual soldiers at tactical tier; a soldier click
  selects its army.
- Hover within 250 ms of no motion shows a 200 ms delayed tooltip; hover over the world shows the
  province/army names at the cursor.
- A pick is never blocked by a transparent overlay such as weather; only by UI panels.

### 2.5 Accessibility and comfort

- Field of view 50–70°, default 60°; motion blur never; camera smoothing settable to 0.
- `prefers-reduced-motion`: no idle orbit, no shake, no weather flashes beyond one 0.15 s pulse,
  camera eases cut to 0 ms.
- `prefers-contrast`: borders and labels at 2× weight, faction colours remapped to a high-contrast set.
- Every world state that has a colour is repeated in shape, outline or glyph (colour is never alone).
- Text 100–200% scale; all panels reflow.
- The game is playable with one hand: camera on the mouse, pause and orders on the number row.

### 2.6 Photo mode

Pause-only. Free camera beyond the normal bounds (2 km margin), a 10–300 mm equivalent focal length,
depth of field (two-slider near/far), exposure ±2 EV, a season/time slider that only affects
lighting, HUD hidden, `P` takes a 3840×2160 PNG. Photo mode is the screenshot pipeline: every
screenshot in this project's reports is taken through it, so the camera the player has and the camera
in the evidence are the same camera.

---

## 3. Simulation

The simulation is the game; everything else is a view of it. Its contracts are the most expensive
thing in this prompt to change later, so they are decided here and measured in §8.

### 3.1 Time

| Unit | Value | Visible as |
|---|---|---|
| Tick | 100 ms | Nothing; the simulation's heartbeat |
| Day | 10 ticks (1 s at speed 1) | The date advances; orders resolve at day boundaries |
| Month | 30 days | The monthly tick: economy, court, readiness |
| Season | 90 days | Weather regimes, campaigns begin and end, court events |
| Year | 360 days | Campaign year; a full century is 10 hours at speed 1 |

Speed 1 plays one day per second; speeds 2–5 multiply the tick accumulator (2×, 4×, 8×, 32×) with a
hard cap of 200 ms of simulation work per 16 ms frame. Pause stops the accumulator, never the camera.
The simulation runs in a worker; the main thread interpolates between the last two tick states.

**Determinism:** same seed + same version + same command log ⇒ identical world hash at every tick.
The hash covers the simulation state only (§3.6). Rendering, audio and UI are not inputs.

### 3.2 World size and scale

One world unit is one metre. The campaign map is 48 km × 48 km at the centre of a procedural region;
the playable heightfield is 641 × 641 samples at 75 m spacing, giving 48 km across. Altitudes 0–2,400 m.

| Thing | Count | Notes |
|---|---|---|
| Provinces | 520–640 (target 580) | Delaunay over a Poisson-disc point set, then Lloyd relaxation ×3 |
| Settlements | 1 capital + 8–12 cities + 60–90 towns + 250–350 villages | Kinds: `capital`, `city`, `town`, `village`, `castle`, `port` |
| Realms | 8 at start, 3–11 at year 100 | Culture-seeded starts, one per culture family plus one or two extra |
| Characters | ~1,200 tracked named characters | Rulers, heirs, marshals, governors, bishops, faction leaders; anonymous population is a number |
| Armies | 40–90 at war, 10–20 at peace | 6–30 units each |
| Sea | 22–30% of the map | Straits, lakes, one inland sea per map guarantee |

**The 641² heightfield is the authority.** Everything else — the province graph, the navigable-water
grid, the coast, the pathfinder, the scatter masks, the settlement sites — is derived from it by a
deterministic function in `sim/worldgen`. If it is not derived, it is a bug.

### 3.3 Data flow and layers

```
shared/    types, constants, rng, math, hashing, i18n keys   imports nothing in src/
data/      definitions (pure data, no logic)                imports shared
sim/       deterministic simulation, runs in the worker      imports shared, data
render/    three.js world view, main thread                  imports shared only
ui/        DOM panels over the observable store              imports shared only
app/       composition root: boot, worker, wiring            imports everything
```

The rules are strict and checked by `npm run arch`:

| Module | May import | Must not import |
|---|---|---|
| `shared` | nothing in `src/` | anything |
| `data` | `shared` | `sim`, `render`, `ui`, `app` |
| `sim` | `shared`, `data` | `render`, `ui`, `app` |
| `render` | `shared` | `sim`, `ui`, `app` |
| `ui` | `shared` | `sim`, `render`, `app` |
| `app` | everything | — |

`render` and `ui` never touch simulation state; they read `ClientWorld`, a plain data mirror typed in
`shared/types/client.ts`. That is why the table has no `sim` column for them — if the renderer needs a
new field it becomes a delta field, not an import. `arch` is a script that walks the import graph and
fails on any forbidden edge, including type-only imports (`import type` counts, because a type-only
edge becomes a runtime edge the first time someone gets careless).

The worker owns `SimContext`, the single mutable object. The main thread holds `ClientWorld`. No frame
may mutate simulation state. The UI sends `Command`s; nothing else crosses the boundary.

### 3.4 RNG and clocks

- One `Rng` (xoshiro128** or PCG32, both seeded) lives in `SimContext`; every random draw takes it
  explicitly. No global RNG, no `Math.random`.
- Presentation randomness is a pure function of `(worldSeed, chunkId, featureId)` through a stateless
  hash, so a re-render draws the same grass.
- The only clock is `world.tick`. Timers are fields on state (`siege.startedTick`), never `setTimeout`.
- Iteration order is a contract: every container iterated in the sim is an array sorted by id, or a
  `Map` iterated in insertion order with ids assigned monotonically.

### 3.5 The systems registry

Every system is a function `(ctx: SimContext) => void`, registered at a fixed position, and run in that
order. The order is a contract: a new system goes in at a named position, and the ADR records why.

| Phase | Systems (order) |
|---|---|
| **tick** (10/s) | `tickArmies`, `tickCombat`, `tickCouriers`, `tickSieges` |
| **daily** | `updateWeather`, `seasonTransition`, `dailyEconomy`, `dailySupply`, `dailyGovernance`, `dailyDiplomacy`, `dailyArmies`, `tickAI`, `checkVictory` |
| **monthly** | `monthlyEconomy`, `governorInvestments`, `monthlySupply`, `monthlyGovernance`, `monthlyDivan`, `monthlyDynasty`, `monthlyDiplomacy`, `monthlyArmies`, `recalcRealms`, `checkRealmDeath` |
| **seasonal** | `courtEvents`, `campaignSeason`, `harvest` |

Adding a system: write it as a file ≤ 400 lines, register it, add it to this table, add a probe that
exercises its invariant, and run `npm run determinism` on three seeds before and after. A system that
cannot state its invariant gets no place in the registry.

### 3.6 State ownership and save

One writer per field. The table is normative; a field written in two places is a bug even if the
values agree.

| Field group | Owner | Readers |
|---|---|---|
| `realm.gold` | `deliverTax`, `payUpkeep`, `spend` | UI, AI |
| `province.heldTax` | `collectTax` | caravans |
| `province.prosperity` | `dailyEconomy` | UI, AI, generator of unrest |
| `realm.manpower / manpowerMax` | `monthlyEconomy` | armies, AI |
| `army.strength / morale` | `tickCombat` | UI, AI |
| `army.order` | `orderArmy` (command) | `tickArmies` |
| `siege.*` | `tickSieges` | UI, war council |
| `character.*` | `monthlyDynasty` | court UI, AI |
| `faction.standing` | `monthlyGovernance` | court UI, coup check |
| `war.warscore` | `warScore` (pure) applied to `war` | peace table, UI |
| `world.tick` | the scheduler | everything |

Save format: a single JSON document, `version` integer, `seed`, `tick`, the full `SimContext` minus
caches, plus a `hash` of the sim state for the load check. Version bumps require a migration step in
`shared/save/migrate.ts` and a fixture in `tests/fixtures/saves/`. A save that cannot be read says so
by name and version; it is never silently reset.

### 3.7 Content: the eight cultures

Every culture has a material palette, an architecture vocabulary, a unit roster and a name lexicon.
The numbers are balance; the identity is data.

| Culture | Reference material culture | Economic identity | Military identity |
|---|---|---|---|
| `feudal` | Western European | Balanced levies | Heavy cavalry, weak siege |
| `anatolian` | Anatolian Seljuk / Ottoman frontier | High tax, caravan trade | Archers + siege engineers |
| `steppe` | Pontic-Caspian nomadic | Low income, high manpower | Horse archers, no siege |
| `maritime` | Italian maritime republics | Trade dominance | Crossbows, siege, weak cavalry |
| `nordic` | Norse / Baltic | Fishing, timber | Heavy infantry, no cavalry |
| `desert` | North African / Levantine | Oasis trade, salt | Fast cavalry, camel auxiliaries |
| `imperial` | Eastern Roman / Byzantine | Bureaucratic efficiency | Professional infantry, walls |
| `eastern` | Persianate | Silk, gardens | Archers; heavy cavalry are drawn as war elephants (same role, culture kit) |

Each culture needs, by the end of M9: six unit kits, one architecture kit with 14 pieces, one
heraldry grammar, one name lexicon, one court style (portrait silhouettes and titles), one interior
for the council chamber, and one ambience bed. That is the content bill: **8 × 6 kits = 48 unit
models, 8 architecture kits = 112 pieces, 8 interiors, 8 ambience beds.**

### 3.8 Units

Six unit types, one per role. A culture's roster is a mix of counts across these six; culture identity
lives in the kit (a steppe cavalryman and an imperial cataphract are the same `cavalry` role with
different models, palettes and modifiers), never in a seventh stat block. Eight cultures × six types =
48 unit kits, and one role may be visually substituted inside a culture (eastern heavy cavalry uses an
elephant model at 3× the kit poly budget) without changing its numbers.

| Type | Men per unit | Speed | Attack | Defence | Notes |
|---|---|---|---|---|---|
| `spear` | 200 | 4.0 | 1.0 | 1.4 | Anti-cavalry |
| `infantry` | 200 | 4.2 | 1.2 | 1.1 | Line holder |
| `archer` | 160 | 4.5 | 1.3 | 0.7 | Ranged phase before contact |
| `cavalry` | 100 | 7.0 | 1.6 | 0.9 | Flaunts on open ground, useless in woods |
| `horseArcher` | 100 | 7.5 | 1.35 | 0.7 | Skirmish, retreats |
| `siege` | 40 | 2.0 | 0.2 | 0.5 | Required to assault walls; adds siege progress |

Combat resolution is deterministic given the RNG draw sequence: lanes (left / centre / right), flank
bonus, morale, terrain, supply, and a bounded random variance of ±8%. A battle resolves in one of five
outcomes (decisive win, win, draw, loss, rout) and the loser retreats toward supply.

### 3.9 Economy

Five income and three cost streams. Every one of them is visible in the ledger and moves through the
world.

| Stream | Direction | Mechanism |
|---|---|---|
| Land tax | in | `province.wealth × taxRate` collected monthly |
| Prosperity growth | in | `province.prosperity × 0.02` per month |
| Trade | in | Node graph flow × tariff |
| Tribute | in | 10% of a vassal's income |
| Spoils | in | One-time on occupation |
| Army upkeep | out | `men × 0.02` per month |
| Construction | out | One-time per building level |
| Court events | out | One-time, priced in balance |

Money does not teleport: `collectTax` fills `province.heldTax`, a caravan carries it along roads to the
capital, and only `deliverTax` writes `realm.gold`. A caravan intercepted by an enemy is lost.

---

## 4. World generation

Every campaign is a new continent. The generator is content: its quality bar is "a player can name
three places after ten minutes and describe the map's shape from memory".

### 4.1 Pipeline (deterministic, ordered)

`seed → tectonic mask → heightfield → climate → hydrology → biomes → province graph → settlements →
roads → cultures and realms → starting positions → validation`

1. **Tectonics.** Three to five ridged-noise plates produce a continental mask and two mountain
   chains; a coastline is the zero contour of the continental mask with fractal noise of amplitude
   0.03 and 6 octaves.
2. **Heightfield.** 641² samples. Ridged fbm for mountains, billowed fbm for hills, plain fbm for
   lowlands; a radial falloff guarantees sea at the map edge; a river-erosion pass of 40,000 droplet
   iterations carves valleys and deltas (deterministic order: droplets are seeded and processed in
   ascending index).
3. **Climate.** Latitude gradient, altitude lapse (−0.6 °C/100 m), and a simple rain-shadow: moisture
   advected from the west, dropped on the windward slope of each ridge.
4. **Hydrology.** D8 flow routing to local minima; lakes where a basin fills; rivers of order ≥ 3 get
   fords where the bank slope < 0.25 and bridges where a road crosses. Guarantee: every realm has
   access to drinkable water within 1.5 km of its capital.
5. **Biomes.** Seven: `plains, forest, hills, mountain, steppe, marsh, coast`. A province's biome is
   the mode of its cell biomes, weighted by cell area.
6. **Provinces.** Poisson-disc points (minimum spacing 1.8 km, jitter 0.35) over land only, Delaunay,
   Lloyd ×3, then a merge pass that removes provinces under 1.2 km². Target 580 ± 60 over ~1,660 km²
   of land, i.e. ~2.9 km² per province. The arithmetic is stated because it is easy to get wrong: a
   1.8 km disc over 48 km × 48 km yields roughly 700 candidates, and the merge pass brings that to the
   target band.
7. **Settlements.** Capital = the highest-value coastal or river province of a culture region; cities =
   the 8–12 highest prosperity potential with ≥ 4 neighbours; towns = province seats; villages = 250–350
   in fertile cells; castles on passes and straits; ports on deep-water coasts.
8. **Roads.** A minimum spanning tree over settlements weighted by terrain cost, plus one extra edge per
   city to the nearest city (creating loops), then bridges/fords placed where a road crosses water.
9. **Cultures and realms.** Eight culture seeds placed by a candidate-scoring pass (separation ≥ 6
   provinces, coastal and inland mix, one steppe culture inland, one maritime on a coast). Realm starts
   = the capital province plus its 6–10 nearest same-culture neighbours.
10. **Validation** (§4.3). A generator that fails is rejected and the seed is re-rolled with a
    recorded reason; the player never sees an invalid map.

### 4.2 Guarantees

The generator MUST guarantee, on every seed that passes validation:

- Sea occupies 22–30% of the map; at least one inland sea or large lake.
- Land area is 1,600–1,800 km² — 22–30% of 2,304 km² is water. A 580-province map therefore has
  ~2.9 km² per province, so provinces read as real territories, not hexes.
- At least two mountain chains, no chain crossing the map edge-to-edge without a pass below 900 m.
- Every capital has a path to the sea through provinces it could plausibly hold.
- At least one strait under 8 km with land on both sides (naval invasion is possible).
- River network connects ≥ 60% of provinces to a coast or lake.
- No province is an island of one province owned by a culture whose region is elsewhere.
- At least three provinces with prosperity potential in the top decile are contested (border provinces
  of two cultures) — so the map has something worth fighting for.
- Total armies possible at start (manpower) supports at least 6 armies of 12 units for each of 8 realms.

### 4.3 Validation rules

Each of these is a function that returns a reason string; a failed rule aborts the seed.

| Rule | Threshold |
|---|---|
| Water ratio | 0.22–0.30 |
| Province count | 520–640 |
| Largest province | < 1.5% of land (≈ 25 km²) |
| Smallest province | > 1.2 km² |
| Capital water access | within 1.5 km of a river, lake or sea |
| Realm start size | 7–11 provinces |
| Road connectivity | all settlements reachable from the capital |
| Pathfinder reachability | every province seat reachable by land or by a naval link |
| Culture separation | no two culture seeds within 5 provinces |
| Arable land per realm | ≥ 30% of its provinces have prosperity potential above the lower tercile |

### 4.4 The capital and the first ten minutes

The player's capital is generated at a harbour or river bend with a visible curtain wall, a keep, a
market square, and a road leaving toward the nearest city. The first tax caravan spawns on that road
within 20 s of the campaign starting. The camera opens at 6 km looking down the river toward the sea,
then eases to 2.5 km over 2 s — the player sees the shape of their realm before they see a panel.

### 4.5 Regeneration cost

A full generation (heightfield + erosion + provinces + settlements + roads) must complete in under
4 s on the reference machine, and the validation pass must reject under 5% of seeds. `npm run worldgen
-- 20` generates 20 seeds and prints the table: time, water ratio, provinces, and rejection reasons.

---

## 5. Art and asset pipeline

The art target is photoreal-leaning at the tactical tier and legible at the strategic tier — the same
world, read from 6 km and from 6 m. The pipeline that produces it is offline and owned: the repository
contains the sources, the generators, and the built bytes. Nothing is fetched at runtime.

### 5.1 Rules

- **No runtime generation.** Models, textures, audio, fonts and heraldry are built by `tools/assetgen`
  at build time, committed under `public/assets/`, loaded by the renderer. Exception: procedural
  noise inside shaders, and deterministic scatter of already-authored instances (§5.7).
- **Every asset is inspectable.** GLB, PNG/KTX2, OGG, JSON manifest entry. A human can open any of
  them.
- **Byte-reproducible.** `npm run assets` with the committed config reproduces identical bytes;
  `npm run assets:check` regenerates to a temp dir and diffs hashes. It runs in `verify`.
- **Generator contract.** Every tool: fixed seed in config, no network, no GPU dependency (CPU
  rasterisers only so CI reproduces it), writes a manifest entry `{id, hash, pack, tier, deps}`, and a
  `--check` mode. Floating-point output must be stable across CPUs, so generators round positions to
  0.1 mm and quantise vertex attributes to int16 with a per-mesh scale before writing a GLB; a bake on
  a different machine must produce the same hash or `assets:check` is meaningless. If a generator
  cannot be made deterministic, its output is treated as a binary asset and pinned by hash with a
  note explaining why it is not reproducible.

### 5.2 The toolkit

| Tool | Produces | Notes |
|---|---|---|
| `pbr-forge` | Tileable PBR sets: albedo, ORMS (Ao/Rough/Metal/Spec), normal, height | 4 families minimum per material, 1024²–2048², CPU noise stacks + authored parameter tables |
| `terrain-splat` | 5-layer splat weights + detail normals | Driven by biome × moisture × slope × altitude |
| `arch-kit` | Modular pieces per culture: wall straight/corner/gate/tower, house A/B/C, keep, church/temple, market stall, dock, warehouse, field, well, statue | 14 pieces × 8 cultures = 112 GLBs, each with LOD0–2 |
| `unit-forge` | Soldier bodies with rig and team-colour mask; horses, camels, elephants, siege engines | 6 types × 8 cultures = 48 kits; 3 LODs each |
| `tree-forge` | 12 tree species × 3 growth stages, wind-ready, billboard LODs | Cell-shaded far billboards generated from the mesh |
| `rock-forge` | Cliff, boulder, outcrop sets with triplanar detail | 4 sets, 6 variants each |
| `flag-forge` | Heraldry: 8 cultures × 60 generated designs on 4K cloth with weave normal | Grammar in `tools/assetgen/heraldry/grammar.ts` |
| `portrait-forge` | Character portraits as composited silhouettes + authored token faces | Not photographic; consistent, cheap, 8 styles |
| `sound-forge` | Ambience beds (8), siege and battle one-shots, UI ticks, music stings | OGG, mono/stereo as appropriate; offline render |
| `font-bake` | Glyph atlas from Cinzel + EB Garamond + hero glyphs | No runtime font fetch; atlas is a committed PNG |

### 5.3 Quality bars

- **Silhouette:** at 96 px, every unit type is distinguishable from every other by silhouette alone.
- **Material:** every material family has at least two micro-variants; no wall uses one texture for
  more than 40% of its surface.
- **Seam:** tileable maps show no seam at 4K and at 25% scale.
- **Scale:** a gatehouse is 1.2–1.4× a two-storey house; a soldier reads at 1.75 m; a courthouse door
  is 2.4 m; a wall tower 11 m; a keep 22–28 m.
- **LOD:** LOD0→LOD2 flicker under 1.5% of screen area in a moving camera probe at 60 fps.
- **Palette:** every asset's albedo stays inside the culture's palette plus terrain tint; a magenta
  roof fails.
- **Poly budget:** a settlement piece ≤ 6k tris at LOD0; a unit kit ≤ 4k; a tree ≤ 3k; a siege engine
  ≤ 8k.

### 5.4 Packs and loading

| Pack | Contents | When |
|---|---|---|
| `core` | Menu art, UI textures, fonts, glyph atlas, 4 heraldry samples | Boot, before the menu |
| `world` | Terrain splats, detail normals, rocks, all 12 tree species at 3 growth stages | After the menu, during the loading screen |
| `culture-<id>` | Architecture kit, unit kits, interior, ambience bed for a culture | The player's culture at load; others on first sight or during idle |
| `siege` | Engines, camp pieces, breach debris | First siege |
| `audio` | Music, stings, ambience | Streamed after the world is interactive |

Boot budget: `core` ≤ 1.5 MB, first interactive frame ≤ 6 s on the reference machine. `world` ≤ 40 MB.
Every pack is content-addressed (`/assets/<id>-<hash>.<ext>`) with a 1-year immutable cache header.

### 5.5 Materials

Every surface is a `MeshStandardMaterial` or `MeshPhysicalMaterial` (or a node graph that produces the
same response). No `MeshBasicMaterial` on any world surface. Ten base materials: `terrain`, `stone`,
`plaster`, `timber`, `thatch`, `metal`, `cloth`, `water`, `foliage`, `skin`.

### 5.6 Lighting and atmosphere

- Sun by clock: elevation and azimuth from the season and the map latitude; colour by a Kasten-Young
  style airmass approximation, from 2000 K at sunrise to 6500 K at noon.
- Sky: Rayleigh + Mie approximation with a 3-layer cloud deck (cirrus, cumulus, storm). Night: moon
  disc with phase, a 2,000-star field, and a faint Milky-Way band.
- Fog: height fog (base 200 m, thickness by weather) + aerial perspective per distance band.
- Shadows: 3–4 cascades to 1.5 km, PCSS-lite (2-tap blocker search), 2 shadow updates per second at
  strategic tier (the sun moves slowly) and every frame at tactical tier.
- Contact: GTAO at 0.5 resolution at High, SSAO at Medium, none at Low, plus an authored darkening
  decal under buildings.

### 5.7 Nature, settlement, army, effects — the visual checklist

**Nature.** 12 tree species in six families — oak/beech, pine/fir, birch/aspen, olive/cypress,
palm/tamarind, willow/tamarisk — each with 3 growth stages; wind animation (vertex shader, 2 sine layers +
gust noise); far billboards from 700 m; forest-floor darkening; seasonal palette per species; snow on
canopy in winter above 400 m. Grass as a 20 m ring of instanced blades at tactical tier only; rocks and
shrubs as scatter; reeds along water.

**Settlement.** Outer wall with towers at corners and a gatehouse on the road; streets as a simple
grid disturbed by noise; buildings placed by kind (wealth → house size); market square with stalls;
keep or church at the highest point; fields outside the wall in strips by irrigation level; docks on
water; devastation as rubble decals and a smoke column; an active siege adds a camp ring, engines,
and a breached wall segment swapped for a rubble variant.

**Army.** Formation blocks with real spacing: one soldier per rank and file, 8 ranks, ~0.9 m per man,
so 200 men occupy roughly an 18 m × 8 m block; soldiers visible under 120 m, billboards 120–700 m, a
footprint and a banner at higher tiers; per-unit banners use the heraldry texture from `flag-forge`;
march dust; camp tents and fires when encamped; siege engines at the walls; casualties as bodies that
fade over 30 s.

**Effects.** Dust, smoke columns, fire (torch, camp, burning building), rain (GPU-streaked, ground
ripples), snow (accumulation blend, drifting flakes), sea spray at the shore, weather haze; decals for
tracks, siege impacts, blood and rubble. One typed-array particle system; per-kind caps by tier
(Ultra 12k, High 6k, Medium 3k, Low 1k live particles).

**Post.** ACES filmic tone map; bloom on emissives only (threshold 0.9, radius 4 px at 1080p); a
season grade LUT; a warm/cool split by war/peace; slight vignette in photo mode only; no chromatic
aberration, no grain in gameplay. TAA-lite on WebGPU with a history clamp; MSAA 4× on WebGL2.

### 5.8 What "photoreal-leaning" means as a test

A frame is acceptable when all of these hold:

1. The season is readable without UI.
2. Terrain relief reads from the sun's direction within 2 s of looking.
3. A settlement's silhouette and its light sources are distinct from terrain.
4. Two material families are distinguishable at a 10 m viewing distance.
5. Sky, haze and ground agree on one light direction.
6. There is no visible tiling at any zoom tier in a static shot.
7. Nothing is pure black or pure white outside the sun and its reflection.

`shotprobe` computes 5 and 7 automatically (sun-angle consistency between sky, haze and terrain; the
clipping ratio from the luminance histogram) and 1 partially (the season palette's dominant hue). 2, 3,
4 and 6 are judged by eye against the committed screenshots in the §8.5 review, and a rejection names
the frame and the rule it broke.

---

## 6. Technical architecture

### 6.1 The closed dependency list

```
runtime:   three, zod (boundary validation)
build:     vite, typescript (strict), tsx, vitest
tools:     @gltf-transform/core, sharp — inside tools/ only, never imported by src/
forbidden: any UI framework (React and friends) anywhere in src/ — the UI is DOM built by hand
           against one 80-line store; any physics engine; any ECS; any date library; any utility
           library that lodash would have covered; any icon package; any CSS framework
```

The UI needs no framework because it is a fixed set of panels over one store: an 80-line
`createStore` with subscribe/set is enough, and a virtual DOM over a 3D canvas buys nothing. The list
is closed. A new dependency requires a written note with four lines: what it does, why 200 lines
cannot, its licence, and its gzip size.

### 6.2 Module layout

```
src/
  shared/    types, constants, math, rng, hashing, i18n keys and locales
  data/      cultures, units, buildings, edicts, doctrines, events, trade goods (pure definitions)
  sim/       worldgen/, economy/, army/, combat/, siege/, diplomacy/, dynasty/, court/, trade/,
             naval/, ai/, registry.ts, advance.ts, WorldState.ts, commands.ts
  render/    world/ (backend + interface), geo/, settlements/, armies/, fx/, env/, post/, materials/
  ui/        panels/, hud/, lib/ (DOM helpers, store, i18n-bindings)
  app/       main.ts, Game.ts, boot/, errorBoundary.ts, telemetry.ts
public/assets/   built output: packs, manifests, textures, audio. Never imported into TS.
tests/       unit/ (vitest), probes/ (tsx), fixtures/ (saves, command logs, expected hashes)
tools/       assetgen/ (per-tool folders), worldgen-report/, design/
docs/        adr/, benchmarks/, shots/, BUILD-PLAN.md, STATUS.md, BALANCE.md, CONTENT.md
```

### 6.3 The worker protocol

Main thread → worker: `Command` objects `{type, tick, payload}`, validated by a zod schema at the
boundary. Worker → main: `{type:'delta', tick, patch}` at most 10 per second, plus `{type:'snapshot'}`
on join or resync, plus `{type:'hash', tick, hash}` every 300 ticks for the replay verifier.

Protocol version is an integer in the handshake; a mismatch is a typed failure screen, never a silent
degrade. Commands are buffered with the tick they were issued at, so a replay reproduces the same
world from the same log. The delta patch format is JSON for v1 with a measured budget; binary
(MessagePack or a typed-array codec) only if the measurement in M11 requires it.

### 6.4 The renderer boundary

```ts
interface WorldRenderer {
  init(canvas: HTMLCanvasElement, quality: QualityPreset): Promise<BackendInfo>;
  setWorld(world: ClientWorld): void;
  applyDelta(delta: DeltaPacket): void;
  setCamera(state: CameraState): void;
  render(frame: FrameContext): void;
  pick(ndc: Vec2): PickHit | null;
  resize(w: number, h: number, dpr: number): void;
  dispose(): void;
}
```

Two implementations: `webgpu` (primary) and `webgl2` (fallback). Both must be **feature-complete**:
the WebGL2 backend may be cheaper (2 shadow cascades, no TAA, half-rate clouds, no volumetric haze)
but must never be missing a world feature. The capability probe writes the active backend into the
system line and the telemetry stream; a lost device degrades WebGPU → WebGL2 → a typed `FatalScreen`
with a retry, and the save is untouched.

Node materials are the contract: the WebGPU renderer requires `WebGPURenderer` +
`MeshStandardNodeMaterial`/TSL, and the WebGL2 backend consumes the same node graphs through three's
WebGL fallback path. Untyped `onBeforeCompile` shader surgery is forbidden for anything that must run
on both backends.

### 6.5 Chunked terrain and streaming

The heightfield is authority; its tessellation is streamed in 16 × 16 chunks over the 48 km map, each
with mesh, splat weights and collision samples, loaded in a 3-chunk ring around the camera with LRU
eviction, skirts for seams (no visible seam allowed; a seam fails the visual gate), and a decimated
LOD for the strategic tier taken from the same heightfield — never a second generator.

### 6.6 Performance contract

| Scene | High | Low |
|---|---|---|
| Strategic, 580 provinces visible | 16.6 ms p95 | 33 ms p95 |
| Operational over a province cluster | 16.6 ms | 33 ms |
| Tactical with a battle and 6 settlements | 16.6 ms, 90% of frames | 33 ms |
| City walkthrough | 16.6 ms | 33 ms |
| Draw calls, whole frame | ≤ 260 | ≤ 160 |
| Texture memory | ≤ 1.4 GB | ≤ 700 MB |
| Geometry memory | ≤ 800 MB | ≤ 400 MB |
| Sim tick | ≤ 8 ms at 8 realms / 640 provinces | ≤ 12 ms |
| First interactive frame | ≤ 6 s | ≤ 10 s |
| Save load to interactive | ≤ 3 s | ≤ 5 s |

The simulation always wins. If a frame runs long, the frame loop drops render work (LOD, effects,
shadow cadence), never tick count. p95 and worst-1% are recorded, not averages; every table names the
machine.

### 6.7 Error model and boot

Every boot path ends in one of: the menu, or a typed failure screen with a code, a one-line cause, a
retry, and a "copy diagnostics" button. The codes are fixed: `webgpu-and-webgl2-missing`,
`context-lost`, `worker-failed`, `asset-pack-missing:<id>`, `save-unreadable:<version>`,
`protocol-mismatch:<n>`. A blank screen is a defect worse than any crash.

### 6.8 Tests

- Unit tests (vitest) for pure functions: `warScore`, `provinceCap`, `siegeEstimate`, `roadCost`,
  `succession`, `tradeFlow`, generator validation rules.
- Probes (tsx) for integrated contracts: boot matrix, frame-loop containment, determinism, replay,
  save migration and round-trip, asset manifest, worker protocol, multiplayer.
- `npm run verify` runs typecheck → build → arch → unit → probes → determinism → balance, and is the
  definition of green. `--fast` skips the long balance runs.

---

## 7. Milestones

Thirteen milestones, 61 working days of budget in total. Each has an exit that is measured, not felt:
a milestone is done when its exit row is green and `STATUS.md` links the evidence. Budgets are for one
competent agent working alone; a milestone that runs 50% long is a warning, and two in a row means the
plan is wrong and the remaining scope is re-cut rather than the gates.

| # | Milestone | Budget | Exit |
|---|---|---|---|
| M0 | Foundation | 2 days | `npm run verify` green on an empty game shell; arch gate active; CI |
| M1 | World | 4 days | `npm run worldgen -- 20` table passes all validation rules; 3D terrain readable at all tiers |
| M2 | Simulation core | 5 days | determinism probes pass on 3 seeds; simcheck runs 30 years |
| M3 | Army and war | 5 days | 40–90 armies, sieges complete ≥ 70%, conquest reachable |
| M4 | Economy and caravans | 4 days | ledger reconciles; caravans visible; tax never instant |
| M5 | Court and dynasty | 5 days | succession, factions, court cards fire; legitimacy moves |
| M6 | The 3D world, first pass | 8 days | the four camera tiers are playable; the §8.5 screenshots exist |
| M7 | Asset pipeline | 6 days | `assets:check` byte-identical; all 8 cultures assembled |
| M8 | UI | 5 days | every panel reachable within two clicks; TR/EN parity; tokens only |
| M9 | Audio, tutorial, photo mode | 4 days | tutorial probe passes; 20-min first siege verified |
| M10 | Multiplayer | 6 days | host + 2 guests; fog never leaks |
| M11 | Performance and hardening | 5 days | §6.6 table measured; no crash in a 4-hour soak |
| M12 | Release | 2 days | tag v1.0.0; the report per §10 |

### M0 — Foundation (2 days)

- Vite + TS strict; DOM built by hand; an 80-line store (§6.1); vitest; `verify` script; `arch` script
  enforcing the import table in §3.3 (a Node script that walks the import graph and fails on a
  forbidden edge, with a fixture that proves it fails).
- Error boundary, typed failure screens, boot order (capability probe → core pack → menu).
- **Exit:** `npm run dev` shows a boot screen; `npm run verify` passes; `arch` fails on a deliberate
  reverse import in a test fixture.

### M1 — World (4 days)

- §4 pipeline in `sim/worldgen`; validation table; `npm run worldgen -- 20`.
- Terrain mesh builder with 16-chunk streaming and skirts; heightfield sampled at 641²; a debug
  overlay showing chunk ids and LOD.
- **Exit:** the 20-seed table shows ≤ 5% rejection, ≤ 4 s per generation; a screenshot at 4 tiers
  showing no seam; camera motion through the full altitude range without clipping.

### M2 — Simulation core (5 days)

- `WorldState`, `SimContext`, the seeded RNG, the registry with the empty daily/monthly systems,
  the worker protocol with commands and deltas, the replay log, the world hash.
- **Exit:** `determinism` passes 5 years on 3 seeds; `replay` reproduces 20 years; a tampered command
  log produces a different hash (a negative test).

### M3 — Army and war (5 days)

- Units, rosters, recruitment, movement with terrain speed and supply; combat with lanes, morale and
  rout; sieges with postures (`starve`, `assault`) and four methods; occupation records and war goals;
  war score ledger; peace table; AI that declares and pursues a goal.
- **Exit:** `simcheck 30` on 3 seeds: ownership churn 8–15% per 10 years; completed sieges ≥ 70% of
  started; `victoryprobe` reaches conquest within 150 years under a scripted aggressor; no army idle
  over 60 days while a war is active unless garrisoning.

### M4 — Economy and caravans (4 days)

- The economy (§3.9) with `collectTax → heldTax → caravan → deliverTax`; roads priced by length and
  terrain; buildings with three levels; prosperity as a pool with regen and depletion.
- **Exit:** `treasuryprobe` proves no instant tax; the ledger's monthly sum equals the deltas of gold
  within rounding; a caravan's position is visible and its delivery logged.

### M5 — Court and dynasty (5 days)

- Characters, traits, ageing, marriage, heirs, succession crisis; factions (3–5) with demands and a
  coup chain; legitimacy as a realm stat; court events as seasonal card choices from `data/events.ts`;
  the Divan producing 2–4 contextual, clickable suggestions per month.
- **Exit:** `courtProbe`: over 100 years, at least 3 succession crises and at least one coup; every
  faction demand is raised and then either resolved or ignored with a recorded consequence;
  `i18nprobe`: no text carries a raw number.

### M6 — The 3D world, first pass (8 days)

- `WorldRenderer` with both backends; sky, sun, fog; terrain splatting; water and coast; vegetation;
  settlement assembly from kits; army rendering; the four tiers; picking; the camera (§2) complete.
- **Exit:** the §8.5 screenshots exist; `shotprobe` passes luminance and sun-consistency
  checks; the frame budget holds at High on the reference machine for the strategic scene.

### M7 — Asset pipeline (6 days)

- The toolkit (§5.2) producing all content; manifests; packs; `assets:check`; the asset registry in
  the renderer with loud missing-asset failures.
- **Exit:** all 8 cultures have architecture, units, interior and ambience; `assets:check` is
  byte-identical on a clean checkout; a deliberately deleted asset produces the typed error by id.

### M8 — UI (5 days)

- The HUD (§9) on design tokens; the context column; command ring; chronicle; court; Divan; ledger;
  map modes; settings; keyboard map; accessibility paths.
- **Exit:** every panel reachable within two clicks from the map; TR/EN parity; no inline hex; icon set
  authored as glyphs; a focus trap and a screen-reader pass over the top bar and the context column.

### M9 — Audio, tutorial, photo mode (4 days)

- The audio mixer and assets; the ten-minute onboarding state machine; photo mode as the screenshot
  pipeline.
- **Exit:** `tutorialProbe` drives a new player to a successful siege in ≤ 20 real minutes using only
  the tutorial and the Divan; every screenshot in the report is taken through photo mode.

### M10 — Multiplayer (6 days)

- Host-authoritative WebRTC DataChannels; lobby; invite code; delta replication; fog-filtered guest
  projection; reconnect and resume; session telemetry.
- **Exit:** host + 2 guests in headless Chromium play a 5-year campaign for 30 minutes without a desync
  (`replay` hashes agree at the end); fog never leaks (a guest's client is inspected for hidden ids).

### M11 — Performance and hardening (5 days)

- Budgets enforced by `perfProbe`; memory ceilings; pack load times; a 4-hour soak; a device-lost
  recovery; a corrupt-save recovery.
- **Exit:** the §6.6 table measured on the reference machine and recorded in `BALANCE.md`; no crash in
  the soak; a pulled GPU cable recovers to WebGL2 with the save intact.

### M12 — Release (2 days)

- README, ARCHITECTURE, DECISIONS, STATUS, BALANCE, CONTENT; the release screenshot set; the report
  (§10); tag `v1.0.0`.
- **Exit:** the §8 gate table is all green; a fresh clone passes `npm ci && npm run verify`; the tag
  notes list what is in and what is not.

---

## 8. Acceptance gates

Twelve gates. The build is complete when all are true, on the reference machine, with the evidence
committed.

### 8.1 Gate 1 — The tree runs

`npm ci && npm run verify` on a fresh clone, on the reference machine and in CI, green. `npm run dev`
serves a playable game. The production build is code-split (not a single blob) and reports per-pack
sizes.

### 8.2 Gate 2 — Determinism

Same seed, same version, same command log ⇒ identical hash at any tick, proven by `determinism`
(5 years, 3 seeds), `replay` (20 years, hash every 300 ticks), and a negative test (a tampered log
diverges). The renderer appears nowhere in the hash inputs.

### 8.3 Gate 3 — Saves

`v1.0.0` writes and reads its own save (round-trip identical modulo timestamps); a save written by
the previous tagged build opens (a committed fixture from that tag, tested old → new one way); a
corrupt save names its version and refuses with a readable screen; a save edited to be invalid is
rejected by the zod schema with the field path in the message. Save `version` starts at 1 and the
migration table in `shared/save/migrate.ts` is the only place a version is interpreted.

### 8.4 Gate 4 — Gameplay

Measured on 3 seeds × 3 difficulties, 100 years each:

| KPI | Band |
|---|---|
| Ownership churn | 8–15% over 10 years |
| Siege completion | ≥ 70% of started |
| Conquest victory | reachable by year 150 under a scripted aggressor; achieved 90–130 |
| Sovereignty victory | year 45–65 |
| Throne victory | year 60–90 |
| Armies idle in wartime | < 10% for > 60 days |
| Court events per year | 3–6 |
| Faction demands per year | 2–5, ≥ 80% addressed by AI or player |
| Ledger reconciliation | exact to the integer |
| Trade share of income | 15–30% at year 100 |

### 8.5 Gate 5 — Visual

The screenshots below, each taken through photo mode, each passing §5.8:

1. Dawn at strategic tier over a continent with a coast, ≥ 2 realm borders, ~100 armies, one siege.
2. Operational tier over a mountain pass with a river crossing and a bridge.
3. Tactical tier over a city under siege, engines visible, breach visible.
4. City courtyard at night, windows lit, torches, a character.
5. A battle at tactical tier with casualties and a rout visible.
6. Snow in highlands at winter morning; a storm over a coast (two frames, one file each).
7. Photo mode at city tier with HUD hidden, 3840×2160.

Eight frames in total. Each is committed to `docs/shots/` with its scene id, backend, tier and p95
frame time in the caption.

### 8.6 Gate 6 — Performance

The §6.6 table measured on the reference machine, pasted into `BALANCE.md`, with p95 and worst-1%.
A missed budget is reported with the measured value, the cause and the remediation.

### 8.7 Gate 7 — The fallback is a full game

A WebGL2-only browser (WebGPU disabled) plays the same campaign with every world feature present:
a screenshot from each scene in §8.5, backend `webgl2` in the caption. Any feature that exists
only on WebGPU is declared photo-mode-only and visibly gated.

### 8.8 Gate 8 — The first twenty minutes

A written playthrough script, executed by someone who has not played, reaches a successful siege in
under 20 real minutes using only the tutorial and the Divan; `tutorialProbe` encodes the state
machine.

### 8.9 Gate 9 — Multiplayer

Host + 2 guests, 30 minutes, 5 years, no desync; fog never leaks; a protocol bump is required for any
wire change and recorded.

### 8.10 Gate 10 — Content complete

8 cultures × (14 architecture pieces, 6 unit kits, 1 interior, 1 ambience bed, 1 heraldry grammar,
1 name lexicon); 6 unit roles; 5 buildings × 3 levels; 8 edicts; 10 doctrines; 12 trade goods; 20
court event cards; 4 victory conditions. Counted from the manifest, not from memory.

### 8.11 Gate 11 — The documents are true at the tag

`README`, `ARCHITECTURE`, `DECISIONS`, `STATUS`, `BALANCE`, `CONTENT` exist and match the build on the
tag date: no doc describes a feature that is not in the build; no doc repeats a number that has no
command. `grep -ri "todo\|tbd\|coming soon" docs/ src/` returns only the prohibition list.

### 8.12 Gate 12 — The owner can run it

The README says the exact Node version, the commands, what to click, where the screenshots land, and
which backend their machine will get. `npm run dev` binds a host-agnostic port and prints the URL.

---

## 9. Interface

The interface is a clerk's desk over a world: paper, ink, iron, tabular figures, no ornament that does
not carry information.

### 9.1 Layout

```
┌───────────────────────────────────────────────────────────────────────────┐
│ top bar: crest · dynasty · ruler · legitimacy · treasury(+trend) ·        │
│          manpower · stability · prestige · exhaustion · date · speed    │
├───────────────┬───────────────────────────────────────────────┬───────────┤
│ left rail     │                                               │ context   │
│ (map modes,   │                   3D WORLD                    │ column    │
│  chronicle,   │                                               │ (province │
│  court,       │                                               │  army,    │
│  divan,       │                                               │  siege,   │
│  ledger)      │                                               │  court)   │
├───────────────┴───────────────────────────────────────────────┴───────────┤
│ command ring (contextual, on selection)      ·  alerts  ·  speed cluster  │
└───────────────────────────────────────────────────────────────────────────┘
```

Panels are opaque paper or iron; the map is never dimmed behind a translucent panel. A panel's
maximum height is 70% of the viewport; it scrolls internally with a visible scrollbar.

### 9.2 Panels

**Province.** Name, owner, culture, biome, prosperity (with 12-month sparkline), unrest, buildings
(each level), garrison, tax yield, export good, a "go to" button, and two to four contextual actions
priced from balance.

**Army.** Name and crest, composition by unit type with counts, strength/morale bars, supply state,
orders queue, march destination with ETA and terrain penalty, and a formation panel (front/centre/flank
assignments). Siege orders show the chosen posture and method with the estimate in days.

**Siege.** The two postures, the four methods (each with its cost, casualty curve and counter), the
estimated days with its factors listed (fort level, garrison, weather, supply), and a relief-warning
line if an enemy army is within 5 days.

**Court.** The ruler, heir, marshal, chancellor, spymaster and three to five faction leaders as
portrait cards, each with traits, opinion of the ruler, and one demand. Marriage, education, and
appointment actions live here.

**Divan.** Two to four suggestions per month, each a card: what, why (the state that triggered it),
the expected effect, the price, and a "do it" button that issues the same command the player would.
Suggestions must be actionable, priced and dismissible with a reason.

**Chronicle.** An event log with a year/month grouping, filters by kind (war, court, economy,
diplomacy), a glyph, and a "pin to map" action. Every entry is a generated sentence with numbers bound
from state, not a template that hides them.

**Ledger.** Income and costs by stream for the last 12 months as a table and a stacked bar; a
projection for the next month; reconciliation to the integer.

### 9.3 Map modes

Terrain, political, supply, diplomacy, war. Each is a shader mode over the same terrain, with a legend
panel that names every colour used. Political mode keeps terrain relief visible at 30% so borders read
as paint on a landscape, not paint on a flat page.

### 9.4 Tone and copy rules

- The realm speaks as an institution: "the crown", "the house", "the realm". Never "I", never "you" in
  the ruler's voice except in a confirmation of an order the player just gave.
- No exclamation marks. No jokes. No encouragement. No "Welcome back".
- Numbers are always tabular, always with a unit or a percentage, never "a lot".
- A missing requirement is stated as such: "Requires a market (level 1) in this province."
- Every tooltip states the effect and the source: "Prosperity +0.4/month (irrigation 2, river)".

### 9.5 Motion and feedback

Selection is a gold outline with a 120 ms ease. A command's acknowledgement is a 200 ms iron flash on
the panel plus a line in the chronicle — never a toast in the middle of the screen. Alerts live in one
stack, sorted by severity, each dismissible, each pinned to a map location. No modal dialogs except:
peace terms, faction ultimatums, succession, and settings.

### 9.6 Settings

Graphics (preset, backend, resolution scale, shadow cadence, vegetation density, particle cap), audio
(master, ambience, sfx, music), controls (remap, sensitivity, invert, smoothing), accessibility
(reduced motion, contrast, text scale, colour-blind palettes, subtitles for stings), and a telemetry
line toggle showing backend, fps, sim ms, render ms, draw calls, chunk count.

---

## 10. Report format

The final message is evidence, not a narrative of effort. It contains exactly these seven parts,
in this order, and nothing else except a one-paragraph answer to "is it finished".

1. **What is in the build** — by milestone, one line each, with the exit that passed.
2. **The gate table** — all twelve gates from §8, each `PASS`, `FAIL` or `NOT RUN`, with a one-line
   evidence pointer (a command, a file, a screenshot name).
3. **Measurements** — the KPI table (§8.4) and the performance table (§6.6), copied from command
   output, with the machine named.
4. **Screenshots** — the §8.5 set, with captions (scene, backend, tier, p95).
5. **Decisions** — every ADR, one line each: decision, alternative, cost to reverse.
6. **Known gaps** — each with the measured state and the next probe that would close it.
7. **How to run it** — `npm ci`, `npm run dev`, what to click first, where the shots are.

A gate reported `PASS` without evidence is treated as `FAIL` and the report is rejected.

---

## Appendix A — The numbers, in one place

| Constant | Value |
|---|---|
| World units | metres |
| Map | 48 km × 48 km, heightfield 641² at 75 m |
| Altitude range | 0–2,400 m |
| Provinces | 520–640, target 580 |
| Realms at start | 8 |
| Tick / day / month / season / year | 100 ms / 10 ticks / 30 days / 90 days / 360 days |
| Speeds | 1×, 2×, 4×, 8×, 32× |
| Start year | 1200 |
| Unit types | 6 roles; 48 culture kits |
| Men per unit | 200 spear, 200 infantry, 160 archer, 100 cavalry, 100 horse archer, 40 siege |
| Province area | ~2.9 km² average (land 1,600–1,800 km² ÷ 580) |
| Map altitude at 641² | one sample every 75 m |
| Buildings | 5, max level 3 |
| Edicts / doctrines / trade goods | 8 / 10 / 12 |
| Court events | 20 cards |
| Victory conditions | 4 |
| Camera tiers | 4: city 1.5–30 m, tactical 30–300 m, operational 300–2,500 m, strategic 2,500–8,000 m |
| Camera FOV | 50–70°, default 60° |
| Speed of a day | 1 s at speed 1 |
| Frame budget High | 16.6 ms p95 |
| Draw calls High | ≤ 260 |
| Core pack | ≤ 1.5 MB, first interactive ≤ 6 s |
| Audio pack | ≤ 12 MB, ≤ 12 simultaneous streams |
| Save version | integer, starts at 1 in v1.0.0 |

## Appendix B — Glossary

- **Tick** — the simulation's 100 ms heartbeat; ten make a day.
- **Tier** — a semantic camera band: `city | tactical | operational | strategic`.
- **Preset** — a hardware budget: `low | medium | high | ultra`.
- **Backend** — the graphics path: `webgpu | webgl2`.
- **Pack** — a content-addressed bundle of built assets.
- **Kit** — a modular asset piece the assemblers place.
- **Assembler** — deterministic code turning sim state plus kits into scene instances.
- **Probe** — a headless script that asserts one contract and prints pass/fail.
- **Benchmark** — a dated record of measured numbers with the command that produced them.
- **Gate** — a probe or table that blocks commit, merge or release.
- **Churn** — provinces changing owner per decade as a share of all provinces.
- **Ledger** — the monthly income/cost statement; the only place money is counted.

## Appendix C — Self-audit answer key

Answers to §0.10, for checking your reading before the first commit.

1. One world unit is one metre; the map is 48 km × 48 km on a 641² heightfield.
2. One tick is 100 ms; ten ticks per day; 360 days per year.
3. `Math.random`, `Date.now`/`performance.now`, and anything locale- or order-dependent (`Intl`,
   unordered `Set`/`Map` iteration); replaced by the seeded `Rng`, `world.tick`, and sorted iteration.
4. Hold 65% of all provinces at any time; proven reachable by M3's scripted-aggressor probe inside 150
   years.
5. 520–640 provinces, target 580; a seed that fails validation is rejected with a reason and re-rolled
   with a recorded counter.
6. `operational` (300–2,500 m) and `tactical` (30–300 m).
7. Postures: `starve`, `assault`. Methods: `starveOut`, `escalade`, `nightRaid`, `bribeGates`. Invalid
   pair: `bribeGates` under `assault` (you cannot bribe a gate you are already battering).
8. 16.6 ms p95 at High on the reference machine named in `BALANCE.md` (desktop, discrete GPU from 2021,
   1080p, current Chrome).
9. `core` holds menu art, UI textures, fonts and the glyph atlas plus four heraldry samples; the
   `world` pack loads after the menu, and `culture-<id>` follows at world load.
10. It spawns on the capital's road in `sim/economy/caravan.ts` and teaches that tax is physical,
    travels, and can be lost.

## Appendix D — What is not in this release

State these in the tag notes rather than leaving them ambiguous:

- No mod loader. Data registries are mod-friendly; shipping a loader is a post-release ADR.
- No scripted campaign. The dynasty layer is systemic; scenarios are data, later.
- No mobile-first redesign. Mobile must work (a touch layout, 30 fps tier) but the reference is desktop.
- No monetisation, accounts, telemetry PII or store integration.
- No editor. The world generator's parameters are the editor.
