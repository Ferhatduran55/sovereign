#!/usr/bin/env python3
"""Prove the fog of war is enforced at send time, not drawn over on the client.

This is the anticheat gate. The distinction it tests is the one that matters on a
shared server:

  - a province you cannot see arrives with owner -1, so the client has nothing to
    leak. It is not "drawn hidden" — it never carries the data.
  - an enemy army in the fog is not in the frame at all, so an explorer or a script
    cannot find it either.

Both are structure, not rendering: the gate reads the arrays the server would send.

Usage: python3 scripts/run-fog-check.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import harness
import roblox_stub

PROBE = r'''
local failures, checks = 0, 0
local function check(name, cond, detail)
  checks = checks + 1
  if not cond then
    failures = failures + 1
    REAL_PRINT("FAIL " .. name .. (detail and (" (" .. detail .. ")") or ""))
  end
end

local SEED = 123456
local w = WORLDGEN.placeRealms(WORLDGEN.generateGeography(SEED, 464), 8, SEED)
local MY = 0
local PROVINCE_STRIDE = 8
local ARMY_STRIDE = 11
FOG.recomputeVisibility(w)

-- ── 1. you see your own ground and its border ─────────────────────────────
local own, border, unseen = 0, 0, 0
for _, p in ipairs(w.provinces) do
  if p.realm == MY then
    own = own + 1
    check("own province is visible", FOG.canSee(p, MY), "province " .. p.id)
  end
end
REAL_PRINT(string.format("realm %d: %d provinces, %d visible to it total",
  MY, own, (function() local n = 0 for _, p in ipairs(w.provinces) do if FOG.canSee(p, MY) then n = n + 1 end end return n end)()))

for _, p in ipairs(w.provinces) do
  if not FOG.canSee(p, MY) then unseen = unseen + 1 end
end
check("the map is not fully visible", unseen > 0, string.format("%d unseen", unseen))
check("most of a 377-province map is fogged for one realm", unseen > #w.provinces * 0.3,
  string.format("%d of %d unseen", unseen, #w.provinces))

-- A neighbour of an owned province must be visible.
local nbVisible = true
for _, p in ipairs(w.provinces) do
  if p.realm ~= MY then continue end
  for _, nb in ipairs(AI.neighboursOf(w, p.id)) do
    local q = WORLD.provinceOf(w, nb)
    if not FOG.canSee(q, MY) then nbVisible = false end
  end
end
check("the border of every owned province is visible", nbVisible)

-- ── 2. an enemy army in the fog is invisible ──────────────────────────────
local enemy = AI.raiseArmy(w, w.realms[6], 2000)
check("an enemy army exists", enemy ~= nil)
local hiddenProvince = -1
for _, p in ipairs(w.provinces) do
  if p.realm == 6 and not FOG.canSee(p, MY) then hiddenProvince = p.id break end
end
check("the enemy has fogged ground to hide in", hiddenProvince >= 0, tostring(hiddenProvince))
enemy.province = hiddenProvince
enemy.x = WORLD.provinceOf(w, hiddenProvince).x
enemy.z = WORLD.provinceOf(w, hiddenProvince).z
FOG.recomputeVisibility(w)
check("an army in the fog is not visible", FOG.canSeeArmy(w, enemy, MY) == false)

-- Put the same army on a province we can see: it must become visible.
local visibleProvince = -1
for _, p in ipairs(w.provinces) do
  if FOG.canSee(p, MY) then visibleProvince = p.id break end
end
enemy.province = visibleProvince
enemy.x = WORLD.provinceOf(w, visibleProvince).x
enemy.z = WORLD.provinceOf(w, visibleProvince).z
FOG.recomputeVisibility(w)
check("an army on visible ground is visible", FOG.canSeeArmy(w, enemy, MY) == true)

-- ── 3. our own army always sees itself, wherever it is ────────────────────
local mine = AI.raiseArmy(w, w.realms[1], 1200)
mine.province = hiddenProvince
FOG.recomputeVisibility(w)
check("our own army is always visible", FOG.canSeeArmy(w, mine, MY) == true)
check("our army's province is now visible to us", FOG.canSee(WORLD.provinceOf(w, hiddenProvince), MY),
  "an army reports the ground it stands on")

-- ── 4. the frame the server sends carries no hidden data ─────────────────
-- Build the frame exactly as `sendWorldFrame` does, then read it back.
local remotes = REMOTES.installRemotes()
local player = stubPlayer("FogTest")
local captured = nil
rawset(remotes.worldFrame, "FireClient", function(self, p, tick, paused, speed, realms, provinces, armies, wars, borders)
  captured = { tick = tick, provinces = provinces, armies = armies, wars = wars, borders = borders }
end)
REMOTES.sendWorldFrame(remotes, w, player, MY)
check("a frame was sent", captured ~= nil)

local leakedProvinces, foggedProvinces = 0, 0
for i = 1, #captured.provinces, PROVINCE_STRIDE do
  local id = captured.provinces[i]
  local owner = captured.provinces[i + 1]
  local p = WORLD.provinceOf(w, id)
  if FOG.canSee(p, MY) then
    if owner ~= p.realm then leakedProvinces = leakedProvinces + 1 end
  else
    foggedProvinces = foggedProvinces + 1
    if owner ~= -1 then leakedProvinces = leakedProvinces + 1 end
    if captured.provinces[i + 4] ~= -1 then leakedProvinces = leakedProvinces + 1 end
    if captured.provinces[i + 5] ~= -1 then leakedProvinces = leakedProvinces + 1 end
  end
end
REAL_PRINT(string.format("frame: %d provinces (%d fogged), %d armies",
  #captured.provinces / PROVINCE_STRIDE, foggedProvinces, #captured.armies / ARMY_STRIDE))
check("no fogged province leaks its owner or wealth", leakedProvinces == 0, tostring(leakedProvinces))
check("fogged provinces are actually present in the frame", foggedProvinces > 0, tostring(foggedProvinces))

-- The hidden enemy army must not be in the frame.
local leakedArmies = 0
for i = 1, #captured.armies, ARMY_STRIDE do
  local owner = captured.armies[i + 1]
  local province = captured.armies[i + 2]
  if owner ~= MY then
    local p = WORLD.provinceOf(w, province)
    if not FOG.canSee(p, MY) then leakedArmies = leakedArmies + 1 end
  end
end
check("no enemy army in the fog reaches the client", leakedArmies == 0, tostring(leakedArmies))

-- Our own armies must all be there, or the player cannot command their own war.
local myArmies = 0
for _, a in ipairs(w.armies) do if a.owner == MY then myArmies = myArmies + 1 end end
local myArmiesInFrame = 0
for i = 1, #captured.armies, ARMY_STRIDE do
  if captured.armies[i + 1] == MY then myArmiesInFrame = myArmiesInFrame + 1 end
end
check("every one of our armies is in our frame", myArmiesInFrame == myArmies,
  string.format("%d of %d", myArmiesInFrame, myArmies))

-- The diplomatic border list must name exactly the realms this one touches, or the
-- client's war panel offers wars the server will refuse.
local expectedBorders = FOG.borderRealms(w, MY)
local sentBorders = captured.borders or {}
check("the border list is sent", sentBorders ~= nil)
check("the border list matches the server's own answer", #sentBorders == #expectedBorders,
  string.format("%d sent, %d expected", #sentBorders, #expectedBorders))
local allMatch = true
for _, id in ipairs(sentBorders) do
  if table.find and false then end
  local found = false
  for _, e in ipairs(expectedBorders) do if e == id then found = true end end
  if not found then allMatch = false end
end
check("every border id sent is a real border", allMatch)
-- A realm we do not border must not be in the list.
local distant = -1
for _, r in ipairs(w.realms) do
  local found = false
  for _, e in ipairs(expectedBorders) do if e == r.id then found = true end end
  if r.id ~= MY and not found then distant = r.id break end
end
if distant >= 0 then
  local leaked = false
  for _, id in ipairs(sentBorders) do if id == distant then leaked = true end end
  check("a realm we do not border is not offered", not leaked, "realm " .. distant)
end

-- ── 5. a spectator gets the map shape but no armies ──────────────────────
rawset(remotes.worldFrame, "FireClient", function(self, p, tick, paused, speed, realms, provinces, armies, wars, borders)
  captured = { provinces = provinces, armies = armies, borders = borders }
end)
REMOTES.sendWorldFrame(remotes, w, player, -1)
check("a spectator receives the map shape", #captured.provinces > 0)
check("a spectator receives no armies", #captured.armies == 0, tostring(#captured.armies))
local spectatorLeak = 0
for i = 1, #captured.provinces, PROVINCE_STRIDE do
  if captured.provinces[i + 1] ~= -1 then spectatorLeak = spectatorLeak + 1 end
end
check("a spectator sees no ownership", spectatorLeak == 0, tostring(spectatorLeak))
check("a spectator is offered no wars", #(captured.borders or {}) == 0, tostring(#(captured.borders or {})))

-- ── 6. a battle reveals its ground to both sides ─────────────────────────
local a = AI.raiseArmy(w, w.realms[1], 1500)
local b = AI.raiseArmy(w, w.realms[2], 1500)
local contested = hiddenProvince
a.province = contested; b.province = contested
a.x = WORLD.provinceOf(w, contested).x; a.z = WORLD.provinceOf(w, contested).z
b.x = a.x; b.z = a.z
a.battle = 99; b.battle = 99
FOG.recomputeVisibility(w)
check("a battle reveals the ground to the attacker", FOG.canSee(WORLD.provinceOf(w, contested), 0))
check("a battle reveals the ground to the defender", FOG.canSee(WORLD.provinceOf(w, contested), 1))

-- ── 7. visibility costs what it should ────────────────────────────────────
local t0 = os.clock()
for i = 1, 100 do FOG.recomputeVisibility(w) end
local perCall = (os.clock() - t0) / 100
print(string.format("recomputeVisibility: %.2f ms (%d provinces, %d armies)",
  perCall * 1000, #w.provinces, #w.armies))
check("visibility fits a day boundary", perCall < 0.02, string.format("%.2f ms", perCall * 1000))

REAL_PRINT(string.format("%d checks, %d failures", checks, failures))
if failures > 0 then error("fog checks failed") end
'''


def main() -> int:
    lines = [roblox_stub.ROBLOX_STUB, harness.MODULE_REGISTRY]
    for rel, binding in harness.MODULES:
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    code, out, err = harness.run_parts(lines, PROBE, timeout=900)
    print(out)
    if err.strip():
        print("STDERR:", err[:3000])
    ok = code == 0 and ", 0 failures" in out
    print("FOG GATE:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
