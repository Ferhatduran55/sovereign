# 0004 — The treasury arrives by caravan, a corps moves on one order, you draw the road and bridge

Date: 2026-12-09 · Status: plan · Scope: `src/engine/sim/{EconomySystem,CourierSystem,
VassalGovernance}.ts`, `src/engine/combat/ArmyManager.ts`, `src/engine/map/Pathfinder.ts`,
`src/shared/types/world.ts`, `src/ui/*`, `docs/benchmarks/0020`

> **Superseding QA decision (2026-12-09):** the active tax requirement replaces the earlier capital → ruler →
> nearest-province fallback. Tax is assessed into administering-city pools (settled villages/castles use their
> generated `hubCity`; each city administers itself; wilderness is not taxable). Each remote city pool can
> travel only to the controlled, unbesieged capital. If the capital is unavailable, funds stay held; they do
> not get rerouted. Tax attributed to the capital is settled locally instead of spawning a self-directed wagon.

## Three complaints

> "Money, tax and anything else happens instantly after a courier goes; taxes should go to the capital by
> caravans at set intervals ... or on demand to the capital, and if the capital is not possible, to the king."
>
> "The logic for corps and road building is flat and we cannot build roads and bridges where we want. We
> should be able to build our own road and bridge anywhere we want in the province."
>
> "There is something called 'establish Divan' for every region but it does nothing. On empty land, if
> there is no village, castle or city settlement for these functions, it has no meaning."

All three are correct diagnoses. Below is the evidence in the code for each and the fix.

---

## 1. Tax: money should arrive by caravan, not instantly

### Today

`EconomySystem.collectTax` writes the money into the treasury **the moment it is called**:

```ts
realm.gold += gold;   // line 51 — instantly, wherever the courier is
```

It is called from three places and all three behave differently:

| Caller | When | Where the money goes |
|---|---|---|
| `monthlyEconomy` | every month, `taxFractionAuto` | straight to `realm.gold` |
| `CourierSystem` `collectTax` task | when the courier arrives | straight to `realm.gold` |
| `AISystem` | an AI decision | straight to `realm.gold` |

So the courier is a **visual delay**, not an economic one: while the caravan is on the road the tax has
already been spent. What the player sees and what the engine does are two different things.

### The right way

Tax is a **receivable**: it accrues in the province, it is carried by caravan, and it enters the treasury on
arrival.

```
accrual (property)  →  caravan (in transit)  →  treasury (spendable)
  province.heldTax          courier.cargo           realm.gold
```

- `province.heldTax` — the tax waiting in the province's chest. Collectable but not spendable.
- When the caravan departs `heldTax` falls and `cargo` rises. If it is robbed on the road, it is lost.
- On arrival `realm.gold += cargo`.

### Where it goes: administering city → capital only

The current rule is one destination, with no fallback:

1. A city administers its own tax; settled villages and castles use their generated `hubCity` when that city
   is controlled by the same realm.
2. Wilderness, invalid hubs, and sources whose administering city is not controlled by the source's realm are
   not assessed or loaded into a tax caravan.
3. Each city's held pool routes to the realm's controlled, unbesieged capital. A capital that is lost,
   occupied, besieged, invalid, or missing leaves those pools held; ruler and nearest-province fallbacks are
   deliberately not used.
4. Tax already attributed to the capital is credited locally; no capital-to-itself wagon is spawned.

This is exposed through `taxCityId(ctx, provinceId, realmId)` and
`taxDestination(ctx, realmId) → provinceId | -1`.

### Frequency

- **Automatic**: monthly assessment is grouped into administering-city pools; at the configured interval
  (default 90 days), each ready remote pool may dispatch one caravan to the capital.
- **On demand**: "Send now" dispatches the largest eligible city pool immediately, still using a real route
  to the capital. A capital pool is settled locally; an empty/unattributed pool never spawns a wagon.

### Determinism

`ctx.rng` is used, no `Date.now()`. Because caravan arrival is tick-based the hash changes — this is
**expected**, and the new hash is written into the commit body.

