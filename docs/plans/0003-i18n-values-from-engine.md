# 0003 — Separate text from numbers: no embedded values in i18n

Date: 2026-12-09 · Status: **implemented** · Scope: `src/shared/i18n/*`, `src/data/*`, `src/engine/**`,
`src/ui/*`, `scripts/architecture-check.sh`

## Complaint

> "There must not be predefined prices etc. inside i18n, they must depend on the config and the engine.
> Prices must be able to change dynamically, and in connection with that the values in i18n must accept
> params. In other words there must be no predefined number etc."

Correct diagnosis. Today **26 keys** in the i18n files have a number in their value. Some of them are harmless
text ("speed 1-5"), but some are a **second copy** of the game's real numbers:

```
'settlement.buildRoad': 'Build road (60💰)'      ← engine: ROAD_COST = 60
'info.appoint':         'Appoint bailiff (50)'   ← engine: r.gold < 50
'edict.drill.pro':      '+12% army morale bonus' ← data: moraleBonus: 0.12
'doctrine.forcedMarch.pro': '+40% speed for six days' ← engine: days(6) and ×1.4
```

All four of these lines are **a second copy of a number**. The first three are correct but unbound; the fourth
also turned out correct (`days(6)`, `×1.4`) — but verifying it meant reading three separate `days()` calls in
the engine. As long as there is no binding, being correct is luck.

## Root cause

The `t(key, params)` infrastructure already exists and 57 keys use parameters such as `{name}`. The problem is
not the infrastructure but **the usage**: the price is embedded in the text, the engine value lives elsewhere,
and nothing connects the two. There is no mechanism (and no gate) that updates one when the other changes.

## Decision

Three rules:

1. **A game number does not live in i18n.** Price, duration, multiplier, threshold — all defined in `src/data/`
   (entity definition) or `src/engine/content/balance/` (balance constant).
2. **Text takes parameters.** `'settlement.buildRoad': 'Build road ({cost})'` + `t('…', { cost: ROAD_COST })`.
3. **Binding happens in one place.** The UI does not pass the value itself in the `t()` call; the **manifest**
   in `src/ui/i18n-bindings.ts` says which key is fed from which source. One call: `bound('settlement.buildRoad')`.

   Rationale: scattered `{ cost: X }` calls across the UI's 11 files would, on the next number change, again
   become a table half of which was forgotten. The manifest is the **single answer** to "which text is bound
   to which number", and it can be linted.

## Classification (26 keys)

| Class | Key | Action |
|---|---|---|
| **A — game value** | `settlement.{buildRoad,buildBridge,migrateBtn}`, `info.appoint`, `task.governor`, `court.noBailiffs`, `action.gift`, `edict.{levy,drill,granary,tariffs,minting,amnesty}.{pro,con}`, `doctrine.{shieldWall,forcedMarch}.{pro,con}` | converted to parameters, the value comes from the manifest |
| **B — does not match the engine (bug)** | `reason.outnumbered` ("3:1") | **fixed**: the ratio comes from the calculation |
| **C — harmless text** | `render.stalled`, `menu.credits`, `guide.4`, `hk.*`, `ledger.corpsHint`, `edict.*.desc` | left alone; a sentence fragment, not a game value |
| **D — promotional text** | `culture.maritime.desc` ("+15% income") | converted to parameters, the value comes from `CULTURE_DEFS` |

## Missing sources

Some numbers **still have no name** on the engine side, so there is nothing to bind to:

| Value | Today | To do |
|---|---|---|
| bailiff appointment | `50` twice inside `VassalGovernance.ts` | a `BALIFF_COST` constant |
| gift | `>= 100` inside `DiplomacyGovernanceModal.ts` | a `GIFT_COST` balance constant |
| siege ratio 3:1 | in the `reason.outnumbered` text | a `SIEGE_OVERWHELM` constant |
| doctrine duration | `days(12)` / `days(40)` / `days(6)` embedded | `DOCTRINE_BALANCE` constants |
| forcedMarch speed | `1.4` embedded | `DOCTRINE_BALANCE.marchSpeedMul` |

