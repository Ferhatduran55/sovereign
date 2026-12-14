-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Remote channel definitions.
	 *
	 * Every client-to-server message is validated before it reaches the simulation:
	 * Luau's type system disappears at the RemoteEvent boundary, so a client can
	 * send any table shape it likes and a server that trusts the arguments is a
	 * server that can be crashed by a modified client.
	 
]]
local provinceOf = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "world").provinceOf
local _session = TS.import(script, game:GetService("ServerScriptService"), "server", "session")
local castVote = _session.castVote
local realmOfPlayer = _session.realmOfPlayer
local SPEEDS = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "clock").SPEEDS
local borderRealms = TS.import(script, game:GetService("ServerStorage"), "engine", "fog").borderRealms
local _lobby = TS.import(script, game:GetService("ServerScriptService"), "server", "lobby")
local canStart = _lobby.canStart
local winner = _lobby.winner
local CHANNEL = "SovereignRemotes"
local function installRemotes()
	local existing = game:GetService("ReplicatedStorage"):FindFirstChild(CHANNEL)
	local folder = if existing ~= nil then existing else Instance.new("Folder")
	if folder.Name ~= CHANNEL then
		folder.Name = CHANNEL
	end
	folder.Parent = game:GetService("ReplicatedStorage")
	local make = function(name)
		local found = folder:FindFirstChild(name)
		if found ~= nil then
			return found
		end
		local event = Instance.new("RemoteEvent")
		event.Name = name
		event.Parent = folder
		return event
	end
	return {
		requestSpeed = make("RequestSpeed"),
		requestHash = make("RequestHash"),
		hashReply = make("HashReply"),
		worldFrame = make("WorldFrame"),
		requestOrder = make("RequestOrder"),
		orderReply = make("OrderReply"),
		requestDiplomacy = make("RequestDiplomacy"),
		diplomacyReply = make("DiplomacyReply"),
		assignment = make("Assignment"),
		requestLobby = make("RequestLobby"),
		lobbyUpdate = make("LobbyUpdate"),
	}
