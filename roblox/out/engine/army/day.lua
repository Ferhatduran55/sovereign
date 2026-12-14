-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * The campaign day: everything that happens to armies in one day.
	 *
	 * This is the join between the systems that each know one thing well. Movement
	 * knows how fast a column walks, siege knows how fast a wall falls, battle knows who
	 * wins, the AI knows what a realm wants — and none of them knows what happens when
	 * an army arrives at a province it does not own while another army is already
	 * sitting there. That is this file's whole job.
	 *
	 * The order below is the game's rules, not an implementation detail:
	 *
	 *   1. **March.** Armies move and consume supply. An army in a fight or a siege does
	 *      not march, which is what makes a siege a commitment rather than a raid.
	 *   2. **Arrive.** An army that reaches its destination has to resolve what it finds
	 *      there: an enemy army means a battle, an enemy province means a siege, its own
	 *      province means it camps.
	 *   3. **Battle.** Battles advance one round per day. A battle that resolves applies
	 *      casualties, morale and ownership.
	 *   4. **Siege.** Sieges advance one day. A siege that resolves transfers the
	 *      province.
	 *   5. **Rout.** A routing army runs home and recovers.
	 *
	 * Stepping armies before resolving their fights means a relieving army can arrive on
	 * the same day a siege would have fallen, which is the single most dramatic thing
	 * that can happen in a campaign and worth the ordering cost.
	 
]]
local _army = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "army")
local armyStrength = _army.armyStrength
local makeArmy = _army.makeArmy
local _battle = TS.import(script, game:GetService("ServerStorage"), "engine", "combat", "battle")
local BATTLE = _battle.BATTLE
local startBattle = _battle.startBattle
local stepBattle = _battle.stepBattle
local provinceOf = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "world").provinceOf
local TICKS_PER_DAY = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "clock").TICKS_PER_DAY
local Rng = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "math").Rng
local _siege = TS.import(script, game:GetService("ServerStorage"), "engine", "army", "siege")
local changeOwner = _siege.changeOwner
local garrisonOf = _siege.garrisonOf
local resolveSiege = _siege.resolveSiege
local startSiege = _siege.startSiege
local stepSiege = _siege.stepSiege
local _movement = TS.import(script, game:GetService("ServerStorage"), "engine", "army", "movement")
local pruneArmy = _movement.pruneArmy
local routTarget = _movement.routTarget
local stepArmySupply = _movement.stepArmySupply
local stepMarch = _movement.stepMarch
local _campaign = TS.import(script, game:GetService("ServerStorage"), "engine", "ai", "campaign")
local armiesOf = _campaign.armiesOf
local atWar = _campaign.atWar
local defendersOfProvince = _campaign.defendersOfProvince
local orderMarch = _campaign.orderMarch
--[[
	*
	 * The two armies fighting a battle, by id.
	 *
	 * Stored next to the battle rather than derived from it. Matching a battle side back
	 * to an army by realm is wrong the moment a realm has two armies in the field, and
	 * that happens in the first month of every campaign: the AI raises a second host and
	 * the first one silently stops taking casualties.
	 
]]
--* Result of one campaign day, for the replay log and the gates. 
local function emptyReport()
	return {
		marched = 0,
		arrived = 0,
		battlesStarted = 0,
		battlesResolved = 0,
		siegesStarted = 0,
		siegesResolved = 0,
		provincesTaken = 0,
		armiesDestroyed = 0,
		menLost = 0,
	}
