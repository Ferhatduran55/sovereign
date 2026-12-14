-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Sieges: taking a fortified province.
	 *
	 * A siege is a race between the besieger's engineers and the defender's stores.
	 * The besieger invests the province, the walls come down at a rate set by his
	 * siege train and the defender's garrison, and the garrison starves on a clock of
	 * its own. Whichever runs out first decides the outcome: the walls fall and the
	 * province changes hands, or the garrison sorties out and the besieger gives up.
	 *
	 * Why this is a separate system from battle. A battle is a day; a siege is a
	 * season. The browser build models both in the same function because its player
	 * never runs more than one battle at a time. A Roblox server may host eight realms
	 * besieging each other at once, and the cost of running eight battle simulations
	 * per tick to model walls falling is absurd when the answer is a curve. So sieges
	 * advance per day against a few scalars, and a battle happens only when a relieving
	 * army arrives or the garrison sorties.
	 
]]
local armyStrength = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "army").armyStrength
local provinceOf = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "world").provinceOf
local UNIT_BY_ID = TS.import(script, game:GetService("ReplicatedStorage"), "data", "units").UNIT_BY_ID
local SIEGE = TS.import(script, game:GetService("ReplicatedStorage"), "data", "balance").SIEGE
--[[
	*
	 * A siege in progress.
	 *
	 * `progress` runs 0..1 for the walls. `supply` runs 1..0 for the garrison. At
	 * progress 1 the province falls; at supply 0 the garrison surrenders, which is the
	 * same outcome reached from the other side. Modelling both is deliberate: an
	 * attacker with no siege train can still starve a castle out, and a defender with
	 * full granaries can outlast a weak besieger, which is what makes fortifications
	 * worth their price.
	 
]]
--* A province's base garrison: the men who fight on the walls. 
local function garrisonOf(p)
	local base = p.population * SIEGE.garrisonShare
	local wall = if p.kind == "castle" then 1.6 elseif p.kind == "city" then 1.35 else 1
	return math.floor(base * wall * (1 + p.development * 0.08))
end
--[[
	*
	 * The strength of a siege train: how fast it can bring a wall down.
	 *
	 * Siege engines count fully, infantry counts a little (you can always dig), and
	 * cavalry counts not at all. A realm without a siege train can still invest a city
	 * — it just takes a season longer, which is the intended cost of skipping that arm.
	 
]]
local function siegePower(a)
	local power = 0
	for _, slot in a.slots do
		if slot.count <= 0 then
			continue
		end
		local _type = slot.type
		local stats = UNIT_BY_ID[_type]
		if stats == nil then
			continue
		end
		if stats.siege then
			power += slot.count * 1.0
		elseif not stats.mounted then
			power += slot.count * 0.12
		end
	end
	return power
end
--* Begins a siege. The attacking army is pinned where it stands. 
local function startSiege(id, w, army, provinceId)
	local p = provinceOf(w, provinceId)
	local siege = {
		id = id,
		province = provinceId,
		army = army.id,
		defender = if p == nil then -1 else p.realm,
		progress = 0,
		supply = 1,
		days = 0,
	}
	army.siege = siege.id
	army.stance = "siege"
	army.destination = -1
	return siege
end
--[[
	*
	 * One day of a siege.
	 *
	 * `provinceAt` resolves the province so the caller does not have to keep the siege
	 * and the province in sync by hand; a siege on a province that has already fallen to
	 * someone else is abandoned, which is what stops two realms from both "holding" it.
	 
]]
local function stepSiege(s, w, army)
	local p = provinceOf(w, s.province)
	if p == nil then
		return {
			fell = false,
			starved = false,
			abandoned = true,
		}
	end
	-- If the province has already changed hands, the siege is over.
	if p.realm == army.owner then
		return {
			fell = false,
			starved = false,
			abandoned = true,
		}
	end
	-- An army that has been destroyed or routed cannot maintain a siege.
	if armyStrength(army) <= 0 or army.battle >= 0 then
		return {
			fell = false,
			starved = false,
			abandoned = true,
		}
	end
	s.days += 1
	local garrison = garrisonOf(p)
	-- Walls come down faster when the besieger outnumbers the garrison and has
	-- engines; slower against a fortress and a full garrison.
	local ratio = math.max(0.15, math.min(4, (siegePower(army) + armyStrength(army) * 0.05) / math.max(1, garrison)))
	local wallFactor = if p.kind == "castle" then SIEGE.castleWallMul elseif p.kind == "city" then SIEGE.cityWallMul else 1
	local progressPerDay = (SIEGE.progressBase * ratio) / wallFactor
	s.progress = math.min(1, s.progress + progressPerDay)
	-- The garrison eats; a big garrison or a small province runs out sooner.
	local supplyPerDay = SIEGE.supplyDrainBase * (garrison / math.max(1, armyStrength(army)) + 0.25)
	s.supply = math.max(0, s.supply - supplyPerDay)
	if s.progress >= 1 then
		return {
			fell = true,
			starved = false,
			abandoned = false,
		}
	end
	if s.supply <= 0 then
		return {
			fell = false,
			starved = true,
			abandoned = false,
		}
	end
	if s.days > SIEGE.maxDays then
		return {
			fell = false,
			starved = false,
			abandoned = true,
		}
	end
	return {
		fell = false,
		starved = false,
		abandoned = false,
	}
