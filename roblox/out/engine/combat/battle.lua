-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Battle resolution.
	 *
	 * The browser build runs battles as a 60-round loop inside the sim, with each
	 * army carrying four unit slots and each slot assigned to a line. That model is
	 * kept: three lines (left, centre, right), an organisation value per line, and a
	 * side breaks when its centre collapses or its strength falls under 15%. What is
	 * new for Roblox is that the loop is *pull-based and resumable*: a battle is a
	 * plain table plus a round counter, so the server can advance it one round at a
	 * time and broadcast the state to everyone watching. That is what lets the client
	 * animate a battle while the server owns it.
	 *
	 * Determinism. Every random draw comes from the battle's own `Rng`, seeded from
	 * (world seed, battle id), never from a shared generator. Two servers replaying
	 * the same campaign therefore produce the same battles, and the offline gate can
	 * compare a battle round for round.
	 *
	 * Balance. The numbers below are the browser build's, with the same names as
	 * `src/engine/content/balance/economy.ts` where they overlap. The intent is that
	 * a battle measured on the web build has the same shape here: numbers matter more
	 * than individual attacks, flanking is worth roughly +25% to the flanker, and a
	 * battle rarely exceeds forty rounds.
	 
]]
local Rng = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "math").Rng
local _cultures = TS.import(script, game:GetService("ReplicatedStorage"), "data", "cultures")
local cultureAtk = _cultures.cultureAtk
local cultureDef = _cultures.cultureDef
local cultureOf = _cultures.cultureOf
local UNIT_BY_ID = TS.import(script, game:GetService("ReplicatedStorage"), "data", "units").UNIT_BY_ID
--* Battle tuning, in one place so a designer can move it without hunting. 
local BATTLE = {
	maxRounds = 60,
	breakOrg = 0.3,
	breakStrength = 0.12,
	fatigueWeight = 1.0,
	comparativeMargin = 0.12,
	orgLossPerRound = 0.03,
	casualtyRate = 0.026,
	ratioExponent = 0.85,
	rearCasualtyShare = 0.3,
	flankBonus = 0.25,
	roughTerrainMountedPenalty = 0.78,
	rearContribution = 0.3,
	siegeContribution = 1.5,
	siegeIdleContribution = 0.1,
	skillWeight = 0.012,
	xpWeightAtk = 0.4,
	xpWeightDef = 0.3,
	defenderBonus = 1.9,
	terrainDefBonus = 1.1,
	designAttackerRatio = 1.5,
}
--* Lines a slot fights on, in presentation order. 
local FRONT_LINES = { "left", "center", "right" }
--[[
	*
	 * Starts a battle. Both sides are copied, so the caller's army tables are not
	 * mutated while the battle is in progress; the result is applied on completion.
	 
]]
local cloneSide, sideStrength
local function startBattle(id, province, seed, attacker, defender, weatherMod, terrainMod)
	local a = cloneSide(attacker)
	local d = cloneSide(defender)
	a.strength = sideStrength(a)
	d.strength = sideStrength(d)
	a.startStrength = a.strength
	d.startStrength = d.strength
	return {
		id = id,
		province = province,
		round = 0,
		attacker = a,
		defender = d,
		momentum = 0,
		weatherMod = weatherMod,
		terrainMod = terrainMod,
		over = false,
		attackerWins = false,
		rng = Rng.new(bit32.bxor(seed, (id * 0x9e3779b9))),
	}
end
function cloneSide(s)
	local slots = {}
	for _, slot in s.slots do
		local _arg0 = {
			type = slot.type,
			count = slot.count,
			xp = slot.xp,
			line = slot.line,
		}
		table.insert(slots, _arg0)
	end
	return {
		realm = s.realm,
		culture = s.culture,
		slots = slots,
		organisation = { s.organisation[1], s.organisation[2], s.organisation[3] },
		morale = s.morale,
		skill = s.skill,
		supplies = s.supplies,
		strength = s.strength,
		startStrength = s.startStrength,
		casualties = s.casualties,
	}
end
--* Men still standing on a side. 
function sideStrength(s)
	local total = 0
	for _, slot in s.slots do
		total += slot.count
	end
	return total
