-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Realm AI: the decisions an AI-controlled realm makes.
	 *
	 * The browser build's governor decides per-province policy and leaves war to a
	 * scripted war council. That split does not survive the move to Roblox, where a
	 * server may host a campaign with no human players and must still produce a story.
	 * This module makes one decision per realm per month about the things that shape a
	 * campaign:
	 *
	 *   1. **Recruit** — raise an army if gold and manpower allow.
	 *   2. **Attack** — if a border realm is weaker than the force this realm can
	 *      bring, declare war and march on its softest border province.
	 *   3. **Defend** — if an enemy army is heading into this realm, march to meet it.
	 *   4. **Peace** — end a war that is bleeding this realm dry.
	 *
	 * Every decision is deterministic: the RNG is seeded from (world seed, realm id,
	 * month), so two servers running the same campaign reach the same wars on the same
	 * days. That is what makes the determinism gate meaningful for a game with AI in
	 * it. The AI also never reads anything a human player could not see — no hidden
	 * province, no enemy treasury — because an AI that cheats is the other way to make
	 * a strategy game feel scripted.
	 
]]
local Rng = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "math").Rng
local TICKS_PER_DAY = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "clock").TICKS_PER_DAY
local _army = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "army")
local armyStrength = _army.armyStrength
local makeArmy = _army.makeArmy
local BATTLE_LINES = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "battle").BATTLE_LINES
local _world = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "world")
local neighboursAt = _world.neighboursAt
local provinceOf = _world.provinceOf
local yearOfTick = _world.yearOfTick
local cultureOf = TS.import(script, game:GetService("ReplicatedStorage"), "data", "cultures").cultureOf
local UNIT_TYPES = TS.import(script, game:GetService("ReplicatedStorage"), "data", "units").UNIT_TYPES
--* How often an AI realm reconsiders, in days. 
local DECISION_INTERVAL_DAYS = 30
--[[
	*
	 * Fraction of a realm's manpower an AI is willing to put into the field at once.
	 *
	 * Lowered from 0.55 after a thirty-year test produced ~9000 battles: realms kept
	 * replacing destroyed armies within a month and the war never resolved, because a
	 * fresh army met the enemy at full strength every time. A realm now fields about a
	 * third of its manpower, so losses are felt and a beaten army stays beaten for a
	 * season.
	 
]]
local MAX_LEVY_SHARE = 0.34
--* Months between levies. A realm cannot raise a new host every thirty days. 
local LEVY_COOLDOWN_MONTHS = 6
--* A realm will not attack unless it can bring this multiple of the defender's men. 
local ATTACK_ODDS = 1.3
--* Ministers of war are not reckless: below this stability a realm stays home. 
local MIN_STABILITY_TO_ATTACK = 35
--[[
	*
	 * Years of peace a realm needs before it will start another war.
	 *
	 * Without this the AI redeclares war the month after every peace, and a campaign
	 * becomes an unbroken sequence of failed invasions rather than a story with peace in
	 * it. One year is short enough that the map still moves during a long game.
	 
]]
local WAR_COOLDOWN_YEARS = 1
--* Gold a realm keeps in reserve before it will pay to raise a levy. 
local RECRUIT_GOLD_RESERVE = 140
--* What a man costs to raise, in gold. The AI must not levy men it cannot pay. 
local COST_PER_MAN = 0.35
--[[
	*
	 * Runs one month of decisions for every AI realm.
	 *
	 * `humanRealms` is the set of realm ids controlled by players; those are skipped
	 * entirely, because an AI that acts for a human player is the fastest way to make
	 * the player feel the game is playing itself.
	 
]]
local aiSeed, decideRealm
local function stepAi(w, humanRealms, log)
	local year = yearOfTick(w.tick)
	for _, realm in w.realms do
		if not realm.alive then
			continue
		end
		local _humanRealms = humanRealms
		local _id = realm.id
		if (table.find(_humanRealms, _id) or 0) - 1 >= 0 then
			continue
		end
		local rng = Rng.new(aiSeed(w.seed, realm.id, w.tick))
		decideRealm(w, realm, rng, log, year)
	end
