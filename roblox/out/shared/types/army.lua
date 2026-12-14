-- Compiled with roblox-ts v2.3.0
--[[
	*
	 * Armies, orders and movement state.
	 *
	 * The browser build carries thirty-odd fields per army because the client
	 * animates banners, routs and patrol phases from them. Roblox splits that across
	 * the server (authoritative state) and the client (presentation), so this shape
	 * keeps only what the simulation needs and what a client must draw: position,
	 * roster, morale and what the army is doing. Everything else — banner colours,
	 * march animation phase, sound cues — is derived on the client from those fields.
	 *
	 * All armies live in `WorldState.armies` and are addressed by id. Armies hold no
	 * back-references: the routing from an army to its battle or siege is an id, so a
	 * save is a flat table and a desynchronised id is a loud error rather than a
	 * dangling pointer.
	 
]]
--* What an army is currently doing. Exactly one value, never a combination. 
--[[
	*
	 * A standing order the army keeps executing after it arrives somewhere. `none`
	 * means the army holds position until it is given a new target.
	 
]]
--* Men still standing in an army. 
local function armyStrength(a)
	local total = 0
	for _, slot in a.slots do
		total += slot.count
	end
	return total
end
--* Whether an army can still take orders. 
local function isCommandable(a, tick)
	return a.stance ~= "rout" or tick >= a.routUntil
end
--* Whether an army is in a fight or a siege, and therefore pinned. 
local function isEngaged(a)
	return a.battle >= 0 or a.siege >= 0
end
--[[
	*
	 * A fresh army for a realm, raised from a province it controls.
	 *
	 * The roster is the realm's culture's roster at a fixed size, not an arbitrary
	 * stack: an army raised in the capital and one raised on the frontier should look
	 * the same, because the difference between them is who leads them and where they
	 * stand, which is what the game is about.
	 
]]
local function makeArmy(id, owner, province, x, z, slots, skill)
	local total = 0
	for _, slot in slots do
		total += slot.count
	end
	return {
		id = id,
		owner = owner,
		name = `Army {id}`,
		skill = skill,
		x = x,
		z = z,
		province = province,
		destination = -1,
		path = {},
		slots = slots,
		organisation = 0.85,
		morale = 0.8,
		supplies = 1,
		stance = "idle",
		order = {
			kind = "none",
			province = -1,
			army = -1,
		},
		battle = -1,
		siege = -1,
		routUntil = 0,
		retreatTarget = -1,
		isRebel = false,
		arrivedTick = 0,
		raisedTick = 0,
	}
end
--[[
	*
	 * Default line assignment for a unit type, matching the browser build's presets.
	 * Centralised because three places were assigning lines inline in the web build
	 * and two of them disagreed about the archers.
	 
]]
local function defaultLine(slot)
	return slot.line
end
return {
	armyStrength = armyStrength,
	isCommandable = isCommandable,
	isEngaged = isEngaged,
	makeArmy = makeArmy,
	defaultLine = defaultLine,
}
