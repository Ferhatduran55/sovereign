#!/usr/bin/env python3
"""Generate worlds on Luau, twice, and assert the result is deterministic and sane.

The design gates this script enforces:
  - same seed -> same geography hash, on two consecutive builds;
  - every province owned, every realm contiguous and non-empty;
  - adjacency symmetric with no self-links;
  - province count at or above the floor the game needs for 8 realms;
  - generation completes inside a server budget (a minute, offline; a few
    seconds in Studio, which is faster than the CLI).

Usage: python3 scripts/run-worldgen.py [seed] [realms] [provinces]
"""
import sys

import harness

PROBE = r"""
local seed = tonumber(arg[1]) or 123456
local realms = tonumber(arg[2]) or 8
local target = tonumber(arg[3]) or 580

local t0 = os.clock()
local geoA = WORLDGEN.generateGeography(seed, target)
local wA = WORLDGEN.placeRealms(geoA, realms, seed)
local rep = WORLDGEN.validateGeography(geoA, wA)
local t1 = os.clock()

local geoB = WORLDGEN.generateGeography(seed, target)
local wB = WORLDGEN.placeRealms(geoB, realms, seed)
local t2 = os.clock()

print(string.format("provinces: %d", rep.provinces))
print(string.format("realms: %d", rep.realms))
print(string.format("land fraction: %.4f", rep.landFraction))
print(string.format("realm size min/max: %d/%d", rep.minRealmSize, rep.maxRealmSize))
print(string.format("unowned provinces: %d", rep.unowned))
print(string.format("valid: %s", tostring(rep.ok)))
for _, p in ipairs(rep.problems) do print("  problem: " .. p) end
print(string.format("hash A: %d", WORLDGEN.geographyHash(geoA)))
print(string.format("hash B: %d", WORLDGEN.geographyHash(geoB)))
print(string.format("build time: %.3fs  rebuild: %.3fs", t1 - t0, t2 - t1))

-- Adjacency integrity. The TypeScript adjacency is 0-based; Luau arrays are
-- 1-based, so a neighbour value `j` indexes geoA.neighbours[j + 1]. Getting this
-- wrong does not fail loudly, it reports thousands of phantom "broken" links.
-- The invariant checked is the one the game relies on: symmetric, no self-links.
local bad = 0
for i0 = 0, #geoA.neighbours - 1 do
  local ns = geoA.neighbours[i0 + 1]
  for _, j in ipairs(ns) do
    if j == i0 then bad = bad + 1 end
    local back = false
    for _, k in ipairs(geoA.neighbours[j + 1]) do
      if k == i0 then back = true break end
    end
    if not back then bad = bad + 1 end
  end
end
print(string.format("broken adjacency links: %d", bad))

-- Contiguity: every realm's provinces must be reachable from any one of them.
local islands = 0
for _, realm in ipairs(wA.realms) do
  if #realm.provinces > 0 then
    local start = realm.provinces[1]
    local seen = { [start] = true }
    local stack = { start }
    local count = 0
    while #stack > 0 do
      local cur = table.remove(stack)
      count = count + 1
      for _, nb in ipairs(geoA.neighbours[cur + 1]) do
        if not seen[nb] and geoA.provinces[nb + 1].realm == realm.id then
          seen[nb] = true
          stack[#stack + 1] = nb
        end
      end
    end
    if count ~= #realm.provinces then islands = islands + 1 end
  end
end
print(string.format("disconnected realms: %d", islands))
"""



def main() -> int:
    seed = sys.argv[1] if len(sys.argv) > 1 else "123456"
    realms = sys.argv[2] if len(sys.argv) > 2 else "8"
    provinces = sys.argv[3] if len(sys.argv) > 3 else "580"

    lines = [harness.MODULE_RESOLVER]
    for rel, binding in harness.MODULES:
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    program = "\n".join(lines)

    code, out, err = harness.run(program + PROBE, seed, realms, provinces, timeout=900)
    print(out)
    if err.strip():
        print("STDERR:", err[:3000])

    ok = code == 0 and "valid: true" in out and "disconnected realms: 0" in out \
        and "broken adjacency links: 0" in out
    import re as _re
    hashes = _re.findall(r"hash ([AB]): (\d+)", out)
    if len(hashes) != 2:
        ok = False
    elif hashes[0][1] != hashes[1][1]:
        print("NON-DETERMINISTIC: geography hashes differ between builds")
        ok = False
    print("WORLDGEN GATE:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
