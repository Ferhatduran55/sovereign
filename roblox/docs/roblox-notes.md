# Roblox port: engineering notes

Everything in this file was measured on the port, not assumed. If a number is
here, a script in `scripts/` reproduces it.

## Why the port is not a terrain port

The browser build's selling point was a continuous 48 km camera over photoreal
terrain. Roblox cannot express that: 20k triangles per mesh, 1024² textures, and
float32 coordinates that start to jitter around 10,000 studs. A 48 km map at any
sane stud scale is past 100k studs, so a ground-level continuous camera is not a
trade-off, it is not possible.

The port is therefore a **strategic map plus battle scenes**:

- the campaign map is a heightfield rendered from the same generator the browser
  build uses, viewed from a strategic camera (roughly 2,000 studs altitude, whole
  continent in view, orbiting);
- a battle is its own scene, built from the province's terrain parameters, with
  the army rosters resolved by the same combat model that ran on the web;
- the 1:1 relationship the browser build had between camera position and terrain
  detail is replaced by a 1:1 relationship between *province identity* and terrain
  features, so the map still tells you where you are.

## The performance work, with numbers

All timings below are the Luau CLI at `-O2 --codegen`, which is the closest
offline approximation of a Roblox server. The CLI defaults to `-O1`, which is
about 3x slower; measuring world generation at the default level produced a
misleading 139-second figure for a single world.

| Stage | Time | What changed |
| --- | --- | --- |
| First heightfield, 641² cells, linear Voronoi | 139 s | baseline: 410,881 cells × 580 seeds |
| Heightfield at 257², jittered-grid Voronoi | 16.8 s | 9 candidate tests per cell instead of 580 |
| `bit.ts` on `bit32` instead of double emulation | 11.2 s | `imul` 1120 ns → 8 ns |
| `hashInt` moved to its own leaf module | 5.8 s | no cross-module upvalue lookups in the noise path |

The final world is 464 provinces, 8 realms, land fraction 0.606, generated in
about 5.8 s offline. On a Roblox server the native tier is faster still, but 5.8 s
is the number to design against: generation runs once, in the lobby, while players
are still choosing a realm.

### What made the first version slow

1. **Double-based bit emulation.** The first `imul` split 32-bit products into
   four 16-bit partials using `math.floor`, `%` and division. Bit-exact
   (`scripts/parity-run.py` verified it) and catastrophically slow: 1120 ns per
   multiply, 32 µs per Perlin sample. Luau's `bit32` compiles to a native
   instruction, and the same decomposition written on `bit32.band` /
   `bit32.rshift` costs 8 ns.

2. **A wrong belief about `bit32`.** The first version avoided `bit32` because it
   "loses precision above 2³¹". For bit operations it does not — but the *product*
   of two 32-bit values is computed in a double and does lose its low bits.
   `imul(-1, -1)` arrives as 18446744065119617000, whose low 32 bits read as 0
   instead of 1. Writing `bit32.band(a * b, 0xffffffff)` produced 0/15 parity.
   The four-part decomposition is not optional.

3. **Nearest-seed by linear scan.** 410,881 cells × 580 seeds is 238 million
   distance tests. A jittered-grid Voronoi needs nine, and returns the same
   nearest centre.

4. **`math.floor` in every primitive.** 27 ns per call on the native tier. The
   entry points that took a raw number normalised it twice; the ones that took a
   value `bit32` had already reduced did not need to.

## Bit-exactness: what "parity" means here

`scripts/parity-run.py` prints 15 scalars from the Luau implementation and from
the browser's TypeScript (run through Node with `--experimental-strip-types`),
formats both with `%.20g`, and diffs the text. It must report 15/15.

The three fixes that got it there, each of which cost a debugging round:

- **`dcos(a) = dsin(a + π/2)` is wrong.** Adding π/2 rounds `cos(3π/2)` =
  −1.8369701465288538e-16 to exactly 0; after the float32 rounding the step in the
  gradient table this flips a sign bit for about 1.15% of Perlin samples. `dcos`
  reads the sine table directly through the same private reduction instead.
