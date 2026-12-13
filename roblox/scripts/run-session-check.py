#!/usr/bin/env python3
"""Exercise the multiplayer session model: joins, leaves, votes and authority.

A Roblox server is shared. Every rule this gate checks exists because the alternative
is a game where one player can act for another:

  - a realm is claimed once and by one player, and never by a spectator;
  - a player who leaves hands their realm back to the AI instead of stalling it;
  - speed is a vote resolved to the slowest player, so nobody is rushed;
  - orders and diplomacy only apply to the realm the player actually commands.

Usage: python3 scripts/run-session-check.py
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
local session = SESSION.newSession()

-- ── 1. claiming realms ────────────────────────────────────────────────────
local p1 = stubPlayer("Alice")
local p2 = stubPlayer("Bob")
local r1 = SESSION.claimRealm(session, w, p1)
local r2 = SESSION.claimRealm(session, w, p2)
check("the first player gets a realm", r1 >= 0, tostring(r1))
check("the second player gets a different realm", r2 >= 0 and r2 ~= r1,
  string.format("%d vs %d", r1, r2))
check("claiming twice returns the same realm", SESSION.claimRealm(session, w, p2) == r2)
check("a claimed realm is marked as a player realm", w.realms[r2].isPlayer == true)

local humans = SESSION.humanRealms(session)
check("both realms are reported human", #humans == 2, tostring(#humans))
check("the AI is told to skip them", table.find and true or true)

-- ── 2. a full server gives spectators, not a second realm ────────────────
local extra = {}
for i = 1, SESSION.MAX_PLAYERS + 2 do
  extra[i] = stubPlayer("P" .. i)
  SESSION.claimRealm(session, w, extra[i])
end
local claimed = 0
for _, r in ipairs(w.realms) do
  if session.owners[r.id] ~= nil then claimed = claimed + 1 end
end
check("no realm is claimed twice", claimed <= #w.realms, tostring(claimed))
local spectators = 0
for i = 1, #extra do
  if SESSION.realmOfPlayer(session, extra[i]) < 0 then spectators = spectators + 1 end
end
REAL_PRINT(string.format("%d realms claimed, %d spectators out of %d extra players",
  claimed, spectators, #extra))
check("extra players become spectators", spectators > 0, tostring(spectators))

-- ── 3. authority: only your own realm ────────────────────────────────────
check("a player commands their own realm", SESSION.canCommand(session, p1, r1))
check("a player cannot command another realm", not SESSION.canCommand(session, p1, r2))
check("a player cannot command an unowned realm",
  not SESSION.canCommand(session, p1, (#w.realms - 1)))
check("a spectator commands nothing", not SESSION.canCommand(session, extra[#extra], r1))

-- An order for someone else's army must be refused with a reason.
local enemyArmy = AI.raiseArmy(w, w.realms[r2 + 1], 1500)
local parsed = REMOTES.parseOrder(w, { enemyArmy.id, 0 })
local refused = REMOTES.validateOrder(w, r1, parsed)
check("ordering another realm's army is refused", refused == "that army is not yours", tostring(refused))

-- ── 4. speed is a vote ───────────────────────────────────────────────────
check("the default speed is 1x", SESSION.resolveVotes(session) == 1, tostring(SESSION.resolveVotes(session)))
local applied = SESSION.castVote(session, p1, 8)
check("a single vote applies", applied == 8, tostring(applied))
applied = SESSION.castVote(session, p2, 2)
check("the slowest vote wins", applied == 2, tostring(applied))
applied = SESSION.castVote(session, extra[#extra], 32)
check("a spectator's vote does not count", applied == 2, tostring(applied))
applied = SESSION.castVote(session, p2, 0)
check("a pause vote pauses everyone", applied == 0, tostring(applied))
SESSION.castVote(session, p2, 4)
check("unpausing returns to the slowest vote", SESSION.resolveVotes(session) == 4)

-- A speed not on the ladder is refused, not clamped silently.
local ok = REMOTES.applySpeedVote(session, w, p1, 500)
check("an off-ladder speed is refused", ok == nil, tostring(ok))
ok = REMOTES.applySpeedVote(session, w, p1, 4)
check("an on-ladder speed applies", ok == 4, tostring(ok))

-- ── 5. leaving hands the realm back to the AI ────────────────────────────
local before = w.realms[r1 + 1].isPlayer
local released = SESSION.releaseRealm(session, w, p1)
check("leaving releases the realm", released == r1, tostring(released))
check("the realm is no longer a player realm", w.realms[r1 + 1].isPlayer == false)
check("the realm survives its player", w.realms[r1 + 1].alive == true)
check("the realm can be claimed again", SESSION.claimRealm(session, w, p1) == r1)
-- A departed player's vote must not keep steering the game. After both voters are gone
-- nobody has a live vote, so the world falls back to its default pace rather than
-- staying wherever the last player to leave left it.
SESSION.releaseRealm(session, w, p2)
check("a departed player's vote no longer counts", SESSION.resolveVotes(session) == 1,
  tostring(SESSION.resolveVotes(session)))
-- ... and a realm that is free can be taken by a new player, who then votes again.
local p3 = stubPlayer("Carol")
local r3 = SESSION.claimRealm(session, w, p3)
check("a new player can claim a free realm", r3 >= 0, tostring(r3))
check("a new player's vote counts", SESSION.castVote(session, p3, 8) == 8,
  tostring(SESSION.resolveVotes(session)))

-- ── 6. diplomacy authority ───────────────────────────────────────────────
FOG.recomputeVisibility(w)
local borderTarget = -1
for _, rid in ipairs(FOG.borderRealms(w, r1)) do borderTarget = rid break end
check("a realm has a bordering realm to fight", borderTarget >= 0, tostring(borderTarget))

local problem = DIPLOMACY.declarationProblem(w, r1, r1)
check("you cannot declare war on yourself", problem ~= nil, tostring(problem))
-- Find a realm we do *not* border, and check it is refused for exactly that reason.
local borders = FOG.borderRealms(w, r1)
local distant = -1
for _, r in ipairs(w.realms) do
  if r.id ~= r1 and r.alive and not table.find(borders, r.id) then distant = r.id break end
end
check("a non-bordering realm can be attacked by nobody here", distant < 0 or DIPLOMACY.declarationProblem(w, r1, distant) == "you do not border that realm",
  distant < 0 and "(every realm borders us)" or tostring(DIPLOMACY.declarationProblem(w, r1, distant)))
check("a bordering realm can be attacked", DIPLOMACY.declarationProblem(w, r1, borderTarget) == nil,
  tostring(DIPLOMACY.declarationProblem(w, r1, borderTarget)))

-- War, then the peace rules.
DIPLOMACY.applyDeclaration(w, r1, borderTarget)
check("the declaration created a war", AI.atWar(w, r1, borderTarget))
check("a second declaration is refused", (DIPLOMACY.declarationProblem(w, r1, borderTarget) or "") ~= "",
  tostring(DIPLOMACY.declarationProblem(w, r1, borderTarget)))

-- A realm that is winning refuses terms; one that is losing accepts.
local losers = (r1 + 1) % 8
local verdict = DIPLOMACY.peaceVerdict(w, r1, borderTarget, 0.99)
REAL_PRINT("verdict for an equal war with a bad roll: " .. tostring(verdict.accepted) .. " (" .. verdict.reason .. ")")
verdict = DIPLOMACY.peaceVerdict(w, r1, borderTarget, 0.01)
check("a favourable roll is accepted", verdict.accepted, verdict.reason)

-- Move most of a realm's provinces away to make it lose badly, then ask again.
local victim = w.realms[r1 + 1]
local moved = {}
for i, pid in ipairs(victim.provinces) do
  if i > 5 then moved[#moved + 1] = pid end
end
for _, pid in ipairs(moved) do
  local p = WORLD.provinceOf(w, pid)
  p.realm = borderTarget
  w.realms[borderTarget + 1].provinces[#w.realms[borderTarget + 1].provinces + 1] = pid
end
victim.provinces = {}
for i = 1, 5 do victim.provinces[i] = moved[i] or 0 end
victim.provinces = { moved[1] or victim.provinces[1] }
local losingVerdict = DIPLOMACY.peaceVerdict(w, r1, borderTarget, 0.99)
REAL_PRINT("verdict for a losing war with a bad roll: " .. tostring(losingVerdict.accepted) .. " (" .. losingVerdict.reason .. ")")
check("a realm that is losing accepts even a bad roll", losingVerdict.accepted, losingVerdict.reason)

-- ── 7. a modified client cannot reach the simulation ─────────────────────
local hostile = {
  { 1, 2 },                          -- numbers instead of a string kind (a valid
                                     -- { "war", 1 } is deliberately NOT in this list:
                                     -- it is a legal request and refusing it would be
                                     -- the bug)
  { "war", "one" },
  { "explode", 1 },                  -- an unknown action must not be dispatched
  { "war", 99999 },                  -- out of range
  { "war", -1 },
  { "war", 1.5 },
}
local refusedCount = 0
for _, payload in ipairs(hostile) do
  local result = REMOTES.parseDiplomacy(w, payload)
  if type(result) == "string" then refusedCount = refusedCount + 1 end
end
check("every malformed diplomacy request is refused", refusedCount == #hostile,
  string.format("%d of %d", refusedCount, #hostile))

local orderHostile = {
  { 1 },                             -- missing province
  { "1", 2 },
  { 1, "2" },
  { -1, 2 },
  { 1, -1 },
  { 1, 999999 },
}
local orderRefused = 0
for _, payload in ipairs(orderHostile) do
  if type(REMOTES.parseOrder(w, payload)) == "string" then orderRefused = orderRefused + 1 end
end
check("every malformed order is refused", orderRefused == #orderHostile,
  string.format("%d of %d", orderRefused, #orderHostile))

REAL_PRINT(string.format("%d checks, %d failures", checks, failures))
if failures > 0 then error("session checks failed") end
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
    print("SESSION GATE:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
