# Build prompts — how to use them

This folder holds long-form prompts that another agent session executes against this repository.
They are **contracts**, not notes: each one names the target state, the slices that get there, and the
gates that decide when the work is finished.

| File | What it is for |
|---|---|
| [`sovereign-master-build-prompt.md`](sovereign-master-build-prompt.md) | v1 of the photoreal-leaning, WebGPU-first rebuild prompt (§0–§20, ~850 lines) |

The intended executor is **GPT Astra 6.3**; the prompt says so in its header, but the body is
deliberately model-agnostic — it names gates and artefacts, never a vendor, so the same file still
holds if the session runs on a different frontier model tomorrow.

## Using the master prompt

1. Open a fresh session with the repository checked out at the branch you want the work on.
2. Paste the **whole** of `sovereign-master-build-prompt.md` as the first message. Do not summarise it:
   the section numbering is referenced by the gates, and a truncated paste loses the stop conditions.
3. Add one line of instruction:
   > *"Apply this contract. Start at Phase A. Keep `npm run verify` green on every slice, update the
   > status file and the benchmark after each one, and do not mark a gate in §16 as passed before it is."*
4. If the agent has no browser or GPU, §15 requires it to say so and to hand back the exact steps the
   owner must run — a screenshot the owner cannot reproduce is not evidence.

## Decisions this prompt encodes (owner's answers)

| Decision | Where it lands in the prompt |
|---|---|
| Full rebuild (not an incremental reskin) | Phases A–E, the `WorldRenderer` boundary, streamed world, pack-based delivery |
| three.js + WebGPU, WebGL2 fallback | §5.1, slice A1/A1b, backend parity as a release gate, node materials/TSL mandatory |
| Photoreal-leaning art target | §3's nine ingredients, the §3 judgement rules, the seven mandatory screenshots in §16 |
| Procedural content production | §6: **offline, build-time, byte-reproducible baking into committed files** (ADR-0008 supersedes ADR-0006); runtime generation stays banned |

## What the prompt is trying to protect

- The simulation stays sacred: determinism, save migrations, system order, layer rules, TR/EN parity,
  design tokens — all preserved, all still gated.
- The renderer stops being "a map with miniatures" and becomes a continuous world with a camera.
- Quality becomes measurable: PBR, atmosphere, shadows, water, vegetation, settlement architecture,
  army scale, photo mode — each with a named probe or screenshot.
- The gameplay loops the analysis proved broken get closed: war → occupation → annexation, siege
  postures, court/factions/legitimacy, trade and naval.
- Nothing is claimed without a command output, a screenshot, and a before/after benchmark row.
- Completion is the twelve-item gate list in §16, on a real browser.

## Maintenance

The prompt states its own upkeep rule in §18: when the tree moves, §1's fact table moves with it; when a
gate turns out to be unreachable, the measurement is recorded and the gate is amended in the same change
— never quietly dropped. The §18 changelog is the version history; bump the title version when the
contract changes shape.
