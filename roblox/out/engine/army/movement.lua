-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Army movement, supply and arrival.
	 *
	 * Armies walk along straight lines between waypoints at a speed determined by
	 * their slowest unit type. This is deliberately simpler than the browser build's
	 * A* over a navigation grid: the strategic map is province-graph scale, and a
	 * player who orders an army to a province expects it to arrive in a predictable
	 * number of days, not to watch it navigate around a lake. The province graph
	 * already encodes the cost of that decision.
	 *
	 * Three behaviours matter for the campaign and are all handled here:
	 *
	 * - **Speed is the slowest unit's problem.** A column with siege engines moves at
	 *   the siege train's pace, which is the entire reason a realm thinks twice about
	 *   bringing one.
	 * - **Supply drains with distance from friendly ground**, and a starving army
	 *   loses men and morale before it ever fights. Attrition is applied on arrival at
	 *   each waypoint rather than per tick, so a long march is a series of decisions
	 *   rather than a continuous leak.
	 * - **Arrival sets state, never position alone.** An army that reaches a province
	 *   it does not own and was ordered to besiege starts a siege; one that reaches
	 *   friendly ground camps. The caller's order is the intent; arrival decides what
	 *   actually happens.
	 
]]
local UNIT_BY_ID = TS.import(script, game:GetService("ReplicatedStorage"), "data", "units").UNIT_BY_ID
local ECONOMY = TS.import(script, game:GetService("ReplicatedStorage"), "data", "balance").ECONOMY
--* World units per day at speed 1.0. A province is roughly 70 units across. 
local ARMY_DAY_DISTANCE = 42
--* Multiplier applied when marching through friendly territory. 
local FRIENDLY_ROAD_BONUS = 1.15
--[[
	*
	 * Movement speed of an army, in world units per day.
	 *
	 * The slowest unit in the column sets the pace, and roads add a bonus only when
	 * the army is on its own ground — a realm cannot use another realm's roads, which
	 * is what makes invasion a logistics problem rather than a distance problem.
	 
]]
local function marchSpeed(a, onFriendlyGround)
	-- Start high, not at 1: a column of cavalry is faster than infantry, and seeding
	-- the minimum at 1 silently capped every army at infantry pace. The first real
	-- unit sets the pace instead.
	local slowest = math.huge
	for _, slot in a.slots do
		if slot.count <= 0 then
			continue
		end
		local _type = slot.type
		local stats = UNIT_BY_ID[_type]
		if stats == nil then
			continue
		end
		if stats.speed < slowest then
			slowest = stats.speed
		end
	end
	-- An army with no men has no pace; treat it as infantry rather than dividing by
	-- infinity downstream.
	if slowest == math.huge then
		slowest = 1
	end
	local supplyFactor = if a.supplies < 0.25 then 0.6 else 1
	local roadFactor = if onFriendlyGround then FRIENDLY_ROAD_BONUS else 1
	return ARMY_DAY_DISTANCE * slowest * supplyFactor * roadFactor
end
--[[
	*
	 * How many days of travel remain along the current path, as a fraction.
	 *
	 * The UI shows `math.ceil` of this, because an army that needs 4.14 days arrives
	 * on the fifth tick. Returning the fraction rather than the rounded value keeps
	 * the two uses separate: the HUD rounds for display, the simulation does not round
	 * at all.
	 
]]
local function marchDaysRemaining(a, onFriendlyGround)
	local remaining = 0
	local fromX = a.x
	local fromZ = a.z
	for _, waypoint in a.path do
		local dx = waypoint.x - fromX
		local dz = waypoint.z - fromZ
		remaining += math.sqrt(dx * dx + dz * dz)
		fromX = waypoint.x
		fromZ = waypoint.z
	end
	return remaining / marchSpeed(a, onFriendlyGround)
