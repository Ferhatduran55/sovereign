#!/usr/bin/env python3
"""Runs the compiled Luau from out/ against a Node reference and diffs the output.

Why a Python harness: the port's value is that two runtimes produce the same
bits, and that claim has to be checked by executing both. Node runs the browser
source directly (--experimental-strip-types); Luau runs the roblox-ts output. The
harness stitches the compiled modules together because they `require` the Roblox
runtime library, which does not exist outside Studio.

Usage: python3 scripts/parity-run.py
Exit code is 1 if any line differs.
"""
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import harness

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out"
LUAU = Path("/tmp/luau-src/luau")


def chunk_source(rel: str) -> str:
    src = (OUT / f"{rel}.lua").read_text()
    return "\n".join(src.split("\n")[1:])  # drop "-- Compiled with"


def unimport(src: str, name: str, alias: str) -> str:
    """Replace `local <name> = TS.import(...)` with `local <name> = <alias>`."""
    src = re.sub(r"^local TS = .*$", "", src, flags=re.M)
    return re.sub(rf"^local {name} = TS\.import\([^\n]*\)$", f"local {name} = {alias}", src, flags=re.M)


def build_luau_probe(probe: str) -> str:
    """Assemble the probe on the shared harness, in dependency order.

    This used to hand-bind `_bit`, `_trig` and `_gradient_table` by local name.
    That broke the moment `math.ts` stopped owning `hashInt` and started importing
    `shared/util/hash`: the rename pass had one name to bind and the module had
    two. Path-based resolution in `harness.unimport` is immune to that.
    """
    lines = [harness.MODULE_RESOLVER]
    for rel, binding in harness.MODULES:
        if rel == "engine/worldgen":
            continue
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    lines.append("local M = MATH")
    lines.append("local G = __TRIG")
    lines.append(probe)
    return "\n".join(lines)


LUAU_PROBE = r'''
-- %.20g, not %.17g: Luau's %.17g does not round-trip a double (it printed
-- 500.64521941565908 for a value whose exact decimal is ...908492), which made
-- the harness report a difference that did not exist. 20 digits is enough to
-- distinguish every double and is what this comparison needs.
local function f(x) return string.format("%.20g", x) end
local rng = M.Rng.new(123456)
for i = 1, 5 do print("rng" .. i .. ":" .. f(rng:next())) end
print("hash:" .. tostring(M.hashString("sovereign")))
print("hash2:" .. tostring(M.hashString("Project Sovereign / 1200")))
print("perlin:" .. f(M.perlin(1.5, 2.5, 7)))
print("perlin2:" .. f(M.perlin(-3.25, 88.125, 9001)))
print("fbm:" .. f(M.fbm(12.5, -7.25, 4242, 6)))
local s = 0
local r2 = M.Rng.new(99)
for i = 1, 1000 do s = s + r2:next() end
print("sum1000:" .. f(s))
local n = 0
for i = 1, 20000 do n = n + M.perlin(i * 0.37, i * 0.11, 1234) end
print("noisesum:" .. f(n))
local ri = M.Rng.new(7)
local ints = {}
for i = 1, 20 do ints[#ints + 1] = tostring(ri:int(-1000, 1000)) end
print("ints:" .. table.concat(ints, ","))
local rg = M.Rng.new(7)
local gs = {}
for i = 1, 5 do gs[#gs + 1] = f(rg:gauss()) end
print("gauss:" .. table.concat(gs, ","))
local rc = M.Rng.new(3)
local ch = {}
for i = 1, 40 do ch[#ch + 1] = rc:chance(0.5) and "1" or "0" end
print("chance:" .. table.concat(ch))
print("dsin:" .. f(G.dsin(1.5)) .. "," .. f(G.dsin(-2.25)) .. "," .. f(G.dcos(0.75)))
print("datan2:" .. f(G.datan2(1, -1)) .. "," .. f(G.datan2(-3, 4)))
'''

NODE_PROBE = r'''
import { Rng, hashString, perlin, fbm } from '/home/user/sovereign/src/shared/util/math.ts';
const f = (x) => x.toPrecision(20).replace(/0+$/, '').replace(/\.$/, '');
let rng = new Rng(123456);
for (let i = 0; i < 5; i++) console.log(`rng${i + 1}:${f(rng.next())}`);
console.log('hash:' + hashString('sovereign'));
console.log('hash2:' + hashString('Project Sovereign / 1200'));
console.log('perlin:' + f(perlin(1.5, 2.5, 7)));
console.log('perlin2:' + f(perlin(-3.25, 88.125, 9001)));
console.log('fbm:' + f(fbm(12.5, -7.25, 4242, 6)));
let s = 0; const r2 = new Rng(99);
for (let i = 0; i < 1000; i++) s += r2.next();
console.log('sum1000:' + f(s));
let n = 0;
for (let i = 1; i <= 20000; i++) n += perlin(i * 0.37, i * 0.11, 1234);
console.log('noisesum:' + f(n));
const ri = new Rng(7);
const ints = []; for (let i = 0; i < 20; i++) ints.push(ri.int(-1000, 1000));
console.log('ints:' + ints.join(','));
const rg = new Rng(7);
const gs = []; for (let i = 0; i < 5; i++) gs.push(f(rg.gauss()));
console.log('gauss:' + gs.join(','));
const rc = new Rng(3);
let ch = ''; for (let i = 0; i < 40; i++) ch += rc.chance(0.5) ? '1' : '0';
console.log('chance:' + ch);
'''


def run(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def main():
    probe = ROOT / ".parity.luau"
    probe.write_text(build_luau_probe(LUAU_PROBE))
    lua_out = run([str(LUAU), str(probe)]).stdout.strip().split("\n")
    node_file = ROOT / ".parity.mjs"
    node_file.write_text(NODE_PROBE)
    node_out = run(["node", "--experimental-strip-types", str(node_file)]).stdout.strip().split("\n")
    # dsin/datan2 have no Node counterpart in this probe (the browser build uses
    # Math.sin directly), so they are informational only.
    # Normalise trailing zeros: Lua's %.17g trims them, JavaScript's toFixed
    # pads. The numbers are compared as text, not as floats, because the point
    # is bit equality and a float comparison would hide a one-ulp difference.
    def norm(line: str) -> str:
        key, _, value = line.partition(":")
        if key in ("dsin", "datan2") or not value:
            return line
        nums = []
        for part in value.split(","):
            part = part.rstrip("0").rstrip(".") if "." in part else part
            nums.append(part)
        return key + ":" + ",".join(nums)

    lua_map = {line.split(":", 1)[0]: norm(line) for line in lua_out if ":" in line}
    node_map = {line.split(":", 1)[0]: norm(line) for line in node_out if ":" in line}
    failures = 0
    for key, nline in node_map.items():
        lline = lua_map.get(key)
        if lline != nline:
            failures += 1
            print(f"DIFF {key}\n  node: {nline}\n  luau: {lline}")
        else:
            print(f"ok   {nline}")
    for extra in ("dsin", "datan2"):
        if extra in lua_map:
            print(f"info {lua_map[extra]}")
    probe.unlink()
    node_file.unlink()
    print(f"\n{len(node_map) - failures}/{len(node_map)} lines identical")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
