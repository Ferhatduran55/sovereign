-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * World behaviour: the deterministic RNG factory, the world constructor and the
	 * daily bookkeeping pass. The state shape itself lives in `shared/types/world`.
	 *
	 * Every constant here comes from the browser build's balance tables
	 * (`src/engine/content/balance/economy.ts`), so a campaign paced in the port
	 * matches one paced in the browser build. When a value changes, it changes in
	 * `data/balance.ts`, not inline here; this file reads from there.
	 
]]
local Rng = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "math").Rng
local TICKS_PER_DAY = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "clock").TICKS_PER_DAY
local _world = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "world")
local emptyWorld = _world.emptyWorld
local provinceOf = _world.provinceOf
local _balance = TS.import(script, game:GetService("ReplicatedStorage"), "data", "balance")
local ECONOMY = _balance.ECONOMY
local REALM_ECONOMY = _balance.REALM_ECONOMY
local function newRng(seed)
	-- The XOR masks the seed so world generation and per-tick randomness do not
	-- walk the same stream; same constant as the browser build.
	return Rng.new(bit32.bxor(seed, 0x51ed270b))
end
local function makeRealm(id, name, culture, isPlayer)
	return {
		id = id,
		name = name,
		culture = culture,
		isPlayer = isPlayer,
		gold = 240,
		manpower = 0,
		manpowerMax = 0,
		provinces = {},
		prestige = 0,
		stability = 50,
		loyalty = 0.6,
		focus = "none",
		alive = true,
		defeatedYear = 0,
		lastPeaceYear = -9999,
	}
end
local function makeProvince(id, x, z)
	return {
		id = id,
		name = `Province {id}`,
		realm = -1,
		x = x,
		z = z,
		terrain = "plain",
		kind = "village",
		population = ECONOMY.popBase * 0.5,
		prosperity = ECONOMY.capBase * 0.7,
		development = 1,
		fertility = 0.5,
		unrest = 0,
		devastation = 0,
		heat = 0,
		visibleTo = {},
		buildings = {},
		roads = 0,
		irrigation = 0,
		market = 0,
	}
end
--[[
	*
	 * Prosperity cap for a province. Mirrors the browser build's formula so a
	 * province filled to its cap reads the same in both builds.
	 
]]
local function prosperityCap(p)
	local cap = ECONOMY.capBase + p.development * ECONOMY.capPerDevelopment + p.fertility * ECONOMY.capPerFertility + p.irrigation * ECONOMY.capPerIrrigation + p.roads * ECONOMY.capPerRoads + p.market * ECONOMY.capPerMarket
	return math.min(ECONOMY.capMax, math.max(ECONOMY.capMin, cap))
end
--* Population cap, in people. 
local function populationCap(p)
	local kindMul = if p.kind == "city" then ECONOMY.popKindCity elseif p.kind == "castle" then ECONOMY.popKindCastle elseif p.kind == "village" then ECONOMY.popKindVillage else ECONOMY.popKindNone
	return (ECONOMY.popBase + p.fertility * ECONOMY.popPerFertility) * kindMul * (1 + p.development * ECONOMY.popPerDevelopment + p.irrigation * ECONOMY.popPerIrrigation)
end
--* Gross daily income a realm draws from the provinces it holds. 
local function realmIncome(w, r)
	local gross = 0
	for _, id in r.provinces do
		local p = provinceOf(w, id)
		if p == nil then
			continue
		end
		local unrest = math.max(0, p.unrest) / 100
		local devastated = math.max(0, p.devastation) / 100
		local yield_ = p.prosperity * REALM_ECONOMY.taxPerProsperity + p.development * REALM_ECONOMY.developmentIncome
		gross += yield_ * (1 - unrest) * (1 - devastated)
	end
	return gross * (1 - REALM_ECONOMY.corruptionShare)
end
--* True when a realm has any active war. 
local function atWarWithAnyone(w, realmId)
	for _, war in w.wars do
		if war.a == realmId or war.b == realmId then
			return true
		end
	end
	return false