end
--[[
	*
	 * Sends a compact world frame. Only public facts travel: realm gold is secret,
	 * province prosperity is not. The client never receives another realm's
	 * treasury, and it never receives a province it cannot see.
	 
]]
--[[
	*
	 * Sends the world to every player, filtered to what each one may see.
	 *
	 * Per-player rather than broadcast-and-let-the-client-hide-it. Roblox replicates what
	 * the server sends: a province in a FireAllClients payload is readable by every client,
	 * so "hidden" terrain is not hidden at all. Building one frame per player is more work
	 * and is the only version that is actually a fog of war.
	 *
	 * `viewer` is the realm the frame is for, or -1 for a spectator. A spectator sees the
	 * map's shape — who owns what — but no armies, because an unowned player should not be
	 * a free intelligence service for whoever is in the call with them.
	 
]]
local kindCode, terrainCode, armySize, stanceCode
local function sendWorldFrame(remotes, world, player, viewer)
	local realms = {}
	for _, r in world.realms do
		-- id, alive, province count, stability, prestige. Gold is deliberately absent.
		local _id = r.id
		local _arg1 = if r.alive then 1 else 0
		local _arg2 = #r.provinces
		local _stability = r.stability
		local _prestige = r.prestige
		-- ▼ Array.push ▼
		table.insert(realms, _id)
		table.insert(realms, _arg1)
		table.insert(realms, _arg2)
		table.insert(realms, _stability)
		table.insert(realms, _prestige)
		-- ▲ Array.push ▲
	end
	local provinces = {}
	for _, p in world.provinces do
		local _condition = viewer >= 0
		if _condition then
			local _visibleTo = p.visibleTo
			local _viewer = viewer
			_condition = (table.find(_visibleTo, _viewer) or 0) - 1 >= 0
		end
		local sees = _condition
		-- An unseen province still travels, but only its bare identity: the client needs it
		-- to draw the map's shape. Owner, prosperity and population are replaced with -1,
		-- and the client renders anything with owner -1 as fog. `kind` and `terrain` stay
		-- because they are the map's geography, which every player can see from the world
		-- map in the browser build too.
		if not sees then
			local _id = p.id
			local _x = p.x
			local _z = p.z
			local _arg6 = kindCode(p.kind)
			local _arg7 = terrainCode(p.terrain)
			-- ▼ Array.push ▼
			table.insert(provinces, _id)
			table.insert(provinces, -1)
			table.insert(provinces, _x)
			table.insert(provinces, _z)
			table.insert(provinces, -1)
			table.insert(provinces, -1)
			table.insert(provinces, _arg6)
			table.insert(provinces, _arg7)
			-- ▲ Array.push ▲
			continue
		end
		local _id = p.id
		local _realm = p.realm
		local _x = p.x
		local _z = p.z
		local _arg4 = math.floor(p.prosperity)
		local _arg5 = math.floor(p.population / 100)
		local _arg6 = kindCode(p.kind)
		local _arg7 = terrainCode(p.terrain)
		-- ▼ Array.push ▼
		table.insert(provinces, _id)
		table.insert(provinces, _realm)
		table.insert(provinces, _x)
		table.insert(provinces, _z)
		table.insert(provinces, _arg4)
		table.insert(provinces, _arg5)
		table.insert(provinces, _arg6)
		table.insert(provinces, _arg7)
		-- ▲ Array.push ▲
	end
	local armies = {}
	for _, a in world.armies do
		if viewer >= 0 then
			if a.owner ~= viewer then
				local p = provinceOf(world, a.province)
				local _condition = p == nil
				if not _condition then
					local _visibleTo = p.visibleTo
					local _viewer = viewer
					_condition = (table.find(_visibleTo, _viewer) or 0) - 1 < 0
				end
				if _condition then
					continue
				end
			end
		else
			-- A spectator sees no armies at all.
			continue
		end
		local _id = a.id
		local _owner = a.owner
		local _province = a.province
		local _x = a.x
		local _z = a.z
		local _destination = a.destination
		local _arg6 = armySize(a)
		local _arg7 = stanceCode(a.stance)
		local _battle = a.battle
		local _siege = a.siege
		local _arg10 = math.floor(a.morale * 100)
		-- ▼ Array.push ▼
		table.insert(armies, _id)
		table.insert(armies, _owner)
		table.insert(armies, _province)
		table.insert(armies, _x)
		table.insert(armies, _z)
		table.insert(armies, _destination)
		table.insert(armies, _arg6)
		table.insert(armies, _arg7)
		table.insert(armies, _battle)
		table.insert(armies, _siege)
		table.insert(armies, _arg10)
		-- ▲ Array.push ▲
	end
	-- Wars are public: every realm knows when two realms are fighting, the same way every
	-- court in Europe knew. Only the belligerents' details are private.
	local wars = {}
	for _, war in world.wars do
		local _a = war.a
		local _b = war.b
		local _startedYear = war.startedYear
		-- ▼ Array.push ▼
		table.insert(wars, _a)
		table.insert(wars, _b)
		table.insert(wars, _startedYear)
		-- ▲ Array.push ▲
	end
	-- Whose border the viewer actually touches. Sent per player rather than derived on the
	-- client because the client does not have the adjacency graph, and because a war list
	-- built from "every realm I can name" is a list that offers wars the server refuses.
	local borders = {}
	if viewer >= 0 then
		for _, r in borderRealms(world, viewer) do
			table.insert(borders, r)
		end
	end
	remotes.worldFrame:FireClient(player, world.tick, world.paused, world.speed, realms, provinces, armies, wars, borders, world.startYear)
end
--* Sends each player the frame for their own realm. 
local function broadcastWorld(remotes, world, players, session)
	for _, player in players do
		local viewer = realmOfPlayer(session, player)
		sendWorldFrame(remotes, world, player, viewer)
	end
end
--[[
	*
	 * Province kind as a byte.
	 *
	 * The frame is a flat number array rather than a table of tables because it is sent
	 * four times a second to every player; a 464-province world as numbers costs a few
	 * kilobytes, the same data as nested tables costs four times that in Roblox's
	 * serialisation and allocates 464 tables per frame.
	 
]]
function kindCode(kind)
	if kind == "city" then
		return 1
	end
	if kind == "castle" then
		return 2
	end
	if kind == "village" then
		return 3
	end
	return 0
