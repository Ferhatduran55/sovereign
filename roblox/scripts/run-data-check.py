#!/usr/bin/env python3
"""Boot the data layer on Luau and assert the definitions resolve.

This is the closest thing to running the game outside Studio: it loads the
compiled data modules in dependency order, then checks that every registry
resolves every id and that the balance tables hold the values the design calls
for. A typo in a data file fails here instead of six months into a campaign.

Usage: python3 scripts/run-data-check.py
"""
import sys

import harness

PROBE = r'''
local failures = 0
local function check(name, cond, detail)
  if cond then
    print("ok   " .. name)
  else
    failures = failures + 1
    print("FAIL " .. name .. (detail and (" - " .. detail) or ""))
  end
end

-- units
check("six unit types", units:count() == 6, tostring(units:count()))
local spear = units:get("spear")
check("spear stats", spear.attack == 7 and spear.defense == 12 and spear.line == "center")
check("siege is ranged and rear", units:get("siege").ranged and units:get("siege").line == "rear")
check("horse archer is mounted", units:get("horseArcher").mounted)
local ok = pcall(function() units:get("dragon") end)
check("unknown unit throws", not ok)

-- cultures
check("eight cultures", cultures:count() == 8, tostring(cultures:count()))
local steppe = cultures:get("steppe")
check("steppe horse archer bonus", cultureAtk(steppe, "horseArcher") == 1.25)
check("steppe has no default cavalry penalty", cultureDef(steppe, "archer") == 1)
check("steppe roster sums", rosterSize(steppe) == 120 + 160 + 100 + 260 + 300 + 0, tostring(rosterSize(steppe)))
local maritime = cultures:get("maritime")
check("maritime income", maritime.incomeMul == 1.15)
local highland = cultures:get("highland")
check("highland manpower", highland.manpowerMul == 1.18)

-- clock
check("world size", WORLD_SIZE == 1600)
check("ticks per day", TICKS_PER_DAY == 10)
check("days per year", DAYS_PER_YEAR == 360)
check("start year", START_YEAR == 1200)
check("max realms", MAX_REALMS == 8)
check("year of tick 3600", yearOf(3600) == 1201, tostring(yearOf(3600)))
check("day of year", dayOfYear(3600) == 0)
check("season of day 200", seasonOf(200 * TICKS_PER_DAY) == 2, tostring(seasonOf(200 * TICKS_PER_DAY)))
check("speed list", #SPEEDS == 5 and SPEEDS[5] == 32)
check("seconds per day at 1x", secondsPerDay(1) == 1)
check("seconds per day at 32x", math.abs(secondsPerDay(32) - 1 / 32) < 1e-12)

print("")
if failures == 0 then
  print("all data checks passed")
else
  print(failures .. " checks failed")
  error("data checks failed")
end
'''


def main() -> int:
    lines = [harness.MODULE_RESOLVER]
    for rel, binding in harness.MODULES:
        if rel == "engine/worldgen":
            continue
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    lines.append(
        "local WORLD_SIZE = __CLOCK.WORLD_SIZE\n"
        "local TICKS_PER_DAY = __CLOCK.TICKS_PER_DAY\n"
        "local DAYS_PER_YEAR = __CLOCK.DAYS_PER_YEAR\n"
        "local START_YEAR = __CLOCK.START_YEAR\n"
        "local MAX_REALMS = __CLOCK.MAX_REALMS\n"
        "local SPEEDS = __CLOCK.SPEEDS\n"
        "local yearOf = __CLOCK.yearOf\n"
        "local dayOfYear = __CLOCK.dayOfYear\n"
        "local seasonOf = __CLOCK.seasonOf\n"
        "local secondsPerDay = __CLOCK.secondsPerDay\n"
        "local units = UNITS.units\n"
        "local cultures = CULTURES.cultures\n"
        "local cultureAtk = CULTURES.cultureAtk\n"
        "local cultureDef = CULTURES.cultureDef\n"
        "local rosterSize = CULTURES.rosterSize"
    )
    code, out, err = harness.run("\n".join(lines) + PROBE)
    print(out)
    if err.strip():
        print("STDERR:", err[:3000])
    ok = code == 0 and "FAIL" not in out
    print("DATA GATE:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