end
--[[
	*
	 * Advances every army in the world by one day.
	 *
	 * Battles and sieges live in side tables keyed by army id rather than inside the
	 * army, so that a battle's round-by-round state does not bloat the army record that
	 * is replicated to clients four times a second. The caller owns those tables and
	 * passes them back in, which also makes a save a flat serialisation of two lists.
	 
]]
local stepRout, provinceAt, arrive, stepBattleDay, applyBattleResult, findArmy
local function advanceArmies(w, battles, sieges, nextIds)
	local report = emptyReport()
	local rng = Rng.new(bit32.bxor(w.rngState, 0x2545f491))
	-- --- 1. March -------------------------------------------------------------
	for _, a in w.armies do
		if a.battle >= 0 or a.siege >= 0 then
			continue
		end
		if a.stance == "rout" then
			stepRout(w, a, report)
			continue
		end
		if #a.path == 0 then
			-- Idle armies still eat; a garrison at home recovers supply.
			local home = if a.province >= 0 and a.province < #w.provinces then provinceOf(w, a.province) else nil
			local friendly = home ~= nil and home.realm == a.owner
			stepArmySupply(a, 1, friendly, rng)
			continue
		end
		local current = if a.province >= 0 and a.province < #w.provinces then provinceOf(w, a.province) else nil
		local friendly = current ~= nil and current.realm == a.owner
		local before = armyStrength(a)
		local result = stepMarch(a, 1, friendly, function(x, z)
			return provinceAt(w, x, z)
		end)
		report.marched += 1
		if result.arrived then
			report.arrived += 1
		end
		report.menLost += math.max(0, before - armyStrength(a))
		stepArmySupply(a, 1, friendly, rng)
		pruneArmy(a)
	end
	-- --- 2. Arrive ------------------------------------------------------------
	for _, a in w.armies do
		if a.battle >= 0 or a.siege >= 0 then
			continue
		end
		if #a.path > 0 then
			continue
		end
		if a.destination >= 0 then
			continue
		end
		if a.stance == "rout" then
			continue
		end
		arrive(w, a, battles, sieges, nextIds, report, rng)
	end
	-- --- 3. Battle ------------------------------------------------------------
	local finished = {}
	for battleId, pair in battles do
		if pair.battle.over then
			table.insert(finished, battleId)
			continue
		end
		stepBattleDay(pair.battle)
		if pair.battle.over then
			table.insert(finished, battleId)
		end
	end
	for _, battleId in finished do
		local pair = battles[battleId]
		if pair == nil then
			continue
		end
		report.battlesResolved += 1
		local lost = applyBattleResult(w, pair, sieges)
		report.menLost += lost
		battles[battleId] = nil
	end
	-- --- 4. Siege -------------------------------------------------------------
	local brokenSieges = {}
	local taken = {}
	for sid, siege in sieges do
		local army = findArmy(w, siege.army)
		if army == nil then
			table.insert(brokenSieges, sid)
			continue
		end
		local step = stepSiege(siege, w, army)
		if step.abandoned then
			table.insert(brokenSieges, sid)
			army.siege = -1
			army.stance = "camp"
			continue
		end
		if step.fell or step.starved then
			report.siegesResolved += 1
			resolveSiege(w, siege, army, army.owner)
			report.provincesTaken += 1
			table.insert(taken, sid)
		end
	end
	for _, sid in brokenSieges do
		sieges[sid] = nil
	end
	for _, sid in taken do
		sieges[sid] = nil
	end
	-- --- 5. Bookkeeping -------------------------------------------------------
	local survivors = {}
	for _, a in w.armies do
		if armyStrength(a) > 0 then
			table.insert(survivors, a)
		else
			-- A destroyed army may still be mid-battle; let the battle resolve first.
			if a.battle >= 0 then
				table.insert(survivors, a)
			else
				report.armiesDestroyed += 1
			end
		end
	end
	w.armies = survivors
	w.rngState = rng.state
	return report
end
--* One round of a battle, on the day's clock. 
function stepBattleDay(b)
	if b.round >= BATTLE.maxRounds then
		b.over = true
		b.attackerWins = b.attacker.strength > b.defender.strength
		return nil
	end
	-- Fighting a round is a day's work: the front lines grind, and a battle that has
	-- not broken after two months grinds to a decision on men remaining.
	local dayBattle = stepBattle(b)
	b.round = dayBattle.round
	b.over = dayBattle.over
	b.attackerWins = dayBattle.attackerWins
	b.momentum = dayBattle.momentum
	b.attacker = dayBattle.attacker
	b.defender = dayBattle.defender
end
--* The province a world position falls inside, or -1 in the gaps between provinces. 
function provinceAt(w, x, z)
	local best = -1
	local bestD = math.huge
	for _, p in w.provinces do
		local d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z)
		if d < bestD then
			bestD = d
			best = p.id
		end
	end
	return best
end
function findArmy(w, id)
	for _, a in w.armies do
		if a.id == id then
			return a
		end
	end
	return nil