end
function terrainCode(terrain)
	if terrain == "plain" then
		return 1
	end
	if terrain == "hill" then
		return 2
	end
	if terrain == "mountain" then
		return 3
	end
	if terrain == "desert" then
		return 4
	end
	if terrain == "forest" then
		return 5
	end
	if terrain == "swamp" then
		return 6
	end
	return 0
end
function stanceCode(stance)
	if stance == "march" then
		return 1
	end
	if stance == "camp" then
		return 2
	end
	if stance == "siege" then
		return 3
	end
	if stance == "battle" then
		return 4
	end
	if stance == "rout" then
		return 5
	end
	if stance == "defend" then
		return 6
	end
	if stance == "raid" then
		return 7
	end
	return 0
end
function armySize(a)
	local total = 0
	for _, slot in a.slots do
		total += slot.count
	end
	return total
end
--[[
	*
	 * Validates and applies a client's march order.
	 *
	 * Everything here is untrusted. A modified client can send any numbers it likes, so
	 * each field is range-checked against the world rather than against the client's
	 * claims, and the reply tells the player *why* an order was refused instead of
	 * silently ignoring it — a strategy game whose orders vanish without explanation is
	 * indistinguishable from one that is broken.
	 
]]
local NO_ARMY = "no such army"
local NOT_YOURS = "that army is not yours"
local NO_PROVINCE = "no such province"
local ENGAGED = "that army is fighting"
local ROUTING = "that army is routing"
--[[
	*
	 * Parses a client's order payload into a request, or returns an error string.
	 *
	 * Luau's `type` is checked before every field because `0 / 0` and `"12"` both arrive
	 * happily from a modified client and would otherwise poison the simulation with NaN
	 * or a string in a numeric slot.
	 
]]
local typeIs
local function parseOrder(world, payload)
	if not typeIs(payload, "table") then
		return "malformed order"
	end
	local args = payload
	local armyId = args[1]
	local provinceId = args[2]
	if not typeIs(armyId, "number") or not typeIs(provinceId, "number") then
		return "malformed order"
	end
	local aid = armyId
	local pid = provinceId
	if aid ~= math.floor(aid) or pid ~= math.floor(pid) then
		return "malformed order"
	end
	if aid < 0 or pid < 0 then
		return "malformed order"
	end
	local found = false
	for _, a in world.armies do
		if a.id == aid then
			found = true
			break
		end
	end
	if not found then
		return NO_ARMY
	end
	if pid >= #world.provinces then
		return NO_PROVINCE
	end
	return {
		armyId = aid,
		provinceId = pid,
	}
end
--* True when an order may be executed right now. Separated so the smoke can test it. 
local armyById
local function validateOrder(world, realmId, order)
	local army = armyById(world, order.armyId)
	if army == nil then
		return NO_ARMY
	end
	if army.owner ~= realmId then
		return NOT_YOURS
	end
	if army.battle >= 0 then
		return ENGAGED
	end
	if army.siege >= 0 then
		return ENGAGED
	end
	if army.stance == "rout" then
		return ROUTING
	end
	if order.provinceId >= #world.provinces then
		return NO_PROVINCE
	end
	return nil
end
function armyById(world, id)
	for _, a in world.armies do
		if a.id == id then
			return a
		end
	end
	return nil
end
--[[
	*
	 * Applies a validated order: the army marches on the province.
	 *
	 * The path is a straight leg to the province centre. Routing it over the road network
	 * would look better on a map with roads drawn on it and is the next thing to do here;
	 * a straight line is honest about what the movement model currently supports.
	 
]]
local function applyOrder(world, order)
	local army = armyById(world, order.armyId)
	if army == nil then
		return nil
	end
	local p = world.provinces[order.provinceId + 1]
	if p == nil then
		return nil
	end
	army.destination = p.id
	army.stance = "march"
	army.order = {
		kind = "defend",
		province = p.id,
		army = -1,
	}
	army.path = { {
		x = p.x,
		z = p.z,
	} }
end
function typeIs(value, kind)
	local _value = value
	return typeof(_value) == kind