- **The gradient table cannot be recomputed.** The browser build fills a
  `Float32Array` with `Math.cos`/`Math.sin` of 256 angles. Luau's libm agrees to
  1.11e-16, which is enough to differ in the last bit for about one gradient in
  256 — and one gradient changes every coastline. The 256 post-rounding values are
  therefore **baked** in `src/shared/util/gradient-table.ts`, generated from V8 by
  `scripts/gen-gradient-table.mjs`. Never hand-edit it, never compute it at
  runtime.
- **Compare numbers, not text.** Lua prints `1.4985739758879219308e-05` where Node
  prints `0.000014985735...` for the same double. An early bulk comparison called
  25,540 samples "different" purely because of formatting.
  `scripts/parity-bulk.py` parses both sides with Python's `float()`.

## Battle model

The browser build resolves battles as a loop over three lines (left, centre,
right) with organisation per line. The port keeps that shape and makes the loop
resumable, so the server can advance a battle one round at a time and broadcast
it.

Calibration is checked, not vibed. `scripts/run-battle-check.py` prints:

```
ratio  open  hills
1.00     0%    0%
1.10   100%    0%
1.25   100%   45%
1.50   100%  100%
```

That is the design: an attacker needs roughly 1.1x for an even fight on open
ground and 1.25–1.3x into terrain, and a 2:1 attack takes about eleven rounds.
The four bugs that produced the first, wrong version of that table:

1. **Empty flanks counted as broken.** Single-line armies have no troops on left
   or right, and the code set their organisation to 0, which satisfied the break
   test on round one. Every battle was a 100% attacker win regardless of numbers.
2. **The defender's advantage was a multiplier.** A 1.6x defence multiplier is a
   hard force-ratio threshold: 1.59x loses 100% and 1.61x wins 100%. Players read
   step functions as cheating. The advantage is now a blend, and the outcome is
   scored from men, organisation and momentum rather than from whichever threshold
   fired.
3. **Organisation never actually drained** after the break threshold was lowered,
   so every battle ran to the round limit and was decided by noise.
4. **The probe used the same seed for every trial**, so "weather changed nothing"
   measured the probe rather than the model.

## Determinism rules for anyone touching the simulation

- No `math.random`, `tick()`, `os.time()` or `workspace:GetServerTimeNow()` in
  `src/engine` or `src/data`. Time enters only through `campaign.ts`, which owns
  the tick counter.
- No `math.sin`, `math.cos`, `math.atan` in the noise path. `shared/util/trig.ts`
  tables them with the values V8 produces; the noise itself uses baked gradients.
- `math.sqrt`, `+ − × ÷` and `math.floor` are IEEE-754 exact on both runtimes and
  are safe.
- Every random draw takes its `Rng` from the world seed and a stable identifier
  (battle id, province id), never from a shared stream.
- `Math.fround` is reimplemented (`shared/util/bit.ts`) because the browser build
  stores tables in `Float32Array`; the doubled precision would be a different
  world, not a better one.

## Armies, movement and the campaign AI

Armies walk along the province road network at their slowest unit's pace, so a
column with a siege train moves at 29 units/day against cavalry's 60 — roughly
half speed, which is the entire reason a realm thinks twice about bringing one.
`marchDaysRemaining` returns a fraction and the HUD rounds it up; an army that
needs 4.14 days arrives on tick 5, and the gate asserts exactly that rather than
"within one day".

Supply drains at 8.5%/day in enemy ground and recovers at 18%/day at home, so a
full magazine lasts about twelve days — three provinces. That is deliberate: the
campaign has to force a choice between going deeper and going home.

### The AI is where the game is, and where it went wrong

The first version of `engine/ai/campaign.ts` passed the gate that existed at the
time and produced a thirty-year campaign with **20,321 battles**, every realm
bankrupt, and no province ever held. Six separate defects, each of which alone
looked like a balance tweak:

1. **War was never checked before battle.** Two armies in the same province
   fought regardless of whether their realms were at war, so peace treaties were
   decorative. Fixing this alone halved the battle count.
2. **Peace was unreachable.** The peace branch sat last in `decideRealm`, behind a
   `return` in every branch above it. A realm at war always has something to do,
   so it never reached the end of the function. Peace is now checked *first* and
   ends the realm's month.
