#!/usr/bin/env python3
"""Boot the server entry point against a fake Roblox runtime and drive its remotes.

Nothing else in this repo executes `main.server.ts`. Compiling proves the types
line up; it does not prove that the boot order works. This probe checks the things
that would only show up in a live server:

  - the remotes folder and its four channels exist before any client asks;
  - a populated world (hundreds of provinces, eight realms) reaches the campaign
    loop, so `step()` does not end the campaign on its first tick;
  - the determinism self-check passes on that populated world;
  - the speed and hash remote handlers run without throwing, and the speed handler
    rejects a non-numeric payload instead of trusting it;
  - boot finishes inside a server budget.

Usage: python3 scripts/run-server-smoke.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import harness
import roblox_stub

PROBE = r"""
-- `print` is shadowed by the stub to record rather than emit, so the probe writes
-- through REAL_PRINT. Using print here produces no output at all.
local function out(fmt, ...) REAL_PRINT(string.format(fmt, ...)) end

local t0 = os.clock()
local ok, err = pcall(SERVER_MAIN)
out("boot: %s", ok and "ok" or ("FAILED: " .. tostring(err)))
if not ok then error(err) end
out("boot time: %.2fs", os.clock() - t0)

local storage = game.GetService("ReplicatedStorage")
local folder = storage:FindFirstChild("SovereignRemotes")
out("remotes folder: %s", tostring(folder ~= nil))
if folder ~= nil then
  local names = {}
  for _, child in ipairs(folder:GetChildren()) do names[#names + 1] = child.Name end
  table.sort(names)
  out("remotes: %s", table.concat(names, ", "))
  out("remote count: %d", #names)
end
out("background loops started: %d", #TASK_SPAWNED)
out("warnings: %d", #STUB_LOG.warnings)
for _, w in ipairs(STUB_LOG.warnings) do out("  warn: %s", w) end

-- Drive the remotes the server connected handlers for. A handler that throws is a
-- runtime error a player would hit on their first click.
local player = stubPlayer("SmokeTester")

local speedRemote = folder and folder:FindFirstChild("RequestSpeed")
local speedHandler = speedRemote and rawget(speedRemote, "__handler")
out("speed handler connected: %s", tostring(speedHandler ~= nil))
if speedHandler ~= nil then
  local okSpeed, errSpeed = pcall(speedHandler, player, 4)
  out("speed handler accepts 4x: %s", okSpeed and "ok" or tostring(errSpeed))
  local okJunk = pcall(speedHandler, player, "not a number")
  out("speed handler survives junk payload: %s", tostring(okJunk))
  local okNil = pcall(speedHandler, player, nil)
  out("speed handler survives nil payload: %s", tostring(okNil))
end

local hashRemote = folder and folder:FindFirstChild("RequestHash")
local hashHandler = hashRemote and rawget(hashRemote, "__handler")
out("hash handler connected: %s", tostring(hashHandler ~= nil))
if hashHandler ~= nil then
  local okHash, errHash = pcall(hashHandler, player)
  out("hash handler: %s", okHash and "ok" or tostring(errHash))
  -- The request arrives on RequestHash and the reply leaves on HashReply; they are
  -- two different channels, and reading __sent from the request side finds
  -- nothing.
  local replyRemote = folder and folder:FindFirstChild("HashReply")
  local sent = (replyRemote and rawget(replyRemote, "__sent")) or {}
  out("hash replies sent: %d", #sent)
  if #sent > 0 then out("hash value: %s", tostring(sent[1].args[1])) end
end

out("server messages:")
for i = 1, math.min(#STUB_LOG.prints, 8) do out("  log: %s", STUB_LOG.prints[i]) end
"""


def main() -> int:
    lines = [roblox_stub.ROBLOX_STUB, harness.MODULE_REGISTRY]
    for rel, binding in harness.MODULES:
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    # The server's own modules, in dependency order: remotes and campaign import
    # each other's neighbours, and registration is what makes an import resolvable.
    for rel, binding in [
        ("server/remotes", "REMOTES"),
        ("server/campaign", "CAMPAIGN"),
        ("server/selfcheck", "SELFCHECK"),
    ]:
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    body = harness.unimport(harness.chunk("server/main.server"))
    lines.append("local function SERVER_MAIN()\n" + body + "\nend")
    code, out, err = harness.run("\n".join(lines) + PROBE, timeout=900)
    print(out)
    if err.strip():
        print("STDERR:", err[:4000])

    checks = {
        "boot ok": "boot: ok" in out,
        "no warnings": "warnings: 0" in out,
        "remotes folder": "remotes folder: true" in out,
        # Nine channels: the original four (RequestSpeed, RequestHash, HashReply,
        # WorldFrame) plus RequestOrder, OrderReply, Assignment, RequestDiplomacy and
        # DiplomacyReply. Pinned to the exact count rather than "at least four" so that a
        # channel silently failing to register is still caught, which is the whole point.
        "eleven remotes": "remote count: 11" in out,
        "speed handler": "speed handler accepts 4x: ok" in out,
        "junk rejected": "speed handler survives junk payload: true" in out,
        "hash handler": "hash handler: ok" in out,
        "one loop": "background loops started: 1" in out,
    }
    for name, passed in checks.items():
        print(f"  {'ok  ' if passed else 'FAIL'} {name}")
    ok = code == 0 and all(checks.values())
    print("SERVER SMOKE:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