end
--[[
	*
	 * The full order path: parse, validate, apply, and a message for the player.
	 *
	 * Folded into one function so the server's handler and the play gate exercise the same
	 * sequence of checks. When these were three separate calls in the handler, the gate
	 * tested a copy of the sequence rather than the real one, and the copy drifted.
	 
]]
local function applyOrderChecked(world, realm, payload)
	local parsed = parseOrder(world, payload)
	if typeof(parsed) == "string" then
		return {
			ok = false,
			reason = parsed,
		}
	end
	local order = parsed
	local problem = validateOrder(world, realm, order)
	if problem ~= nil then
		return {
			ok = false,
			reason = problem,
		}
	end
	applyOrder(world, order)
	return {
		ok = true,
		reason = "marching",
	}
end
--[[
	*
	 * Applies a speed vote and returns the speed the world now runs at, or undefined when
	 * the requested speed is not on the ladder.
	 *
	 * Speed is a *vote* rather than a command because a Roblox server hosts several
	 * players. A player who sets 32x would otherwise be deciding, for everyone, that the
	 * war happens in the next four seconds.
	 
]]
local function applySpeedVote(session, world, player, requested)
	-- 0 means paused and is always a legal vote. Anything else must be on the ladder:
	-- a client that asks for 500x gets nowhere, and a client that asks for 0.5 gets
	-- nowhere either, because the frame rate of a strategy game is not a free variable.
	if requested ~= 0 then
		local allowed = false
		for _, s in SPEEDS do
			if s == requested then
				allowed = true
			end
		end
		if not allowed then
			return nil
		end
	end
	local applied = castVote(session, player, requested)
	world.speed = applied
	world.paused = applied == 0
	return applied
end
--* A parsed diplomacy request. 
--[[
	*
	 * Parses a diplomacy payload into a request, or returns a reason string.
	 *
	 * The kind is checked against a whitelist rather than used as a table key: a modified
	 * client sending `kind = "constructor"` or a table is a real thing that happens, and a
	 * server that dispatches on an unvalidated string is a server with a bug that reads as
	 * a crash.
	 
]]
local function parseDiplomacy(world, payload)
	if not typeIs(payload, "table") then
		return "malformed request"
	end
	local args = payload
	local kind = args[1]
	local target = args[2]
	if not typeIs(kind, "string") then
		return "malformed request"
	end
	if not typeIs(target, "number") then
		return "malformed request"
	end
	local t = target
	if t ~= math.floor(t) or t < 0 or t >= #world.realms then
		return "no such realm"
	end
	local k = kind
	if k ~= "war" and k ~= "peace" and k ~= "accept" then
		return "unknown request"
	end
	return {
		kind = k,
		target = t,
	}
end
--[[
	*
	 * The lobby as every client may see it.
	 *
	 * Proposals travel as flat pairs `(realm, year)` rather than as player names, for the
	 * same reason the world frame does: the client needs to draw a vote tally, and who voted
	 * for what is already public in the lobby panel. A player's UserId never leaves the
	 * server.
	 
]]
local function lobbySnapshot(lobby, session, claimed, playerCount)
	local proposals = {}
	for _, p in lobby.proposals do
		local realm = realmOfPlayer(session, p.player)
		if realm >= 0 then
			local _year = p.year
			-- ▼ Array.push ▼
			table.insert(proposals, realm)
			table.insert(proposals, _year)
			-- ▲ Array.push ▲
		end
	end
	local lead = winner(lobby)
	return {
		phase = lobby.phase,
		proposals = proposals,
		leadingYear = if lead == nil then -1 else lead,
		chosenYear = lobby.chosenYear,
		canStart = canStart(lobby, claimed),
		hostRealm = if lobby.host ~= nil then realmOfPlayer(session, lobby.host) else -1,
		playerCount = playerCount,
		claimedCount = claimed,
	}
end
return {
	installRemotes = installRemotes,
	sendWorldFrame = sendWorldFrame,
	broadcastWorld = broadcastWorld,
	kindCode = kindCode,
	terrainCode = terrainCode,
	stanceCode = stanceCode,
	parseOrder = parseOrder,
	validateOrder = validateOrder,
	armyById = armyById,
	applyOrder = applyOrder,
	applyOrderChecked = applyOrderChecked,
	applySpeedVote = applySpeedVote,
	parseDiplomacy = parseDiplomacy,
	lobbySnapshot = lobbySnapshot,
}
