# 0013 — A boot failure is no longer a blank screen (boot smoke + FrameLoop)

Date: 2026-12-08 · Scope: `scripts/smoke/dom.ts` (new), `scripts/smoke/boot.ts` (new),
`scripts/smoke/frameloop.ts` (new), `src/ui/FatalScreen.ts` (new),
`src/render/scene/FrameLoop.ts` (new), `src/render/scene/RenderInitError.ts` (new),
`src/shared/util/resilience.ts` (new), `src/game/Game.ts`, `src/render/scene/SceneManager.ts`,
`src/App.tsx`, `src/main.ts`, `src/shared/i18n/locales/{en,tr}.ts`, `src/index.css`,
`scripts/verify.sh`

## Problem (user report)

When the user opened the application on their own machine they saw a **single-colour blank screen**:

```
Uncaught Error: THREE.WebGLRenderer: Error creating WebGL context
  at new SceneManager (src/render/scene/SceneManager.ts:226)
  at new Game (src/game/Game.ts:93)
  at startGame (src/game/Game.ts:41)
  at App.tsx:10
```

Three separate flaws were stacked on top of each other:

1. **No guard**: `new THREE.WebGLRenderer()` was called directly. Without WebGL (hardware acceleration
   off, driver blocked, remote desktop) it throws.
2. **No recovery**: `startGame` did not catch that error, so the React tree emptied and only the
   `#0b1822` background remained. To the user "frozen" and "never opened" were indistinguishable.
3. **The frame loop was dangerous**: there was no `try/catch` inside `frame()`. If the GPU dropped
   mid-session the error escaped to `window.onerror` **on every frame**, and the loop kept rescheduling
   itself → the console filled with dozens of identical errors per second and the cause was invisible.

### Why no test caught it

`tsc`, `vite build`, `determinism`, `simcheck`, `victoryprobe` … none of them **run Three.js or the
DOM**. The simulation runs headless in Node; the render layer is never constructed. So "the gate is
green" said nothing about this class of error.

## Change

### 1. Measurement: jsdom + a fake WebGL

`scripts/smoke/dom.ts` — an environment that brings up the shell (App → Game → SceneManager → HUD)
without a real browser. The fake GL context imitates the surface three.js actually uses (`getParameter`
constants, `getShaderPrecisionFormat`, `getProgramParameter(ACTIVE_UNIFORMS)`, `getActiveUniform`), plus
a 2D context, `Worker`, `ResizeObserver`, `matchMedia`, `rAF` and `localStorage`. Four modes:

| Mode | What happens | Expected behaviour |
|---|---|---|
| `ok` | A fake GL context is provided | The menu draws, **zero** console errors |
| `null` | `getContext` → `null` | An explanatory screen, no blank page |
| `throw` | `getContext` throws | An explanatory screen, no blank page |
| `stall` | Start is fine, drawing fails later | A "3D view is not responding" warning, the loop stops itself |

`scripts/smoke/boot.ts` loads the application **through Vite's own transform pipeline**
(`ssrLoadModule`), so Vite-specific imports such as `?worker&inline` resolve exactly as they do in the
build.

### 2. Graceful degradation

- `RenderInitError` (typed) — "no WebGL" is distinguished without parsing a message.
- `startGame()` **no longer throws**: it catches and prints a readable screen via `FatalScreen`
  (title + body + hardware-acceleration hint + "Reload page" + collapsible technical detail). The text
  is TR+EN, in the same commit.
- If the `Game` constructor dies halfway it rolls back whatever exists via `dispose()` (canvas, worker,
  audio).
- `dispose()` is idempotent — against React StrictMode's double mount.
- The `App.tsx` effect is guarded with `useRef`: a re-mount does not create a second renderer;
  `main.ts` now opens with `StrictMode` (so the double mount is a real teardown test).

### 3. The frame loop is separate and testable

`render/scene/FrameLoop.ts` — a loop that knows nothing about Three.js, with an injectable scheduler:

- a `step` exception is caught and the **first** error is reported,
- after 3 consecutive errors the loop stops itself (it does not burn the frame budget),
- a single error resets the counter, and `stop()`/`start()` are idempotent.

`SceneManager.dispose()` now swallows **each step separately** (`attempt()`): when the context dies
`geometry.dispose()` throws and teardown stopped halfway — the scene, worker and DOM leaked. This was
actually caught in `stall` mode.

## Verification

```
bootcheck  ok    ✓ 5/5  (menu drawn, 0 console errors)
bootcheck  null  ✓ 3/3  (readable screen)
bootcheck  throw ✓ 3/3  (readable screen)
bootcheck  stall ✓ 3/3  (warning shown, loop stopped)
frameloop        ✓ 11/11
```

The gate grew to 12 steps and **no longer hides errors**: instead of `bash -c "… | tail"`, every step
runs through the `run_ts` function. The old form lost `pipefail` inside the subshell, which is why the
**non-existent `scripts/simprobe.ts`** showed "✓ simprobe" for months. Verified: a missing script now
turns the step red. The real file name is `scripts/siegeprobe.ts`.

| Gate | Before | After |
|---|---|---|
| Step count | 10 | 12 |
| DOM/render coverage | none | 4 modes + 11 unit checks |
| Without WebGL | blank screen + uncaught | readable TR/EN screen |
| If the GPU dies | an error every frame | 1 report + loop stops + teardown completes |

## Regression check

The simulation was **not touched**: determinism `87fd613211206e70` (unchanged), and the `simcheck 30y`,
`victoryprobe`, `armyprobe` numbers are identical to before. `SceneManager` 1492 → 1449 lines (the
file-size budget is 1450; `FrameLoop` and `RenderInitError` moved out into separate files).

## Remaining risk

This harness **does not run a real GPU**: three.js's shader compile paths are skipped on fake GL. If a
compile error happens on real hardware, the result is now the "3D view is not responding" message
instead of a blank screen, but the shader itself cannot be verified here. A browser binary could not be
installed in this sandbox (the playwright download hit the network allowlist; `@sparticuz/chromium` was
missing `libnss3`).