end
--[[
	*
	 * What happens when an army with no orders reaches the end of its path.
	 *
	 * This is the heart of the campaign's ground truth. The three cases are genuinely
	 * different games: an enemy army is a battle the player may want to decline, an
	 * enemy province is a siege the player may not be able to afford, and home is where
	 * an army recovers. Everything else — the AI's decisions, the player's orders, the
	 * victory conditions — reduces to producing these three situations.
	 
]]
local armyIn, beginBattle
function arrive(w, a, battles, sieges, nextIds, report, rng)
	local province = a.province
	if province < 0 then
		return nil
	end
	local p = provinceOf(w, province)
	if p == nil then
		return nil
	end
	-- A hostile army in the province means a fight, whoever owns the ground. "Hostile"
	-- means *at war*: two realms at peace share a province without drawing swords, which
	-- is what makes a peace treaty mean anything. Without this check the whole diplomacy
	-- system is decorative — realms fight whoever they bump into and no war ever ends.
	local enemy = armyIn(w, p.id, a.owner, a.id)
	if enemy ~= nil then
		if not atWar(w, a.owner, enemy.owner) then
			return nil
		end
		if a.battle >= 0 or enemy.battle >= 0 then
			return nil
		end
		local battle = beginBattle(w, a, enemy, p, nextIds)
		local _battles = battles
		local _id = battle.id
		local _arg1 = {
			battle = battle,
			attacker = a.id,
			defender = enemy.id,
		}
		_battles[_id] = _arg1
		a.battle = battle.id
		enemy.battle = battle.id
		a.stance = "battle"
		enemy.stance = "battle"
		report.battlesStarted += 1
		return nil
	end
	-- Someone else's ground means a siege. The army stops where it stands.
	if p.realm ~= a.owner then
		local _sieges = sieges
		local _id = a.id
		if _sieges[_id] ~= nil then
			return nil
		end
		if garrisonOf(p) <= 0 then
			-- No garrison worth the name: the province falls without a siege.
			changeOwner(w, p, a.owner)
			report.provincesTaken += 1
			a.stance = "camp"
			a.order = {
				kind = "defend",
				province = p.id,
				army = -1,
			}
			return nil
		end
		local siege = startSiege(nextIds.siege, w, a, p.id)
		nextIds.siege += 1
		local _sieges_1 = sieges
		local _id_1 = siege.id
		_sieges_1[_id_1] = siege
		report.siegesStarted += 1
		return nil
	end
	-- Own ground: camp.
	a.stance = "camp"
	a.order = {
		kind = "defend",
		province = p.id,
		army = -1,
	}
end
--* An army of another realm standing in a province, if any. 
function armyIn(w, provinceId, owner, exclude)
	for _, a in w.armies do
		if a.id == exclude then
			continue
		end
		if a.province ~= provinceId then
			continue
		end
		if a.owner == owner then
			continue
		end
		if a.battle >= 0 then
			continue
		end
		if armyStrength(a) <= 0 then
			continue
		end
		return a
	end
	return nil
end
--* Builds a battle from two armies and the ground they meet on. 
local sideFromArmy, terrainModOf, weatherOf
function beginBattle(w, attacker, defender, p, nextIds)
	local atkSide = sideFromArmy(w, attacker)
	local defSide = sideFromArmy(w, defender)
	-- The defender in the field gets the terrain of the province, and weather comes
	-- from the season rather than the die: two battles in the same month on the same
	-- ground should feel the same.
	local terrain = terrainModOf(p)
	local weather = weatherOf(w.seed, w.tick)
	local id = nextIds.battle
	nextIds.battle += 1
	-- The battle's own RNG is seeded from the world seed *and* the pair of armies, so
	-- the same two armies meeting on the same day always fight the same battle, even
	-- if a different number of other battles happened first that morning.
	local seed = bit32.bxor(bit32.bxor(w.seed, (attacker.id * 0x9e3779b9)), (defender.id * 0x85ebca6b))
	return startBattle(id, p.id, seed, atkSide, defSide, weather, terrain)
end
--[[
	*
	 * Defensive bonus of a province's ground, as the battle model wants it: a fraction
	 * added to the defender's effective strength. Hills and mountains favour a defender
	 * who has had time to choose his ground; a plain does not.
	 *
	 * These are deliberately small. The battle model already gives the defender a
	 * substantial base bonus and a siege a wall multiplier, so terrain is the third
	 * modifier rather than the deciding one — a defender who loses on a hill should feel
	 * he lost the battle, not that the map beat him.
	 
]]
function terrainModOf(p)
	if p.terrain == "mountain" then
		return BATTLE.terrainDefBonus * 1.8
	end
	if p.terrain == "hill" then
		return BATTLE.terrainDefBonus * 1.35
	end
	if p.terrain == "forest" then
		return BATTLE.terrainDefBonus * 1.15
	end
	if p.terrain == "swamp" then
		return BATTLE.terrainDefBonus * 1.05
	end
	return BATTLE.terrainDefBonus * 0.6
end
--[[
	*
	 * Weather penalty for the day, from the season. Bad weather only hurts what it can
	 * actually hurt — ranged and mounted arms — but the battle model applies it as a
	 * single fraction, so this returns the seasonal average and the model's own
	 * per-arm handling does the rest.
	 
]]
function weatherOf(worldSeed, tick)
	local rng = Rng.new(bit32.bxor(worldSeed, (tick * 0x85ebca6b)))
	local season = math.floor((tick / (TICKS_PER_DAY * 90)) % 4)
	-- Winter is wet and cold, summer clear; spring and autumn are the mud months.
	local base = if season == 3 then 0.18 elseif season == 1 then 0.12 else 0.04
	return base * rng:next()