end
--* Per-line attack, defence and headcount for one side of a battle. 
local LINE_INDEX = {
	left = 0,
	center = 1,
	right = 2,
}
--[[
	*
	 * Turns a side's slots into line strengths. This is the only place unit stats,
	 * culture modifiers, terrain and weather meet, which is deliberate: the browser
	 * build had three copies of this arithmetic drift apart, and every balance bug in
	 * it read as "battles feel wrong" rather than as a code error.
	 
]]
local function compileSide(side, isDefender, b)
	local out = {
		atk = { 0, 0, 0 },
		def = { 0, 0, 0 },
		headcount = { 0, 0, 0 },
		rear = 0,
	}
	local moraleFactor = 0.7 + 0.3 * side.morale
	local supplyFactor = if side.supplies < 0.2 then 0.8 else 1
	local commandFactor = 1 + side.skill * BATTLE.skillWeight
	local sideFactor = moraleFactor * supplyFactor * commandFactor
	for _, slot in side.slots do
		if slot.count <= 0 then
			continue
		end
		local _type = slot.type
		local stats = UNIT_BY_ID[_type]
		if stats == nil then
			continue
		end
		local culture = cultureOf(side.culture)
		local atk = stats.attack * cultureAtk(culture, slot.type) * (1 + slot.xp * BATTLE.xpWeightAtk)
		local def = stats.defense * cultureDef(culture, slot.type) * (1 + slot.xp * BATTLE.xpWeightDef)
		if b.weatherMod > 0 and (stats.ranged or stats.mounted) then
			atk *= 1 - b.weatherMod
		end
		if b.terrainMod > 0 and stats.mounted then
			-- Rough ground hurts horses, whoever is on it.
			atk *= BATTLE.roughTerrainMountedPenalty
		end
		if isDefender then
			-- The standing advantage always applies; terrain compounds with it.
			--
			-- This was multiplicative at first, which made it a hard force-ratio
			-- threshold: a 1.6x multiplier means the attacker needs 1.6x the men, and
			-- 1.59x loses 100% of the time while 1.61x wins 100% of the time. Players
			-- read a step function as the game cheating. The advantage is now the
			-- average of a multiplier and an adder, which flattens the threshold into a
			-- slope without giving the defender a small-army exploit.
			def *= (BATTLE.defenderBonus + 1) * 0.5
			def *= 1 + b.terrainMod * BATTLE.terrainDefBonus
		else
			-- Marching into contact costs the attacker tempo on the first rounds.
			atk *= if b.round <= 2 then 0.9 else 1
		end
		local _line = slot.line
		local lineIdx = LINE_INDEX[_line]
		if lineIdx ~= nil then
			out.atk[lineIdx + 1] += slot.count * atk * sideFactor
			out.def[lineIdx + 1] += slot.count * def * sideFactor
			out.headcount[lineIdx + 1] += slot.count
		elseif slot.line == "vanguard" then
			-- The vanguard is committed hard for the first three rounds, then spent.
			local weight = if b.round <= 3 then 0.6 else 0.15
			out.atk[2] += slot.count * atk * sideFactor * weight
			out.def[2] += slot.count * def * sideFactor * weight
			out.headcount[2] += slot.count
		else
			-- Rear line: ranged troops contribute steadily, siege engines mostly only
			-- against fortifications, and everything else screens at a third rate.
			if stats.siege then
				out.rear += slot.count * atk * sideFactor * BATTLE.siegeIdleContribution
			elseif stats.ranged then
				out.rear += slot.count * atk * sideFactor * BATTLE.rearContribution
			else
				out.atk[2] += slot.count * atk * sideFactor * BATTLE.rearContribution
				out.def[2] += slot.count * def * sideFactor * BATTLE.rearContribution
				out.headcount[2] += slot.count
			end
		end
	end
	-- Rear support is spread evenly across the front, which is what makes a mixed
	-- army better than the sum of its parts without giving archers a free flank.
	local share = out.rear / 3
	do
		local l = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				l += 1
			else
				_shouldIncrement = true
			end
			if not (l < 3) then
				break
			end
			out.atk[l + 1] += share
		end
	end
	return out