3. **No levy cooldown.** A destroyed army was replaced within a month, so a beaten
   realm met its enemy at full strength every time and no war ever resolved.
   `Army.raisedTick` now enforces a six-month cooldown, and a realm fields a third
   of its manpower rather than 55%.
4. **The economy produced no income at all.** `advanceDay` decayed province heat
   and regenerated manpower but never added gold, so every realm ran negative
   while fielding armies. Income, upkeep and court spending now exist.
5. **Gold compounded into six figures.** With income but no spending, a thirty-year
   peace left realms with 880,000 gold and every war trivially affordable. A
   monthly court-spending share drains the surplus.
6. **Garrisons were 44 men.** `population` is ~870 per province at these balance
   numbers, so `population * 0.012` was a token. `SIEGE.garrisonShare` is 0.035 and
   the AI compares its host against garrison *plus* any enemy field army within
   reach, rather than walking into the army two provinces away.

After those six, thirty years on seed 123456 gives: **3,513 battles, 1,204
sieges, 528 provinces taken, 96 wars declared and 92 ended**, fighting on 26% of
days, no realm above 23,000 gold. That is a campaign with a story in it.

### Two design decisions worth keeping

- **Battles and sieges live outside `WorldState`.** They are transient and large;
  a save taken mid-battle would otherwise have to serialise a half-fought battle.
  `CampaignRuntime` holds them next to the world and is created fresh per server.
- **A battle's RNG is seeded from the world seed and the *pair of armies*, not the
  battle id.** The same two armies meeting on the same day fight the same battle
  even if a different number of other battles happened first that morning.

## Server cost, measured

`TICKS_PER_DAY` is 10, so the loop runs 10 ticks a second at 1x and 320 at 32x.
Measured on a 464-province, 8-realm world with armies in the field:

| what | cost |
|---|---|
| one tick, no day boundary | 0.073 ms |
| one full day (economy + AI month + armies) | 0.892 ms |
| a later year, 20 armies, 2 wars | 0.989 ms |
| 32x speed, sustained | 2.85 ms of CPU per second (0.3% of a core) |

The day is the expensive unit and it happens ten times a second, so the campaign
costs about 9 ms per second of wall clock at 1x. There is room for a much larger
map or many more armies before the server notices.

## The client: a board, not a landscape

Roblox cannot express the browser build's continuous 48 km camera, so the map is a
plane of tiles — one Part per province, coloured by owner and tinted by terrain. A
tile is one click target and one colour change; terrain drawn as geometry would make
a revolution cost a repaint of a mountain.

Three measurements decided the look, and two of them were wrong first:

- **`WORLD_TO_STUD` is 3.2.** The first value, 0.6, came from a guess that a
  464-province map spans 2,600 world units. It actually spans 1,281 x 1,275 (377
  provinces on seed 123456), so 0.6 shrank the continent to a 769-stud board — a tile
  3.6 studs wide, smaller than a character. At 3.2 the map is ~4,100 studs and a tile
  ~19.
- **Tile size is derived, not constant.** A fixed 6 world units left 19-stud tiles 208
  studs apart: a map made of dust. `tileSize()` computes `sqrt(area / provinces)` from
  the frame and takes 92% of it, so a 200-province map and a 2,000-province map both
  read as maps.
- **Positions are sent unrounded.** The frame used `math.floor` on province and army
  coordinates, which saved nothing (a double in a Roblox number array costs the same
  as an integer) and cost 2.4 studs per province at map scale — half a tile.

### The off-by-one that looked like balance

`ProvinceState.id` is zero-based; `w.provinces` is a Luau array and therefore
one-based. Seventeen call sites indexed `w.provinces[id]`, which returns the province
*after* the one asked for. Sieges applied to a neighbour's province, garrisons were
read from the wrong province, the AI marched on a province adjacent to its target.

Nothing crashed. The campaign ran, provinces changed hands, and the AI gate passed —
because a shifted lookup is still a valid lookup. It was found by driving one battle
through the real day loop and watching the two armies never meet: they were two
provinces away from each other in every coordinate the day loop read.

`provinceOf(w, id)` is now the only sanctioned lookup. It scans instead of indexing,
so a mismatch fails loudly rather than shifting by one.

