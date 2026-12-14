-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Boot-time determinism self-check.
	 *
	 * The browser build proves determinism with `npm run determinism`, which runs the
	 * whole simulation twice in one process and compares a hash. The port does the
	 * same on the server: generate from a seed, tick N times, hash; generate again,
	 * tick again, hash; compare. If the two disagree the server is not allowed to
	 * host, because every save and every balance number assumes they would not.
	 
]]
local cloneWorld = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "world").cloneWorld
local step = TS.import(script, game:GetService("ServerScriptService"), "server", "campaign").step
local worldHash = TS.import(script, game:GetService("ServerScriptService"), "server", "campaign").worldHash
--[[
	*
	 * Simulates `ticks` steps on a copy of the world and hashes the result.
	 *
	 * The world is cloned rather than regenerated: generating twice proves the
	 * generator is deterministic, which `scripts/run-worldgen.py` already does. What
	 * the server needs to know at boot is that *stepping* a populated world is
	 * deterministic, because that is the thing that runs ten times a second while
	 * players are watching.
	 
]]
local function run(source, ticks)
	local w = cloneWorld(source)
	w.paused = false
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < ticks) then
				break
			end
			step(w)
		end
	end
	return worldHash(w)
end
local function verifyDeterminism(world, ticks)
	local a = run(world, ticks)
	local b = run(world, ticks)
	return {
		ok = a == b,
		a = a,
		b = b,
	}
end
return {
	verifyDeterminism = verifyDeterminism,
}