end
--* Removes casualties from a side's slots on the given line. Returns men lost. 
local function applyCasualties(side, line, fraction)
	local lines = if line == 0 then { "left" } elseif line == 2 then { "right" } else { "center", "vanguard" }
	local lost = 0
	for _, slot in side.slots do
		local _line = slot.line
		local onLine = (table.find(lines, _line) or 0) - 1 >= 0
		-- The rear takes a third of the front's losses, spread across its slots.
		local share = if onLine then fraction elseif slot.line == "rear" then (fraction * BATTLE.rearCasualtyShare) / 3 else 0
		if share <= 0 or slot.count <= 0 then
			continue
		end
		local casualties = math.min(slot.count, math.ceil(slot.count * share))
		if casualties <= 0 then
			continue
		end
		slot.count -= casualties
		lost += casualties
	end
	return lost
end
local function averageOrganisation(s)
	return (s.organisation[1] + s.organisation[2] + s.organisation[3]) / 3
end
--[[
	*
	 * Advances one round. Returns the battle for chaining. The caller decides when to
	 * stop calling this; `battle.over` is the signal.
	 
]]
local resolveOutcome
local function stepBattle(b)
	if b.over then
		return b
	end
	b.round += 1
	local A = compileSide(b.attacker, false, b)
	local D = compileSide(b.defender, true, b)
	-- Both sides strike simultaneously, so neither can win by being processed
	-- first. Each entry is (side taking damage, its own compiled lines, the enemy's
	-- compiled lines, the enemy's strength in each line).
	local exchanges = { { b.defender, D, A, true }, { b.attacker, A, D, false } }
	for _, _binding in exchanges do
		local target = _binding[1]
		local own = _binding[2]
		local enemy = _binding[3]
		local isDefender = _binding[4]
		local brokenFlanks = (if target.organisation[1] <= 0.2 then 1 else 0) + (if target.organisation[3] <= 0.2 then 1 else 0)
		do
			local l = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					l += 1
				else
					_shouldIncrement = true
				end
				if not (l < 3) then
					break
				end
				if own.headcount[l + 1] <= 0 then
					-- An empty flank is not a flank that broke, it is one that never existed.
					-- Setting organisation to 0 here made every single-line army "collapse
					-- on both flanks" on round one, which is why the first balance run showed
					-- a 100% attacker win rate regardless of numbers.
					continue
				end
				-- A side that has turned its enemy's flanks hits the centre harder.
				local flank = if l == 1 then 1 + BATTLE.flankBonus * brokenFlanks else 1
				-- `own.def` already includes the defender bonus and terrain, so the ratio
				-- is fair for casualties and for organisation alike. An earlier version
				-- multiplied organisation loss by `power` without the same clamp, which let
				-- a defender's morale erode three times faster than its men died.
				local ratio = math.clamp((enemy.atk[l + 1] * flank) / math.max(1, own.def[l + 1]), 0.25, 3.0)
				local rnd = 0.85 + b.rng:next() * 0.3
				local power = ratio ^ BATTLE.ratioExponent * rnd
				local lost = applyCasualties(target, l, BATTLE.casualtyRate * power)
				target.casualties += lost
				target.organisation[l + 1] = math.clamp(target.organisation[l + 1] - BATTLE.orgLossPerRound * power * flank, 0, 1)
			end
		end
	end
	b.attacker.strength = sideStrength(b.attacker)
	b.defender.strength = sideStrength(b.defender)
	b.momentum = math.clamp(averageOrganisation(b.attacker) - averageOrganisation(b.defender), -1, 1)
	-- A side breaks when its centre gives way, or when it has lost so many men
	-- that it can no longer hold a line. The strength test is absolute, not
	-- comparative: a battle in which both sides are ground down should run to the
	-- round limit and be decided on momentum, not end early by coincidence.
	-- Break tests. Two ways to lose: the centre is spent, or the army is spent.
	--
	-- Organisation fatigue matters as much as the men left. A force that has held
	-- a line for forty rounds while taking casualties is finished even at 70%
	-- strength, and modelling that is what makes the outcome a curve rather than a
	-- step. `fatigueAt` is the strength fraction below which a side whose centre is
	-- under `breakOrg` gives way.
	local fatigue = function(s)
		local spent = 1 - averageOrganisation(s)
		return spent * BATTLE.fatigueWeight
	end
	-- A side gives way when it is spent *relative to the men it brought* or when it
	-- is clearly the weaker force once fatigue is counted. The absolute test alone
	-- never fires in a grinding battle (both sides end at 50-65% strength), and the
	-- comparative test alone would end a close battle on a coin flip. Together they
	-- produce a curve: near-parity fights run long and go to the side with more left,
	-- lopsided fights end inside twenty rounds.
	local held = function(s, other)
		return if s.startStrength > 0 then s.strength / s.startStrength else 0
	end
	local aShare = held(b.attacker, b.defender) + fatigue(b.attacker)
	local dShare = held(b.defender, b.attacker) + fatigue(b.defender)
	local aBreak = b.attacker.organisation[2] <= BATTLE.breakOrg or b.attacker.strength < b.attacker.startStrength * BATTLE.breakStrength or aShare < dShare - BATTLE.comparativeMargin
	local dBreak = b.defender.organisation[2] <= BATTLE.breakOrg or b.defender.strength < b.defender.startStrength * BATTLE.breakStrength or dShare < aShare - BATTLE.comparativeMargin
	if aBreak or dBreak or b.round >= BATTLE.maxRounds then
		b.over = true
		b.attackerWins = resolveOutcome(b)
	end
	return b
end
--[[
	*
	 * Who holds the field when the fighting stops.
	 *
	 * Three things decide it, in order of weight: how much of each side is still
	 * standing, how well each side is still organised, and who was winning when the
	 * round limit hit. Weighting men above organisation is deliberate — a side that
	 * has lost 60% of its men has lost the battle even if its remaining companies are
	 * in good order, and the reverse would let a routed army "win" on paper.
	 *
	 * This exists because threshold-only resolution made the outcome a step function:
	 * `1.0:1` lost 100% of the time and `1.3:1` won 100% of the time, with nothing in
	 * between. Players read that as the game cheating. Scoring both sides produces a
	 * curve instead.
	 
]]
function resolveOutcome(b)
	local share = function(s)
		return if s.startStrength > 0 then s.strength / s.startStrength else 0
	end
	local attackerScore = share(b.attacker) * 0.5 + averageOrganisation(b.attacker) * 0.35 + (b.momentum * 0.5 + 0.5) * 0.15
	local defenderScore = share(b.defender) * 0.5 + averageOrganisation(b.defender) * 0.35 + (-b.momentum * 0.5 + 0.5) * 0.15
	return attackerScore > defenderScore
end
--* Runs a battle to completion. Returns the number of rounds it took. 
local function runBattle(b, maxRounds)
	if maxRounds == nil then
		maxRounds = BATTLE.maxRounds
	end
	local guard = 0
	while not b.over and guard < maxRounds do
		stepBattle(b)
		guard += 1
	end
	return b.round
end
--[[
	*
	 * Losses the winning side inflicts on the loser after the battle, when the losing
	 * army is caught in the retreat. The browser build calls this `overrun`; the
	 * fraction is higher for cavalry-heavy winners and lower for a defender who never
	 * left the walls.
	 
]]
local function overrunLosses(b, cavShareOfWinner)
	local winner = if b.attackerWins then b.attacker else b.defender
	local loser = if b.attackerWins then b.defender else b.attacker
	local base = 0.12 + 0.18 * cavShareOfWinner
	return applyCasualties(loser, 1, base) + applyCasualties(loser, 0, base * 0.5) + applyCasualties(loser, 2, base * 0.5)
end
--* A compact human-readable summary, used in reports and in the HUD. 
local function battleSummary(b)
	local winner = if b.attackerWins then b.attacker else b.defender
	local loser = if b.attackerWins then b.defender else b.attacker
	return string.format("round %d: realm %d broke realm %d, %d vs %d men lost", b.round, winner.realm, loser.realm, b.attacker.casualties, b.defender.casualties)
end
return {
	startBattle = startBattle,
	cloneSide = cloneSide,
	sideStrength = sideStrength,
	compileSide = compileSide,
	stepBattle = stepBattle,
	runBattle = runBattle,
	overrunLosses = overrunLosses,
	battleSummary = battleSummary,
	BATTLE = BATTLE,
	FRONT_LINES = FRONT_LINES,
}