`ROAD_COST` / `BRIDGE_COST` / `MIGRATE_COST` already exist — they are simply not bound to text.

## Type safety: the parameter contract

Two rules are enforced at the type level, because both fail silently:

```ts
// 1. a key holding {x} cannot be called without params, and a param-free key cannot take params
export function t<K extends TKey>(key: K, ...args: ParamsFor<K> extends never ? [] : [ParamsFor<K>]): string;

// 2. every binding in the manifest really points at a key that holds {x}  (type test)
```

## Gates

| Gate | Where | When |
|---|---|---|
| `i18n-parity` **repaired** | `architecture-check.sh` | It currently greps `src/i18n/locales/` — a path that does not exist, so the block is a no-op. The correct path is `src/shared/i18n/locales/`. |
| `i18n-param-coverage` | `architecture-check.sh` | Warns if a key outside the manifest has a number in its value; verifies that every manifest entry really has a `{param}` |
| `I18N: PASS` | `scripts/i18nprobe.ts` | After filling every parameterised key, is no `{...}` left; do all bindings resolve their source; is the parameter set the same in both languages |

## Implementation order (6 commits)

1. `fix(arch): point i18n-parity at the real locale path` — the dead gate. This first, otherwise the following
   steps cannot verify themselves.
2. `feat(data): name the costs the text was copying` — `BALIFF_COST`, `GIFT_COST`, `DOCTRINE_DAYS`,
   `SIEGE_OVERWHELM`; engine and UI use these constants (behaviour unchanged).
3. `feat(i18n): make t() enforce its parameters` — the `ParamsFor<K>` type.
4. `feat(i18n): bind text to engine values through a manifest` — `src/ui/i18n-bindings.ts` + `bound()`,
   20 keys converted to parameters, TR+EN in the same commit.
5. `fix(i18n): derive the siege ratio instead of writing it` — `reason.outnumbered` comes from the calculation.
6. `test(i18n): probe that no value is hardcoded` — `scripts/i18nprobe.ts`, `npm run i18nprobe`, a benchmark
   note.

## Acceptance criteria

- There is **no game number** in the i18n files (except class C text, with its justification).
- TR and EN use the same parameter set (the same `{x}`s); `i18nprobe` proves it.
- When the engine changes a price the text changes **automatically**; only one place is updated.
- `npm run arch` → PASS including the new gates.
- Determinism: **`e9dc750842175f85` does not change** (this is text/binding work, not simulation). The
  `WarCouncil` constant extraction uses numerically identical values; the hash proves it.
- TR/EN in the same commit.

## Result

Implemented. Measured outcome:

| Measurement | Before | After |
|---|---|---|
| Game numbers in i18n values | 20 | **0** (6 audited exceptions: key bindings, version, "3D") |
| Places carrying a price | 3 (engine, UI, i18n) | **1** (engine) |
| Duration verified from the text | by hand | `DOCTRINE_BALANCE` |
| Determinism | `e9dc750842175f85` | **`e9dc750842175f85`** (unchanged) |
| Dead key | `couriers.tasksCount` | deleted |
| `i18n-parity` gate | dead (wrong path) | working |

Proof: with `roadCost` set to 999 at runtime, the text reads **"Build road (999)"**.

## Risks

- **Over-parameterisation.** Putting three separate numbers inside a sentence like "Appoint bailiff" breaks
  translatability. Rule: at most two parameters per sentence; if more are needed the text is rewritten.
- **Manifest bloat.** The manifest contains only the keys that carry a *game value*, not all keys.
- **Grammar.** Turkish has no plural suffix after a number but English has "1 day / 2 days". For numbers like
  `{d}` the solution is: write the text neutrally ("in {d} days"), and if a plural form is needed split the
  key in two. Plural infrastructure is **not added** in this plan (YAGNI); neutral patterns such as
  "duration: {d} days" are preferred over "{d} days".