## Gates, and what each one costs

Ten gates, all passing, in `npm run verify`:

| gate | checks | time | what it would catch |
|---|---|---|---|
| parity | 15 | 1 s | a trig noise bit drift vs the browser build |
| parity bulk | 20,000 | 3 s | the same, at scale |
| data | — | 1 s | a registry that does not resolve under Luau |
| worldgen | 20 | 6 s | an unowned province, a disconnected realm |
| battle | 907 | 2 s | an unbalanced force-ratio curve |
| march | 17 | 1 s | speed, supply and starvation regressions |
| campaign AI | 18 | 9 s | a world where nothing is ever decided |
| client | 28 | 6 s | a map that draws the wrong province, a HUD that lies |
| play | 26 | 18 s | a seam between systems that no unit test crosses |
| server smoke | 8 | 6 s | a boot failure, an unregistered remote |

The last three were added after the systems they cover had already shipped broken: the
client had no gate while the map scale and position rounding were both wrong, the
campaign had no gate while every realm went bankrupt, and nothing tested the seams —
which is exactly where a second instance of the province off-by-one was still live in
`neighboursOf`, making the AI read the road list of a different province when deciding
who to attack.

The play gate is the one worth keeping honest. It walks the path a player walks:
raise a levy at the capital, order it to the front, order it onto a hostile province,
watch the siege resolve and the province change hands, then have a relief force
contest it. On seed 123456 that is 7 days to the front, 2 more to the target, 34 days
of siege. If any of those numbers becomes absurd, the gate says so by failing the
coherence checks rather than by a balance table.

## What "a Roblox game" changed

The port started as a simulation with a client attached. Making it a Roblox game meant
deciding what the platform's multiplayer model demands, and several things the browser
build does are simply wrong here.

### Fog of war is an anticheat, not a visual effect

The browser build filters what each client receives. That is not optional on Roblox
either, and for a harsher reason: **Roblox replicates what the server sends**. A
province in a `FireAllClients` payload is readable by every client with an explorer or
four lines of script. "Hidden" terrain is not hidden — it is merely not drawn.

So `sendWorldFrame` builds one frame *per player*. A fogged province still travels, but
only its identity and geography: owner, prosperity and population are replaced with -1.
An enemy army standing in the fog is **not in the payload at all**, so a modified client
cannot find it by any means. On seed 123456 a realm sees 86 of 377 provinces.

The fog gate checks this structurally — it reads the arrays the server would send and
asserts no hidden owner, no hidden wealth and no fogged army reaches them.

### A player leaving is not a game over

The campaign loop now takes `humanRealms: () => Array<number>` — a *function*, not a
list. The answer changes while the server runs: a player joins, takes a realm away from
the AI, and leaves again. Capturing a list at boot would have left the AI playing a
human's realm for the rest of the server's life. That bug was live for exactly one
commit: `startCampaign` was called with `humanRealms` never passed at all, so the AI had
been playing *every* realm including the player's since the AI landed.

`releaseRealm` hands the realm back to the AI rather than deleting it. A persistent
server cannot delete someone's country because they disconnected, and a player who
rejoins should find their war where they left it.

### Speed is a vote

One player's speed control is a single-player assumption. On a shared server the world
runs at the **slowest vote among players**, and 0x anywhere pauses for everyone. A
spectator's vote does not count: watching is not steering.

### Diplomacy belongs to the player, and only to the player

`server/diplomacy.ts` exists because the AI's rules and a player's rules are not the
same. A player may declare war on a realm they **border**, once, after a year of peace —
no war at a distance, because the campaign has no expeditionary logistics. A peace
offer is judged by the *other* side's situation: a human target is asked and answers
themselves; an AI target decides with a reproducible roll so a replay reaches the same
peace.

### The roblox-ts method trap

`onSpeed(speed: number): void` in an interface compiles the *call site* to
`callbacks:onSpeed(speed)` — an implicit `self` that shifts the real argument away.
`onWar` sent a table where a realm id was expected, and the server refused every war for
a reason that pointed nowhere near the bug. Declaring callbacks as
`onSpeed: (speed: number) => void` compiles to a plain call.

