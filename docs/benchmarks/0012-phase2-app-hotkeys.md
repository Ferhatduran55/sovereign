# 0012 — Phase 2.6: the `app/` layer — the keyboard contract as a pure function

Date: 2026-12-08 · Scope: `app/hotkeys.ts` (new), `game/Game.ts`,
`scripts/hotkeyprobe.ts` (new), `scripts/verify.sh`

## Problem

`Game.onKey` was a single 60-line `switch` that mixed three jobs:

1. **Decision**: what does the user want (speed, corps, panel)?
2. **UI mutation**: `disambig.classList.add('hidden')`, `settingsPanel.close()`, `hud.setMode(...)`
3. **Worker command**: `send({ type: 'setSpeed' … })`

Because of that the keyboard behaviour was **untestable** — without opening the game in a browser there
was no answer to "which panel does Escape close first?". The Escape priority (dialog → settings → modal
→ pause) was embedded, unexplained, in a single `if/else` chain.

## Change

`src/app/hotkeys.ts` — a DOM-free, side-effect-free resolver:

```ts
resolveHotkey(e: KeyLike, ctx: HotkeyContext): { action: HotkeyAction; preventDefault: boolean } | null
```

- `Game.onKey` now only **applies** the intent (`switch (a.kind)`) and takes the `preventDefault`
  decision from the resolver.
- The resolver does not apply the `Input`/`Textarea` filter (that DOM knowledge stays in `Game`), but
  menu priority, modifier behaviour and selection logic are entirely pure.
- New shortcut: `Ctrl/Cmd+A` selects all field armies (did not exist before).

## Verification

`scripts/hotkeyprobe.ts` (step 10 of the gate) runs 19 checks:

| Check | Result |
|---|---|
| Space / 1–5 speed / 7 is ignored | ✓ |
| Ctrl+2 assigns a corps, Shift+2 selects, a non-existent corps → `null` | ✓ |
| Tab cycles only **your own** armies (never the enemy's) | ✓ |
| Escape priority: dialog → settings → modal → pause | ✓ |
| Other keys are swallowed while the pause menu is open | ✓ |
| Ctrl+A selects every army, an undefined key → `null` | ✓ |

## Gate

`npm run verify` **10/10 PASS** (229 s). Determinism `87fd613211206e70` (a UI change does not affect the
simulation — the hash is unchanged).