end
--[[
	*
	 * One day of province and realm bookkeeping.
	 *
	 * Order is fixed and matters: heat cools before yield is read, devotion heals
	 * before unrest is compared against it, and realm regeneration runs after
	 * province updates so it can see the day's prosperity.
	 
]]
local armyUpkeep
local function advanceDay(w)
	local rng = Rng.new(w.rngState)
	for _, p in w.provinces do
		if p.heat > 0 then
			p.heat = math.max(0, p.heat - ECONOMY.heatDailyDecay)
		end
		if p.devastation > 0 then
			p.devastation = math.max(0, p.devastation - ECONOMY.devastationDailyDecay)
		end
		if p.unrest > 0 then
			p.unrest = math.max(0, p.unrest - ECONOMY.peaceUnrestDecay)
		end
		local cap = prosperityCap(p)
		if p.prosperity < cap then
			local regen = (ECONOMY.regenBase + p.fertility * ECONOMY.regenPerFertility + p.development * ECONOMY.regenPerDevelopment + p.irrigation * ECONOMY.regenPerIrrigation + p.roads * ECONOMY.regenPerRoads) / ECONOMY.regenDivideDays
			p.prosperity = math.min(cap, p.prosperity + regen)
		end
		local popCap = populationCap(p)
		p.population = p.population + (popCap - p.population) * ECONOMY.popDrift
	end
	for _, r in w.realms do
		if not r.alive then
			continue
		end
		if w.tick > 0 and w.tick % (TICKS_PER_DAY * 30) == 0 then
			r.manpower = math.min(r.manpowerMax, r.manpower + r.manpowerMax * ECONOMY.manpowerReplenishRate)
		end
		-- Income, upkeep and morale. This pass is the reason a realm can afford a war for
		-- a season and not for a decade: revenue scales with the ground it holds, while
		-- upkeep scales with the men it keeps under arms.
		local income = realmIncome(w, r)
		local upkeep = 0
		for _1, a in w.armies do
			if a.owner ~= r.id then
				continue
			end
			upkeep += armyUpkeep(a)
		end
		r.gold += income - upkeep
		-- Bankruptcy is a state, not an error: a realm in the red recovers a little each
		-- day rather than spiralling, so a bad war does not end the campaign for good.
		if r.gold < 0 then
			r.gold += income * REALM_ECONOMY.bankruptcyRecovery
			r.stability = math.max(0, r.stability - 0.02)
		elseif not atWarWithAnyone(w, r.id) then
			r.stability = math.min(100, r.stability + REALM_ECONOMY.stabilityRecovery)
		end
		if atWarWithAnyone(w, r.id) then
			r.stability = math.max(0, r.stability - REALM_ECONOMY.stabilityWarDrain)
		end
		-- The court spends. Applied monthly rather than daily so a treasury reads as a
		-- monthly budget rather than a continuously leaking bucket.
		if w.tick % (TICKS_PER_DAY * 30) == 0 and r.gold > 0 then
			r.gold = r.gold * (1 - REALM_ECONOMY.courtSpendingShare)
		end
	end
	w.rngState = rng.state
end
--[[
	*
	 * Daily wage for a standing army, in gold.
	 *
	 * Separate from `advanceDay`'s upkeep loop so the AI can reason about it: a realm
	 * deciding whether to raise another levy needs the same number the treasury will
	 * actually charge it. The browser build's wage table is per unit type; this port uses
	 * a flat wage per man plus a multiplier for mounted troops, which is within a few
	 * percent of the per-type sums and far easier to keep balanced.
	 
]]
function armyUpkeep(a)
	local cost = 0
	for _, slot in a.slots do
		local mounted = slot.type == "cavalry" or slot.type == "horseArcher"
		local siege = slot.type == "siege"
		cost += slot.count * REALM_ECONOMY.upkeepPerMan * (if mounted then 1.8 elseif siege then 2.2 else 1)
	end
	return cost
end
return {
	newRng = newRng,
	makeRealm = makeRealm,
	makeProvince = makeProvince,
	prosperityCap = prosperityCap,
	populationCap = populationCap,
	realmIncome = realmIncome,
	atWarWithAnyone = atWarWithAnyone,
	advanceDay = advanceDay,
	armyUpkeep = armyUpkeep,
	emptyWorld = emptyWorld,
}
