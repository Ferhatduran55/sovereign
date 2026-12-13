#!/usr/bin/env python3
"""Play the campaign as a player would, and check that the loop actually closes.

Every other gate tests a system. This one tests the *game*: a player with a realm
gives an order to an army through the same parse/validate/apply path a client uses,
the army marches, arrives, invests the province, takes it, and the realm's books
agree at the end.

The failure this catches is the one no unit test does: each system being correct in
isolation while the seams between them are crossed. It is how the province off-by-one
survived -- movement, sieges and ownership were each individually fine.

Usage: python3 scripts/run-play-check.py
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
local TICKS_PER_DAY = __CLOCK.TICKS_PER_DAY
local MY_REALM = 0
local realm = w.realms[1]

-- ── 1. raise an army ─────────────────────────────────────────────────────
local army = AI.raiseArmy(w, realm, 2400)
check("a realm can raise an army", army ~= nil)
check("the army is the realm's", army.owner == MY_REALM, tostring(army.owner))
local raised = ARMY.armyStrength(army)
check("the army is the size asked for", raised >= 2300 and raised <= 2450, tostring(raised))
local home = WORLD.provinceOf(w, army.province)
REAL_PRINT(string.format("army %d raised with %d men at province %d", army.id, raised, home.id))

-- A realm raises its levy at its most developed province, which on this map is its
-- capital -- and capitals are interior provinces. So a player's first order is never
-- "attack the neighbour"; it is "march to the front". Finding the front is the work.
local front, target, targetOwner = -1, -1, -1
for _, pid in ipairs(realm.provinces) do
  for _, nb in ipairs(AI.neighboursOf(w, pid)) do
    local p = WORLD.provinceOf(w, nb)
    if p.realm >= 0 and p.realm ~= MY_REALM then
      front, target, targetOwner = pid, p.id, p.realm
      break
    end
  end
  if front >= 0 then break end
end
check("the realm has a hostile border", front >= 0 and target >= 0,
  string.format("front %d, target %d", front, target))
REAL_PRINT(string.format("capital %d, front %d, hostile target %d (realm %d)",
  home.id, front, target, targetOwner))

-- ── 2. the order path a client uses: march to the front ───────────────────
local battles, sieges = {}, {}
local nextIds = { battle = 1, siege = 1 }
local day = 0

local parsed = REMOTES.parseOrder(w, { army.id, front })
check("a well-formed order parses", type(parsed) == "table", type(parsed))
check("the order validates for its owner", REMOTES.validateOrder(w, MY_REALM, parsed) == nil,
  tostring(REMOTES.validateOrder(w, MY_REALM, parsed)))

-- Refusals must be specific, not silent.
check("another realm cannot order this army",
  REMOTES.validateOrder(w, (MY_REALM + 1) % 8, parsed) == "that army is not yours",
  tostring(REMOTES.validateOrder(w, (MY_REALM + 1) % 8, parsed)))
check("a nonexistent army is refused",
  REMOTES.validateOrder(w, MY_REALM, { armyId = 999999, provinceId = 0 }) == "no such army")
check("a malformed order is a string, not a crash",
  type(REMOTES.parseOrder(w, { "not a number", 3 })) == "string")
check("a negative province is refused",
  type(REMOTES.parseOrder(w, { army.id, -1 })) == "string")

REMOTES.applyOrder(w, parsed)
check("the army is marching", army.stance == "march", army.stance)
check("the army has a path", #army.path > 0, tostring(#army.path))

local reached = -1
while day < 200 and reached < 0 do
  day = day + 1
  w.tick = day * TICKS_PER_DAY
  local rep = DAY.advanceArmies(w, battles, sieges, nextIds)
  if rep.arrived > 0 then reached = day end
end
check("the army reached the front", army.province == front,
  string.format("at %d, wanted %d after %d days", army.province, front, day))
REAL_PRINT(string.format("marched to the front in %d days", reached))

-- ── 3. attack the hostile province ────────────────────────────────────────
local attack = REMOTES.parseOrder(w, { army.id, target })
check("the attack order parses", type(attack) == "table", type(attack))
REMOTES.applyOrder(w, attack)
local arrivedDay = -1
while day < reached + 200 and arrivedDay < 0 do
  day = day + 1
  w.tick = day * TICKS_PER_DAY
  local rep = DAY.advanceArmies(w, battles, sieges, nextIds)
  if rep.arrived > 0 then arrivedDay = day end
end
check("the army arrived at the target", army.province == target,
  string.format("at %d, wanted %d", army.province, target))
REAL_PRINT(string.format("reached the target in %d more days; stance %s", arrivedDay - reached, army.stance))

-- ── 4. the siege resolves and the province changes hands ──────────────────
local originalOwner = WORLD.provinceOf(w, target).realm
local taken = false
local siegeDays = 0
while day < arrivedDay + 700 and not taken do
  day = day + 1
  siegeDays = siegeDays + 1
  w.tick = day * TICKS_PER_DAY
  local rep = DAY.advanceArmies(w, battles, sieges, nextIds)
  if rep.provincesTaken > 0 then taken = true end
end
check("the siege resolved", taken, tostring(siegeDays))
check("the province is ours", WORLD.provinceOf(w, target).realm == MY_REALM,
  string.format("owner %d, was %d", WORLD.provinceOf(w, target).realm, originalOwner))
REAL_PRINT(string.format("province %d taken after %d days of siege", target, siegeDays))

-- ── 5. the books agree ────────────────────────────────────────────────────
local inOurList = false
for _, pid in ipairs(realm.provinces) do
  if pid == target then inOurList = true end
end
check("the province is in our realm's list", inOurList)
local inTheirList = false
if originalOwner >= 0 then
  for _, pid in ipairs(w.realms[originalOwner + 1].provinces) do
    if pid == target then inTheirList = true end
  end
end
check("the province left the previous owner's list", not inTheirList)
local counted = 0
for _, r in ipairs(w.realms) do counted = counted + #r.provinces end
check("realm lists partition the map", counted == #w.provinces,
  string.format("%d vs %d", counted, #w.provinces))

-- ── 6. a relieving army turns the siege into a battle ────────────────────
local enemy = AI.raiseArmy(w, w.realms[originalOwner + 1], 2400)
check("the wronged realm can raise a relieving army", enemy ~= nil)
if enemy then
  local contested = WORLD.provinceOf(w, target)
  enemy.x, enemy.z, enemy.province = contested.x, contested.z, contested.id
  enemy.destination = -1
  AI.declareWar(w, originalOwner, MY_REALM)
  local battleDay = -1
  for d = 1, 90 do
    day = day + 1
    w.tick = day * TICKS_PER_DAY
    local rep = DAY.advanceArmies(w, battles, sieges, nextIds)
    if rep.battlesStarted > 0 and battleDay < 0 then battleDay = d end
  end
  check("a relieving army starts a battle", battleDay > 0, tostring(battleDay))
  REAL_PRINT(string.format("relief force forced a battle on day %d", battleDay))
  local owned = 0
  for _, p in ipairs(w.provinces) do if p.realm >= 0 then owned = owned + 1 end end
  check("the map is still coherent after the battle", owned == #w.provinces,
    string.format("%d of %d owned", owned, #w.provinces))
end

-- ── 7. the same orders reproduce the same campaign ────────────────────────
local function playOnce()
  local ww = WORLDGEN.placeRealms(WORLDGEN.generateGeography(SEED, 464), 8, SEED)
  local r = ww.realms[1]
  local a = AI.raiseArmy(ww, r, 2400)
  -- Walk to the front first, exactly as the real playthrough does. The first version of
  -- this helper looked for a hostile neighbour of the *capital*, which never has one,
  -- so it always ordered a march to province -1.
  local t = -1
  for _, pid in ipairs(r.provinces) do
    for _, nb in ipairs(AI.neighboursOf(ww, pid)) do
      local p = WORLD.provinceOf(ww, nb)
      if p.realm >= 0 and p.realm ~= 0 then t = p.id break end
    end
    if t >= 0 then break end
  end
  if t < 0 then return -1, -1, -1 end
  local b, s = {}, {}
  local ids = { battle = 1, siege = 1 }
  REMOTES.applyOrder(ww, REMOTES.parseOrder(ww, { a.id, t }))
  for d = 1, 400 do
    ww.tick = d * TICKS_PER_DAY
    DAY.advanceArmies(ww, b, s, ids)
  end
  local men = 0
  for _, x in ipairs(ww.armies) do men = men + ARMY.armyStrength(x) end
  return #ww.armies, men, WORLD.provinceOf(ww, t).realm
end
local n1, m1, o1 = playOnce()
local n2, m2, o2 = playOnce()
check("the same orders give the same armies", n1 == n2, string.format("%d vs %d", n1, n2))
check("the same orders give the same men", m1 == m2, string.format("%d vs %d", m1, m2))
check("the same orders give the same map", o1 == o2, string.format("%d vs %d", o1, o2))

REAL_PRINT(string.format("%d checks, %d failures", checks, failures))
if failures > 0 then error("play checks failed") end
'''


def main() -> int:
    lines = [roblox_stub.ROBLOX_STUB, harness.MODULE_REGISTRY]
    for rel, binding in harness.MODULES:
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    code, out, err = harness.run_parts(lines, PROBE, timeout=1200)
    print(out)
    if err.strip():
        print("STDERR:", err[:3000])
    ok = code == 0 and ", 0 failures" in out
    print("PLAY GATE:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
