# Headless balance harness

Runs the real simulation (same systems the Web Worker runs) with **no renderer and no worker**, so
balance questions like "does the map actually change?" can be measured instead of guessed.

```bash
npm run simcheck  -- 40 123456 normal 5     # years seed difficulty rivals
npm run simprobe  -- 15                     # siege / ownership churn probe
npm run victoryprobe                        # time-to-victory per victory kind
npm run migrateprobe                        # save-version upgrade and compatibility assertions
npm run battleresumeprobe                   # fresh-process mid-battle save/resume
```

`tsx` runs the TypeScript straight from `src/` — no build step, nothing is copied. The scripts are
developer tools only; they are not part of the game bundle.
