# Build prompts

This folder exists so a future session can be started from a contract instead of a conversation.

| File | What it is |
|---|---|
| [`sovereign-build-prompt.md`](sovereign-build-prompt.md) | The build prompt: the game, its numbers, its milestones, its gates (§0–§10 + four appendices). ~13.4k words, ~1,410 lines. |
| `README.md` | This file. How to run the prompt; what it does not contain. |

## How to run it

1. Check out the repository at the branch the work should land on, or start from an empty directory.
2. Paste the whole of `sovereign-build-prompt.md` as the first message. Do not summarise it and do not
   paste sections selectively: §0, §7 and §8 are cross-referenced, and the gate list loses its meaning
   if a slice of it is dropped.
3. Add one instruction:
   > *Build this. Start at M0. One milestone at a time. Keep `npm run verify` green, update `STATUS.md`
   > after every slice, and do not report a gate in §8 as passed without the command output in the
   > report.*
4. If the agent has no browser or GPU, §0.8 requires it to say so in one sentence and hand back the
   command the owner must run. A screenshot it could not render never appears in a report.

## The rules the prompt exists to enforce

- **The game is specified, not rescued.** No revision, no refactor list, no "keep what exists". §0.1
  starts from an empty directory and any older tree is reference-only.
- **Every decision is a number.** Map size, tick rate, province count, unit counts, times to victory,
  frame budgets, camera bands, pack sizes. Ambiguity is what a model fills with filler.
- **Content is counted.** 8 cultures × 14 architecture pieces, 48 unit kits, 6 unit roles, 8 edicts,
  10 doctrines, 12 trade goods, 20 court cards, 4 victory conditions, 13 milestones, 12 gates.
- **Prose has a standard.** §0.5 carries the banned-words list, the banned sentence shapes and the
  rewrite table; §0.6 bans the default model aesthetic (purple gradients, glassmorphism, emoji icons)
  and fixes the palette, type scale and surface rules; §0.11 is a ten-question slop detector the
  executor runs on its own diff before each commit.
- **No progress narrative.** §0.4 rule 14 and §10 make "I implemented X" worthless unless the file
  exists, the test runs, and the output is pasted.
- **The gates are external.** §8's twelve gates are checked on a real browser, on a named machine,
  with committed screenshots and pasted tables. A gate that was not run is `NOT RUN`.

## Maintenance

The prompt is amended by its own rules: when a number turns out to be unreachable in a current browser,
the measurement is recorded and the number is amended together with every section that cites it.
§0.10 and Appendix C are the consistency check — they encode ten answers that must match the body of
the document, so an edit that changes a number changes the answer key in the same commit. Appendix A
is the numeric index; a change to any table must be reflected there.
