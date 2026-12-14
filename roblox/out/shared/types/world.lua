-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * World state shape and the campaign clock arithmetic.
	 *
	 * Shape rationale. The browser build keeps one object graph in a Web Worker and
	 * sends delta packets to the client. Roblox already has a replication layer, so
	 * the port uses it: this table lives on the server, clients receive a filtered
	 * projection of it, and nothing the client computes can change it. Two
	 * consequences are baked into the shape:
	 *
	 * - Provinces carry the list of realms that can see them, because the server
	 *   filters by "who can see this province" rather than sending all 580 and
	 *   trusting the client to hide the fog.
	 * - The RNG state is a field, not a closure, exactly as in the browser build, so
	 *   a save is a serialisation of this table and nothing else. Determinism then
	 *   follows from the table plus the seed.
	 *
	 * This module lives in `shared` because the client needs to name the type of a
	 * frame it receives, and the layer rules forbid `engine` importing `server`.
	 
]]
local _clock = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "clock")
local START_YEAR = _clock.START_YEAR
local TICKS_PER_DAY = _clock.TICKS_PER_DAY
--* Save format version, bumped whenever the shape below changes. 
local SAVE_VERSION = 1
--* A war between two realms. Alliances are not modelled yet, so a pair suffices. 
--* A world with no provinces and no realms, paused at tick 0. 
local function emptyWorld(seed, startYear)
	if startYear == nil then
		startYear = START_YEAR
	end
	return {
		version = SAVE_VERSION,
		seed = seed,
		tick = 0,
		startYear = startYear,
		speed = 1,
		paused = true,
		rngState = bit32.bxor(seed, 0x51ed270b),
		nextArmyId = 1,
		realms = {},
		provinces = {},
		armies = {},
		wars = {},
		neighbours = {},
		aliveRealms = 0,
		endedYear = 0,
		victory = "",
	}
end
--* Simulation tick to calendar year, counting from 1200. 
--[[
	*
	 * The year a tick falls in, for a given world.
	 *
	 * Takes the world rather than a tick, because the starting year is now a property of the
	 * campaign: the lobby votes on it, and a realm's `lastPeaceYear` and a war's
	 * `startedYear` are absolute years that only make sense against the world's own clock.
	 
]]
local function yearOfTick(w)
	return w.startYear + math.floor(w.tick / (TICKS_PER_DAY * 360))
end
--* Total provinces the world holds; 580 is the design target. 
local function provinceCount(w)
	return #w.provinces
end
--[[
	*
	 * The province with a given id.
	 *
	 * `ProvinceState.id` is zero-based and `w.provinces` is a Luau array, so it is
	 * one-based: `w.provinces[id]` returns the province *after* the one you asked for.
	 * That off-by-one was live in seventeen places — sieges applied to the wrong province,
	 * garrisons read from a neighbour, the AI marching on a province adjacent to its
	 * target — and every one of them looked like a balance problem rather than a bug,
	 * because the game kept running and the map kept looking plausible.
	 *
	 * Index by scanning rather than by arithmetic so the accessor stays correct if the
	 * array is ever sparse or reordered, and so a mismatch between `id` and position is a
	 * real failure rather than a silent shift. Called once per army per day, not per
	 * province per tick, so the linear scan is affordable; if it ever is not, a map built
	 * alongside the array is the fix.
	 
]]
local function provinceOf(w, id)
	if id < 0 then
		return nil
	end
	local direct = w.provinces[id + 1]
	if direct ~= nil and direct.id == id then
		return direct
	end
	for _, p in w.provinces do
		if p.id == id then
			return p
		end
	end
	return nil
end
--[[
	*
	 * The neighbour list of a province.
	 *
	 * `w.neighbours` is parallel to `w.provinces`, so it is one-based for the same reason
	 * the province array is: `w.neighbours[id]` is the road list of the province *after*
	 * the one asked for. The first version of `neighboursOf` did exactly that, which made
	 * the AI believe a province bordered the wrong neighbours and quietly produced a map
	 * where almost nobody shared a border with anyone.
	 
]]
local function neighboursAt(w, provinceId)
	if provinceId < 0 then
		return {}
	end
	-- The slot is the province's position in the array, found by id -- the same lookup
	-- `provinceOf` does, for the same reason.
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < #w.provinces) then
				break
			end
			if w.provinces[i + 1].id == provinceId then
				local ns = w.neighbours[i + 1]
				return if ns == nil then {} else ns
			end
		end
	end
	return {}