---

## 2. Corps: one order, one route

### Today

The `Corps` type has an `order` field and it is **read nowhere**:

```ts
// ArmyManager.assignCorps
const corps = { id, owner, name, key, armyIds: valid, order: emptyOrder() };
```

`emptyOrder()` is always empty. Creating a corps only writes `a.corps = id`; the armies still move
**individually**. A "corps" is a label, not a formation.

### The right way

A corps is a **formation**: it takes an order once and its members follow it.

- `corps.order` is really used: when given `moveTo` the **leader army** computes the route (pathfinding once,
  for the leader).
- Other members `follow` the leader: they stay within the `ECONOMY_BALANCE.corpsCohesion` radius; the fast
  members do not outrun the slow ones — the leader waits (`corpsMaxLag`).
- A corps order can be `moveTo`, `stance` or `halt`. `halt` stops all of them.

So "corps" becomes **one** click for 12 armies instead of 12 clicks.

### Why it felt flat

The user says "flat" — rightly: today creating a corps changes nothing, it only fills the `a.corps` field. The
fix is to start **reading** that field.

---

## 3. Road and bridge: wherever you want

### Today

`constructRoad(ctx, realmId, fromId, toId)` — draws a road between **two province centres**. Drawing a free
line across the terrain is not possible. A bridge is a **side effect** of the road: the `flush()` function
places a bridge automatically at a river crossing, with no player choice.

So there is a "build road" button on screen but the player cannot choose **where**.

### The right way

Two separate tools:

1. **Road**: the player picks two points (`x,z`) and the engine produces a line that follows the terrain with
   `findPath(..., {buildRoad:true})`. The cost depends on **length**, not a flat fee:
   `cost = ECONOMY_BALANCE.roadCostPerUnit × length × terrain difficulty`.
2. **Bridge**: the player picks a point on a river. The engine measures the water width there
   (`flowAngleAt` + `riverStrength`) and computes the bridge angle and length **from that**. The cost grows
   with length; a wide river is expensive.

That makes "draw your own road" genuinely possible. The old province-centre road button stays (a fast
option), but it is now a *shortcut*, not the only way.

### Data

`world.dynamicRoads` already exists. New: a road is stored as a **line** (`RoadPath`) with a precomputed node
list. That way save/load reproduces the same road.

---

## 4. Divan: meaningless without a settlement

### Today

`establishDivan` only works in a province with a `city` or `castle` settlement:

```ts
if (g.settlement !== 'city' && g.settlement !== 'castle') return false;
```

But the UI shows the "establish Divan" button on **every** province card. The player clicks on empty land,
nothing happens, and there is no explanation. That is exactly what the user sees.

### The right way — two options

**(a) Hide the button.** "Establish Divan" never appears on empty land.

**(b) Make the Divan useful on empty land too.** A Divan is a *governance* institution, not a building. It can
also be pitched on empty land, and it does this: **prepares the province for settlement** — gathers
population, raises prosperity, and at a certain threshold founds a village automatically.

The user says "it has no meaning", i.e. they want **(b)**: pitching a Divan on empty land should mean
something.

Decision: **(b)**, because (a) would delete the feature while the user wants it to work. But to avoid creating
a wrong expectation the text must change too: on empty land it says "Pitch Divan (prepares a settlement)" and
the tooltip says **what it will do**.

---

## Implementation order (7 commits)

1. `feat(economy): hold tax in the province until a caravan carries it` — `province.heldTax`, `collectTax`
   does not write to the treasury; type + migration.
2. `feat(economy): send tax caravans to the capital or to the king` — `taxDestination`, `taxCaravanInterval`,
   caravan load; "Send now" in the UI.
3. `feat(army): make a corps follow its order` — `corps.order` is read, the leader moves, members follow.
4. `feat(map): draw a road between two points the player picks` — a free line, a length-based cost; the
   existing province-centre road remains as a shortcut.
