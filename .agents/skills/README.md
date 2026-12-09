# Agent skills

Her skill bir **sözleşme**dir, bir makale değil. `skill.json` makine tarafından okunur; her aracın
gerçek bir dosyası vardır ve çalıştırılabilir.

A skill is a **contract**, not an essay. `skill.json` is machine-read; every declared tool points at
a real file and is executed by the loader.

```bash
npx tsx .agents/skills/tools/skills.ts          # validate every contract
npx tsx .agents/skills/tools/skills.ts --run    # …and execute all 8 tools once
npx tsx .agents/skills/tools/skills.ts --json   # machine-readable, for CI
```

## Why this shape

The previous skills were 429 lines of Turkish prose. They were accurate and unverifiable: nothing
could tell you whether a sentence still described the code, and an agent had to read all of it to act
on any of it. The failure mode was quiet — a skill that says "run `npm run simprobe`" keeps saying it
long after that script is renamed.

A contract can be checked:

| Check | Caught by |
|---|---|
| the skill directory has a contract | loader |
| every required field is present | loader |
| `id` matches the directory | loader |
| every declared tool file exists | loader |
| no tool file is undeclared | loader |
| every `run` command actually exits 0 | `--run` |

The loader found its first real defect during construction: a `layers` tool was declared and never
written. That is exactly the class of error prose cannot surface.

## The three skills

| skill | answers | tools |
|---|---|---|
| `architecture-boundaries` | *which layer does this belong to, and may it import that?* | `where`, `layers`, `violations` |
| `balance-and-simulation` | *did this change the world, and how do I prove it?* | `bench`, `compare`, `determinism` |
| `data-driven-assets` | *is this catalogue entry complete and translated?* | `catalog`, `validate` |

## Layout

```
.agents/skills/
├─ README.md                       ← you are here
├─ schema/skill.schema.json        ← what a contract may contain
├─ tools/skills.ts                 ← the loader: validates and runs everything
├─ architecture-boundaries/
│  ├─ skill.json
│  └─ tools/{where,layers,violations}.ts
├─ balance-and-simulation/
│  ├─ skill.json
│  └─ tools/{bench,compare,determinism}.ts
└─ data-driven-assets/
   ├─ skill.json
   └─ tools/{catalog,validate}.ts
```

## What each tool proved

Run on the current tree:

- `layers` — found that `src/utils/` (the Vite template's `cn.ts`, Tailwind + clsx, zero references)
  was outside every architecture rule. It is now deleted and its two dependencies dropped.
- `violations` — returned the `ui-hex-color` and `ui-emoji` hits that drove the emoji migration to
  zero, as structured `{rule, scope, hits}`.
- `bench` — 13 KPIs from a headless 10-year run, including a 2.7% siege completion rate against a
  documented 1–3% target band.
- `compare` — refused to give a clean verdict when its two records came from different seeds, and
  named the mismatched parameter.
- `determinism` — the hash the newest `docs/benchmarks/` record states is still produced; the
  baseline lives there, not in the tool, so moving it is a data change.
- `validate` — 774 i18n keys, identical in both locales; the shell gate's own `i18n-parity` block was
  inert (it greps a path that does not exist), so this is the first real parity proof.
- `catalog` — 37 entries across 5 catalogues, read through the live registries rather than parsed.
- `where` — resolves the layer for a path or an exported symbol and flags cross-layer imports before
  the gate does.

## Adding a skill

1. `mkdir .agents/skills/<id>` with a lower-case kebab id.
2. Write `skill.json` against the schema. `tools` must name real files.
3. Write each tool. It must exit non-zero on failure and print something a human can act on.
4. `npx tsx .agents/skills/tools/skills.ts --run` until it passes.
5. Keep the prose out. If a fact matters, make it a tool's output.
