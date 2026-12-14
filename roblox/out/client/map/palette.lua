-- Compiled with roblox-ts v2.3.0
--[[
	*
	 * Map colour, and the one number that sets the scale of the whole game.
	 *
	 * `WORLD_TO_STUD` is the conversion between the simulation's world units and Roblox
	 * studs. The simulation is unit-agnostic — a province is at (1200, 800) and a road is
	 * 42 units a day, because the browser build works in its own units — but Roblox needs
	 * studs, and the choice of conversion decides whether the map is a tabletop or a
	 * country.
	 *
	 * Measured, not assumed: seed 123456 at 464 target provinces produces a 377-province
	 * map spanning 1,281 x 1,275 world units. The first value here, 0.6, was chosen from a
	 * guess that the map spanned 2,600 units — it actually shrank the whole continent to a
	 * 769-stud board with 3.6-stud tiles, which is smaller than one Roblox character. The
	 * map must be big enough that a province reads as a place: at 3.2 the continent is
	 * ~4,100 studs and a tile is 19 studs, which is about two character widths.
	 *
	 * Roblox's practical ceiling for a well-behaved part is a few thousand studs from
	 * origin, so 4,100 is the top of the useful range and gives the camera something to
	 * pull back over.
	 
]]
local WORLD_TO_STUD = 3.2
--* Realm colours, chosen to stay distinguishable on a dark map in low contrast. 
local REALM_COLORS = { { 176, 68, 58 }, { 64, 108, 172 }, { 96, 148, 74 }, { 186, 142, 52 }, { 122, 82, 152 }, { 58, 140, 140 }, { 150, 92, 60 }, { 92, 100, 112 } }
--* Unclaimed ground: a grey that reads as "nobody's" rather than "a ninth realm". 
local UNOWNED = { 78, 74, 68 }
--[[
	*
	 * Ground a realm cannot see.
	 *
	 * Deliberately dark and desaturated so it reads as an absence of information rather
	 * than as a ninth realm: fogged tiles keep their terrain shape (a mountain is still
	 * shaped like a mountain) but lose all ownership colour. The distinction matters
	 * because a player who cannot tell fog from neutral ground will order an army into
	 * a war they could not see coming.
	 
]]
local FOG = { 26, 27, 31 }
--[[
	*
	 * Darkens or lightens a colour by a fraction, used to show terrain without changing
	 * the realm hue. A player must be able to read *whose* province it is at a glance; the
	 * terrain is secondary information and must not camouflage the owner.
	 
]]
local function shade(rgb, amount)
	return { math.clamp(math.floor(rgb[1] * (1 + amount)), 0, 255), math.clamp(math.floor(rgb[2] * (1 + amount)), 0, 255), math.clamp(math.floor(rgb[3] * (1 + amount)), 0, 255) }
end
--* Terrain tint. Rough ground is lighter, water-adjacent ground darker. 
local function terrainTint(terrain)
	if terrain == 3 then
		return 0.32
	end
	if terrain == 2 then
		return 0.18
	end
	if terrain == 5 then
		return -0.1
	end
	if terrain == 6 then
		return -0.2
	end
	if terrain == 4 then
		return 0.24
	end
	if terrain == 0 then
		return -0.35
	end
	return 0
end
--[[
	*
	 * The colour of a province tile.
	 *
	 * `realm` is -1 for both unclaimed ground and fog -- the server sends the same value
	 * for both, because a realm it cannot see is indistinguishable from one that has no
	 * owner. `known` is the distinction: a fogged province is dark and uncoloured, while
	 * unclaimed but visible ground shows as grey.
	 
]]
local function provinceColor(realm, kind, terrain, known)
	if known == nil then
		known = true
	end
	if not known then
		local _binding = shade(FOG, terrainTint(terrain) * 0.5)
		local fr = _binding[1]
		local fg = _binding[2]
		local fb = _binding[3]
		return Color3.fromRGB(fr, fg, fb)
	end
	local base = if realm >= 0 and realm < #REALM_COLORS then REALM_COLORS[realm + 1] else UNOWNED
	-- Capitals and fortresses are lighter, so the eye finds the strategic points without
	-- reading a legend.
	local kindBonus = if kind == 1 then 0.22 elseif kind == 2 then 0.12 else 0
	local _binding = shade(base, terrainTint(terrain) + kindBonus)
	local r = _binding[1]
	local g = _binding[2]
	local b = _binding[3]
	return Color3.fromRGB(r, g, b)
end
--* Colour for an army banner: the owning realm's colour, brightened. 
--* A realm's flat colour, for anything that is not a province tile. 
local function realmColour(realm)
	if realm < 0 or realm >= #REALM_COLORS then
		return Color3.fromRGB(UNOWNED[1], UNOWNED[2], UNOWNED[3])
	end
	local _binding = REALM_COLORS[realm + 1]
	local r = _binding[1]
	local g = _binding[2]
	local b = _binding[3]
	return Color3.fromRGB(r, g, b)
end
local function armyColor(realm)
	local base = if realm >= 0 and realm < #REALM_COLORS then REALM_COLORS[realm + 1] else UNOWNED
	local _binding = shade(base, 0.45)
	local r = _binding[1]
	local g = _binding[2]
	local b = _binding[3]
	return Color3.fromRGB(r, g, b)
end
--* Colour of an army marker by stance, because a routing army must look like one. 
local function stanceColor(stance)
	if stance == 5 then
		return Color3.fromRGB(0.55, 0.22, 0.18)
	end
	if stance == 3 then
		return Color3.fromRGB(0.62, 0.5, 0.26)
	end
	if stance == 4 then
		return Color3.fromRGB(0.78, 0.3, 0.24)
	end
	if stance == 1 then
		return Color3.fromRGB(0.86, 0.86, 0.9)
	end
	return Color3.fromRGB(0.7, 0.7, 0.72)
end
return {
	provinceColor = provinceColor,
	realmColour = realmColour,
	armyColor = armyColor,
	stanceColor = stanceColor,
	WORLD_TO_STUD = WORLD_TO_STUD,
}
