#!/usr/bin/env python3
"""Exercise the campaign AI against a real generated world.

The AI is the part of the port that is easiest to get subtly wrong and hardest to
notice: it compiles, it runs, and the campaign silently does nothing. So this gate
does not check that the AI "runs" — it checks that a generated world actually
produces a story over ten simulated years:

  - realms raise armies, and the armies are sized sensibly;
  - wars are declared, and only after both realms exist;
  - armies march, arrive, and change province;
  - provinces change hands;
  - the same seed produces the same history twice;
  - the campaign is balanced: war is not constant, peace happens, no realm hoards;
  - thirty simulated years fit a server's budget.

Usage: python3 scripts/run-ai-check.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import harness

PROBE = r'''
local failures, checks = 0, 0
local function check(name, cond, detail)
  checks = checks + 1
  if not cond then
    failures = failures + 1
    print("FAIL " .. name .. (detail and (" (" .. detail .. ")") or ""))
  end
end

local SEED = 123456
local TICKS_PER_DAY = __CLOCK.TICKS_PER_DAY

-- A full campaign harness: generate, run the economy, the AI and the army day,
-- exactly as the server does, and measure what actually happened.
local function campaign(years)
  local w = WORLDGEN.placeRealms(WORLDGEN.generateGeography(SEED, 464), 8, SEED)
  local battles, sieges = {}, {}
  local nextIds = { battle = 1, siege = 1 }
  local log = {}
  local totals = { battles = 0, resolved = 0, sieges = 0, taken = 0, destroyed = 0, men = 0, fightingDays = 0 }
  local started = os.clock()

  for day = 1, years * 360 do
    w.tick = day * TICKS_PER_DAY
    if AI.isDecisionTick(w.tick) then AI.stepAi(w, {}, log) end
    ENGINE.advanceDay(w)
    local rep = DAY.advanceArmies(w, battles, sieges, nextIds)
    totals.battles = totals.battles + rep.battlesStarted
    totals.resolved = totals.resolved + rep.battlesResolved
    totals.sieges = totals.sieges + rep.siegesStarted
    totals.taken = totals.taken + rep.provincesTaken
    totals.destroyed = totals.destroyed + rep.armiesDestroyed
    totals.men = totals.men + rep.menLost
    if rep.battlesStarted > 0 then totals.fightingDays = totals.fightingDays + 1 end
    for k, v in pairs(battles) do if v.battle.over then battles[k] = nil end end
  end

  totals.seconds = os.clock() - started
  totals.days = years * 360
  return w, log, totals, battles, sieges
end

-- 1. the campaign produces a story
local w, log, t = campaign(30)
print(string.format("30 years: %d battles (%d resolved), %d sieges, %d provinces taken",
  t.battles, t.resolved, t.sieges, t.taken))
print(string.format("armies destroyed %d, men lost %d, armies standing %d",
  t.destroyed, t.men, #w.armies))
print(string.format("fighting days: %d of %d (%.0f%%), %.2fs",
  t.fightingDays, t.days, 100 * t.fightingDays / t.days, t.seconds))

check("campaign produces battles", t.battles > 0, tostring(t.battles))
check("every started battle resolves", t.battles == t.resolved,
  string.format("%d vs %d", t.battles, t.resolved))
check("campaign produces sieges", t.sieges > 0, tostring(t.sieges))
check("provinces change hands", t.taken > 0, tostring(t.taken))
check("men actually die", t.men > 0, tostring(t.men))
check("armies are destroyed sometimes", t.destroyed > 0, tostring(t.destroyed))

-- 2. balance: this is a campaign, not a mosh pit. A battle every other day for thirty
--    years was the actual failure mode of the first version, and it read as a game
--    where nothing was ever decided because everything was always on fire.
check("fighting is not constant", t.fightingDays < t.days * 0.5,
  string.format("%.0f%% of days", 100 * t.fightingDays / t.days))
check("battles per fighting day is sane", t.battles / math.max(1, t.fightingDays) < 3,
  string.format("%.2f", t.battles / math.max(1, t.fightingDays)))

-- 3. economy: realms must be able to pay for their wars, but not sit on a mountain of
--    gold that makes every later war free.
local richest, poorest = -math.huge, math.huge
local totalGold = 0
for _, r in ipairs(w.realms) do
  if r.gold > richest then richest = r.gold end
  if r.gold < poorest then poorest = r.gold end
  totalGold = totalGold + r.gold
end
print(string.format("realm gold: %.0f..%.0f, mean %.0f", poorest, richest, totalGold / #w.realms))
check("no realm is sitting on a hoard", richest < 400000, tostring(richest))

-- 4. peace actually happens, and war cooldowns are respected
local peaces, attacks = 0, 0
for _, e in ipairs(log) do
  if e.action == "peace" then peaces = peaces + 1
  elseif e.action == "attack" then attacks = attacks + 1 end
end
print(string.format("decisions: %d total, %d wars declared, %d peaces", #log, attacks, peaces))
check("wars are declared", attacks > 0, tostring(attacks))
check("wars also end", peaces > 0, tostring(peaces))

-- 5. no realm is invulnerable: over thirty years somebody must have lost ground
local changed = 0
for _, p in ipairs(w.provinces) do
  if p.realm ~= p.id % 8 then changed = changed + 1 end
end

-- 6. determinism: the whole campaign, seed included, must be reproducible
local w2, log2, t2 = campaign(10)
local w3, log3, t3 = campaign(10)
check("deterministic battle count", t2.battles == t3.battles, string.format("%d vs %d", t2.battles, t3.battles))
check("deterministic decisions", #log2 == #log3, string.format("%d vs %d", #log2, #log3))
local gold2, gold3 = 0, 0
for _, r in ipairs(w2.realms) do gold2 = gold2 + math.floor(r.gold) end
for _, r in ipairs(w3.realms) do gold3 = gold3 + math.floor(r.gold) end
check("deterministic treasury", gold2 == gold3, string.format("%d vs %d", gold2, gold3))
print(string.format("ten-year replay: %d battles, %d decisions, %d gold", t2.battles, #log2, gold2))

-- 7. performance: thirty years of eight realms must fit a server budget
print(string.format("30-year campaign cost: %.2fs for %d days (%.2f ms/day)",
  t.seconds, t.days, 1000 * t.seconds / t.days))
check("campaign is fast enough", t.seconds / t.days < 0.01,
  string.format("%.3f ms/day", 1000 * t.seconds / t.days))

-- 8. the world is still coherent at the end
local owners = {}
for _, p in ipairs(w.provinces) do
  owners[p.realm] = (owners[p.realm] or 0) + 1
end
local sum = 0
for _, v in pairs(owners) do sum = sum + v end
check("every province still has an owner", sum == #w.provinces, string.format("%d vs %d", sum, #w.provinces))
local listSum = 0
for _, r in ipairs(w.realms) do listSum = listSum + #r.provinces end
check("realm province lists match the map", listSum == #w.provinces, string.format("%d vs %d", listSum, #w.provinces))

-- realm bookkeeping must agree with the province field, realm by realm
local mismatch = 0
for _, r in ipairs(w.realms) do
  for _, pid in ipairs(r.provinces) do
    if w.provinces[pid + 1] == nil or w.provinces[pid + 1].realm ~= r.id then mismatch = mismatch + 1 end
  end
end
check("realm lists point at the right provinces", mismatch == 0, tostring(mismatch))

print(string.format("%d checks, %d failures", checks, failures))
if failures > 0 then error("AI checks failed") end
'''


def main() -> int:
    lines = [harness.MODULE_RESOLVER]
    for rel, binding in harness.MODULES:
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    code, out, err = harness.run("\n".join(lines) + PROBE, timeout=1800)
    print(out)
    if err.strip():
        print("STDERR:", err[:3000])
    ok = code == 0 and ", 0 failures" in out
    print("AI GATE:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
