# 0007 — Phase 3.5: the Divan economy + a diff-based HUD

Date: 2026-12-08 · Scope: `engine/sim/AISystem.ts`, `engine/sim/VassalGovernance.ts`,
`engine/content/balance/{ai,economy}.ts`, `ui/HudOverlay.ts`

## A. The Divan (council) never worked

`monthlyDivan()` contained tax/building/recruit automation and focus auras, but **the AI never turned
`autoTax/autoBuild/autoRecruit` on** → half of the gameplay was dead code.

| Added | Value |
|---|---|
| `divanAutoTax / divanAutoBuild / divanAutoRecruit` | true |
| `divanBudgetReserve` | 220 |
| `divanFocus{Expansionist,Defensive,Merchant}` | military / defense / economy |
| `manualTaxShare` | 0.5 (the remaining tax is collected by hand) |

Alongside that, **the AI now also collects tax** (`collectTax`); previously only the Divan did.

## B. Troop supply had come loose from manpower (a critical bug)

The Divan called `recruitUnits(..., 100)` every month; that created **a new 100-man army every month**
and continued even once `manpower` was exhausted. At year 20 one realm read:

```
realm 2: troops=39.016   manpower=3.554   manpowerMax=3.555
```

That is 11 times more soldiers than manpower. Three fixes:

1. `recruitUnits(..., hostId)` — Divan reinforcement **grows the existing army** at the Divan seat.
2. `divanRecruitMinIncome = 40` — a realm whose income has turned negative does not raise troops.
3. `divanRecruitMaxTroopShare = 0.85` — stop once field soldiers exceed 85% of manpowerMax.

| Metric (30 years) | Before | After |
|---|---|---|
| Total soldiers | 59,513 | 23,132 |
| Worst deviation | 39,016 soldiers / 3,554 manpower | 5,662 / 4,899 |
| Gold (realm 0) | 388,041 | 264,356 |
| Largest realm | 113 provinces (population explosion) | 86 |
| Victory (sovereignty) | y52.9 | **y32.7** |
| Victory (throne) | y22.7 | **y15.5** |

## C. HUD: a 4 Hz full rebuild → a diff

`Game.onFrame` called `hud.update()` at 4 Hz, and `update()` **rebuilt the entire top-left panel from
scratch**: ~40 nodes, every time. Two consequences: (1) the button under the cursor could vanish
mid-click, (2) constant GC pressure.

New model: the tree is built once (kept in the `nodes` field), and at 4 Hz `patch()` writes only the
**changed text** (with a `textContent` comparison). When the flag numbers change only the number is
updated; if a flag goes from zero to non-zero (a signature change) that row is rebuilt. Map mode buttons
and speed buttons update via a class comparison.

A full rebuild now happens only on: language change, panel open/close, map mode, player change.

## Gate

`npm run verify` **PASS 8/8** (171 s). Determinism `4a15e9426f6794a5`.
`victoryprobe`: sovereignty y32.7 (b0), throne y15.5 (b0), conquest none.
