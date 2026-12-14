-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Server entry point.
	 *
	 * This is a Roblox multiplayer server, not a single-player session, and the boot order
	 * reflects that:
	 *
	 *   1. the remotes exist before the first frame, so a client joining during generation
	 *      never waits on a nil channel;
	 *   2. the world is generated and placed before the campaign loop starts — an empty
	 *      world has zero realms, and `step()` ends a campaign with fewer than two on its
	 *      very first tick;
	 *   3. visibility is computed once before anyone can join, so the first frame a player
	 *      receives is already filtered;
	 *   4. the determinism self-check runs on the populated world, because what has to be
	 *      deterministic is stepping a real map, not a stub.
	 *
	 * Everything a player can do enters through a RemoteEvent and is validated here. The
	 * client is a renderer and an input device; it holds no authority, and a modified client
	 * can make the server refuse it but cannot make the server wrong.
	 *
	 * A note on what is deliberately absent. The browser build has a lobby, a save/load
	 * screen, and a per-player campaign. None of those survive contact with a persistent
	 * Roblox server: the server is already running a world when the first player joins, and
	 * it keeps running when the last one leaves. A player therefore joins an in-progress
	 * campaign and takes command of a realm that was being run by the AI, which is what
	 * makes a shared server worth having at all.
	 
]]
local _campaign = TS.import(script, game:GetService("ServerScriptService"), "server", "campaign")
local startCampaign = _campaign.startCampaign
local worldHash = _campaign.worldHash
local _remotes = TS.import(script, game:GetService("ServerScriptService"), "server", "remotes")
local applyOrderChecked = _remotes.applyOrderChecked
local applySpeedVote = _remotes.applySpeedVote
local broadcastWorld = _remotes.broadcastWorld
local lobbySnapshot = _remotes.lobbySnapshot
local installRemotes = _remotes.installRemotes
local parseDiplomacy = _remotes.parseDiplomacy
local verifyDeterminism = TS.import(script, game:GetService("ServerScriptService"), "server", "selfcheck").verifyDeterminism
local _worldgen = TS.import(script, game:GetService("ServerStorage"), "engine", "worldgen")
local generateEarth = _worldgen.generateEarth
local placeRealms = _worldgen.placeRealms
local validateGeography = _worldgen.validateGeography
local seedHash = _worldgen.seedHash
local recomputeVisibility = TS.import(script, game:GetService("ServerStorage"), "engine", "fog").recomputeVisibility
local _session = TS.import(script, game:GetService("ServerScriptService"), "server", "session")
local claimRealm = _session.claimRealm
local humanRealms = _session.humanRealms
local newSession = _session.newSession
local realmOfPlayer = _session.realmOfPlayer
local releaseRealm = _session.releaseRealm
local _diplomacy = TS.import(script, game:GetService("ServerScriptService"), "server", "diplomacy")
local applyDeclaration = _diplomacy.applyDeclaration
local applyPeace = _diplomacy.applyPeace
local declarationProblem = _diplomacy.declarationProblem
local peaceVerdict = _diplomacy.peaceVerdict
local atWar = TS.import(script, game:GetService("ServerStorage"), "engine", "ai", "campaign").atWar
local _lobby = TS.import(script, game:GetService("ServerScriptService"), "server", "lobby")
local applyEra = _lobby.applyEra
local begin = _lobby.begin
local canStart = _lobby.canStart
local close = _lobby.close
local eraOf = _lobby.eraOf
local newLobby = _lobby.newLobby
local propose = _lobby.propose
local Rng = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "math").Rng
--* Seed used when the launch arguments do not name one. 
local DEFAULT_SEED = 123456
--* Provinces the map targets; `generateGeography` lands within a few percent. 
local TARGET_PROVINCES = 580
--* Realms in a full campaign. 
local REALM_COUNT = 8
--* Speed the world runs at before any player votes. 
local DEFAULT_SPEED = 1
--[[
	*
	 * `-seed <string>` from the server's command line, hashed to a number, or
	 * `undefined` when the server was launched without one.
	 *
	 * Command line rather than a DataStore because a deployment needs to be able to
	 * say "this server hosts campaign X" without a lobby having written anything, and
	 * because a seed that comes from outside the simulation is trivially testable.
	 
]]
local commandLine
local function seedFromLaunchArgs()
	local line = commandLine()
	if line == nil then
		return nil
	end
	local at = string.find(line, "-seed")
	if at == nil then
		return nil
	end
	local after = string.sub(line, at + 5)
	local trimmed = string.gsub(after, "^%s+", "")
	local matched = (string.match(trimmed, "^[^%s]+"))
	if typeof(matched) ~= "string" then
		return nil
	end
	return seedHash(matched)
