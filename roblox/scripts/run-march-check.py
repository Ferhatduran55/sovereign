#!/usr/bin/env python3
"""Exercise army movement, supply and attrition on Luau.

A march is where most of the campaign's decisions live, so the things that can be
wrong with it are worth checking directly:

  - an army ordered to a province arrives in the expected number of days, and the
    distance estimate matches the actual travel;
  - the slowest unit sets the pace (a siege train must be slower than cavalry);
  - supply drains in enemy ground and recovers at home;
  - a starving army loses men and morale, and never gains either;
  - the same seed and the same order produce the same arrival tick.

Usage: python3 scripts/run-march-check.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import harness

PROBE = r'''
local M = MOVEMENT
local failures, checks = 0, 0
local function check(name, cond, detail)
  checks = checks + 1
  if not cond then
    failures = failures + 1
    print("FAIL " .. name .. (detail and (" (" .. detail .. ")") or ""))
  end
end

local function slot(t, n) return { type = t, count = n, xp = 0, line = "center" } end

local function army(comp, owner, x, z)
  local slots = {}
  for _, e in ipairs(comp) do slots[#slots + 1] = slot(e[1], e[2]) end
  local a = ARMY.makeArmy(1, owner or 0, 0, x or 0, z or 0, slots, 5)
  return a
end

-- 1. speed is set by the slowest unit
local infantryOnly = army({ {"infantry", 1000} })
local withSiege = army({ {"infantry", 1000}, {"siege", 10} })
local cavalryOnly = army({ {"cavalry", 500} })
local sInf = M.marchSpeed(infantryOnly, true)
local sSiege = M.marchSpeed(withSiege, true)
local sCav = M.marchSpeed(cavalryOnly, true)
check("siege train slows the column", sSiege < sInf, string.format("%.1f vs %.1f", sSiege, sInf))
check("cavalry outruns infantry", sCav > sInf * 1.2, string.format("%.1f vs %.1f", sCav, sInf))
check("enemy ground is slower than home roads", M.marchSpeed(infantryOnly, false) < sInf)
print(string.format("speeds (units/day): infantry %.0f, with siege %.0f, cavalry %.0f",
  sInf, sSiege, sCav))

-- 2. arrival: a 200-unit march takes the predicted number of days
local a = army({ {"infantry", 1000} })
a.path = { { x = 200, z = 0 } }
local predicted = M.marchDaysRemaining(a, true)
local days = 0
local function provinceAt(x, z) return 0 end
while #a.path > 0 and days < 500 do
  M.stepMarch(a, 1, true, provinceAt)
  days = days + 1
end
check("arrives", #a.path == 0, tostring(#a.path))
-- The prediction is fractional; an army that needs 4.14 days arrives on tick 5.
check("arrival matches prediction", days == math.ceil(predicted),
  string.format("%d days vs predicted %.2f (ceil %d)", days, predicted, math.ceil(predicted)))
check("stops at destination", math.abs(a.x - 200) < 1e-6 and math.abs(a.z) < 1e-6,
  string.format("%.3f, %.3f", a.x, a.z))
print(string.format("200-unit march: %d days (predicted %.2f)", days, predicted))

-- 3. multi-waypoint path consumes in order and does not overshoot
local b = army({ {"infantry", 500} })
b.path = { { x = 40, z = 0 }, { x = 40, z = 40 } }
local guard = 0
while #b.path > 0 and guard < 200 do
  M.stepMarch(b, 1, true, provinceAt)
  guard = guard + 1
end
check("multi-leg path completes", #b.path == 0)
check("multi-leg ends at last waypoint", math.abs(b.x - 40) < 1e-6 and math.abs(b.z - 40) < 1e-6,
  string.format("%.3f, %.3f", b.x, b.z))

-- 4. supply: drains abroad, recovers at home
local c = army({ {"infantry", 1000} })
c.supplies = 1
for _ = 1, 5 do M.stepArmySupply(c, 1, false, { next = function() return 0.5 end }) end
check("supply drains abroad", c.supplies < 1, string.format("%.3f", c.supplies))
local drained = c.supplies
c.stance = "camp"
for _ = 1, 5 do M.stepArmySupply(c, 1, true, { next = function() return 0.5 end }) end
check("supply recovers at home", c.supplies > drained, string.format("%.3f -> %.3f", drained, c.supplies))
check("supply never exceeds 1", c.supplies <= 1)

-- 5. starvation costs men and morale, and is monotonic
local d = army({ {"infantry", 1000}, {"archer", 400} })
d.supplies = 0
local before = ARMY.armyStrength(d)
local beforeMorale = d.morale
for _ = 1, 10 do M.stepArmySupply(d, 1, false, { next = function() return 0.5 end }) end
local after = ARMY.armyStrength(d)
check("starvation costs men", after < before, string.format("%d -> %d", before, after))
check("starvation costs morale", d.morale < beforeMorale, string.format("%.3f -> %.3f", beforeMorale, d.morale))
print(string.format("ten starving days: %d men lost, morale %.2f -> %.2f", before - after, beforeMorale, d.morale))

-- 6. determinism: same seed and order, same arrival
local function run(seed)
  local rng = MATH.Rng.new(seed)
  local x = army({ {"infantry", 1200} })
  x.path = { { x = 180, z = 90 } }
  local ticks = 0
  while #x.path > 0 and ticks < 400 do
    M.stepMarch(x, 1, false, provinceAt)
    M.stepArmySupply(x, 1, false, rng)
    ticks = ticks + 1
  end
  return ticks, math.floor(x.supplies * 1e6), ARMY.armyStrength(x)
end
local t1, sup1, men1 = run(4242)
local t2, sup2, men2 = run(4242)
check("deterministic arrival tick", t1 == t2, string.format("%d vs %d", t1, t2))
check("deterministic supplies", sup1 == sup2)
check("deterministic strength", men1 == men2, string.format("%d vs %d", men1, men2))

-- 7. pruning drops empty slots but keeps the rest
local e = army({ {"infantry", 0}, {"archer", 300} })
M.pruneArmy(e)
check("prune removes empty slots", #e.slots == 1 and e.slots[1].type == "archer")

print(string.format("%d checks, %d failures", checks, failures))
if failures > 0 then error("march checks failed") end
'''


def main() -> int:
    lines = [harness.MODULE_RESOLVER]
    for rel, binding in harness.MODULES:
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    code, out, err = harness.run("\n".join(lines) + PROBE, timeout=600)
    print(out)
    if err.strip():
        print("STDERR:", err[:3000])
    ok = code == 0 and ", 0 failures" in out
    print("MARCH GATE:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
