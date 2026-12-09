# 0020 — Tax arrives by caravan, a corps is a formation, the player draws the road

Date: 2026-12-09 · Scope: `src/engine/sim/TaxSystem.ts` (new), `EconomySystem.ts`,
`CourierSystem.ts`, `advance.ts`, `src/engine/combat/ArmyManager.ts`, `CombatResolver.ts`,
`SettlementSystem.ts`, `VassalGovernance.ts`, `src/shared/types/*`, `src/shared/save/migrate.ts`,
`src/ui/HudOverlay.ts`, `InfoBoxPanel.ts`, `scripts/treasuryprobe.ts` (new),
`scripts/corpsprobe.ts` (new), `scripts/siegeholdprobe.ts`, `scripts/migrateprobe.ts`,
`scripts/verify.sh`

## Request

> "Money, tax and anything else happens instantly after a courier goes; taxes should arrive by caravan to
> the capital at set intervals ... or on demand to the capital, and if the capital is not possible, to the
> king."
>
> "The logic for corps and road building is flat and we cannot build roads and bridges where we want.
> We should be able to build our own road and bridge anywhere we want in the province."
>
> "There is something called 'establish Divan' for every region but it does nothing. On empty land where
> there is no village, castle or city settlement, it has no meaning."

Three complaints, one diagnosis: the engine had a layer that **looked like it did the work and did not**.

## Is this a balance change?

**Yes, deliberately.** A delay entered the economy: tax no longer reaches the treasury at assessment.

```
seed=123456 years=5  run1=8e048d81fa2dd252  run2=8e048d81fa2dd252  other=2b126e405c8b867b
```

The hash **changed** from `e9dc750842175f85` to `8e048d81fa2dd252`. This is not a regression, it is the
change itself: the old hash belonged to a world where "tax arrives instantly". `PASS: deterministic
across runs, and seed-sensitive` — two runs agree, a different seed differs.

## Measurement

The `bench` tool, 30 years / seed 123456 / normal / 5 rivals:

| KPI | Value | Note |
|---|---|---|
| `siegeStart` | 474 | sieges do start; the outcome KPIs could not be read from the simcheck text (a known limit) |
| `worldGold` | 558,148 | money now goes through a pipeline, not instantly |
| `occupiedProvinces` | 30 | |
| `besiegedProvinces` | 0 | no siege on the last tick — this number explains why the `siegeholdprobe` scenario was fragile |
| `avgProsperity` | 38.6 | |
| `avgUnrest` | 21.2 | |
| `idleArmies` | 82 / 99 | |

5 KPIs show `—`: bench parses the simcheck output and that text has changed. Out of scope for this work,
but recorded anyway — so the claim "I measured it" stays auditable.

## Diagnosis — all three were the same bug

| Complaint | What the code had | Why it did nothing |
|---|---|---|
| Tax is instant | `EconomySystem.ts:51` `realm.gold += gold` | The caravan on the map was decoration; the money had been spent before the wagon left |
| Corps are flat | `ArmyManager.assignCorps` `order: emptyOrder()` | `corps.order` was **never read**; grouping was bookkeeping |
| Roads are flat | `constructRoad(fromId, toId)` | Only between province centres, a flat 60 gold |
| Divan does nothing | `establishDivan` `return false` | **silently** false without `city\|castle`; and the UI hid the button too |

## 1. Tax arrives by caravan

Flow: **assessment** (`province.heldTax`) → **loading** (`courier.gold`) → **arrival**
(`arriveTax` → `deliverTax` → `realm.gold`).

- `collectTax` now writes only to `heldTax`. The **one** place the treasury grows is `deliverTax`.
- Route rule, in the order the user stated it: **capital** → **the ruler's province** →
  **the nearest controlled province** → **none** (the tax waits). A besieged capital is skipped — a
  caravan is not driven into siege lines.
- The automatic caravan runs every `taxCaravanIntervalDays` (90). The player can say **send now**: the
  express run buys speed, **not delivery**; the fee is taken from the treasury.
- A lost caravan already handed its cargo to the raider — that is now real money.
- `realm.income` became the **earning rate**, not the treasury delta: with wagons on the road the delta
  would read negative even in a good month, which would look senseless in the HUD.