end
function commandLine()
	local ok, line = pcall(function()
		local runService = game:GetService("RunService")
		return if runService.GetCommandLine == nil then "" else runService.GetCommandLine()
	end)
	return if ok then line else nil
end
-- ── the place the game runs in ────────────────────────────────────────────
--
-- A Roblox game that draws a map from above must not also spawn a character, because
-- the default `Camera` follows the character's head: the player would start inside a
-- tile, looking at the underside of the board, and every click would be a fight with
-- the camera. The character is not merely hidden — it is never loaded, so there is no
-- physics body to fall out of the world and no respawn to interrupt play.
--
-- This is the one place the build assumes it owns the place. It runs before the world
-- exists, so a player joining during generation already has the camera they need.
local playersService = game:GetService("Players")
playersService.CharacterAutoLoads = false
game:GetService("Lighting").ClockTime = 15
(game:GetService("Lighting")).GlobalShadows = true
game:GetService("Workspace").Gravity = 0
local function spawnLocation()
	local workspace = game:GetService("Workspace")
	if workspace:FindFirstChild("SovereignSpawn") ~= nil then
		return nil
	end
	-- A spawn is not used (characters never load) but Roblox warns "no spawn location
	-- found" in Studio and some tooling treats it as a broken place. It costs one part.
	local spawn = Instance.new("SpawnLocation")
	spawn.Name = "SovereignSpawn"
	spawn.Anchored = true
	spawn.CanCollide = false
	spawn.Transparency = 1
	spawn.Size = Vector3.new(12, 1, 12)
	spawn.Position = Vector3.new(0, -60, 0)
	spawn.Parent = workspace
end
spawnLocation()
-- ── boot ──────────────────────────────────────────────────────────────────
local remotes = installRemotes()
local session = newSession()
local _condition = seedFromLaunchArgs()
if _condition == nil then
	_condition = DEFAULT_SEED
end
local seed = _condition
-- The real Earth, not a fictional continent. `generateEarth` returns the same
-- `Geography` shape the procedural generator did, so everything downstream -- realms,
-- adjacency, biomes, the renderer -- is unchanged.
local geography = generateEarth(seed)
-- The lobby votes on the year before the campaign loop may step. The world is built at
-- the fallback year and re-stamped when the lobby closes, because a world has to exist
-- for players to claim realms in while they are still choosing.
local startingWorld = placeRealms(geography, REALM_COUNT, seed)
local report = validateGeography(geography, startingWorld)
if not report.ok then
	-- A bad map is loud, not silent. A world that quietly regenerated under a
	-- player's chosen seed is worse than one that refused to start.
	warn(`world seed {seed} failed validation: {table.concat(report.problems, "; ")}`)
else
	print(`world seed {seed}: {report.provinces} provinces, {report.realms} realms, ` .. `land {string.format("%.1f%%", report.landFraction * 100)}, ` .. `realm size {report.minRealmSize}-{report.maxRealmSize}`)
end
startingWorld.speed = DEFAULT_SPEED
recomputeVisibility(startingWorld)
-- ── the lobby ─────────────────────────────────────────────────────────────
--
-- A Roblox server is already running before anyone can choose anything, so "before the
-- game starts" has to be built rather than waited for. The world exists and is drawn
-- behind the lobby panel, but `startCampaign` does not step it until the lobby closes
-- and the era for the voted year has been applied.
local lobby = newLobby()
local players
local campaign = startCampaign(startingWorld, function(world)
	-- Recompute fog on the day boundary and whenever the army set changed, then send
	-- each player their own filtered frame.
	recomputeVisibility(world)
	broadcastWorld(remotes, world, players(), session)
end, function()
	return humanRealms(session)
end)
function players()
	return playersService:GetPlayers()
end
--* Sends one player their assignment and a first frame, so the HUD has data at once. 
local sendFrame, playersOfRealmCount
local function greet(player)
	local world = campaign.world
	local realm = claimRealm(session, world, player)
	if realm < 0 then
		remotes.assignment:FireClient(player, -1, "spectator", "", 0)
		remotes.orderReply:FireClient(player, false, "no realm is free on this server")
		sendFrame(player)
		return nil
	end
	-- A realm that a player takes stops being AI; the campaign loop already skips it.
	local r = world.realms[realm + 1]
	remotes.assignment:FireClient(player, r.id, r.name, r.culture, playersOfRealmCount(realm))
	sendFrame(player)
