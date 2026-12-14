-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Unit definitions: what a troop type *is*. Data, not balance.
	 *
	 * The six roles are the browser build's: spearmen hold, infantry break, archers
	 * and horse archers shoot, cavalry charges, siege engines sit at the back. Each
	 * carries a battle line because the combat resolver fights line against line,
	 * not blob against blob.
	 
]]
local _registry = TS.import(script, game:GetService("ReplicatedStorage"), "data", "registry")
local register = _registry.register
local Registry = _registry.Registry
local UNIT_TYPES = { "spear", "infantry", "archer", "cavalry", "horseArcher", "siege" }
local DEFS = { {
	id = "spear",
	attack = 7,
	defense = 12,
	speed = 0.95,
	cost = 35,
	upkeep = 1.2,
	ranged = false,
	mounted = false,
	siege = false,
	line = "center",
	recon = 0.1,
}, {
	id = "infantry",
	attack = 12,
	defense = 8,
	speed = 1,
	cost = 55,
	upkeep = 1.8,
	ranged = false,
	mounted = false,
	siege = false,
	line = "center",
	recon = 0.1,
}, {
	id = "archer",
	attack = 10,
	defense = 3,
	speed = 1,
	cost = 50,
	upkeep = 1.6,
	ranged = true,
	mounted = false,
	siege = false,
	line = "rear",
	recon = 0.2,
}, {
	id = "cavalry",
	attack = 16,
	defense = 6,
	speed = 1.25,
	cost = 110,
	upkeep = 3.2,
	ranged = false,
	mounted = true,
	siege = false,
	line = "left",
	recon = 0.5,
}, {
	id = "horseArcher",
	attack = 11,
	defense = 4,
	speed = 1.3,
	cost = 100,
	upkeep = 2.9,
	ranged = true,
	mounted = true,
	siege = false,
	line = "vanguard",
	recon = 1,
}, {
	id = "siege",
	attack = 5,
	defense = 2,
	speed = 0.6,
	cost = 160,
	upkeep = 3.6,
	ranged = true,
	mounted = false,
	siege = true,
	line = "rear",
	recon = 0,
} }
local units = register(Registry.new(DEFS, "units"))
--* Direct index for the hot paths in combat and AI, built once at boot. 
local UNIT_BY_ID = {}
for _, d in DEFS do
	local _id = d.id
	UNIT_BY_ID[_id] = d
end
--* Convenience for callers that hold a unit type as a string from a save. 
local function unitOf(id)
	return units:get(id)
end
return {
	unitOf = unitOf,
	UNIT_TYPES = UNIT_TYPES,
	units = units,
	UNIT_BY_ID = UNIT_BY_ID,
}
