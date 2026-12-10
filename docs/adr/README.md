# Architecture Decision Records (ADR)

This directory holds architectural decisions that are expensive to reverse or should not be relitigated.
The code says *what* it does; an ADR says *why it is this way*.

## Format

A shortened MADR. File name: `NNNN-short-title.md` (zero-padded, 4 digits).

```markdown
# NNNN — Title

- **Status:** Accepted | Proposed | Rejected | Superseded by (NNNN)
- **Date:** YYYY-MM-DD
- **Context:** the situation the decision was made in
- **Decision:** what was done
- **Consequences:** positive/negative, cost of reversal
```

## Rules

- When a decision **changes**, the old ADR is not deleted: set `Status: Superseded by (NNNN)` and write
  a new ADR.
- No structural change without an ADR (moving files, layer boundaries, call order, save format).
- `docs/status/current-phase.md` links every ADR.

## Index

| # | Decision | Status |
|---|---|---|
| [0001](0001-ui-reactivity-model.md) | UI reactivity model: imperative controller + `ui/state` diff subscription, React for new panels | Accepted |
| [0002](0002-shared-types-direction.md) | The `shared/` layer and cutting the reverse `types → engine` dependency | Accepted |
| [0003](0003-data-vs-balance-split.md) | The split between `data/` (definition) and `engine/content/balance/` (balance) | Accepted |
| [0004](0004-system-registry.md) | Ordered simulation systems and the fixed call order | Accepted |
| [0005](0005-determinism-contract.md) | The determinism contract and the mandatory verification gate | Accepted |
| [0006](0006-assets-are-repo-files.md) | Assets are repository files; no runtime generation | Accepted |
| [0007](0007-firebase-control-plane.md) | Firebase provides invite/presence/signaling; WebRTC remains the game transport | Accepted |