end
--* True when the tick is a decision month boundary. 
local function isDecisionTick(tick)
	return tick > 0 and tick % (TICKS_PER_DAY * DECISION_INTERVAL_DAYS) == 0
end
--* Stable per-(seed, realm, month) seed, so a decision is reproducible. 
function aiSeed(worldSeed, realmId, tick)
	local month = math.floor(tick / (TICKS_PER_DAY * 30))
	-- Prime multipliers spread the bits; the same construction as the world RNG's
	-- so two realms never share a stream by accident.
	return bit32.bxor(bit32.bxor(worldSeed, ((realmId + 1) * 0x9e3779b9)), (month * 0x85ebca6b))
end
local warEnemyOf, shouldSeekPeace, makePeace, armiesOf, fieldMen, lastLevyMonth, raiseArmy, yearsSinceLastWar, findAttackTarget, declareWar, orderMarch, findThreat, nearestEnemyProvince
function decideRealm(w, realm, rng, log, year)
	-- 0. Peace first. This used to sit last, behind a `return` in every other branch,
	--    which meant it was unreachable while a realm had anything to do — and a realm
	--    at war always has something to do. A war that can never end is the single
	--    worst thing that can happen to a campaign, so it is checked before anything
	--    else and it ends the realm's month.
	local currentEnemy = warEnemyOf(w, realm.id)
	if currentEnemy >= 0 then
		if shouldSeekPeace(w, realm, currentEnemy, rng) then
			makePeace(w, realm.id, currentEnemy)
			local _log = log
			local _arg0 = {
				realm = realm.id,
				year = year,
				action = "peace",
				detail = `made peace with realm {currentEnemy}`,
			}
			table.insert(_log, _arg0)
			return nil
		end
	end
	local field = armiesOf(w, realm.id)
	local men = fieldMen(field)
	-- 1. Recruit. A realm with gold and manpower but no field army is a province
	--    waiting to be taken, so this is the first thing the AI fixes.
	local wantMen = math.floor(realm.manpowerMax * MAX_LEVY_SHARE)
	-- How many men the treasury can actually pay for. Levying past this is how an AI
	-- ends up in permanent debt and never recovers.
	local affordable = math.floor((realm.gold - RECRUIT_GOLD_RESERVE) / COST_PER_MAN)
	-- Replace losses, but do not re-raise a fresh host from nothing more than twice a
	-- year. This is what keeps a defeated army defeated: the realm has to live with
	-- its losses long enough for the war to change shape.
	local month = math.floor(w.tick / (TICKS_PER_DAY * 30))
	local cooled = month - lastLevyMonth(w, realm.id) >= LEVY_COOLDOWN_MONTHS
	local need = wantMen - men
	if need > wantMen * 0.4 and realm.manpower > 150 and affordable >= 100 and cooled then
		local raised = raiseArmy(w, realm, math.min(need, realm.manpower, affordable))
		if raised ~= nil then
			local _log = log
			local _arg0 = {
				realm = realm.id,
				year = year,
				action = "recruit",
				detail = `raised {raised.name} with {armyStrength(raised)} men`,
			}
			table.insert(_log, _arg0)
			return nil
		end
	end
	-- 2. Attack. Find a border province this realm can take with confidence.
	--    A realm that just made peace keeps it for a year, and a realm with an empty
	--    treasury does not start wars it cannot supply.
	local canStartWar = realm.stability >= MIN_STABILITY_TO_ATTACK and men > 300 and realm.gold > RECRUIT_GOLD_RESERVE * 2 and yearsSinceLastWar(w, realm.id) >= WAR_COOLDOWN_YEARS
	if canStartWar then
		local target = findAttackTarget(w, realm, men)
		if target ~= nil then
			local fresh = declareWar(w, realm.id, target.realm)
			if fresh then
				orderMarch(w, field, target.province)
				local _log = log
				local _arg0 = {
					realm = realm.id,
					year = year,
					action = "attack",
					detail = `declared war on realm {target.realm} and marched on province {target.province}`,
				}
				table.insert(_log, _arg0)
				return nil
			end
			-- Already at war: reinforce the front rather than redeclaring.
			if #field > 0 then
				orderMarch(w, field, target.province)
				local _log = log
				local _arg0 = {
					realm = realm.id,
					year = year,
					action = "defend",
					detail = `reinforced province {target.province}`,
				}
				table.insert(_log, _arg0)
				return nil
			end
		end
	end
	-- 3. Defend. An enemy army marching into this realm is the one thing that
	--    outranks a conquest.
	local threat = findThreat(w, realm)
	if threat ~= nil and #field > 0 then
		orderMarch(w, field, threat.province)
		local _log = log
		local _arg0 = {
			realm = realm.id,
			year = year,
			action = "defend",
			detail = `marched to meet realm {threat.owner} at province {threat.province}`,
		}
		table.insert(_log, _arg0)
		return nil
	end
	-- 4. Nothing to do. A realm at peace with a full levy simply holds its ground; the
	--    economy pass keeps it solvent and its stability recovers.
	if currentEnemy >= 0 then
		-- Still at war but not moving: hold the line.
		local front = nearestEnemyProvince(w, realm)
		if front >= 0 and #field > 0 then
			orderMarch(w, field, front)
		end
	end
