#!/usr/bin/env python3
"""
Earth gate: the map is a world a player recognises.

The procedural generator's gate (`run-worldgen.py`) asks whether a continent is
*well-formed*: enough provinces, connected realms, deterministic from a seed. This one
asks a different question, and it has to, because "well-formed" is exactly what the
fictional map already was. A map can be perfectly well-formed and still put Rome in
Norway.

So the checks are geographic facts a person would notice:

- **Rome is near Rome.** Every province has a latitude and longitude in the data; the
  engine places it on the board by projection. A sign error in that projection -- north
  for south, east for west -- produces a map that passes every structural gate and is
  upside down. The gate re-derives each province's position from its recorded
  coordinates and compares.
- **The continents are where they belong.** A point in the Sahara is land; the middle of
  the Atlantic is not; the Mediterranean is water; the Caspian is water. These are the
  failures a coastline bug produces first.
- **Provinces keep their names.** A province named "Londinium" must be at London's
  longitude, not merely exist.
- **Eight realms partition the world.** No province unowned, no realm holding half the
  board, no realm with zero provinces, and every realm reachable.
- **The board is playable.** Enough provinces to fight over, enough sea that the map is
  not one blob, and a province count in the range the renderer and the AI were tuned for.
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import harness  # noqa: E402
import roblox_stub  # noqa: E402

PROBE = r'''
local failures, checks = 0, 0
local function check(name, cond, detail)
  checks = checks + 1
  if not cond then
    failures = failures + 1
    REAL_PRINT("FAIL " .. name .. (detail and (" (" .. detail .. ")") or ""))
  end
end

local geo = WORLDGEN.generateEarth(123456)
local w = WORLDGEN.placeRealms(geo, 8, 123456)

-- ── 1. the board is the right size to play on ────────────────────────────
check("the map has enough provinces to fight over", #w.provinces >= 300, tostring(#w.provinces))
check("the map is not one solid blob", geo.landFraction < 0.6,
  string.format("%.1f%% land", geo.landFraction * 100))
check("the map is not mostly ocean", geo.landFraction > 0.2,
  string.format("%.1f%% land", geo.landFraction * 100))

-- ── 2. every province is named, and named after a real place ─────────────
local unnamed = 0
for _, p in ipairs(w.provinces) do
  if p.name == ("Province " .. p.id) then unnamed = unnamed + 1 end
end
check("every province has a real name", unnamed == 0, tostring(unnamed) .. " unnamed")

-- ── 3. latitude and longitude survive the projection ─────────────────────
-- The engine stores each province at a board position derived from its coordinates.
-- This re-derives the same position from the data and compares, which is what catches a
-- flipped axis: an upside-down map has every province present, every name right, and
-- Rome in the southern hemisphere.
local WORLD_SIZE = 1600
local LAT_MIN, LAT_MAX = -58.0, 82.0
local function boardPosition(lon, lat)
  local u = (lon + 180) / 360
  local v = 1 - (lat - LAT_MIN) / (LAT_MAX - LAT_MIN)
  return u * WORLD_SIZE, v * WORLD_SIZE
end

local misplaced = 0
local worst = ""
for _, p in ipairs(w.provinces) do
  local src = nil
  for _, e in ipairs(EARTH.EARTH_PROVINCES) do
    if e.name == p.name then src = e break end
  end
  if src ~= nil then
    local ex, ez = boardPosition(src.lon, src.lat)
    local dx, dz = p.x - ex, p.z - ez
    -- A province sits on a *heightfield cell*, not on its coordinate: the board quantises
    -- to 1600/256 = 6.25 units, and a city's assigned cell is the one its seed lands in,
    -- which for a crowded coast can be several cells away. The observed worst case is
    -- Tingis at 27 units (4 cells), a strait crossing where the nearest land cell is on
    -- the far side. The check allows six cells and still catches a flipped axis, which
    -- moves provinces by hundreds of units.
    if math.abs(dx) > 40 or math.abs(dz) > 40 then
      misplaced = misplaced + 1
      if worst == "" then worst = string.format("%s off by (%.1f, %.1f)", p.name, dx, dz) end
    end
  end
end
check("every province sits where its coordinates say", misplaced == 0, worst)

-- ── 4. north is north ────────────────────────────────────────────────────
-- A direct test of the axis, because the check above passes trivially if the data's own
-- coordinates are wrong in the same direction as the projection.
local function provinceNamed(name)
  for _, p in ipairs(w.provinces) do if p.name == name then return p end end
  return nil
end
local rome = provinceNamed("Roma")
local londinium = provinceNamed("Londinium")
local alexandria = provinceNamed("Alexandria")
local carthage = provinceNamed("Carthago")
check("Rome exists", rome ~= nil)
check("London exists", londinium ~= nil)
check("Alexandria exists", alexandria ~= nil)
if rome ~= nil and londinium ~= nil then
  check("London is north of Rome", londinium.z < rome.z,
    string.format("z %.0f vs %.0f", londinium.z, rome.z))
  check("Rome is east of London", rome.x > londinium.x,
    string.format("x %.0f vs %.0f", rome.x, londinium.x))
end
if rome ~= nil and alexandria ~= nil then
  check("Alexandria is south of Rome", alexandria.z > rome.z,
    string.format("z %.0f vs %.0f", alexandria.z, rome.z))
end
if rome ~= nil and carthage ~= nil then
  -- Carthage is west and slightly south of Rome. On a board quantised to 6.25-unit cells
  -- the *south* part is within rounding (Rome 41.9N, Carthage 36.9N is 60 units of
  -- latitude, which the cell grid does not lose), but the westward part is what the
  -- projection has to get right: a flipped x-axis puts Carthage in Greece.
  check("Carthage is south of Rome", carthage.z > rome.z,
    string.format("z %.0f vs %.0f", carthage.z, rome.z))
  -- Westward, but within a cell: Rome is at 12.5E and Carthage at 10.7E, and one cell is
  -- 1.4 degrees of longitude at this resolution, so the two can share a column. The check
  -- is "not east of", which a flipped x-axis fails and quantisation does not.
  check("Carthage is not east of Rome", carthage.x <= rome.x,
    string.format("x %.0f vs %.0f", carthage.x, rome.x))
end

-- ── 5. the coastlines are where the world map says ───────────────────────
-- Point tests against the land mask, in board coordinates. These are the four places a
-- coastline bug shows up first: a sea that became land, a land that became sea, an
-- inland sea that got filled in, and an ocean that got a continent dropped in it.
local function isLand(lon, lat)
  local u, v = (lon + 180) / 360, 1 - (lat - LAT_MIN) / (LAT_MAX - LAT_MIN)
  return WORLDGEN.earthIsLand(u, v)
end
check("the Sahara is land", isLand(10, 22) == true)
check("the middle of the Atlantic is water", isLand(-40, 30) == false)
check("the Mediterranean is water", isLand(18, 35) == false)
check("the Caspian is water", isLand(51, 42) == false)
check("the Black Sea is water", isLand(34, 43) == false)
check("Siberia is land", isLand(100, 62) == true)
check("the middle of the Pacific is water", isLand(-140, 0) == false)
check("Brazil is land", isLand(-50, -10) == true)
check("the Arabian peninsula is land", isLand(45, 22) == true)
check("the Bay of Bengal is water", isLand(88, 15) == false)

-- ── 6. the realms partition the world ────────────────────────────────────
local unowned = 0
for _, p in ipairs(w.provinces) do if p.realm < 0 then unowned = unowned + 1 end end
check("no province is unowned", unowned == 0, tostring(unowned))
check("there are eight realms", #w.realms == 8, tostring(#w.realms))

local total = 0
local biggest = 0
for _, r in ipairs(w.realms) do
  total = total + #r.provinces
  if #r.provinces > biggest then biggest = #r.provinces end
  check(string.format("realm %d (%s) has provinces", r.id, r.name), #r.provinces > 0)
end
check("every province belongs to exactly one realm", total == #w.provinces,
  string.format("%d of %d", total, #w.provinces))
local share = biggest / #w.provinces
check("no realm holds more than 45% of the map", share <= 0.45,
  string.format("%.0f%%", share * 100))
-- ...and the smallest realm must be a real one, not a one-province remnant. The
-- proportional allocation exists because the first attempt left a realm with one.
local smallest = math.huge
for _, r in ipairs(w.realms) do
  if #r.provinces < smallest then smallest = #r.provinces end
end
check("the smallest realm can be played", smallest >= 8, tostring(smallest))

-- ── 7. the map is connected enough to march across ───────────────────────
local isolated = 0
for i = 1, #geo.neighbours do
  if #geo.neighbours[i] == 0 then isolated = isolated + 1 end
end
check("every province has a neighbour", isolated == 0, tostring(isolated))

-- ── 8. deterministic ─────────────────────────────────────────────────────
local a = WORLDGEN.generateEarth(123456)
local b = WORLDGEN.generateEarth(123456)
local same = #a.provinces == #b.provinces
if same then
  for i = 1, #a.provinces do
    if a.provinces[i].x ~= b.provinces[i].x or a.provinces[i].z ~= b.provinces[i].z then
      same = false
      break
    end
  end
end
check("the same seed produces the same Earth", same)

REAL_PRINT(string.format("provinces: %d, land %.1f%%, realm sizes %d..%d",
  #w.provinces, geo.landFraction * 100, smallest, biggest))
REAL_PRINT(string.format("%d checks, %d failures", checks, failures))
if failures > 0 then error("earth checks failed") end
'''


def main() -> int:
    header = [roblox_stub.ROBLOX_STUB, harness.MODULE_REGISTRY]
    for rel, binding in harness.MODULES:
        header.append(harness.module_expr(rel, binding, {}))
        header.append(f'registerModule("{rel.replace("/", ".")}", {binding})')

    code, out, err = harness.run_parts(header, PROBE, timeout=900)
    print(out)
    if code != 0:
        print("STDERR:", err[:1500])
        print("\nEARTH GATE: FAIL")
        return 1
    print("\nEARTH GATE: PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
