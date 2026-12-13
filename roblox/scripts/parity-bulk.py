#!/usr/bin/env python3
"""Bulk bit-equality check: 20,000 random perlin() and fbm() evaluations.

Text formatting was the source of every false failure in this port's parity
work: Luau's `%.17g` printed 500.64521941565908 for a double whose exact value
is ...908492, and a string diff called that a bug. So the two runtimes emit
seventeen significant digits, and Python — which parses and compares IEEE-754
doubles — decides equality. 17 digits round-trips every double, so if the
numbers differ in any bit, repr shows it.

Usage: python3 scripts/parity-bulk.py
"""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import harness
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out"
LUAU = Path("/tmp/luau-src/luau")
FILES = ["shared/util/bit", "shared/util/trig-table", "shared/util/trig", "shared/util/gradient-table", "shared/util/math"]
N = 20000

DEFS = {
    "_bit": "__BIT",
    "_trig": "__TRIG",
    "_gradient_table": "__GRAD",
    "_trig_table": "__TABLE",
}


def chunk(rel: str) -> str:
    src = (OUT / f"{rel}.lua").read_text()
    return "\n".join(src.split("\n")[1:])


def unimport(src: str) -> str:
    src = re.sub(r"^local TS = .*$", "", src, flags=re.M)
    for name, alias in DEFS.items():
        src = re.sub(rf"^local {name} = TS\.import\([^\n]*\)$", f"local {name} = {alias}", src, flags=re.M)
    return src


def luau_program() -> str:
    """Same shared harness as the other gates, so module wiring cannot drift."""
    lines = [harness.MODULE_RESOLVER]
    for rel, binding in harness.MODULES:
        if rel == "engine/worldgen":
            continue
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    lines.append("local M = MATH")
    body = f'''
local out = {{}}
local rng = M.Rng.new(4242)
for i = 1, {N} do
  local x = (rng:next() - 0.5) * 4000
  local z = (rng:next() - 0.5) * 4000
  out[#out + 1] = string.format("%d %.17g %.17g", i, M.perlin(x, z, 9001), M.fbm(x * 0.01, z * 0.01, 77, 5))
end
print(table.concat(out, "\\n"))
'''
    return "\n".join(lines) + body


NODE = f'''
import {{ Rng, perlin, fbm }} from '/home/user/sovereign/src/shared/util/math.ts';
const rng = new Rng(4242);
for (let i = 1; i <= {N}; i++) {{
  const x = (rng.next() - 0.5) * 4000;
  const z = (rng.next() - 0.5) * 4000;
  console.log(`${{i}} ${{perlin(x, z, 9001).toPrecision(17)}} ${{fbm(x * 0.01, z * 0.01, 77, 5).toPrecision(17)}}`);
}}
'''


def parse(text: str) -> dict:
    rows = {}
    for line in text.strip().split("\n"):
        parts = line.split()
        if len(parts) == 3:
            rows[parts[0]] = (float(parts[1]), float(parts[2]))
    return rows


def main() -> int:
    prog = ROOT / ".parity-bulk.luau"
    prog.write_text(luau_program())
    lua_rows = parse(subprocess.run([str(LUAU), str(prog)], capture_output=True, text=True).stdout)
    prog.unlink()

    node_file = ROOT / ".parity-bulk.mjs"
    node_file.write_text(NODE)
    node_rows = parse(subprocess.run(["node", "--experimental-strip-types", str(node_file)], capture_output=True, text=True).stdout)
    node_file.unlink()

    missing = [k for k in node_rows if k not in lua_rows]
    diffs = [(k, v, lua_rows[k]) for k, v in node_rows.items() if k in lua_rows and v != lua_rows[k]]
    print(f"{len(node_rows) - len(diffs)}/{len(node_rows)} samples bit-identical")
    for k, a, b in diffs[:5]:
        print(f"index {k}: node {a} luau {b}")
    if missing:
        print(f"{len(missing)} samples missing from the Luau run")
    return 1 if diffs or missing else 0


if __name__ == "__main__":
    sys.exit(main())