5. `feat(map): place a bridge where the player picks` — river width measurement, a length-based cost.
6. `feat(governance): let the Divan prepare unsettled land` — a Divan on empty land, settlement preparation.
7. `test(sim): probe the three loops` — `scripts/treasuryprobe.ts`, `scripts/corpsprobe.ts`,
   `scripts/placementprobe.ts`, benchmark 0020.

## Acceptance criteria

- **Tax**: assessed yield is attributed to a controlled city pool and is **not** spendable until a real
  caravan arrives at the capital. Settled satellites use their generated city hub; empty/unassociated land
  never produces a gold caravan. A lost caravan loses its cargo. If the capital is unavailable, hold the
  remote city pools without a ruler/nearest-province fallback; settle the capital's own pool locally.
- **Corps**: once created it moves **together** on one order; the leader computes the route, members follow;
  a detached member catches up or is dropped (counted as defeated in battle).
- **Road/bridge**: the player can pick two points and draw a road; can place a bridge over a river. The cost
  depends on length, not a constant.
- **Divan**: can be pitched on empty land and prepares a settlement; the text says what it does.
- `npm run verify` PASS, `npm run arch` PASS, the new probes PASS.
- Determinism: the hash **changes** (economic behaviour changes). The new hash is written into the commit body
  and benchmark 0020. This is a *simulation* change, not a UI change.

## Risks

- **Economy explosion.** If tax is delayed the treasury temporarily drops; the AI may go bankrupt. Mitigation:
  `heldTax` exists for the AI too, but the AI collects without caravans (a simplification, documented).
- **Caravan storm.** A caravan every month would fill the map with caravans. Mitigation: the interval (90
  days) + one caravan per province.
- **Corps getting stuck.** Members can detach at a river/mountain crossing. Mitigation: `corpsMaxLag` and the
  leader's wait threshold; a detached member loses its `corps` field and continues alone (no deadlock).
- **Save compatibility.** `heldTax`, `corps.order` and free road data do not exist in old saves. Default 0 /
  empty; derived in the migration.

---

## Implementation note — what happened, where it departed from the plan

The plan foresaw a 7-commit sequence; four of them landed as **one commit** (`50504d2`) as a single logical
whole. Reason: `collectTax`'s signature and the `heldTax` field broke tsc in the tax, corps and road work at
the same time, so separate commits would have left intermediate states that do not compile. The remaining
plan items went into a separate "docs" commit (this file + benchmark 0020 + AGENTS §7.2).

**Three decisions that deviate from the plan:**

1. **The corps order is not broadcast to members.** The plan said "moves together on one order"; the first
   implementation wrote the order to every member. That gave a member far from the leader a `besiege` order
   too, and because `besiegingArmies` counted that order as a siege, **the siege stayed open while the
   besiegers were dead** — `siegeholdprobe` caught it with two checks. The correct model: the order lives with
   the **leader**, members go to the leader. This is the second attempt.
2. **`realm.income` was redefined.** The plan did not foresee this, but with caravans on the road the treasury
   delta read negative even in a good month. `income` is now the **earning rate** (assessment − upkeep), not
   the treasury delta.
3. **The AI experiences the delay too.** The plan's "the AI collects without caravans" simplification was
   **not implemented**: it goes through the same `deliverTax` gate. A separate path would have the AI play by
   different rules from the player and would double the maintenance. `bench` ran 30 years clean (558k gold, 30
   occupations, 38.6% prosperity).

**Two findings not in the plan** (not out of scope — the same bug continuing):

- **The `siegeholdprobe` scenario was not measuring anything.** At the end of the run it took
  `world.sieges[0]`; if the world was at peace on the last tick (it is in this seed: `besiegedProvinces 0`) the
  test went red for the **absence of a subject**. It now captures a siege during the run and rebuilds the
  scene if needed.
- **The UI gate was copying the engine.** `establishDivan` returned `false` on empty land **and** the button
  was hidden inside the `city|castle` block. Each of those produced the "it does nothing" feeling separately.
  The rule was written into AGENTS §7.2: the UI does not hide an action the engine accepts.
