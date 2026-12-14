-- Compiled with roblox-ts v2.3.0
--[[
	*
	 * Session state: who is playing, as which realm, and who is allowed to do what.
	 *
	 * Roblox's multiplayer model is not a lobby-then-match model. Players join a server,
	 * the server already has a running world, people leave, and the world keeps going.
	 * That shape is fine for a grand campaign — the browser build's campaign ends when the
	 * player closes the tab, which is precisely the thing a persistent server can do
	 * better — but it means every decision here is about *the server*, not the client:
	 *
	 * - **A realm is assigned by the server and owned by a player.** Not chosen by the
	 *   client, because a client that can name its realm can name its opponent's.
	 * - **A player who leaves keeps their realm.** The world does not pause for them, and
	 *   their realm reverts to AI so the campaign does not freeze. That hand-off is the
	 *   whole point of a persistent server and is done in `releaseRealm`.
	 * - **Speed is a vote, not a command.** The browser build's speed control is a single
	 *   player's preference; on a shared server it is a shared decision. Any player may
	 *   propose, and the simulation runs at the slowest proposed speed so one player
	 *   cannot rush another's decision.
	 * - **Only a player's own realm may be ordered.** Every check that matters lives here
	 *   rather than in the client, because the client's checks are advisory.
	 *
	 * Nothing in this module trusts its input: every id it receives from a RemoteEvent is
	 * range-checked against the world before it is used to index anything.
	 
]]
local function newSession()
	return {
		realms = {},
		owners = {},
		votes = {},
		applied = 1,
	}
end
--* The realm a player commands, or -1 for a spectator. 
local function realmOfPlayer(session, player)
	local _realms = session.realms
	local _player = player
	local id = _realms[_player]
	return if id == nil then -1 else id
end
--[[
	*
	 * The player commanding a realm, or undefined when it is AI-run.
	 *
	 * The AI uses this to decide whether to act for a realm: a realm with a human at the
	 * controls is skipped entirely, because an AI that plays the player's turn for them is
	 * worse than no AI at all.
	 
]]
local function playerOfRealm(session, realm)
	local _owners = session.owners
	local _realm = realm
	return _owners[_realm]
end
--* Realm ids currently commanded by a human. Passed to `stepAi` to skip them. 
local function humanRealms(session)
	local out = {}
	for realm in session.owners do
		table.insert(out, realm)
	end
	return out
end
--[[
	*
	 * Binds a player to a realm, or returns -1 if none is free.
	 *
	 * Free means: alive, and not already commanded. A realm is never claimed twice, and a
	 * player never holds two, because both would let one client play both sides of a war
	 * and the fog would stop meaning anything.
	 
]]
local MAX_PLAYERS
local function claimRealm(session, world, player)
	local _realms = session.realms
	local _player = player
	local existing = _realms[_player]
	if existing ~= nil then
		return existing
	end
	-- ▼ ReadonlyMap.size ▼
	local _size = 0
	for _ in session.realms do
		_size += 1
	end
	-- ▲ ReadonlyMap.size ▲
	if _size >= MAX_PLAYERS then
		return -1
	end
	for _, r in world.realms do
		if not r.alive then
			continue
		end
		local _owners = session.owners
		local _id = r.id
		if _owners[_id] ~= nil then
			continue
		end
		local _realms_1 = session.realms
		local _player_1 = player
		local _id_1 = r.id
		_realms_1[_player_1] = _id_1
		local _owners_1 = session.owners
		local _id_2 = r.id
		local _player_2 = player
		_owners_1[_id_2] = _player_2
		-- The realm stops being AI-run the moment a player takes it.
		world.realms[r.id + 1].isPlayer = true
		return r.id
	end
	return -1
end
--[[
	*
	 * Gives a realm back to the AI when its player leaves.
	 *
	 * The realm is *not* removed from the world: a persistent campaign cannot delete a
	 * player's country because they disconnected, and a player who rejoins should find
	 * their war where they left it. What changes is who drives it — the AI picks it up on
	 * its next decision month, so a game does not stall waiting for somebody's router.
	 
]]
local function releaseRealm(session, world, player)
	local _realms = session.realms
	local _player = player
	local realm = _realms[_player]
	local _realms_1 = session.realms
	local _player_1 = player
	_realms_1[_player_1] = nil
	local _votes = session.votes
	local _player_2 = player
	_votes[_player_2] = nil
	if realm == nil then
		return -1
	end
	session.owners[realm] = nil
	if realm >= 0 and realm < #world.realms then
		world.realms[realm + 1].isPlayer = false
	end
	return realm
end
--[[
	*
	 * Records a speed vote and returns the speed the world should run at.
	 *
	 * The rule is the slowest vote among players who have voted, and 1x when nobody has
	 * voted yet. Slowest rather than fastest or an average because time in this game is
	 * the resource players compete for: a player who needs a minute to think must not be
	 * rushed by another who has already decided.
	 *
	 * A spectator's vote does not count. Spectators can watch; they cannot steer.
	 
]]
local resolveVotes
local function castVote(session, player, speed)
	local _realms = session.realms
	local _player = player
	if not (_realms[_player] ~= nil) then
		return session.applied
	end
	local _votes = session.votes
	local _player_1 = player
	local _speed = speed
	_votes[_player_1] = _speed
	session.applied = resolveVotes(session)
	return session.applied
end
--* The effective speed from the current votes. Paused wins over everything. 
function resolveVotes(session)
	local slowest = -1
	local voted = 0
	for player, speed in session.votes do
		if not (session.realms[player] ~= nil) then
			continue
		end
		voted += 1
		if speed == 0 then
			return 0
		end
		if slowest < 0 or speed < slowest then
			slowest = speed
		end
	end
	if voted == 0 then
		return 1
	end
	return slowest
end
--* Whether a player may issue orders for a realm. 
local function canCommand(session, player, realm)
	if realm < 0 then
		return false
	end
	local _realms = session.realms
	local _player = player
	local mine = _realms[_player]
	return mine ~= nil and mine == realm
end
--* How many players can hold realms at once. 
MAX_PLAYERS = 8
return {
	newSession = newSession,
	realmOfPlayer = realmOfPlayer,
	playerOfRealm = playerOfRealm,
	humanRealms = humanRealms,
	claimRealm = claimRealm,
	releaseRealm = releaseRealm,
	castVote = castVote,
	resolveVotes = resolveVotes,
	canCommand = canCommand,
	MAX_PLAYERS = MAX_PLAYERS,
}