end
--[[
	*
	 * Applies a successful siege: the province changes hands and the attacker's army
	 * occupies it. `realm` may be -1 for a rebellion taking its own province back.
	 *
	 * The garrison that died is taken out of the population as well, because a city
	 * that surrendered after a siege did not do so without cost, and a province whose
	 * population never moves is a province where war has no consequence.
	 
]]
local changeOwner
local function resolveSiege(w, s, army, realm)
	local p = provinceOf(w, s.province)
	if p == nil then
		return nil
	end
	changeOwner(w, p, realm)
	-- A stormed city is sacked; a starved one is merely taken. Both hurt, the sack
	-- more, and this is the single biggest lever on how fast a campaign can move.
	local sacked = s.progress >= 1 and s.supply > 0
	p.devastation = math.min(100, p.devastation + (if sacked then SIEGE.sackDevastation else SIEGE.takeDevastation))
	p.prosperity = math.max(0, p.prosperity * (if sacked then SIEGE.sackProsperityMul else SIEGE.takeProsperityMul))
	p.unrest = math.min(100, p.unrest + (if sacked then 22 else 10))
	p.kind = if p.kind == "castle" then "castle" else p.kind
	army.province = p.id
	army.x = p.x
	army.z = p.z
	army.siege = -1
	army.stance = "camp"
	army.order = {
		kind = "defend",
		province = p.id,
		army = -1,
	}
end
--[[
	*
	 * Moves a province from its current realm to `realm`, keeping both realms'
	 * province lists consistent. Realm bookkeeping is the part that goes wrong silently:
	 * a province whose `realm` field says one thing and whose realm's `provinces` list
	 * says another makes a realm that can never be defeated.
	 
]]
function changeOwner(w, p, realm)
	local from = p.realm
	if from >= 0 and from < #w.realms then
		-- roblox-ts arrays have no `splice`; shift the tail down by hand. The list is
		-- at most a few hundred entries and ownership changes are rare.
		local list = w.realms[from + 1].provinces
		local _id = p.id
		local idx = (table.find(list, _id) or 0) - 1
		if idx >= 0 then
			do
				local i = idx
				local _shouldIncrement = false
				while true do
					if _shouldIncrement then
						i += 1
					else
						_shouldIncrement = true
					end
					if not (i < #list - 1) then
						break
					end
					list[i + 1] = list[i + 2]
				end
			end
			list[#list] = nil
		end
	end
	p.realm = realm
	if realm >= 0 and realm < #w.realms then
		local to = w.realms[realm + 1]
		local _provinces = to.provinces
		local _id = p.id
		if (table.find(_provinces, _id) or 0) - 1 < 0 then
			local _provinces_1 = to.provinces
			local _id_1 = p.id
			table.insert(_provinces_1, _id_1)
		end
		table.sort(to.provinces, function(a, b)
			return a < b
		end)
	end
	-- Losing a province is a blow to the loser's standing and a boost to the winner's.
	if from >= 0 and from < #w.realms then
		w.realms[from + 1].stability = math.max(0, w.realms[from + 1].stability - 2)
	end
	if realm >= 0 and realm < #w.realms then
		w.realms[realm + 1].prestige += 5
	end
	-- A realm that holds nothing is out of the game.
	for _, r in w.realms do
		if not r.alive then
			continue
		end
		if #r.provinces == 0 then
			r.alive = false
			r.defeatedYear = 0
		end
	end
	local alive = 0
	for _, r in w.realms do
		if r.alive then
			alive += 1
		end
	end
	w.aliveRealms = alive
end
return {
	garrisonOf = garrisonOf,
	siegePower = siegePower,
	startSiege = startSiege,
	stepSiege = stepSiege,
	resolveSiege = resolveSiege,
	changeOwner = changeOwner,
}