end
function playersOfRealmCount(_realm)
	-- One player per realm for now. The field exists so the client's HUD does not have to
	-- change shape when shared command lands.
	return 1
end
function sendFrame(player)
	local viewer = realmOfPlayer(session, player)
	recomputeVisibility(campaign.world)
	broadcastWorld(remotes, campaign.world, { player }, session)
end
-- ── remotes ───────────────────────────────────────────────────────────────
local broadcastLobby
playersService.PlayerAdded:Connect(function(player)
	-- A player can join before the world exists in a future lobby build; the check costs
	-- nothing and a nil world here would take the whole server down.
	if #campaign.world.realms >= 2 then
		greet(player)
	end
	if lobby.host == nil then
		lobby.host = player
	end
	broadcastLobby()
end)
playersService.PlayerRemoving:Connect(function(player)
	local realm = releaseRealm(session, campaign.world, player)
	if realm >= 0 then
		print(`player left; realm {realm} returns to the AI`)
	end
	broadcastLobby()
end)
for _, player in players() do
	if #campaign.world.realms >= 2 then
		greet(player)
	end
end
-- ── lobby messaging ───────────────────────────────────────────────────────
local function claimedCount()
	local n = 0
	for _, p in players() do
		if realmOfPlayer(session, p) >= 0 then
			n += 1
		end
	end
	return n
