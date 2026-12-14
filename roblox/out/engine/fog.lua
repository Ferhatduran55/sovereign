-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Fog of war: what a realm actually knows.
	 *
	 * The browser build sends each client a filtered projection of the world, and this is
	 * the filter. It exists for two reasons that point the same way:
	 *
	 * - **It is the game.** A strategy game where you can see the enemy's whole army
	 *   across the map is a game of arithmetic, not of scouting. A player who cannot see
	 *   where the enemy host is has to hold a reserve, which is the decision the campaign
	 *   is built around.
	 * - **It is the anticheat.** Roblox replicates what the server sends. Sending a
	 *   province the player cannot see and relying on the client to hide it is not hiding
	 *   it: any explorer or script reads it immediately. Fog that is enforced at *send*
	 *   time cannot be bypassed by a modified client, because there is nothing to bypass.
	 *
	 * Visibility rules, in order of how much they matter:
	 *
	 *   1. You always see your own provinces.
	 *   2. You see the provinces bordering yours — that is what a border garrison patrols.
	 *   3. You see any province where one of your armies is standing, and the province it
	 *      is marching to. An army reports what it can see.
	 *   4. You see a province where a battle involving you is being fought.
	 *   5. You see nothing else. Not enemy interiors, not enemy armies in the fog.
	 *
	 * `visibleTo` on each province is the cached answer, recomputed when armies move
	 * rather than per frame: the frame goes out four times a second and the answer changes
	 * a few times a day.
	 
]]
local provinceOf = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "world").provinceOf
local atWar = TS.import(script, game:GetService("ServerStorage"), "engine", "ai", "campaign").atWar
--[[
	*
	 * Recomputes every province's visibility from the current state of the world.
	 *
	 * Cost is O(provinces + edges + armies) — a few thousand operations on this map — and
	 * it runs once per day, not per tick. The first version of this recomputed on every
	 * replication frame, which is four times a second, which is four times a second more
	 * than the answer changes.
	 
]]
local mark, neighboursOfProvince
local function recomputeVisibility(w)
	for _, p in w.provinces do
		-- Clearing by walking the array rather than assigning a new table keeps the
		-- province record stable, so a save diff and the replication hash do not see churn.
		while #p.visibleTo > 0 do
			local _exp = p.visibleTo
			_exp[#_exp] = nil
		end
	end
	-- 1 and 2: own ground and its border.
	for _, p in w.provinces do
		if p.realm < 0 then
			continue
		end
		mark(p, p.realm)
		local neighbours = neighboursOfProvince(w, p)
		for _1, nb in neighbours do
			local q = provinceOf(w, nb)
			if q ~= nil then
				mark(q, p.realm)
			end
		end
	end
	-- 3: armies report the province they stand in and the one they are marching to.
	for _, a in w.armies do
		if a.owner < 0 then
			continue
		end
		local here = provinceOf(w, a.province)
		if here ~= nil then
			mark(here, a.owner)
		end
		if a.destination >= 0 then
			local there = provinceOf(w, a.destination)
			if there ~= nil then
				mark(there, a.owner)
			end
		end
	end
	-- 4: a battle is loud. Both sides see the ground they are fighting on, whoever owns
	-- it -- which is what stops a player from being unable to watch their own war.
	for _, a in w.armies do
		if a.battle < 0 then
			continue
		end
		local here = provinceOf(w, a.province)
		if here == nil then
			continue
		end
		for _1, b in w.armies do
			if b.battle ~= a.battle then
				continue
			end
			if b.owner < 0 then
				continue
			end
			mark(here, b.owner)
		end
	end
end
function mark(p, realm)
	local _visibleTo = p.visibleTo
	local _realm = realm
	if (table.find(_visibleTo, _realm) or 0) - 1 < 0 then
		local _visibleTo_1 = p.visibleTo
		local _realm_1 = realm
		table.insert(_visibleTo_1, _realm_1)
	end
end
--[[
	*
	 * Neighbour ids of a province, resolved without depending on `engine/ai`.
	 *
	 * `engine/ai/campaign` owns the public `neighboursOf`, but it imports the economy and
	 * the army model; this module is called from the replication path and should not drag
	 * the whole AI in. The lookup is the same parallel-array scan as `provinceOf`.
	 
]]
function neighboursOfProvince(w, p)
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
			if w.provinces[i + 1].id ~= p.id then
				continue
			end
			local ns = w.neighbours[i + 1]
			return if ns == nil then {} else ns
		end
	end
	return {}
end
--* True when `realm` may see the province. 
local function canSee(p, realm)
	local _visibleTo = p.visibleTo
	local _realm = realm
	return (table.find(_visibleTo, _realm) or 0) - 1 >= 0
end
--[[
	*
	 * True when an army may be drawn for a realm.
	 *
	 * Own armies always. Enemy armies only when they stand on ground you can see. An army
	 * in the fog is not merely hidden by the client — it is never sent, so a modified
	 * client cannot find it.
	 
]]
local function canSeeArmy(w, army, realm)
	if army.owner == realm then
		return true
	end
	local p = provinceOf(w, army.province)
	if p == nil then
		return false
	end
	return canSee(p, realm)
end
--[[
	*
	 * Provinces a realm could reasonably know about for diplomacy: the ones it borders.
	 * Exported for the client's war target list, which must offer exactly the realms this
	 * realm can actually reach.
	 
]]
local function borderRealms(w, realm)
	local seen = {}
	for _, p in w.provinces do
		if p.realm ~= realm then
			continue
		end
		for _1, nb in neighboursOfProvince(w, p) do
			local q = provinceOf(w, nb)
			if q == nil then
				continue
			end
			if q.realm < 0 or q.realm == realm then
				continue
			end
			local _realm = q.realm
			if (table.find(seen, _realm) or 0) - 1 < 0 then
				local _realm_1 = q.realm
				table.insert(seen, _realm_1)
			end
		end
	end
	return seen
end
--* Convenience for the AI and the UI: realms this realm is at war with. 
local function enemiesOf(w, realm)
	local out = {}
	for _, r in w.realms do
		if r.id == realm or not r.alive then
			continue
		end
		if atWar(w, realm, r.id) then
			local _id = r.id
			table.insert(out, _id)
		end
	end
	return out
end
return {
	recomputeVisibility = recomputeVisibility,
	canSee = canSee,
	canSeeArmy = canSeeArmy,
	borderRealms = borderRealms,
	enemiesOf = enemiesOf,
}
