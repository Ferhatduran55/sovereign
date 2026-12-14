-- Compiled with roblox-ts v2.3.0
--[[
	*
	 * Culture identifiers.
	 *
	 * Lives in `shared` because both `data` (the roster table) and `shared/types`
	 * (the realm shape) name it, and the layer rule is shared -> nothing, data ->
	 * shared. The union used to sit in `data/cultures.ts`, which forced `shared` to
	 * import `data`; that is an inverted dependency and the architecture check
	 * reports it.
	 
]]
local CULTURE_IDS = { "feudal", "anatolian", "steppe", "maritime", "nordic", "desert", "imperial", "highland" }
return {
	CULTURE_IDS = CULTURE_IDS,
}