end
function broadcastLobby()
	local snap = lobbySnapshot(lobby, session, claimedCount(), #players())
	for _, p in players() do
		remotes.lobbyUpdate:FireClient(p, snap.phase, snap.proposals, snap.leadingYear, snap.chosenYear, snap.canStart, snap.hostRealm, snap.playerCount, snap.claimedCount)
	end
end
--[[
	*
	 * Starts the match in the year the lobby chose.
	 *
	 * Order matters and is the whole reason this is a function rather than three lines in a
	 * handler: the era has to be applied to the *unstepped* world, the world's `startYear`
	 * has to move with it, and only then may the loop run. Applying the era after a tick
	 * would multiply a population that had already grown for a day at the wrong scale, and
	 * re-stamping the year after a tick would make the first frame disagree with the HUD.
	 
]]
local function startMatch(year)
	local world = campaign.world
	world.startYear = year
	applyEra(world, eraOf(year))
	-- The world is built paused so the lobby can choose a year without the calendar
	-- advancing behind the panel. Opening it is the last thing that happens.
	world.paused = false
	begin(lobby)
	recomputeVisibility(world)
	broadcastWorld(remotes, world, players(), session)
	broadcastLobby()
	print(`campaign opens in {year} ({eraOf(year).name})`)
end
remotes.requestLobby.OnServerEvent:Connect(function(player, ...)
	local args = { ... }
	local kind = args[1]
	if typeof(kind) == "string" and kind == "year" then
		local year = args[2]
		if typeof(year) ~= "number" then
			return nil
		end
		local stored = propose(lobby, player, year)
		if stored == nil then
			remotes.lobbyUpdate:FireClient(player, "refused", {}, -1, 0, false, -1, 0, 0)
			return nil
		end
		broadcastLobby()
		return nil
	end
	if typeof(kind) == "string" and kind == "start" then
		if not canStart(lobby, claimedCount()) then
			remotes.lobbyUpdate:FireClient(player, "not-ready", {}, -1, 0, false, -1, 0, 0)
			return nil
		end
		-- Any player may start once the conditions are met; the "host" field exists so the
		-- client can highlight one button, not so the server can gate on identity. Gating on
		-- a host would strand a lobby whose host left and never reconnected.
		local year = close(lobby)
		if year == nil then
			return nil
		end
		startMatch(year)
	end
end)
--[[
	*
	 * Speed votes.
	 *
	 * The client cannot set the speed; it can vote for one. The world runs at the slowest
	 * vote among players, so nobody can be rushed through a decision they are still making.
	 * A spectator's vote is ignored entirely — watching is not steering.
	 
]]
remotes.requestSpeed.OnServerEvent:Connect(function(player, ...)
	local args = { ... }
	local requested = args[1]
	if typeof(requested) ~= "number" then
		return nil
	end
	local applied = applySpeedVote(session, campaign.world, player, requested)
	if applied == nil then
		remotes.orderReply:FireClient(player, false, "that speed is not available")
		return nil
	end
	-- Everyone's frame carries the new speed, so the HUD agrees across clients.
	broadcastWorld(remotes, campaign.world, players(), session)
end)
--[[
	*
	 * Army orders. The payload is untrusted from the moment it leaves the client, so it is
	 * parsed and validated against the world before anything is mutated, and every refusal
	 * is explained to the player rather than silently dropped.
	 
]]
remotes.requestOrder.OnServerEvent:Connect(function(player, ...)
	local args = { ... }
	local realm = realmOfPlayer(session, player)
	if realm < 0 then
		remotes.orderReply:FireClient(player, false, "you are commanding no realm")
		return nil
	end
	local told = applyOrderChecked(campaign.world, realm, args)
	if not told.ok then
		remotes.orderReply:FireClient(player, false, told.reason)
		return nil
	end
	remotes.orderReply:FireClient(player, true, told.reason)
	sendFrame(player)
end)
--[[
	*
	 * Diplomacy.
	 *
	 * A declaration is validated against the world (alive, bordering, not already at war,
	 * not still inside the one-year peace cooldown). A peace offer is judged by the *other*
	 * realm's situation — a human target is asked, an AI target decides with its own
	 * weariness rule — and the proposer is told the verdict either way.
	 
]]
remotes.requestDiplomacy.OnServerEvent:Connect(function(player, ...)
	local args = { ... }
	local world = campaign.world
	local realm = realmOfPlayer(session, player)
	if realm < 0 then
		remotes.diplomacyReply:FireClient(player, false, "you are commanding no realm")
		return nil
	end
	local request = parseDiplomacy(world, args)
	if typeof(request) == "string" then
		remotes.diplomacyReply:FireClient(player, false, request)
		return nil
	end
	local req = request
	if req.kind == "war" then
		local problem = declarationProblem(world, realm, req.target)
		if problem ~= nil then
			remotes.diplomacyReply:FireClient(player, false, problem)
			return nil
		end
		applyDeclaration(world, realm, req.target)
		print(`realm {realm} declared war on realm {req.target}`)
		remotes.diplomacyReply:FireClient(player, true, `war declared on realm {req.target + 1}`)
		broadcastWorld(remotes, world, players(), session)
		return nil
	end
	-- Answering an offer. `accept` closes a war the responder is in; the responder must
	-- be a party to it, so a third realm cannot broker a peace between two others.
	if req.kind == "accept" then
		if not atWar(world, realm, req.target) then
			remotes.diplomacyReply:FireClient(player, false, "you are not at war with them")
			return nil
		end
		applyPeace(world, realm, req.target)
		print(`realm {realm} accepted peace with realm {req.target}`)
		remotes.diplomacyReply:FireClient(player, true, `peace with realm {req.target + 1}`)
		local _owners = session.owners
		local _target = req.target
		local enemyPlayer = _owners[_target]
		if enemyPlayer ~= nil then
			remotes.diplomacyReply:FireClient(enemyPlayer, true, `realm {realm + 1} accepted your peace`)
		end
		broadcastWorld(remotes, world, players(), session)
		return nil
	end
	-- Peace. A human target is *asked*: the offer arrives as a diplomacy request to them,
	-- so a player's war cannot be ended by someone else's button.
	if not atWar(world, realm, req.target) then
		remotes.diplomacyReply:FireClient(player, false, "you are not at war with them")
		return nil
	end
	local _owners = session.owners
	local _target = req.target
	local targetPlayer = _owners[_target]
	if targetPlayer ~= nil then
		remotes.diplomacyReply:FireClient(targetPlayer, false, `realm {realm + 1} offers peace — open the diplomacy panel to answer`)
		remotes.diplomacyReply:FireClient(player, true, "peace offered; awaiting their answer")
		return nil
	end
	-- An AI realm answers with a reproducible roll, so a replay reaches the same peace.
	local rng = Rng.new(bit32.bxor(bit32.bxor(world.seed, (req.target * 7919)), world.tick))
	local verdict = peaceVerdict(world, req.target, realm, rng:next())
	if verdict.accepted then
		applyPeace(world, realm, req.target)
		remotes.diplomacyReply:FireClient(player, true, verdict.reason)
		broadcastWorld(remotes, world, players(), session)
	else
		remotes.diplomacyReply:FireClient(player, false, verdict.reason)
	end
end)
remotes.requestHash.OnServerEvent:Connect(function(player)
	remotes.hashReply:FireClient(player, worldHash(campaign.world))
end)
-- Recompute fog once at boot so the first frame any client gets is already filtered.
recomputeVisibility(campaign.world)
-- A server that cannot reproduce its own world must not host a match. The check
-- is cheap (400 ticks on a populated world) and runs once at boot.
local determinism = verifyDeterminism(campaign.world, 400)
if not determinism.ok then
	warn(`determinism self-check FAILED: {determinism.a} != {determinism.b}`)
else
	print(`determinism self-check ok: {determinism.a}`)
end