This was live in the *order* path's neighbour too: the speed buttons had been sending
`self` as the payload since the HUD was written, and worked only because a table is a
table and `typeOf(requested) !== "number"` happens to be checked downstream.

## The place is a build artifact

`Sovereign.rbxlx` is committed, because "install Rojo and sync" is not an install: the
person who wants to play is not necessarily the person who wants a toolchain. The file
is generated from `out/` by `scripts/build_place.py`, and `run-place-check.py` asserts the
committed place still matches the source.

The builder is not a bundler. It wraps every compiled `.lua` in the Instance class its
*filename suffix* implies (`main.server.lua` → `Script`) and nests it where the compiled
`TS.import` calls will look. The layout is not a choice made here: `rbxtsc` emits
`TS.import(script, game:GetService("ServerStorage"), "engine", "fog")`, so `fog` must be
at `ServerStorage.engine.fog`. `default.project.json` is the contract, and this script
and Rojo are two readers of it.

Four bugs the gate caught, each of which produced a file that opened and ran nothing:

**Services emitted as Folders.** The first version wrote `<Item class="Folder">` named
`ServerStorage`. That is not `ServerStorage`: `GetService` returns the real, empty
service and the folder sits beside it, so every `WaitForChild("engine")` waits forever.
The whole game hangs on a folder that looks correct in the Explorer.

**The client under `ReplicatedStorage`.** `LocalScript`s do not run there. They run in
`StarterPlayer.StarterPlayerScripts` — which copies into a player's `PlayerScripts` on
join, character or no character, so the build's lack of a character does not matter.

**Duplicate referents.** Referents were hashed from name-and-depth, so two modules at the
same depth could collide, and Studio rejects a place with duplicate referents outright.
Full-path hashing plus a collision loop.

**Truncated source.** Every script's text is compared byte-for-byte with the file it came
from. A `]]>` inside a comment would end the CDATA section and silently cut the module.

Two structural decisions worth stating because they are not obvious from the code:

- **No character ever loads.** `Players.CharacterAutoLoads = false`. A character means a
  camera following a head, and the camera must be over the board. Without it there is
  also no physics body to fall out of the world and no respawn to interrupt play.
- **Scenery is static, visibility is not.** Terrain and province kind never change in a
  campaign, so castles, mountains and forests are built once from the first frame. What
  changes is who owns them: a province changing hands repaints its stone from the
  *remembered original*, never from its current colour, or the second owner's tint would
  be a coat over the first's. Fog hides scenery by transparency rather than reparenting,
  because reparenting 377 models per frame is the cost the renderer exists to avoid.

### Why `out/` is checked in

The usual rule is that compiler output does not belong in a repository, and it was
followed here until the place file existed. Then it became a contradiction: the artifact
that *is* the build was committed, so that playing needs no toolchain, while the Luau it
was generated from was ignored -- which left a fresh clone unable to check the one thing
it ships. `run-place-check.py` failed with "run rbxtsc first" on a clean checkout, which
is exactly the moment a reader wants an answer rather than homework.

The cost is real and is paid explicitly: checked-in Luau can drift from `src/`. The place
gate rebuilds with the compiler when one is installed and compares every file, so a
source edit that was never compiled turns the gate red; without a compiler it says so and
skips, because a reader who only wants to verify the downloaded place should not need
`npm`. Both behaviours were verified by editing `MAX_PLAYERS` and watching the gate name
`out/server/session.lua`.

## Earth, and a lobby

The map was a fictional continent and the year was a constant. Both are gone: the board is
Earth and the year is a vote.

### The map is real, at the resolution the board can show

`src/data/earth.ts` is generated by `scripts/gen-earth.py`: coastlines as hand-traced
polygons at about five-degree resolution, and 422 named cities at their real coordinates.
The polygons have to be *hand*-traced because there is no network at build time, and the
resolution is chosen against the board, not against a map: at 392 provinces a cell is
about 70 km, so a coastline correct to ±100 km is correct to one and a half tiles.

