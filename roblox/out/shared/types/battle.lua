-- Compiled with roblox-ts v2.3.0
--[[
	*
	 * Battle vocabulary shared by the simulation, the army model and the client.
	 *
	 * These two declarations used to live in `engine/combat/battle`, which meant
	 * `shared/types/army` had to import from `engine` — the one direction the layering
	 * rules forbid. The client draws unit blocks and the army table stores them, so the
	 * vocabulary belongs in `shared` and the engine imports it like everyone else.
	 
]]
--* Which line of battle a unit block fights on. 
--* The five lines in the order the AI assigns them, centre first. 
local BATTLE_LINES = { "center", "left", "right", "vanguard", "rear" }
--* One block of a like-typed unit inside an army. 
return {
	BATTLE_LINES = BATTLE_LINES,
}
