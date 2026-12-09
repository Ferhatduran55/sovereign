# 0017 — River crossings: water is now a barrier and crossings are places

Date: 2026-12-08 · Scope: `src/engine/map/{Pathfinder,WorldGenerator}.ts`,
`src/engine/combat/{CombatResolver,ArmyManager}.ts`, `src/engine/content/balance/siege.ts`,
`src/shared/{types/world,save/migrate}.ts`, `src/engine/sim/WorldState.ts`,
`scripts/rivercrossingprobe.ts`

## Complaint

> "While trying to cross rivers the army keeps cancelling the move… clicking the far side, the army
> reaches the river and then just stops, the move is cancelled."

The user was right, but it was not a **pathfinding** problem. Three separate measurements made with
random shoreline clicks (`_riverprobe`, `_rivermove`, `_riverorder`) all showed the same thing:
`findPath` crossed the river without trouble. The order was being thrown away somewhere else.

## Root cause 1 — a siege was hijacking the march

`startSieges()` (`CombatResolver.ts`) converted **every** army within `SIEGE_BALANCE.siegeProximity`
(16 units) of a non-target enemy seat into a siege and set `a.path = []`. Because castles sit ~30 units
apart, a march to the far bank was cancelled the moment it passed within 16 units of an enemy castle.
What the player saw was "the army stopped at the river".

| Measurement | Before | After |
|---|---|---|
| Random order → hijacked into a siege | 3 / 15 | **0 / 15** |
| Click on the river bank → early stop with `stance=siege` | 8 / 20 | **0 / 20** |
| `rivercrossingprobe` hijack check | 3 / 22 ✗ | **0 / 22 ✓** |

Fix: `isPassingThrough(a, provinceId)` — an army that has a route (`a.path.length > 0`), or that has an
order other than `none`/`besiege` **for another** province, is not added to the siege list. The same
rule applies in `besiegingArmies`: an army on the move no longer holds a siege alive on paper. Also
`siegeProximity` 16 → **11** (below the seat-to-seat distance; the reasoning is a comment in the file).

## Root cause 2 — the river was not a barrier, the army swam into it

`costs()` gave a deep (not narrow) unbridged river a cost of 22. The optimal route went **through** the
river, and the army slowed to ~1 unit/day in the water: that was the second half of "it stops when it
reaches the river".

Water is now a barrier and crossings are **places**:

- The `crossing` grid: 0 none, 1 ford, 2 bridge, 3 ferry.
- `buildCrossings()`: points where the river bed is narrow (water ends immediately on at least one axis)
  and both banks are walkable become fords.
- `costs()`: a deep, unbridged, crossing-less river is `BLOCK` for an army; a ford costs 8, a bridge 2.
  Road construction (`buildRoad`) still passes everywhere at 140 — bridge placement is unaffected.

## Root cause 3 — the barrier cut the map in two (and the repair skipped the wrong places)

The first time the river became a barrier, **6,415 of 42,778 province pairs (15%) became unreachable**.
The naive fix (a ford everywhere) would turn the river into decoration. Instead
`Pathfinder.repairCrossings()` was added: for every cut-off region it computes the route that reaches the
mainland with **the fewest new crossings** and opens those. This is a rule, not a heuristic — no province
may sit somewhere an army cannot go.

The first version of the repair "connected" things wrongly three times, and each left a lesson (all
caught by probes):

1. **BFS with inconsistent costs.** In the 0-1 BFS the "new crossing" step cost 1 and "existing land"
   cost 0, but the land step was evaluated against `passable` while the search mask was `open` — two
   different grids. The repair connected on paper and `findPath` refused. Now: one Dijkstra, one mask.
2. **Corner cutting.** `components()`/`findPath` require both orthogonal neighbours to be open on a
   diagonal step. The repair skipped that rule and "crossed" at riverbank corners. Same rule, verbatim.