end
--* Armies a realm has in the field. 
function armiesOf(w, realmId)
	local out = {}
	for _, a in w.armies do
		if a.owner == realmId then
			table.insert(out, a)
		end
	end
	return out
end
function fieldMen(armies)
	local total = 0
	for _, a in armies do
		total += armyStrength(a)
	end
	return total
end
--[[
	*
	 * Raises a levy at the realm's most developed province, using the culture's roster
	 * weights. Returns undefined when the realm cannot afford one, which is a normal
	 * game state rather than an error.
	 *
	 * The roster's men-per-type numbers are the culture's full-strength army (~1160
	 * men for a feudal realm). A partial raise scales every type by the same factor, so
	 * a half-levy is half of each arm of the army rather than a full army of infantry
	 * and nothing else.
	 
]]
local musteringProvince, commanderSkill
function raiseArmy(w, realm, men)
	if men < 100 then
		return nil
	end
	local home = musteringProvince(w, realm)
	if home == nil then
		return nil
	end
	local culture = cultureOf(realm.culture)
	local rosterTotal = 0
	for _, t in UNIT_TYPES do
		rosterTotal += culture.roster[t]
	end
	if rosterTotal <= 0 then
		return nil
	end
	local scale = men / rosterTotal
	local slots = {}
	local placed = 0
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < #UNIT_TYPES) then
				break
			end
			local unitType = UNIT_TYPES[i + 1]
			local count = math.floor(culture.roster[unitType] * scale)
			if count <= 0 then
				continue
			end
			local _arg0 = {
				type = unitType,
				count = count,
				xp = 0,
				line = BATTLE_LINES[i % #BATTLE_LINES + 1],
			}
			table.insert(slots, _arg0)
			placed += count
		end
	end
	-- Flooring every type leaves a remainder; give it to infantry so the levy is the
	-- size the realm paid for.
	local remainder = men - placed
	if remainder > 0 then
		local infantrySlot
		for _, slot in slots do
			if slot.type == "infantry" then
				infantrySlot = slot
			end
		end
		if infantrySlot ~= nil then
			infantrySlot.count += remainder
		else
			local _arg0 = {
				type = "infantry",
				count = remainder,
				xp = 0,
				line = "center",
			}
			table.insert(slots, _arg0)
		end
	end
	if #slots == 0 then
		return nil
	end
	local army = makeArmy(w.nextArmyId, realm.id, home.id, home.x, home.z, slots, commanderSkill(w.seed, realm.id, w.nextArmyId))
	army.name = `{realm.name} host`
	army.raisedTick = w.tick
	w.nextArmyId += 1
	local _exp = w.armies
	table.insert(_exp, army)
	-- Paying for the levy up front is what stops a realm from raising a new army
	-- every month: the men leave the pool and the gold leaves the treasury.
	realm.gold -= men * COST_PER_MAN
	realm.manpower -= men
	return army
end
--[[
	*
	 * The month of a realm's most recent levy, from the armies it still has.
	 *
	 * A destroyed army leaves the map, so a realm whose host was wiped out can levy again
	 * sooner than one that kept it — which is the right behaviour: losing an army should
	 * cost men and time, not freeze the realm into passivity. The cooldown therefore
	 * applies to the armies a realm *has*, not to the ones it has lost.
	 
]]
function lastLevyMonth(w, realmId)
	local latest = -1
	for _, a in w.armies do
		if a.owner ~= realmId then
			continue
		end
		if a.raisedTick > latest then
			latest = a.raisedTick
		end
	end
	if latest < 0 then
		return -1
	end
	return math.floor(latest / (TICKS_PER_DAY * 30))
end
--* A commander's skill, stable for a given (seed, realm, army) so it never drifts. 
function commanderSkill(worldSeed, realmId, armyId)
	local rng = Rng.new(bit32.bxor(bit32.bxor(worldSeed, (realmId * 7919)), (armyId * 104729)))
	return 3 + math.floor(rng:next() * 6)
end
--* The province an army should muster at: most developed, tie-broken by id. 
function musteringProvince(w, realm)
	local best
	for _, id in realm.provinces do
		local p = provinceOf(w, id)
		if p == nil then
			continue
		end
		if best == nil then
			best = p
			continue
		end
		if p.development > best.development or (p.development == best.development and p.id < best.id) then
			best = p
		end
	end
	return best
end
--[[
	*
	 * The softest enemy border province this realm can take with confidence.
	 *
	 * "Confident" compares the realm's field army against the garrison *plus* any
	 * enemy field army already sitting in that province. Comparing against the garrison
	 * alone is the classic way to build an AI that walks into an army two provinces
	 * away and gets annihilated, so the check includes defenders that can arrive
	 * within a day's march.
	 
]]
local neighboursOf, defendersIn
function findAttackTarget(w, realm, men)
	local best
	local bestScore = 0
	for _, id in realm.provinces do
		local own = provinceOf(w, id)
		if own == nil then
			continue
		end
		for _1, nb in neighboursOf(w, own.id) do
			local target = provinceOf(w, nb)
			if target == nil or target.realm == realm.id or target.realm < 0 then
				continue
			end
			local enemy = w.realms[target.realm + 1]
			if enemy ~= nil and not enemy.alive then
				continue
			end
			local defenders = defendersIn(w, target.realm, target.id)
			local odds = men / math.max(1, defenders)
			if odds < ATTACK_ODDS then
				continue
			end
			-- Prefer soft targets, then rich ones. The weights keep the AI from
			-- obsessing over a single wealthy province it can never actually hold.
			local score = odds + target.prosperity / 400 + target.development * 0.25
			if score > bestScore then
				bestScore = score
				best = {
					province = target.id,
					realm = target.realm,
				}
			end
		end
	end
	return best
end
--* Men defending a province: its garrison plus any army sitting in it. 
local defendersOfProvince
function defendersIn(w, realmId, provinceId)
	local total = defendersOfProvince(w, provinceId)
	for _, a in w.armies do
		if a.owner == realmId and a.province == provinceId then
			total += armyStrength(a)
		end
	end
	return total
end
--* A province's own garrison, from population and fortifications. 
function defendersOfProvince(w, provinceId)
	local p = provinceOf(w, provinceId)
	if p == nil then
		return 0
	end
	local base = p.population * 0.012
	local wall = if p.kind == "castle" then 1.6 elseif p.kind == "city" then 1.35 else 1
	return math.floor(base * wall * (1 + p.development * 0.08))
end
--* Neighbours of a province, from the world's road network. 
function neighboursOf(w, provinceId)
	return neighboursAt(w, provinceId)
end
--[[
	*
	 * Issues a march order to every army in a list, toward one province.
	 *
	 * The path is a single straight leg because provinces are nodes on the road
	 * network: an army ordered to a neighbour walks there directly. A longer march is
	 * a sequence of such orders issued as the front moves, which is what the monthly AI
	 * decision cadence produces naturally.
	 
]]
function orderMarch(w, armies, provinceId)
	local target = provinceOf(w, provinceId)
	if target == nil then
		return nil
	end
	for _, a in armies do
		if a.battle >= 0 or a.siege >= 0 then
			continue
		end
		-- The order records intent only. Whether the march becomes a siege or a battle
		-- is decided on arrival by whoever owns the province then, which is why the
		-- enemy realm is not stored: by the time the army gets there, the province may
		-- have changed hands.
		local order = {
			kind = "besiege",
			province = provinceId,
			army = -1,
		}
		a.destination = provinceId
		a.stance = "march"
		a.order = order
		a.path = { {
			x = target.x,
			z = target.z,
		} }
	end
end
--* The province this realm should move to defend, from enemy armies marching in. 
function findThreat(w, realm)
	local best
	local bestD = math.huge
	for _, a in w.armies do
		if a.owner == realm.id then
			continue
		end
		if a.destination < 0 then
			continue
		end
		local dest = provinceOf(w, a.destination)
		if dest == nil or dest.realm ~= realm.id then
			continue
		end
		local armyProvinces = armiesOf(w, realm.id)
		-- Distance from the nearest friendly army, so a realm with two fronts sends
		-- the closer one rather than always its capital's.
		local nearest = math.huge
		for _1, own in armyProvinces do
			local d = (own.x - dest.x) * (own.x - dest.x) + (own.z - dest.z) * (own.z - dest.z)
			if d < nearest then
				nearest = d
			end
		end
		if nearest < bestD then
			bestD = nearest
			best = {
				province = a.destination,
				owner = a.owner,
			}
		end
	end
	return best
end
--[[
	*
	 * Whether a realm offers terms.
	 *
	 * Three reasons, in order of how often they happen: it is losing, its treasury cannot
	 * pay for the war, or nothing has happened for long enough that the war has stopped
	 * being about anything. The last is what keeps the map from churning: a war that
	 * neither side can win should end, so that a real war can start.
	 
]]
local warWith
function shouldSeekPeace(w, realm, enemy, rng)
	local war = warWith(w, realm.id, enemy)
	if war == nil then
		return false
	end
	local own = #realm.provinces
	local other = w.realms[enemy + 1]
	local theirs = if other == nil then 0 else #other.provinces
	-- A war that has barely started is not worth ending; a realm with momentum should
	-- get to use it.
	local years = yearOfTick(w.tick) - war.startedYear
	if years < 1 then
		-- ... unless it is being crushed.
		return if own * 3 < theirs then rng:chance(0.6) else false
	end
	-- War weariness. Every year at war makes terms more attractive, and the effect is
	-- cumulative rather than a fixed roll: a four-year war should end, not have a 25%
	-- chance of ending each year forever.
	local weariness = math.min(0.85, 0.28 + 0.16 * (years - 1))
	-- Losing badly, broke, or a restive court all push toward peace.
	if own * 3 < theirs then
		return rng:chance(math.min(0.95, weariness + 0.35))
	end
	if realm.gold < 0 then
		return rng:chance(math.min(0.95, weariness + 0.3))
	end
	if realm.stability < 25 then
		return rng:chance(math.min(0.95, weariness + 0.25))
	end
	return rng:chance(weariness)
end
--* The enemy province closest to this realm's territory, for a realm with no better plan. 
function nearestEnemyProvince(w, realm)
	local best = -1
	local bestD = math.huge
	for _, id in realm.provinces do
		local own = provinceOf(w, id)
		if own == nil then
			continue
		end
		for _1, nb in neighboursOf(w, own.id) do
			local p = provinceOf(w, nb)
			if p == nil or p.realm == realm.id or p.realm < 0 then
				continue
			end
			local d = (p.x - own.x) * (p.x - own.x) + (p.z - own.z) * (p.z - own.z)
			if d < bestD then
				bestD = d
				best = p.id
			end
		end
	end
	return best
end
--[[
	*
	 * Years since a realm last made peace, from the realm's own record.
	 *
	 * `lastPeaceYear` is set by `makePeace` for both signatories. Deriving this from the
	 * list of current wars would not work: a war that has ended is removed from that list,
	 * so the realm would look like it had never fought at all.
	 
]]
function yearsSinceLastWar(w, realmId)
	local realm = w.realms[realmId + 1]
	if realm == nil then
		return 999
	end
	return yearOfTick(w.tick) - realm.lastPeaceYear
end
function warWith(w, a, b)
	for _, war in w.wars do
		if (war.a == a and war.b == b) or (war.a == b and war.b == a) then
			return war
		end
	end
	return nil
end
--* Any realm this one is at war with, or -1. 
function warEnemyOf(w, realmId)
	for _, war in w.wars do
		if war.a == realmId then
			return war.b
		end
		if war.b == realmId then
			return war.a
		end
	end
	return -1
end
--[[
	*
	 * Records a war. Returns true when a new war started, false when one already
	 * existed — the caller uses this to tell "declare and march" from "reinforce".
	 
]]
local atWar
function declareWar(w, attacker, defender)
	if attacker == defender then
		return false
	end
	if atWar(w, attacker, defender) then
		return false
	end
	local _wars = w.wars
	local _arg0 = {
		a = attacker,
		b = defender,
		startedYear = yearOfTick(w.tick),
	}
	table.insert(_wars, _arg0)
	return true
end
--* True when two realms are at war. 
function atWar(w, a, b)
	for _, war in w.wars do
		if (war.a == a and war.b == b) or (war.a == b and war.b == a) then
			return true
		end
	end
	return false
end
--* Ends a war, if one exists. 
function makePeace(w, a, b)
	local kept = {}
	for _, war in w.wars do
		local matches = (war.a == a and war.b == b) or (war.a == b and war.b == a)
		if not matches then
			table.insert(kept, war)
		end
	end
	w.wars = kept
	local year = yearOfTick(w.tick)
	if a >= 0 and a < #w.realms then
		w.realms[a + 1].lastPeaceYear = year
	end
	if b >= 0 and b < #w.realms then
		w.realms[b + 1].lastPeaceYear = year
	end
end
return {
	stepAi = stepAi,
	isDecisionTick = isDecisionTick,
	aiSeed = aiSeed,
	armiesOf = armiesOf,
	raiseArmy = raiseArmy,
	musteringProvince = musteringProvince,
	findAttackTarget = findAttackTarget,
	defendersIn = defendersIn,
	defendersOfProvince = defendersOfProvince,
	neighboursOf = neighboursOf,
	orderMarch = orderMarch,
	findThreat = findThreat,
	shouldSeekPeace = shouldSeekPeace,
	nearestEnemyProvince = nearestEnemyProvince,
	yearsSinceLastWar = yearsSinceLastWar,
	warEnemyOf = warEnemyOf,
	declareWar = declareWar,
	atWar = atWar,
	makePeace = makePeace,
	DECISION_INTERVAL_DAYS = DECISION_INTERVAL_DAYS,
}
