#!/usr/bin/env python3
"""
Lobby gate: the year vote, and the rules that make it a decision rather than a poll.

The lobby is the only place in the game where players decide something *together* before
anyone has an advantage, and it is the only system whose entire behaviour is rules rather
than simulation. So this gate tests the rules directly, on a lobby with a handful of fake
players, and it tests the era table that the chosen year indexes into.

The failures worth guarding against, in the order they would hurt:

- **A year outside 0..2026 gets in.** The year indexes `ERAS`, and an out-of-range value
  would read past the end of the table on the server. This is a remote-event crash, so it
  is checked with the same hostile payloads the session gate uses.
- **A tie is broken by whoever voted last.** Ties go to the earliest year, and that is
  asserted rather than assumed: a lobby where the last voter wins is a lobby where the
  player with the fastest connection decides the match.
- **One player starts a match four others are still choosing in.** `canStart` must
  require a proposal from every claimed realm, and a player who leaves must not keep
  holding the vote open.
- **The era table has a hole.** A year between two eras would fall through to the last
  era and hand an Iron Age campaign modern armies. Every year from 0 to 2026 is walked.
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

-- ── fake players ─────────────────────────────────────────────────────────
local seq = 0
local function fakePlayer(name)
  seq = seq + 1
  return { Name = name, UserId = 1000 + seq }
end
local A, B, C, D = fakePlayer("A"), fakePlayer("B"), fakePlayer("C"), fakePlayer("D")

-- ── 1. proposals ─────────────────────────────────────────────────────────
local lobby = LOBBY.newLobby()
check("a new lobby is open", lobby.phase == "open")
check("nobody's year is winning yet", LOBBY.winner(lobby) == nil)
check("an empty lobby cannot start", LOBBY.canStart(lobby, 0) == false)

local stored = LOBBY.propose(lobby, A, 1450)
check("a proposal is stored", stored == 1450, tostring(stored))
check("one proposal leads", LOBBY.winner(lobby) == 1450, tostring(LOBBY.winner(lobby)))

-- Changing your mind replaces rather than adds: two proposals from one player would let
-- them outvote everyone else by clicking twice.
LOBBY.propose(lobby, A, 1900)
check("a player has one vote", #lobby.proposals == 1, tostring(#lobby.proposals))
check("changing a vote moves the lead", LOBBY.winner(lobby) == 1900)

-- ── 2. range and type rejection ──────────────────────────────────────────
local hostile = { -1, 2027, 5000, 1450.5, "1450", true }
for i, bad in ipairs(hostile) do
  check("year " .. tostring(bad) .. " is refused", LOBBY.propose(lobby, B, bad) == nil)
end
check("the refused proposals were not stored", #lobby.proposals == 1, tostring(#lobby.proposals))
check("the range includes year 0", LOBBY.propose(lobby, B, 0) == 0)
check("the range includes 2026", LOBBY.propose(lobby, B, 2026) == 2026)

-- ── 3. majority ──────────────────────────────────────────────────────────
-- Four players. A and B say 1200, C says 1600, D says 1800. 1200 has two votes.
local m = LOBBY.newLobby()
LOBBY.propose(m, A, 1200)
LOBBY.propose(m, B, 1200)
LOBBY.propose(m, C, 1600)
LOBBY.propose(m, D, 1800)
check("the majority year wins", LOBBY.winner(m) == 1200, tostring(LOBBY.winner(m)))

-- A tie goes to the *earlier* year, so a fast last voter cannot decide the match. This
-- is the one tie-break that favours nobody in particular.
local t = LOBBY.newLobby()
LOBBY.propose(t, A, 1700)
LOBBY.propose(t, B, 300)
check("a tie goes to the earlier year", LOBBY.winner(t) == 300, tostring(LOBBY.winner(t)))
LOBBY.propose(t, C, 300)
check("a tie broken by a new vote stays decided", LOBBY.winner(t) == 300)

-- ── 4. starting ──────────────────────────────────────────────────────────
local s = LOBBY.newLobby()
LOBBY.propose(s, A, 1500)
check("one player alone may start", LOBBY.canStart(s, 1) == true)
check("one player may not start for four", LOBBY.canStart(s, 4) == false)
LOBBY.propose(s, B, 1500)
check("two proposals for two claims may start", LOBBY.canStart(s, 2) == true)
check("two proposals for three claims may not", LOBBY.canStart(s, 3) == false)

-- A departing player must not keep the vote open: their proposal is dropped, so the
-- remaining players can start.
LOBBY.withdraw(s, B)
check("a departed player's proposal is dropped", #s.proposals == 1, tostring(#s.proposals))
check("the remaining player may start again", LOBBY.canStart(s, 1) == true)

-- ── 5. closing ───────────────────────────────────────────────────────────
local c = LOBBY.newLobby()
LOBBY.propose(c, A, 1492)
LOBBY.propose(c, B, 1492)
local chosen = LOBBY.close(c)
check("closing returns the winning year", chosen == 1492, tostring(chosen))
check("the lobby leaves the open phase", c.phase == "starting", c.phase)
check("the chosen year is recorded", c.chosenYear == 1492, tostring(c.chosenYear))
check("a closed lobby refuses new proposals", LOBBY.propose(c, C, 1800) == nil)
check("a closed lobby cannot be closed twice", LOBBY.close(c) == nil)
LOBBY.begin(c)
check("beginning moves the lobby to playing", c.phase == "playing")

-- ── 6. the era table ─────────────────────────────────────────────────────
-- Every year from 0 to 2026 must land in exactly one era, and the eras must be ordered
-- and contiguous. A gap would fall through to the last era and hand a 400 BC campaign
-- modern armies; an overlap would make the answer depend on iteration order.
local prevUntil = nil
for i, era in ipairs(LOBBY.ERAS) do
  if prevUntil == nil then
    check("the first era opens at year 0", era.from == 0, tostring(era.from))
  else
    check(string.format("era %d (%s) starts where the last ended", i, tostring(era.id)),
      era.from == prevUntil, string.format("from %d, expected %d", era.from, prevUntil))
  end
  check(string.format("era %d is a range", i), era.untilYear > era.from)
  prevUntil = era.untilYear
end
check("the eras cover year 0", LOBBY.ERAS[1].from == 0)
check("the eras reach 2026", prevUntil > 2026, tostring(prevUntil))

local gap = 0
local backwards = 0
for year = 0, 2026 do
  local era = LOBBY.eraOf(year)
  if era == nil then gap = gap + 1 end
  local next = LOBBY.eraOf(year + 1)
  if next.from < era.from then backwards = backwards + 1 end
end
check("every year 0..2026 has an era", gap == 0, tostring(gap))
check("eras never run backwards as the year advances", backwards == 0, tostring(backwards))

-- Out-of-range years are clamped, not nil: a corrupt save or a bad remote must not crash
-- the server on an index.
check("a negative year clamps to the first era", LOBBY.eraOf(-50).id == LOBBY.ERAS[1].id)
check("a year past the end clamps to the last era", LOBBY.eraOf(9999).id == LOBBY.ERAS[#LOBBY.ERAS].id)

-- The eras must actually differ, or the vote is cosmetic. A 2020 army must be worth more
-- than a 400 BC one, and a province must feed more people.
check("the modern era arms are stronger than the iron age", LOBBY.eraOf(2020).arms > LOBBY.eraOf(400).arms,
  string.format("%.2f vs %.2f", LOBBY.eraOf(2020).arms, LOBBY.eraOf(400).arms))
check("the modern era feeds more people", LOBBY.eraOf(2020).population > LOBBY.eraOf(400).population)
check("the iron age has no siege engines", LOBBY.eraOf(400).siege == false)
check("the medieval era has siege engines", LOBBY.eraOf(1200).siege == true)
check("eras are ordered by arms", LOBBY.eraOf(1200).arms > LOBBY.eraOf(700).arms)
check("the last era covers today", LOBBY.eraOf(2026).id == "modern", LOBBY.eraOf(2026).id)

-- ── 7. applying an era ───────────────────────────────────────────────────
-- The era multiplies the world's numbers, and applying it twice must not double them
-- again: `startMatch` runs once, but a re-entrant handler that applied an era on every
-- frame would compound silently.
local geo = WORLDGEN.generateEarth(123456)
local w1 = WORLDGEN.placeRealms(geo, 8, 123456)
local w2 = WORLDGEN.placeRealms(geo, 8, 123456)
local ironPop, modernPop = 0, 0
LOBBY.applyEra(w1, LOBBY.eraOf(400))
LOBBY.applyEra(w2, LOBBY.eraOf(2020))
-- Summed *after* both eras are applied: the first version summed one world before its
-- era and the other after, which compared a raw total against a multiplied one and
-- reported that the modern world was emptier than the Iron Age.
for _, p in ipairs(w1.provinces) do ironPop = ironPop + p.population end
for _, p in ipairs(w2.provinces) do modernPop = modernPop + p.population end
check("a modern world holds more people than an iron age one", modernPop > ironPop,
  string.format("%.0f vs %.0f", modernPop, ironPop))
check("applying an era gives a realm manpower", w1.realms[1].manpower > 0)
check("applying an era never empties a province", w1.provinces[1].population >= 60,
  tostring(w1.provinces[1].population))

REAL_PRINT(string.format("%d checks, %d failures", checks, failures))
if failures > 0 then error("lobby checks failed") end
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
        print("\nLOBBY GATE: FAIL")
        return 1
    print("\nLOBBY GATE: PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
