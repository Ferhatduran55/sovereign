#!/usr/bin/env python3
"""Design-system gate: a colour or an emoji may not be written outside `src/ui/design/`.

Why this exists
---------------
The visual language has exactly two sources: `ui/design/tokens.ts` (colours, sizes) and
`ui/design/icons.ts` (glyphs). When a panel writes its own `#5fbf6a` or its own `💰`, the interface
forks: the design plates show one thing, the game another, and a theme change misses half the UI.
That fork already happened twice in this repo (map lettering, coast texture), so it is gated rather
than documented.

Rules
-----
  ui-hex-color   a literal #rrggbb outside src/ui/design/
  ui-emoji       a colour emoji outside src/ui/design/  (format.ts is the legacy key table)

Exit code is 0 only when both are clean.
"""
from __future__ import annotations

import pathlib
import re
import sys

# three levels up: scripts/design/check.py → scripts/design → scripts → repo root
ROOT = pathlib.Path(__file__).resolve().parents[2]
UI = ROOT / 'src' / 'ui'
HEX = re.compile(r'#[0-9a-fA-F]{6}\b')
# Colour emoji: pictographs the OS renders as its own artwork, so they look different on every
# machine and ignore the font. `★ ✕ ⚠ ✔ ▸` are *not* in this set: they are typographic marks that
# inherit `currentColor` and the panel font, so they belong to the design system like any letter.
EMOJI = re.compile('[\U0001F000-\U0001FAFF\uFE0F]')
# `format.ts` names legacy emoji only as lookup keys; the swap happens in icons.ts.
EMOJI_ALLOW = {'format.ts'}


def scan(pattern: re.Pattern[str], allow: set[str] = frozenset()) -> list[str]:
    hits: list[str] = []
    for path in sorted(UI.rglob('*.ts')):
        rel = path.relative_to(ROOT).as_posix()
        if '/design/' in rel or path.name in allow:
            continue
        for n, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
            if pattern.search(line):
                hits.append(f'{rel}:{n}: {line.strip()[:110]}')
    return hits


def main() -> int:
    if not UI.is_dir():
        print(f'  ✗ [design-gate] {UI} does not exist — the gate would pass vacuously')
        return 1
    bad = 0
    hexes = scan(HEX)
    if hexes:
        bad = 1
        print('  ✗ [ui-hex-color] src/ui (design/ is the only place a colour may be written)')
        for h in hexes:
            print(f'      {h}')
    emojis = scan(EMOJI, EMOJI_ALLOW)
    if emojis:
        bad = 1
        print('  ✗ [ui-emoji] src/ui (use icon() from ui/design/icons; emoji render per-OS)')
        for e in emojis:
            print(f'      {e}')
    return bad


if __name__ == '__main__':
    sys.exit(main())
