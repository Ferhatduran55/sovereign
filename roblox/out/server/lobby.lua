-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * The lobby: who is playing, what year it is, and when the match begins.
	 *
	 * A Roblox server is already running when a player joins, so "before the game" does not
	 * exist on the server -- it has to be constructed. This module is that construction: a
	 * world is generated but *not stepped* until the lobby closes, players claim realms in
	 * the meantime, and the year is chosen by vote rather than by the first player to click.
	 *
	 * Three rules, each of which exists because the obvious alternative is worse:
	 *
	 * **The year is a vote, and the majority wins.** A host who sets the year unilaterally
	 * turns every other player into a passenger for the one decision that shapes the whole
	 * match. Each player proposes one year; the year with the most proposals wins, ties go to
	 * the *earlier* year so a tie cannot be broken by whoever voted last.
	 *
	 * **Nobody can start a match alone unless they are alone.** A player with three others
	 * waiting cannot press start. The rule is "every claimed realm has proposed a year", so
	 * a lobby of one starts at once and a lobby of four needs four proposals. That is also
	 * what makes the vote mean something: a proposal that could be bypassed is a poll, not a
	 * decision.
	 *
	 * **The lobby is not a separate scene.** There is no second place file and no teleport.
	 * The board is already generated and drawn behind the lobby panel, fogged, so a player
	 * choosing 1450 can see the world they are about to fight over. Building a real lobby
	 * screen would have meant a second camera, a second replication path, and a loading
	 * discontinuity for a decision that takes ten seconds.
	 
]]
local _clock = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "clock")
local MAX_START_YEAR = _clock.MAX_START_YEAR
local MIN_START_YEAR = _clock.MIN_START_YEAR
local function newLobby()
	return {
		phase = "open",
		proposals = {},
		chosenYear = MIN_START_YEAR,
		host = nil,
	}
end
--[[
	*
	 * Records a player's year.
	 *
	 * Returns the year actually stored, or `undefined` when the request is out of range.
	 * The range check is not decoration: the year index drives technology eras and a value
	 * outside `0..2026` would index past the end of the era table, which is a server crash
	 * triggered by a remote event.
	 
]]
local function propose(lobby, player, year)
	if lobby.phase ~= "open" then
		return nil
	end
	local _year = year
	if typeof(_year) ~= "number" then
		return nil
	end
	if year ~= math.floor(year) then
		return nil
	end
	if year < MIN_START_YEAR or year > MAX_START_YEAR then
		return nil
	end
	for _, p in lobby.proposals do
		if p.player == player then
			p.year = year
			return year
		end
	end
	local _proposals = lobby.proposals
	local _arg0 = {
		player = player,
		year = year,
	}
	table.insert(_proposals, _arg0)
	return year
end
--* Drops a player's proposal when they leave, so a departed player cannot hold the vote. 
local function withdraw(lobby, player)
	local kept = {}
	for _, p in lobby.proposals do
		if p.player ~= player then
			table.insert(kept, p)
		end
	end
	lobby.proposals = kept
	if lobby.host == player then
		lobby.host = nil
	end
end
--[[
	*
	 * The winning year, or `undefined` when nobody has proposed one.
	 *
	 * Ties resolve to the earlier year. That is a deliberate arbitrary rule: the alternative,
	 * "the first proposal wins", hands the decision to whoever clicked first, and "the latest
	 * year wins" makes every close vote drift toward the end of the timeline. The earliest is
	 * the only tie-break that is stable, explainable, and does not favour a voter.
	 
]]
local function winner(lobby)
	if #lobby.proposals == 0 then
		return nil
	end
	local counts = {}
	for _, p in lobby.proposals do
		local _exp = p.year
		local _year = p.year
		local _condition = counts[_year]
		if _condition == nil then
			_condition = 0
		end
		counts[_exp] = _condition + 1
	end
	local bestYear = -1
	local bestCount = -1
	for year, count in counts do
		if count > bestCount or (count == bestCount and year < bestYear) then
			bestYear = year
			bestCount = count
		end
	end
	return if bestYear >= 0 then bestYear else nil
