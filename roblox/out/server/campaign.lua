-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Server-side campaign loop.
	 *
	 * One authoritative simulation per server, stepped on a fixed 10 Hz clock, with
	 * player commands entering through RemoteEvents and world state leaving through
	 * a deliberately filtered replication stream. The structure mirrors the browser
	 * build's worker/main-thread split — one owner of state, everyone else applies
	 * deltas — but uses Roblox's own scheduling and transport.
	 *
	 * Timing. `task.wait` is not accurate enough to hold 10 Hz: it wakes on the next
	 * engine step, which under load can be 33 ms or more. So the loop accumulates
	 * elapsed time from `os.clock` and runs as many ticks as 100 ms of wall time
	 * bought, capped so a hitch does not freeze the server trying to catch up. The
	 * simulation itself is entirely tick-indexed, so a late tick produces the same
	 * world as an on-time one.
	 
]]
local _clock = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "clock")
local SPEEDS = _clock.SPEEDS
local TICKS_PER_DAY = _clock.TICKS_PER_DAY
local TICK_MS = _clock.TICK_MS
local Rng = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "math").Rng
local advanceDay = TS.import(script, game:GetService("ServerStorage"), "engine", "world").advanceDay
local yearOfTick = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "world").yearOfTick
local assertDefinitions = TS.import(script, game:GetService("ReplicatedStorage"), "data", "registry").assertDefinitions
local _campaign = TS.import(script, game:GetService("ServerStorage"), "engine", "ai", "campaign")
local isDecisionTick = _campaign.isDecisionTick
local stepAi = _campaign.stepAi
local advanceArmies = TS.import(script, game:GetService("ServerStorage"), "engine", "army", "day").advanceArmies
--* How many months of AI decisions the server keeps for the chronicle. 
local DECISION_LOG_LIMIT = 400
--* Guard against a server that stalls and then tries to simulate an hour. 
local MAX_CATCHUP_TICKS = 20
--* How often the client is told the world changed, in seconds. 
local REPLICATE_EVERY = 0.25
--[[
	*
	 * The parts of a campaign that are not the world.
	 *
	 * Battles and sieges live here rather than in `WorldState` for two reasons: they are
	 * big (a battle carries two full rosters plus per-line state) and they are transient
	 * (a battle lasts days, a world lasts centuries). Keeping them out of the save also
	 * means a save taken mid-battle does not have to serialise a half-fought battle, which
	 * is the kind of thing that produces a campaign that cannot be loaded.
	 
]]
local function newRuntime()
	return {
		battles = {},
		sieges = {},
		nextIds = {
			battle = 1,
			siege = 1,
		},
		decisions = {},
		lastReport = nil,
	}
end
--[[
	*
	 * Starts the loop. `onReplicate` is called at most four times a second with the
	 * world; the transport layer decides how much of it a given player may see.
	 
]]
local step
local function startCampaign(world, onReplicate, humanRealms)
	assertDefinitions()
	if #world.realms < 2 then
		-- A world with fewer than two realms is over before it starts; `step()` would
		-- end the campaign on its first tick. This is a boot error, not a game state.
		error(`campaign needs a populated world, got {#world.realms} realms`)
	end
	local stopped = false
	local accumulator = 0
	local replicateClock = 0
	local runtime = newRuntime()
	local loop = {
		world = world,
		runtime = runtime,
		running = true,
		stop = function(self)
			stopped = true
		end,
	}
	task.spawn(function()
		local last = os.clock()
		while not stopped do
			local now = os.clock()
			local dt = now - last
			last = now
			if world.paused then
				accumulator = 0
			else
				accumulator += dt
				local tickSeconds = TICK_MS / 1000 / world.speed
				local budget = 0
				while accumulator >= tickSeconds and budget < MAX_CATCHUP_TICKS do
					accumulator -= tickSeconds
					budget += 1
					step(world, runtime, humanRealms())
				end
				if budget == MAX_CATCHUP_TICKS then
					accumulator = 0
				end
			end
			replicateClock += dt
			if replicateClock >= REPLICATE_EVERY then
				replicateClock = 0
				onReplicate(world)
			end
			task.wait(0.03)
		end
		loop.running = false
	end)
	return loop
end
--[[
	*
	 * One simulation tick. Exported so tests can step without a scheduler.
	 *
	 * The day boundary is where the game actually happens, and the order inside it is
	 * the game's rules: the AI decides once a month, then the economy settles, then the
	 * armies march and fight on the outcome. Running the AI *before* the day's economy
	 * means a realm decides with yesterday's treasury, which is what a real war council
	 * does — it does not know what today's harvest will bring.
	 
]]
local trimLog
function step(world, runtime, humanRealms)
	if runtime == nil then
		runtime = newRuntime()
	end
	if humanRealms == nil then
		humanRealms = {}
	end
	world.tick += 1
	if isDecisionTick(world.tick) then
		stepAi(world, humanRealms, runtime.decisions)
		trimLog(runtime.decisions, DECISION_LOG_LIMIT)
	end
	if world.tick % TICKS_PER_DAY == 0 then
		advanceDay(world)
		runtime.lastReport = advanceArmies(world, runtime.battles, runtime.sieges, runtime.nextIds)
	end
	if world.endedYear == 0 and world.aliveRealms <= 1 then
		world.endedYear = yearOfTick(world.tick)
		world.victory = "sovereignty"
		world.paused = true
	end
end
--[[
	*
	 * Drops the oldest entries once a log passes its limit.
	 *
	 * Kept as a helper because the obvious version — a `while` popping index 0 — is O(n)
	 * per pop in Luau and this runs every month for the life of a campaign.
	 
]]
function trimLog(log, limit)
	local overflow = #log - limit
	if overflow <= 0 then
		return nil
	end
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < limit) then
				break
			end
			log[i + 1] = log[i + overflow + 1]
		end
	end
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < overflow) then
				break
			end
			log[#log] = nil
		end
	end
end
--* Sets speed from a client request, clamped to the allowed ladder. 
local function setSpeed(world, requested)
	for _, s in SPEEDS do
		if s == requested then
			world.speed = s
			return true
		end
	end
	return false
end
--* Deterministic state fingerprint: the same seed and ticks give the same value. 
local function worldHash(world)
	local rng = Rng.new(world.seed)
	local h = 2166136261
	local push = function(v)
		h = bit32.bxor(h, (math.floor(v) % 4294967296))
		h = (h * 16777619) % 4294967296
	end
	push(world.tick)
	push(#world.provinces)
	push(#world.realms)
	for _, p in world.provinces do
		push(p.realm)
		push(p.prosperity * 1000)
		push(p.population)
	end
	for _, r in world.realms do
		push(r.gold)
		push(r.manpower)
	end
	return h
end
return {
	newRuntime = newRuntime,
	startCampaign = startCampaign,
	step = step,
	trimLog = trimLog,
	setSpeed = setSpeed,
	worldHash = worldHash,
}