3. **Seats on peaks.** This was the real surprise: some province seats sat **above 70 m**, i.e. on peaks an
   army can never walk to. Those cannot be repaired because the seat itself is unwalkable.
   `MARCH_MAX_SLOPE` / `MARCH_MAX_HEIGHT` moved to a single source (`shared/types/world.ts`); `chooseSeat`
   and the relocation search now place the seat below those limits. 6 seats on the same map (all
   `mountain`, one on a filled city) were fixed.

| Measurement (seed 123456) | Before | Interim | After |
|---|---|---|---|
| Reachable province pairs | 84.99% | 99.35% | **100.00%** |
| Ford nodes | 0 | 25 → 39 | **39** |
| Bridge nodes | 68 | 68 | **68** |
| Ferry nodes (real island) | 0 | 0 | **11** |
| Optimal routes crossing a deep river without a crossing | 5 (in the sample) | 0 | **0** |
| World generation | ~1.0 s | — | ~1.4 s |

Island note: a single "detached landmass" held a city and had only **1 nav cell** of water passage to the
mainland. This was solved not by re-tiling the map but with a ferry link: since water is the most
expensive step (3 points, a ford is 1), the repair only uses a ferry when there is no ford at all.

## Permanent gate: `scripts/rivercrossingprobe.ts` (a verify step)

7 checks, all written against the outcome the user sees rather than internals:

1. a deep unbridged river blocks the summer grid (open cells left < 8%);
2. fords are **a place**, not everywhere (39 fords + 68 bridge nodes > 0);
3. none of 1,375 sampled routes crosses a deep river without a crossing;
4. all 307 province seats are in a single walkable component;
5. none of 22 marches is converted into a siege it was not ordered to fight;
6. every river-bank order produces a route (164/164);
7. every one of those routes ends on the **far bank** (164/164, 0 on the near bank).

It was proven that the probe really catches things: removing the `isPassingThrough` guard made check 5 go
`3 / 22 ✗`; setting the water cost back to 22 turned checks 1, 3 and 7 red (in that old world the river
was still not a barrier).

## Balance impact (30 years, seed 123456)

With water as a barrier, armies now travel through crossings instead of in a straight line; battles fell
and conquest slowed. The KPIs are not worse, but it has to be on the record:

| Measurement | After 0016 | This commit |
|---|---|---|
| Provinces changing hands (15 years) | 108 completed sieges (0015) | 1,078 control changes, 67 completed sieges |
| Sieges (15 years) | 108 completed (0015) | 1,770 started, 67 completed, 101 lifted |
| Longest army-less frozen province | 3.9 days | **3.9 days** (unchanged) |
| Battles (30 years) | 115 (0015) | 80 |
| Idle armies | — | 11/54 |
| Determinism | `7121701cef64fc50` (v6) | **`e9dc750842175f85`** (v7) |

Battles 115 → 80: armies bunch up at river crossings, so there is less contact. This is a deliberate
consequence — the "swim anywhere" army was removed. If it feels unbalanced, the `crossing` cost (8) or the
number of crossings the repair adds (39) can be tuned; both live in one place.

## Format change

`WORLD_VERSION` 6 → **7**, `CURRENT_SAVE_VERSION` 7. `migrateV6toV7`: because the water rule changed,
**every army route in a v6 save is deleted** and armies with `stance='march'` are set to `idle` — a route
drawn under the old rule may cross a crossing that no longer exists. `migrateprobe` pins this with two new
checks (the route is empty, no army is left in `march`) and verifies the v3 → v7 chain.

## Deliberate limits

- **A ferry is a crossing type, not an asset.** The visual boat model was left to Phase 4 (the naval
  layer); today a ferry is only pathfinding permission. There is no *visual* of an army walking on water,
  because the army waits on the bank and crosses at the crossing.
- **No seasonal water network.** The `Pathfinder.crossing` comment points at `WaterNetwork.ts`; spring
  flooding / winter ice will be built in that module. For now there is a single summer network.
- **River-mouth/sea-junction render artefacts are not in this commit** (item 2 on the user's list):
  overlapping layer edges in `TerrainMeshBuilder` are a separate job.
