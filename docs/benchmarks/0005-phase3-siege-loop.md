# 0005 — Phase 3.3: repair the siege/war cycle

Date: 2026-12-08 · Scope: `engine/combat/ArmyManager.ts`, `engine/combat/CombatResolver.ts`,
`engine/sim/AISystem.ts`, `engine/content/balance/{ai,siege}.ts`, `shared/types/entities.ts`

## Baseline problem

Over 60 years `ownerChanges = 0`, and of 665 sieges started only **6** completed. In other words: no
conquest. Three separate bugs were stacked on top of each other:

### 1. The siege order never completed (`ArmyManager.runOrder · besiege`)

The order meant "march to the target"; when the target was taken (especially on unowned wild provinces
with `settlement: 'none'`, which flip control the moment you arrive) the order was never cleared. The
army waited on the square in a fatal loop: **89% of armies given a siege order stood within 15 units of
the target with no siege.** Over 30 years, 172 thousand samples showed this state.

### 2. The siege start radius did not match where an army can stop

`startSieges` required 16 units, but the army stops 15 units from the target (it stayed exactly at the
boundary). On top of that, the rule "no siege if an enemy army is within 26 units" blocked a siege for
*any* enemy army **passing through** a neighbouring province (battles start at ~8 units).

### 3. Siege progress was reset

When a besieging army stepped away for a moment (battle, rout) the record was deleted; starting again
began `progress` at 0. That is why sieges were lost at 99%. On top of that, rebel sieges had
`attacker = -1`, were counted as `attackerGone`, and therefore could never be suppressed.

## Change

| What | Before | After |
|---|---|---|
| `besiege` order completion | none | if the target is ours / we occupied the wild / an ally holds it, the order becomes `none` (a rebel province is never abandoned) |
| `siegeProximity` | 16 | 16 (new name) |
| `orderedSiegeRadius` | — | 30 — an army explicitly ordered to besiege may start from further out |
| `enemyLiftRadius` | 26 | **12** |
| `graceTicks` | — | 300 (30 days) — progress survives an army stepping away, and a taking-over army continues |
| rebel siege | `attacker=-1` → cancelled | `s.attacker < 0` counts as rebel |
| `s.armyIds` | append only | synchronised every tick (a stale record made the siege look "abandoned") |
| threat assessment | worldwide enemy strength | enemy strength within `threatRadius 140` + `offensiveShare 0.34` (an offensive continues even at equal strength) |
| rebel suppression | none | `rebelPerArmy 4` — the armies nearest rebel-held provinces are sent |
| peace | ws/age threshold | `peaceMinWarTicks 1800` (180 days) — no peace in the middle of a siege; with decisive superiority (`ws ≥ 45`) a border province is demanded (`peaceCostBorderCity 26 / Village 16`) |

## Result (30 years, seed 123456)

| Metric | Baseline | End of 3.2 | **End of 3.3** |
|---|---|---|---|
| `ownerChanges` | 0 | 23 | **58** |
| Completed sieges | 0–6 | 9 | **15** |
| Active sieges (y30) | 4 (stuck) | 9 | 14 |
| `battle` events | 4–72 | 72 | 88 |
| `overrun` | 1–35 | 35 | 44 |
| Largest realm | 81 | 74 | **92** |
| Smallest realm | 22 | 24 | **14** |
| prosperity avg. | 55.2 | 47.3 | 40.7 |
| unrest avg. | 1.3 | 7.0 | 23.9 |

So the world now actually changes: over 30 years one realm doubles while another halves. The price: war
exhaustion + conquest → `unrest 23.9` and 62 rebel armies. This is a **deliberate** next step (3.6
governor/Divan and 3.7 rebel suppression) — rebels can now be suppressed.

## Gate

`npm run verify` **PASS 8/8** (115 s). Determinism `0bf842be65ff99fa`.
`victoryprobe`: sovereignty y19.0 (now a **non-player** realm wins, b1),
throne y5.0 (3.4), conquest none (3.4).