end
--[[
	*
	 * Whether the match may start.
	 *
	 * `claimed` is how many players hold a realm. The rule is that every one of them has
	 * proposed a year: a player who is still choosing is a player the match should wait for.
	 
]]
local function canStart(lobby, claimed)
	if lobby.phase ~= "open" then
		return false
	end
	if claimed <= 0 then
		return false
	end
	if claimed == 1 then
		return #lobby.proposals >= 1
	end
	return #lobby.proposals >= claimed
end
--[[
	*
	 * Closes the lobby and fixes the year.
	 *
	 * Returns the chosen year, or `undefined` if it cannot start yet. The phase moves to
	 * `starting` rather than straight to `playing`: the world has to be built for the chosen
	 * year before the campaign loop may step it, and a frame sent in the gap would show a
	 * board whose technology is still the placeholder era.
	 
]]
local function close(lobby)
	if lobby.phase ~= "open" then
		return nil
	end
	local year = winner(lobby)
	if year == nil then
		return nil
	end
	lobby.phase = "starting"
	lobby.chosenYear = year
	return year
end
--* Called once the world exists for `chosenYear`, so the loop may step it. 
local function begin(lobby)
	lobby.phase = "playing"
end
--[[
	*
	 * The era a year belongs to.
	 *
	 * Eras are not cosmetic: they decide which unit a realm can raise and how much a province
	 * is worth. A game that runs from 0 to 2026 without changing anything would be a game
	 * about 1200 that happens to display a different date.
	 
]]
--[[
	*
	 * The six eras, as year ranges.
	 *
	 * Boundaries are the conventional ones a player will recognise rather than precise
	 * historical dates: the point is that a player who picks 1500 and a player who picks 1700
	 * are in different worlds, not that the boundary is defensible to a historian.
	 
]]
local ERAS = { {
	id = "iron",
	name = "Iron Age",
	from = 0,
	untilYear = 500,
	population = 0.45,
	prosperity = 0.5,
	arms = 0.55,
	siege = false,
}, {
	id = "classical",
	name = "Classical",
	from = 500,
	untilYear = 1000,
	population = 0.7,
	prosperity = 0.72,
	arms = 0.75,
	siege = true,
}, {
	id = "medieval",
	name = "Medieval",
	from = 1000,
	untilYear = 1450,
	population = 1,
	prosperity = 1,
	arms = 1,
	siege = true,
}, {
	id = "gunpowder",
	name = "Gunpowder",
	from = 1450,
	untilYear = 1750,
	population = 1.3,
	prosperity = 1.35,
	arms = 1.3,
	siege = true,
}, {
	id = "industrial",
	name = "Industrial",
	from = 1750,
	untilYear = 1914,
	population = 1.9,
	prosperity = 1.9,
	arms = 1.75,
	siege = true,
}, {
	id = "modern",
	name = "Modern",
	from = 1914,
	untilYear = MAX_START_YEAR + 1,
	population = 2.8,
	prosperity = 2.7,
	arms = 2.4,
	siege = true,
} }
--* The era a year belongs to. Clamped, so an out-of-range year can never index past the end. 
local function eraOf(year)
	if year <= ERAS[1].from then
		return ERAS[1]
	end
	for _, era in ERAS do
		if year >= era.from and year < era.untilYear then
			return era
		end
	end
	return ERAS[#ERAS]
end
--[[
	*
	 * Applies an era's numbers to a freshly placed world.
	 *
	 * Called once, after `placeRealms` and before the first tick, for two reasons. It is
	 * cheaper than teaching every economy formula about eras; and it is honest, because an
	 * era's effect on a province is exactly "this ground supports this many people now", which
	 * is a multiplication on the numbers the province already has.
	 *
	 * Population scales both the pool and its cap; prosperity scales the tax base. `arms` is
	 * applied in combat rather than here, because it is a property of armies and armies are
	 * raised later.
	 
]]
local function applyEra(world, era)
	for _, p in world.provinces do
		p.population = math.max(60, p.population * era.population)
		p.prosperity = math.min(100, p.prosperity * era.prosperity)
	end
	for _, r in world.realms do
		r.manpowerMax = math.max(500, r.manpowerMax * era.population)
		r.manpower = r.manpowerMax
		r.gold = r.gold * era.prosperity
	end
end
return {
	newLobby = newLobby,
	propose = propose,
	withdraw = withdraw,
	winner = winner,
	canStart = canStart,
	close = close,
	begin = begin,
	eraOf = eraOf,
	applyEra = applyEra,
	ERAS = ERAS,
}