end
local function realmOf(w, id)
	local r = w.realms[id + 1]
	if r == nil then
		error(`realm {id} does not exist`)
	end
	return r
end
--[[
	*
	 * Deep copy of a world.
	 *
	 * Written out field by field rather than by round-tripping through a serialiser.
	 * A serialiser would silently drop a field the day someone adds a table without
	 * noticing, and the determinism check would then pass on two worlds that differ.
	 * Explicit copying fails loudly at compile time instead.
	 
]]
local function cloneWorld(w)
	local realms = {}
	for _, r in w.realms do
		local provinces = {}
		for _1, p in r.provinces do
			table.insert(provinces, p)
		end
		local _arg0 = {
			id = r.id,
			name = r.name,
			culture = r.culture,
			isPlayer = r.isPlayer,
			gold = r.gold,
			manpower = r.manpower,
			manpowerMax = r.manpowerMax,
			provinces = provinces,
			prestige = r.prestige,
			stability = r.stability,
			loyalty = r.loyalty,
			focus = r.focus,
			alive = r.alive,
			defeatedYear = r.defeatedYear,
			lastPeaceYear = r.lastPeaceYear,
		}
		table.insert(realms, _arg0)
	end
	local provinces = {}
	for _, p in w.provinces do
		local visibleTo = {}
		for _1, v in p.visibleTo do
			table.insert(visibleTo, v)
		end
		local buildings = {}
		for _1, b in p.buildings do
			table.insert(buildings, b)
		end
		local _arg0 = {
			id = p.id,
			name = p.name,
			realm = p.realm,
			x = p.x,
			z = p.z,
			terrain = p.terrain,
			kind = p.kind,
			population = p.population,
			prosperity = p.prosperity,
			development = p.development,
			fertility = p.fertility,
			unrest = p.unrest,
			devastation = p.devastation,
			heat = p.heat,
			visibleTo = visibleTo,
			buildings = buildings,
			roads = p.roads,
			irrigation = p.irrigation,
			market = p.market,
		}
		table.insert(provinces, _arg0)
	end
	local neighbours = {}
	for _, ns in w.neighbours do
		local copy = {}
		for _1, n in ns do
			table.insert(copy, n)
		end
		table.insert(neighbours, copy)
	end
	local wars = {}
	for _, war in w.wars do
		local _arg0 = {
			a = war.a,
			b = war.b,
			startedYear = war.startedYear,
		}
		table.insert(wars, _arg0)
	end
	local armies = {}
	for _, a in w.armies do
		local slots = {}
		for _1, slot in a.slots do
			local _arg0 = {
				type = slot.type,
				count = slot.count,
				xp = slot.xp,
				line = slot.line,
			}
			table.insert(slots, _arg0)
		end
		local path = {}
		for _1, waypoint in a.path do
			local _arg0 = {
				x = waypoint.x,
				z = waypoint.z,
			}
			table.insert(path, _arg0)
		end
		local _arg0 = {
			id = a.id,
			owner = a.owner,
			name = a.name,
			skill = a.skill,
			x = a.x,
			z = a.z,
			province = a.province,
			destination = a.destination,
			path = path,
			slots = slots,
			organisation = a.organisation,
			morale = a.morale,
			supplies = a.supplies,
			stance = a.stance,
			order = {
				kind = a.order.kind,
				province = a.order.province,
				army = a.order.army,
			},
			battle = a.battle,
			siege = a.siege,
			routUntil = a.routUntil,
			retreatTarget = a.retreatTarget,
			isRebel = a.isRebel,
			arrivedTick = a.arrivedTick,
			raisedTick = a.raisedTick,
		}
		table.insert(armies, _arg0)
	end
	return {
		version = w.version,
		seed = w.seed,
		tick = w.tick,
		startYear = w.startYear,
		speed = w.speed,
		paused = w.paused,
		rngState = w.rngState,
		nextArmyId = w.nextArmyId,
		realms = realms,
		provinces = provinces,
		armies = armies,
		wars = wars,
		neighbours = neighbours,
		aliveRealms = w.aliveRealms,
		endedYear = w.endedYear,
		victory = w.victory,
	}
end
return {
	emptyWorld = emptyWorld,
	yearOfTick = yearOfTick,
	provinceCount = provinceCount,
	provinceOf = provinceOf,
	neighboursAt = neighboursAt,
	realmOf = realmOf,
	cloneWorld = cloneWorld,
	SAVE_VERSION = SAVE_VERSION,
}