end
--* A battle side from an army's roster and state. 
function sideFromArmy(w, a)
	local realm = if a.owner >= 0 and a.owner < #w.realms then w.realms[a.owner + 1] else nil
	local culture = if realm == nil then "feudal" else realm.culture
	local slots = {}
	for _, slot in a.slots do
		local _arg0 = {
			type = slot.type,
			count = slot.count,
			xp = slot.xp,
			line = slot.line,
		}
		table.insert(slots, _arg0)
	end
	return {
		realm = a.owner,
		culture = culture,
		slots = slots,
		organisation = { a.organisation, a.organisation, a.organisation },
		morale = a.morale,
		skill = a.skill,
		supplies = a.supplies,
		strength = 0,
		startStrength = 0,
		casualties = 0,
	}
end
--[[
	*
	 * Applies a finished battle: casualties to both armies, the loser routs, and the
	 * province changes hands if the attacker won it.
	 
]]
function applyBattleResult(w, pair, sieges)
	local b = pair.battle
	local attacker = findArmy(w, pair.attacker)
	local defender = findArmy(w, pair.defender)
	local lost = 0
	for _, entry in { {
		army = attacker,
		side = b.attacker,
		won = b.attackerWins,
	}, {
		army = defender,
		side = b.defender,
		won = not b.attackerWins,
	} } do
		if entry.army == nil then
			continue
		end
		local a = entry.army
		local before = armyStrength(a)
		a.battle = -1
		-- Survivors go back into the army's roster, with the xp the battle awarded.
		local slots = {}
		for _1, slot in entry.side.slots do
			if slot.count <= 0 then
				continue
			end
			local _arg0 = {
				type = slot.type,
				count = slot.count,
				xp = math.min(1, slot.xp + (if entry.won then 0.08 else 0.03)),
				line = slot.line,
			}
			table.insert(slots, _arg0)
		end
		a.slots = slots
		lost += math.max(0, before - armyStrength(a))
		a.organisation = math.max(0.05, (entry.side.organisation[1] + entry.side.organisation[2] + entry.side.organisation[3]) / 3)
		a.morale = entry.side.morale
		a.supplies = entry.side.supplies
		if not entry.won then
			-- The loser routs for home. It keeps its surviving men, which is what makes a
			-- defeat costly but recoverable: a realm can lose a battle and still defend.
			a.stance = "rout"
			a.routUntil = w.tick + 7 * TICKS_PER_DAY
			a.retreatTarget = routTarget(a, w.provinces)
			a.siege = -1
			a.destination = -1
			a.path = {}
		end
	end
	local winner = if b.attackerWins then attacker else defender
	if winner ~= nil then
		winner.stance = "camp"
		winner.organisation = math.min(1, winner.organisation + 0.1)
	end
	-- An attacker who wins the field takes the province unless a garrison still holds
	-- the walls, in which case the siege that follows is the next decision the realm
	-- has to make. That asymmetry is the point of fortification.
	if b.attackerWins and attacker ~= nil then
		local p = provinceOf(w, b.province)
		if p ~= nil and p.realm ~= attacker.owner then
			attacker.province = p.id
			attacker.x = p.x
			attacker.z = p.z
			if garrisonOf(p) <= 0 then
				changeOwner(w, p, attacker.owner)
			end
		end
	end
	return lost
end
--* A routing army runs for its retreat target and recovers morale on the way. 
function stepRout(w, a, report)
	if a.routUntil > 0 and w.tick >= a.routUntil then
		a.stance = "camp"
		a.routUntil = 0
		return nil
	end
	if a.retreatTarget >= 0 and #a.path == 0 then
		local p = provinceOf(w, a.retreatTarget)
		if p ~= nil then
			a.path = { {
				x = p.x,
				z = p.z,
			} }
			a.destination = p.id
		end
	end
	if #a.path > 0 then
		stepMarch(a, 1, false, function(x, z)
			return provinceAt(w, x, z)
		end)
	end
	-- Morale recovers slowly while running; the army is not fighting anyone.
	a.morale = math.min(0.9, a.morale + 0.01)
end
return {
	advanceArmies = advanceArmies,
	provinceAt = provinceAt,
	beginBattle = beginBattle,
	terrainModOf = terrainModOf,
	weatherOf = weatherOf,
	sideFromArmy = sideFromArmy,
	applyBattleResult = applyBattleResult,
	garrisonOf = garrisonOf,
	defendersOfProvince = defendersOfProvince,
	armiesOf = armiesOf,
	orderMarch = orderMarch,
	makeArmy = makeArmy,
}
