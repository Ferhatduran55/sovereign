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

## Known gaps

- The client HUD is a placeholder: it draws the year, the speed and the province
  count. The strategic map renderer is not written yet.
- `emptyWorld()` has no provinces, so the campaign loop ends on its first tick if
  it is started without `generateGeography`/`placeRealms`. `main.server.ts` runs
  both before starting the loop, but any new entry point must too.
- Armies, sieges, economy and diplomacy are ported as data and battle mechanics
  but are not yet driven by a per-tick AI.