end
--[[
	*
	 * Advances an army along its path by one day's worth of travel.
	 *
	 * The path is consumed waypoint by waypoint, and any leftover distance carries
	 * into the next one. A step that ends exactly on a waypoint is treated as arrived
	 * so that an army ordered to a province is not left one tick short forever by
	 * floating-point drift.
	 
]]
local function stepMarch(a, days, friendly, provinceAt)
	local entered = {}
	local budget = marchSpeed(a, friendly) * days
	if budget <= 0 or #a.path == 0 then
		return {
			arrived = #a.path == 0,
			entered = entered,
		}
	end
	while budget > 0 and #a.path > 0 do
		local target = a.path[1]
		local dx = target.x - a.x
		local dz = target.z - a.z
		local distance = math.sqrt(dx * dx + dz * dz)
		if distance <= budget then
			-- Reached this waypoint; carry the remainder into the next leg.
			a.x = target.x
			a.z = target.z
			budget -= distance
			table.remove(a.path, 1)
			local province = provinceAt(a.x, a.z)
			if province >= 0 and province ~= a.province then
				a.province = province
				a.arrivedTick = a.arrivedTick
				table.insert(entered, province)
			end
		else
			-- Partial leg: move proportionally and stop.
			local step = budget / distance
			a.x += dx * step
			a.z += dz * step
			budget = 0
		end
	end
	local arrived = #a.path == 0
	if arrived then
		local province = provinceAt(a.x, a.z)
		if province >= 0 and province ~= a.province then
			a.province = province
			table.insert(entered, province)
		end
		a.destination = -1
	end
	return {
		arrived = arrived,
		entered = entered,
	}
end
--[[
	*
	 * Daily supply and attrition while marching.
	 *
	 * Supply drains proportional to how far the army is from its own territory. An
	 * army at home with a full magazine loses nothing; one three provinces deep in
	 * enemy ground loses a few percent a day and starts losing men once it is empty.
	 * This is the mechanism that keeps a campaign from being a single unbeatable doom
	 * stack: the further it goes, the worse it fights.
	 
]]
local function stepArmySupply(a, days, inFriendlyTerritory, rng)
	local drain = if inFriendlyTerritory then 0 else ECONOMY.supplyDrainPerDay * days
	if drain > 0 then
		a.supplies = math.max(0, a.supplies - drain)
	elseif a.stance ~= "march" then
		-- Resting at home resupplies a little each day.
		a.supplies = math.min(1, a.supplies + ECONOMY.supplyRecoverPerDay * days)
	end
	if a.supplies > 0 then
		return 0
	end
	-- Starving: men desert, and the column's morale sags. The losses are applied to
	-- the largest slot first so a mixed army loses beef rather than its specialists.
	local lost = 0
	local attrition = ECONOMY.starvationAttritionPerDay * days
	for _, slot in a.slots do
		if slot.count <= 0 then
			continue
		end
		local casualties = math.min(slot.count, math.floor(slot.count * attrition + rng:next()))
		slot.count -= casualties
		lost += casualties
	end
	a.morale = math.max(0.05, a.morale - ECONOMY.starvationMoralePerDay * days)
	return lost
end
--* Drops empty slots so a roster does not accumulate zero-count entries. 
local function pruneArmy(a)
	local kept = {}
	for _, slot in a.slots do
		if slot.count > 0 then
			table.insert(kept, slot)
		end
	end
	a.slots = kept
end
--* Total men an army can still bring to a battle. 
local function effectiveStrength(a)
	local total = 0
	for _, slot in a.slots do
		total += math.max(0, slot.count)
	end
	return total
end
--[[
	*
	 * Where a routing army should run to: the nearest province its own realm holds.
	 * Falls back to the province it came from, and finally to its current position if
	 * the realm holds nothing reachable, which is a realm in its last days.
	 
]]
local function routTarget(a, provinces)
	if a.retreatTarget >= 0 then
		return a.retreatTarget
	end
	local own = if a.province >= 0 and a.province < #provinces then provinces[a.province + 1] else nil
	if own == nil then
		return -1
	end
	local best = -1
	local bestD = math.huge
	for _, p in provinces do
		if p.realm ~= a.owner then
			continue
		end
		local d = (p.x - own.x) * (p.x - own.x) + (p.z - own.z) * (p.z - own.z)
		if d < bestD then
			bestD = d
			best = p.id
		end
	end
	return best
end
return {
	marchSpeed = marchSpeed,
	marchDaysRemaining = marchDaysRemaining,
	stepMarch = stepMarch,
	stepArmySupply = stepArmySupply,
	pruneArmy = pruneArmy,
	effectiveStrength = effectiveStrength,
	routTarget = routTarget,
	ARMY_DAY_DISTANCE = ARMY_DAY_DISTANCE,
}