**Probe (`treasuryprobe`, 24 checks):** assessment does not grow the treasury · a province holds exactly
the assessed amount · the treasury does not change on dispatch · on arrival the treasury grows by exactly
the cargo · a destroyed caravan adds nothing to the treasury · a besieged capital is skipped · a load
below the threshold is not lost · no province holds negative tax.

## 2. A corps is a formation

The leader executes the formation order; members go **to the leader** (held within `maxLag`, detached once
`dropLag` is exceeded). Detaching matters: one exhausted unit must not be able to lock a corps for ever.

**Tried and abandoned:** spreading the order to *every* member. That gave a distant member a `besiege`
order as well, and because `besiegingArmies` counted that order as "besieging", the siege stayed open even
with the besiegers dead. `siegeholdprobe` caught it (2 checks red). The correct design: the order belongs
to the leader, members follow the leader.

**Probe (`corpsprobe`):** the order is written to the corps record · a member does **not** inherit the
order · the leader carries the order · a lagging member plans a route to close the gap · a member beyond
`dropLag` is detached but the corps survives.

## 3. Roads and bridges where the player draws them

`constructRoad` accepts two forms:

- `(fromId, toId)` — the existing shortcut between province centres (the UI depends on it; preserved)
- `(from: Vec2, to: Vec2)` — two points the player picked, via the `buildRoadAt` command

The price is not a flat 60: **length × the terrain under it**. A short mountain road can cost more than a
long one across the plain. Bridges already accepted a point and measured river strength there.

**Probe:** the price is positive · a long road costs more than a short one · the road starts and ends at
the points the player gave · it does not start at the province centre (not the old flat behaviour) · the
treasury pays exactly the computed price · the province-pair shortcut still works.

## 4. Divan on empty land

`establishDivan` now works on `none|village` land too and **prepares a settlement**: population and
prosperity accumulate, and when full the province becomes a **village**. The same terrain condition (dry,
fertile, no shallow water) and the same `settlementChanges` path are used, so the renderer sees the event.
It takes ~12 months — a plan that requires defending the site, not a curiosity.

The real UI bug was this too: the button sat inside the `city|castle` block, i.e. it was **hidden** exactly
where it would be most useful. It is now present on every owned province; on empty land the text is
"Pitch Divan: Found Village", and the founding percentage comes from the engine (`divan.founding`).

**Probe:** a Divan can be pitched on empty land · progress starts at zero · the village is actually
founded · progress is cleared once founded · the renderer event is emitted · the village has a name and a
population · it happens in a reasonable time (≤ 24 months).

## Side fixes

- **Save v8.** A v7 save has no `heldTax`; the first assessment would read `undefined` and the tax would be
  lost. The migration zeroes the missing field and **preserves an existing pool** (the player's money) —
  the probe proves both.
- **HUD.** The gold column shows "X in transit". Without it the player saw a healthy rate beside a frozen
  treasury with no way to learn why.
- **The `siegeholdprobe` scenario.** The scenario took `world.sieges[0]` at the end of the run; if the world
  was at peace on the last tick the test gave two reds for the **absence of a subject**. It now captures a
  siege during the run and rebuilds the scene if needed — so the test actually measures something.

## Gates

| Channel | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | clean |
| Architecture | `npm run arch` | PASS |
| Tax | `scripts/treasuryprobe.ts` | 24/24 |
| Corps/roads/Divan | `scripts/corpsprobe.ts` | 29/29 |
| Siege liveness | `scripts/siegeholdprobe.ts` | 8/8 |
| Migration | `scripts/migrateprobe.ts` | 15/15 |
| Determinism | `npm run determinism` | `8e048d81fa2dd252` (changed deliberately) |
| Full gate | `npm run verify` | PASS |

## Known limits

- **The express caravan fee is a fixed rate (5%).** `taxCaravanExpediteMul` scales the speed, but the fee
  is not a separate constant; if wanted it should move into `ECONOMY_BALANCE`.
- **A detached corps member does not rejoin on its own.** A member beyond `dropLag` leaves and does not
  come back by itself; the player can regroup. Automatic rejoining would bring the lock-up risk back.
- **The road price is sampled**, not integrated: one sample every 16 units. In a very winding valley the
  price can be off by a few gold.
- **Divan founding produces a single village**; growing to a town/castle is outside the scope of this work.
