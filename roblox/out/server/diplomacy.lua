-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Player diplomacy: declaring war and offering peace.
	 *
	 * The AI's version of this lives in `engine/ai/campaign`. A player's version is
	 * different in exactly one way that matters: a player can start a war the AI would
	 * refuse to, and can be refused a peace the AI would accept. That asymmetry has to be
	 * deliberate rather than accidental, so the rules are stated here and the AI keeps its
	 * own copy of what *it* considers acceptable.
	 *
	 * What a player may do:
	 *
	 * - **Declare war on a bordering realm**, if not already at war, if the realm is alive,
	 *   and if the player's own realm has been at peace for a year. No war at a distance:
	 *   the campaign has no expeditionary logistics, and a war across the map would be a
	 *   war nobody can fight.
	 * - **Offer peace to a realm it is at war with.** The offer is accepted or refused by
	 *   the target's controller — a human sees a prompt, the AI decides with its own
	 *   weariness rule. A refused peace is not a failure; it is the other side choosing to
	 *   keep fighting, and the player should be told so.
	 *
	 * Why the player cannot simply declare peace unilaterally: if either side can leave a
	 * war at will, no war is ever a commitment, and the whole reason to weigh a war's cost
	 * disappears.
	 
]]
local yearOfTick = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "world").yearOfTick
local _campaign = TS.import(script, game:GetService("ServerStorage"), "engine", "ai", "campaign")
local atWar = _campaign.atWar
local declareWar = _campaign.declareWar
local makePeace = _campaign.makePeace
local yearsSinceLastWar = _campaign.yearsSinceLastWar
local borderRealms = TS.import(script, game:GetService("ServerStorage"), "engine", "fog").borderRealms
--* Why a declaration was refused, or undefined when it may proceed. 
local function declarationProblem(w, realm, target)
	if realm < 0 or realm >= #w.realms then
		return "no such realm"
	end
	if target < 0 or target >= #w.realms then
		return "no such realm"
	end
	if realm == target then
		return "you cannot declare war on yourself"
	end
	local mine = w.realms[realm + 1]
	local theirs = w.realms[target + 1]
	if not mine.alive then
		return "your realm has fallen"
	end
	if not theirs.alive then
		return "that realm has fallen"
	end
	if atWar(w, realm, target) then
		return "you are already at war with them"
	end
	-- A border is required. `borderRealms` is the same function the client uses to build
	-- its target list, so the list can never offer a war the server will refuse.
	local _exp = borderRealms(w, realm)
	local _target = target
	if (table.find(_exp, _target) or 0) - 1 < 0 then
		return "you do not border that realm"
	end
	local since = yearsSinceLastWar(w, realm)
	if since < 1 then
		return "your realm needs a year of peace first"
	end
	return nil
end
--[[
	*
	 * A peace offer, and what the other side should do with it.
	 *
	 * The answer is computed from the *target's* situation, not the proposer's, because a
	 * realm accepts terms when it is tired or losing, not when its enemy is.
	 
]]
local function peaceVerdict(w, target, proposer, roll)
	local t = w.realms[target + 1]
	local p = w.realms[proposer + 1]
	if not t.alive then
		return {
			accepted = true,
			reason = "that realm has already fallen",
		}
	end
	if not atWar(w, target, proposer) then
		return {
			accepted = true,
			reason = "you were not at war",
		}
	end
	-- A realm losing ground badly takes terms. `roll` is supplied by the caller so the
	-- decision is reproducible: a save and a replay must reach the same peace.
	local own = #t.provinces
	local theirs = #p.provinces
	if own * 3 < theirs then
		return {
			accepted = true,
			reason = "they are losing and accept",
		}
	end
	-- A realm that is winning declines. This is the case a player will meet most often
	-- and the one that makes the mechanic feel like a negotiation rather than a button.
	if theirs * 3 < own then
		return {
			accepted = false,
			reason = "they believe they are winning",
		}
	end
	-- Otherwise it is a judgement call with a bias toward accepting, because a stalemate
	-- is the common case and a permanent war is the least interesting outcome.
	if roll < 0.55 then
		return {
			accepted = true,
			reason = "they agree to terms",
		}
	end
	return {
		accepted = false,
		reason = "they refuse for now",
	}
end
--* Applies a declaration after `declarationProblem` returned undefined. 
local function applyDeclaration(w, realm, target)
	declareWar(w, realm, target)
end
--* Applies an accepted peace. 
local function applyPeace(w, realm, target)
	makePeace(w, realm, target)
end
--* The year a realm may next declare a war, for the client to show. 
local function nextWarYear(w, realm)
	local since = yearsSinceLastWar(w, realm)
	return yearOfTick(w.tick) + math.max(0, 1 - since)
end
return {
	declarationProblem = declarationProblem,
	peaceVerdict = peaceVerdict,
	applyDeclaration = applyDeclaration,
	applyPeace = applyPeace,
	nextWarYear = nextWarYear,
}