`generateEarth` returns the same `Geography` the fictional generator returns, so nothing
downstream knows the difference. Three things genuinely changed: the land mask is a
polygon test rather than a noise field, province centres are real cities rather than
dart-thrown seeds, and biome comes from latitude and a noise term rather than elevation --
because on a real map there is no elevation, and deserts are where they are because of
latitude, not height.

Four bugs the map produced, each caught by a test rather than by looking at it:

- **`placeRealms` shared its province records with the geography.** Two worlds placed from
  one `Geography` aliased each other's provinces, so applying an era to one applied it to
  both. In the lobby that would have meant a re-generated world carrying the previous
  match's devastation. Fixed by copying, which then immediately exposed the *second* bug:
  ownership was written into the geography while the world held copies, so every province
  came out unowned -- a grey board with a HUD insisting the realm held sixty provinces.
- **Names were indexed by province id rather than carried with the seed.** One skipped
  city shifted every subsequent name by one, so Rome's ground was called Carthage and
  Carthage's was called Volubilis, while the coordinates in `earth.ts` were right.
- **Italy was missing from the coastline.** The Eurasian ring's southern edge runs along
  the Alps, which is correct for the Po valley and leaves the whole peninsula as sea.
  Rome was being nudged 160 km north into the Alps by the land-snapping search.
- **Eleven provinces had no neighbours**, including Delhi, Panama and Sydney -- not
  islands, but cities that share fewer than two cells with every neighbour. A province
  with no neighbours cannot be invaded and the AI never visits it.

### Eight realms on one dominant landmass

The capitals used to be placed by farthest-point sampling, which is right for one blob
and wrong for Earth. The province graph is one component of 296 and twenty-one islands of
one to six, so one-capital-per-component put a capital on every island and left 193 of
327 provinces to a single realm.

Allocation is proportional now -- each component gets capitals in proportion to its size,
largest-remainder, with surplus from components too small to host them handed back. Realm
sizes went from `193, 63, 58, 5, 3, 2, 1, 1` to `69, 63, 58, 49, 31, 24, 16, 16`.

### The year is a vote

`server/lobby.ts` is the whole of it: proposals, a majority, and six eras. Four rules:

- **The majority wins, and a tie goes to the earlier year.** "The last voter decides" is a
  rule that rewards a fast connection; the earliest year is the only tie-break that
  favours nobody.
- **Every claimed realm must propose.** A lobby of one starts at once; a lobby of four
  waits for four. A proposal that can be bypassed is a poll, not a decision.
- **A departing player's proposal is withdrawn**, so a disconnect cannot hold four other
  players hostage.
- **The year is clamped to 0..2026 at the remote boundary.** The year indexes the era
  table; an out-of-range value would read past its end, which is a server crash triggered
  by a remote event.

Eras are not a label. A 2020 province feeds 2.8x the people an Iron Age one does, and
armies are worth 2.4x. The lobby gate walks every year from 0 to 2026 and asserts each
lands in exactly one era, that the eras are contiguous and ordered, and that 400 BC has no
siege engines.

The world is built **paused** so the lobby can choose a year without the calendar
advancing behind the panel, and `startMatch` is the only thing that applies the era,
re-stamps `startYear`, and opens the clock -- in that order, because an era applied after a
tick would multiply numbers that had already moved.

## Known gaps

- The client HUD is a placeholder: it draws the year, the speed and the province
  count. The strategic map renderer is not written yet.
- `emptyWorld()` has no provinces, so the campaign loop ends on its first tick if
  it is started without `generateGeography`/`placeRealms`. `main.server.ts` runs
  both before starting the loop, but any new entry point must too.
- Realm size reads 53–62 provinces per realm in both the server smoke and the
  worldgen gate, on seed 123456 at 464 provinces. An earlier note recorded 21/101
  from the worldgen gate; re-running it gives 53/62, so the old figure was from a
  build before realm placement was fixed and the note outlived the bug.
- Sieges are advanced but a relieving army does not yet break a siege by arriving;
  it fights the besieger only if the besieger's stance allows it.
- Movement follows a straight line to the province centre. Routing along the road
  network would look better on a map with roads drawn and is the next improvement.
- A relieving army does not break a siege by arriving; it fights the besieger only if
  the besieger's stance allows it.
- The realm-size discrepancy noted above is still unresolved.
