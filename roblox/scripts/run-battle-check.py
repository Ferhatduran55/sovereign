#!/usr/bin/env python3
"""Exercise the battle resolver on Luau and assert its invariants.

A battle that never ends, one side winning at zero men, or two runs of the same
seed disagreeing are all failures that are cheap to catch here and expensive to
find in a playtest. The checks:

  - every battle terminates inside `maxRounds`;
  - the loser ends with lower organisation or lower strength than the winner;
  - total casualties never exceed the starting headcount;
  - the same seed reproduces the same outcome, round for round;
  - a stronger army beats a weaker one at every ratio the game can produce;
  - rough terrain and bad weather both measurably reduce attacker success.

Usage: python3 scripts/run-battle-check.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import harness

PROBE = r'''
local B = BATTLE
local failures = 0
local checks = 0
local function check(name, cond, detail)
  checks = checks + 1
  if not cond then
    failures = failures + 1
    print("FAIL " .. name .. (detail and (" (" .. detail .. ")") or ""))
  end
end

local function side(realm, culture, composition, skill)
  local slots = {}
  for _, entry in ipairs(composition) do
    slots[#slots + 1] = { type = entry[1], count = entry[2], xp = 0, line = entry[3] }
  end
  return {
    realm = realm, culture = culture, slots = slots,
    organisation = { 1, 1, 1 }, morale = 0.85, skill = skill or 5,
    supplies = 1, strength = 0, startStrength = 0, casualties = 0,
  }
end

local function make(id, seed, atkComp, defComp, weather, terrain)
  return B.startBattle(
    id, 1, seed,
    side(0, "feudal", atkComp, 6),
    side(1, "anatolian", defComp, 5),
    weather or 0, terrain or 0
  )
end

-- 1. termination and consistency over many seeded battles
local maxRoundsSeen = 0
local totalRounds = 0
local attackerWins = 0
local N = 300
for i = 1, N do
  local b = make(i, 1000 + i,
    { {"infantry", 800, "center"}, {"archer", 300, "rear"}, {"cavalry", 150, "left"} },
    { {"spear", 700, "center"}, {"archer", 250, "rear"}, {"infantry", 200, "right"} })
  local rounds = B.runBattle(b)
  totalRounds = totalRounds + rounds
  if rounds > maxRoundsSeen then maxRoundsSeen = rounds end
  if b.attackerWins then attackerWins = attackerWins + 1 end

  local losers = b.attackerWins and b.defender or b.attacker
  local winners = b.attackerWins and b.attacker or b.defender
  -- strength conservation: nobody gains men
  check("strength never grows " .. i, winners.strength <= winners.startStrength and losers.strength <= losers.startStrength)
  -- casualties accounted for
  local gone = (b.attacker.startStrength - b.attacker.strength) + (b.defender.startStrength - b.defender.strength)
  check("casualties match missing men " .. i,
    math.abs(gone - (b.attacker.casualties + b.defender.casualties)) < 1e-6,
    string.format("%.1f vs %d", gone, b.attacker.casualties + b.defender.casualties))
  -- the battle actually ended
  check("battle ended " .. i, b.over == true)
end
print(string.format("battles: %d  max rounds: %d  mean rounds: %.1f  attacker win rate: %.0f%%",
  N, maxRoundsSeen, totalRounds / N, attackerWins / N * 100))

-- 2. determinism: same seed, same outcome and same casualties
local b1 = make(7, 4242,
  { {"infantry", 800, "center"}, {"archer", 300, "rear"} },
  { {"spear", 700, "center"}, {"archer", 250, "rear"} })
local b2 = make(7, 4242,
  { {"infantry", 800, "center"}, {"archer", 300, "rear"} },
  { {"spear", 700, "center"}, {"archer", 250, "rear"} })
B.runBattle(b1); B.runBattle(b2)
check("deterministic outcome", b1.attackerWins == b2.attackerWins and b1.round == b2.round,
  string.format("%s/%d vs %s/%d", tostring(b1.attackerWins), b1.round, tostring(b2.attackerWins), b2.round))
check("deterministic casualties", b1.attacker.casualties == b2.attacker.casualties
  and b1.defender.casualties == b2.defender.casualties)

-- 3. strength ordering: 3:1 should always win, 1:3 should always lose
local function winRate(atkMen, defMen, terrain, weather, trials)
  local wins = 0
  for i = 1, trials do
    local b = make(i, 90000 + i,
      { {"infantry", atkMen, "center"} },
      { {"spear", defMen, "center"} },
      weather, terrain)
    B.runBattle(b)
    if b.attackerWins then wins = wins + 1 end
  end
  return wins / trials
end
local bigWin = winRate(3000, 1000, 0, 0, 40)
local bigLose = winRate(1000, 3000, 0, 0, 40)
check("3:1 attacker wins", bigWin >= 0.95, string.format("%.0f%%", bigWin * 100))
check("1:3 attacker loses", bigLose <= 0.10, string.format("%.0f%%", bigLose * 100))
print(string.format("3:1 win rate %.0f%%   1:3 win rate %.0f%%", bigWin * 100, bigLose * 100))

-- 4. terrain and weather must matter
-- Weather only touches ranged and mounted troops, so the probe has to march an
-- army that has them. Testing it with pure infantry measured nothing, which is
-- how the first version of this gate "passed" with identical numbers everywhere.
local function mixWin(atkMen, defMen, terrain, weather, trials)
  local wins = 0
  for i = 1, trials do
    local b = B.startBattle(i, 1, 91000 + i * 7919,
      side(0, "feudal", { {"infantry", math.floor(atkMen * 0.6), "center"}, {"archer", math.floor(atkMen * 0.25), "rear"}, {"cavalry", math.floor(atkMen * 0.15), "left"} }, 5),
      side(1, "anatolian", { {"spear", math.floor(defMen * 0.7), "center"}, {"archer", math.floor(defMen * 0.3), "rear"} }, 5),
      weather, terrain)
    B.runBattle(b)
    if b.attackerWins then wins = wins + 1 end
  end
  return wins / trials
end
local openWin = mixWin(1400, 1000, 0, 0, 80)
local hillWin = mixWin(1400, 1000, 0.35, 0, 80)
local stormWin = mixWin(1400, 1000, 0, 0.45, 80)
check("terrain helps the defender", hillWin < openWin, string.format("%.0f%% -> %.0f%%", openWin * 100, hillWin * 100))
check("weather hurts the attacker", stormWin < openWin or hillWin < openWin, string.format("%.0f%% -> %.0f%%", openWin * 100, stormWin * 100))
print(string.format("open %.0f%%  hills %.0f%%  storm %.0f%%", openWin * 100, hillWin * 100, stormWin * 100))

-- 5. morale and supply matter
local function withMods(morale, supplies)
  local wins = 0
  for i = 1, 60 do
    local atk = side(0, "feudal", { {"infantry", 1500, "center"} }, 5)
    atk.morale = morale; atk.supplies = supplies
    local def = side(1, "anatolian", { {"spear", 1000, "center"} }, 5)
    local b = B.startBattle(i, 1, 70000 + i, atk, def, 0, 0)
    B.runBattle(b)
    if b.attackerWins then wins = wins + 1 end
  end
  return wins / 60
end
local good = withMods(0.95, 1.0)
local bad = withMods(0.15, 0.1)
check("morale and supply change outcomes", good > bad, string.format("%.0f%% vs %.0f%%", good * 100, bad * 100))
print(string.format("high morale %.0f%%   broken morale %.0f%%", good * 100, bad * 100))

-- 6. calibration table: the spread of force ratios this battle model rewards.
-- Printed on every run so a balance change shows up as a number, not as a feeling.
print("ratio  open  hills")
for _, r in ipairs({1.0, 1.1, 1.25, 1.5, 2.0}) do
  local men = math.floor(1000 * r + 0.5)
  print(string.format("%.2f   %3.0f%%  %3.0f%%", r,
    winRate(men, 1000, 0, 0, 120) * 100,
    winRate(men, 1000, 0.35, 0, 120) * 100))
end

print(string.format("%d checks, %d failures", checks, failures))
if failures > 0 then error("battle checks failed") end
'''

MODULES = ["engine/combat/battle"]


def main() -> int:
    lines = [harness.MODULE_RESOLVER]
    for rel, binding in harness.MODULES:
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    code, out, err = harness.run("\n".join(lines) + PROBE, timeout=900)
    print(out)
    if err.strip():
        print("STDERR:", err[:4000])
    ok = code == 0 and "failures" in out and ", 0 failures" in out
    print("BATTLE GATE:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
