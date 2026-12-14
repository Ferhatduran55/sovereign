-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Strategic map rendering.
	 *
	 * The browser build renders one continuous 48 km map with a free camera. Roblox
	 * cannot express that: the engine owns the camera, streaming, and the scale at which
	 * a 300,000-stud world stops working. So the port draws the map as a *board* — a
	 * plane of coloured tiles, one per province, seen from above — and spends the studs
	 * it saves on battle scenes and armies that move.
	 *
	 * Why tiles on a plane rather than terrain. A province is a game object with an
	 * owner, a garrison and a name; drawing it as terrain makes the map expensive to
	 * change (a revolution repaints a mountain) and impossible to click precisely. A tile
	 * is one Part, one owner colour, one click target, and a colour change costs nothing.
	 * Terrain is still visible — it tints the tile — because terrain that affects combat
	 * must be visible before the battle, not after it.
	 *
	 * All of this is presentation. Nothing here mutates game state; the server owns the
	 * truth and the client redraws whenever a frame arrives.
	 
]]
local _palette = TS.import(script, script.Parent, "palette")
local WORLD_TO_STUD = _palette.WORLD_TO_STUD
local provinceColor = _palette.provinceColor
local realmColour = _palette.realmColour
--* One drawn tile. 
--[[
	*
	 * Builds the tile plane from the first frame's province data.
	 *
	 * Built once and then updated in place: rebuilding 464 parts whenever a province
	 * changes hands would allocate a new part per frame, and Roblox's replication of
	 * instance creation is far more expensive than a `Color3` assignment.
	 
]]
--[[
	*
	 * Tile size in world units, derived from the map's own density.
	 *
	 * The first version used a constant (6 world units), which produced 19-stud tiles 208
	 * studs apart — a map made of dust. Provinces are scattered by dart throwing at a
	 * roughly fixed density, so the spacing can be measured from the frame: the map's area
	 * divided by the province count gives the area per province, and a tile about that wide
	 * covers the ground without overlapping its neighbours. Sizing tiles from the data
	 * rather than from a guess means a 2,000-province map and a 200-province map both look
	 * like a map.
	 
]]
local function tileSize(provinces)
	local STRIDE = 8
	local minX = math.huge
	local minZ = math.huge
	local maxX = -math.huge
	local maxZ = -math.huge
	local count = 0
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += STRIDE
			else
				_shouldIncrement = true
			end
			if not (i + STRIDE <= #provinces) then
				break
			end
			local x = provinces[i + 3]
			local z = provinces[i + 4]
			if x < minX then
				minX = x
			end
			if z < minZ then
				minZ = z
			end
			if x > maxX then
				maxX = x
			end
			if z > maxZ then
				maxZ = z
			end
			count += 1
		end
	end
	if count == 0 then
		return 8
	end
	local spanX = math.max(1, maxX - minX)
	local spanZ = math.max(1, maxZ - minZ)
	-- sqrt(area / count) is the mean spacing between province centres. A tile of that
	-- width touches its neighbours exactly; 0.92 leaves a hairline so a border between
	-- two realms is visible as a gap rather than only as a colour change.
	local spacing = math.sqrt((spanX * spanZ) / count)
	return math.max(4, spacing * 0.92)
end
local function buildMap(provinces, parent)
	local folder = Instance.new("Folder")
	folder.Name = "SovereignMap"
	folder.Parent = parent
	local tiles = {}
	local size = tileSize(provinces)
	local minX = math.huge
	local minZ = math.huge
	local maxX = -math.huge
	local maxZ = -math.huge
	-- A frame pack: [id, realm, x, z, prosperity, population, kind, terrain].
	local STRIDE = 8
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += STRIDE
			else
				_shouldIncrement = true
			end
			if not (i + STRIDE <= #provinces) then
				break
			end
			local id = provinces[i + 1]
			local realm = provinces[i + 2]
			local x = provinces[i + 3]
			local z = provinces[i + 4]
			local kind = provinces[i + 7]
			local terrain = provinces[i + 8]
			local part = Instance.new("Part")
			part.Name = `Province{id}`
			part.Anchored = true
			part.CanCollide = false
			part.Material = Enum.Material.SmoothPlastic
			part.Size = Vector3.new(size * WORLD_TO_STUD, 1, size * WORLD_TO_STUD)
			part.Position = Vector3.new(x * WORLD_TO_STUD, 0, z * WORLD_TO_STUD)
			part.Color = provinceColor(realm, kind, terrain, realm >= 0)
			part.Parent = folder
			-- A province's own parts are click targets; the client uses this attribute
			-- rather than parsing the instance name, which would break the day a name is
			-- changed for display.
			part:SetAttribute("province", id)
			-- `realm` is -1 for fog and for unclaimed ground alike; the client cannot yet tell
			-- them apart on the first frame, so it assumes fog until a later frame shows an
			-- owner. `updateMap` corrects this on the very next frame, which is the first one
			-- that carries visibility.
			local _arg1 = {
				part = part,
				province = id,
				owner = realm,
				kind = kind,
				terrain = terrain,
				known = realm >= 0,
			}
			tiles[id] = _arg1
			if x < minX then
				minX = x
			end
			if z < minZ then
				minZ = z
			end
			if x > maxX then
				maxX = x
			end
			if z > maxZ then
				maxZ = z
			end
		end
	end
	return {
		tiles = tiles,
		folder = folder,
		minX = minX,
		minZ = minZ,
		maxX = maxX,
		maxZ = maxZ,
	}
end
--[[
	*
	 * Redraws only what changed.
	 *
	 * The frame arrives four times a second and carries every province; a naive redraw
	 * would touch 464 parts on every frame, 1,856 property writes a second for a map that
	 * usually changes one province a minute. Comparing against the last drawn value is the
	 * difference between a smooth client and one that stutters whenever a war is on.
	 
]]
local function updateMap(model, provinces)
	local changed = 0
	local STRIDE = 8
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += STRIDE
			else
				_shouldIncrement = true
			end
			if not (i + STRIDE <= #provinces) then
				break
			end
			local id = provinces[i + 1]
			local realm = provinces[i + 2]
			local kind = provinces[i + 7]
			local terrain = provinces[i + 8]
			local tile = model.tiles[id]
			if tile == nil then
				continue
			end
			-- `owner -1` means "not yours to see" -- the server sends the same value for fog
			-- and for genuinely unclaimed ground. The client therefore treats every -1 as fog
			-- and lets unclaimed-but-visible ground read as fog too: a player who can see the
			-- whole map's ownership is playing a different game from the one on the server.
			local known = realm >= 0
			if tile.owner == realm and tile.kind == kind and tile.terrain == terrain and tile.known == known then
				continue
			end
			tile.part.Color = provinceColor(realm, kind, terrain, known)
			tile.owner = realm
			tile.kind = kind
			tile.terrain = terrain
			tile.known = known
			changed += 1
		end
	end
	return changed
end
--* Centre of the map in studs, for the camera. 
local function mapCentre(model)
	return Vector3.new(((model.minX + model.maxX) / 2) * WORLD_TO_STUD, 0, ((model.minZ + model.maxZ) / 2) * WORLD_TO_STUD)
end
--* Map extent in studs, so the camera can frame it. 
local function mapExtent(model)
	local w = (model.maxX - model.minX) * WORLD_TO_STUD
	local h = (model.maxZ - model.minZ) * WORLD_TO_STUD
	return math.max(w, h)
end
--[[
	*
	 * Province furniture: the castles, cities and trees that make a tile plane read as a
	 * map rather than a spreadsheet.
	 *
	 * The first version of this map was 377 coloured rectangles and nothing else. It was
	 * legible and it was *wrong*, in the way a board game with no pieces is wrong: every
	 * province looked like every other province, so a capital and an empty field were the
	 * same square of colour, and the only way to find a castle was to read the HUD.
	 *
	 * Three rules keep the furniture from becoming clutter:
	 *
	 *   - It is built once, from the first frame, and never rebuilt. Terrain does not
	 *     change during a campaign, and a province's *kind* does not change either.
	 *   - It is smaller than its tile and raised off the plane, so a tile's colour stays
	 *     readable underneath. A model that covers its own tile trades one kind of noise
	 *     for another.
	 *   - It is welded into one Model per province so the client can hide all of it with
	 *     one `Parent = nil` when the province falls into fog.
	 
]]
--* How wide a map tile is, in studs, given the province frame. 
local function tileStuds(provinces)
	return tileSize(provinces) * WORLD_TO_STUD
end
local function part(model, size, position, color, material, tinted)
	if tinted == nil then
		tinted = false
	end
	local p = Instance.new("Part")
	p.Anchored = true
	p.CanCollide = false
	p.CanQuery = false
	p.CastShadow = false
	p.Material = material
	p.Size = size
	p.Position = position
	p.Color = color
	-- Remember what this part looked like before any realm tint, so a province changing
	-- hands can be repainted exactly. Without it, repainting is one-way: the first
	-- owner's tint would be baked into the "original" colour and every later owner would
	-- compound on top of it.
	p:SetAttribute("baseColour", `{math.floor(color.R * 255)},{math.floor(color.G * 255)},{math.floor(color.B * 255)}`)
	p:SetAttribute("tinted", tinted)
	p.Parent = model
end
--[[
	*
	 * A castle: a keep, four corner towers, and a curtain wall.
	 *
	 * The silhouette is the point. Seen from the strategic camera a castle is a few dozen
	 * pixels, so it has to be recognisable as *a castle* from the shape of its shadow and
	 * the notches of its towers, not from detail nobody can see.
	 
]]
local function buildCastle(size, base, tint)
	local model = Instance.new("Model")
	model.Name = "Castle"
	local s = size * 0.34
	local h = size * 0.5
	local _exp = Vector3.new(s, h * 0.7, s)
	local _base = base
	local _vector3 = Vector3.new(0, h * 0.35, 0)
	part(model, _exp, _base + _vector3, tint, Enum.Material.Slate, true)
	local _exp_1 = Vector3.new(s * 0.55, h * 1.5, s * 0.55)
	local _base_1 = base
	local _vector3_1 = Vector3.new(0, h * 0.75, 0)
	part(model, _exp_1, _base_1 + _vector3_1, tint:Lerp(Color3.fromRGB(255, 255, 255), 0.15), Enum.Material.Slate, true)
	local corner = s * 0.44
	for _, _binding in { { -1, -1 }, { -1, 1 }, { 1, -1 }, { 1, 1 } } do
		local dx = _binding[1]
		local dz = _binding[2]
		local _exp_2 = Vector3.new(corner, h * 1.15, corner)
		local _base_2 = base
		local _vector3_2 = Vector3.new(dx * s * 0.42, h * 0.575, dz * s * 0.42)
		part(model, _exp_2, _base_2 + _vector3_2, tint, Enum.Material.Slate, true)
	end
	return model
end
--* A city: a cluster of houses with one tall spire, so it is not a castle. 
local function buildCity(size, base, tint)
	local model = Instance.new("Model")
	model.Name = "City"
	local s = size * 0.3
	local h = size * 0.42
	local offs = { { -0.4, -0.3, 0.7 }, { 0.35, -0.35, 0.55 }, { -0.3, 0.4, 0.6 }, { 0.4, 0.35, 0.8 } }
	for _, _binding in offs do
		local dx = _binding[1]
		local dz = _binding[2]
		local scale = _binding[3]
		local w = s * 0.5 * scale
		local _exp = Vector3.new(w, h * scale, w)
		local _base = base
		local _vector3 = Vector3.new(dx * s, (h * scale) / 2, dz * s)
		part(model, _exp, _base + _vector3, tint, Enum.Material.Concrete, true)
	end
	-- The spire is a landmark, not a flag: it keeps its warm colour whoever holds the
	-- city, so a capital is findable from any realm's perspective.
	local _exp = Vector3.new(s * 0.26, h * 2.1, s * 0.26)
	local _base = base
	local _vector3 = Vector3.new(0, h * 1.05, 0)
	part(model, _exp, _base + _vector3, tint:Lerp(Color3.fromRGB(255, 236, 190), 0.35), Enum.Material.Neon)
	return model
end
--* A village: three low huts and nothing that reads as a fortress. 
local function buildVillage(size, base, tint)
	local model = Instance.new("Model")
	model.Name = "Village"
	local s = size * 0.26
	local h = size * 0.24
	for _, _binding in { { -0.5, 0 }, { 0.45, 0.25 }, { 0, -0.5 } } do
		local dx = _binding[1]
		local dz = _binding[2]
		local _exp = Vector3.new(s * 0.6, h, s * 0.6)
		local _base = base
		local _vector3 = Vector3.new(dx * s, h / 2, dz * s)
		part(model, _exp, _base + _vector3, tint:Lerp(Color3.fromRGB(120, 95, 70), 0.4), Enum.Material.Wood, true)
	end
	return model
end
--[[
	*
	 * Terrain, as objects rather than colour.
	 *
	 * A mountain province and a hill province differ by 0.14 of a colour tint, which is
	 * invisible on a small tile. Actual geometry is not: a ridge is a ridge from any angle.
	 * Forest gets trees for the same reason, and because trees are the cheapest way to make
	 * a map look inhabited.
	 
]]
local function buildTerrain(size, base, terrain)
	if terrain == 3 then
		-- Mountain: three ragged peaks.
		local model = Instance.new("Model")
		model.Name = "Mountains"
		local peaks = { { 0, 0, 1 }, { -0.34, 0.22, 0.68 }, { 0.32, -0.26, 0.6 } }
		for _, _binding in peaks do
			local dx = _binding[1]
			local dz = _binding[2]
			local scale = _binding[3]
			local h = size * 0.62 * scale
			local p = Instance.new("Part")
			p.Anchored = true
			p.CanCollide = false
			p.CanQuery = false
			p.CastShadow = true
			p.Material = Enum.Material.Rock
			p.Size = Vector3.new(size * 0.3 * scale, h, size * 0.3 * scale)
			local _base = base
			local _vector3 = Vector3.new(dx * size, h / 2, dz * size)
			p.Position = _base + _vector3
			-- A block rotated 45 degrees reads as a diamond; two of them stacked read as a
			-- rough peak, which is enough at this distance and costs two parts.
			local _cFrame = CFrame.new(p.Position)
			local _arg0 = CFrame.Angles(0, math.rad(45), 0)
			p.CFrame = _cFrame * _arg0
			p.Color = Color3.fromRGB(138, 134, 126)
			p.Parent = model
			local cap = Instance.new("Part")
			cap.Anchored = true
			cap.CanCollide = false
			cap.CanQuery = false
			cap.CastShadow = true
			cap.Material = Enum.Material.Snow
			cap.Size = Vector3.new(size * 0.17 * scale, h * 0.3, size * 0.17 * scale)
			local _base_1 = base
			local _vector3_1 = Vector3.new(dx * size, h * 0.86, dz * size)
			local _cFrame_1 = CFrame.new(_base_1 + _vector3_1)
			local _arg0_1 = CFrame.Angles(0, math.rad(45), 0)
			cap.CFrame = _cFrame_1 * _arg0_1
			cap.Color = Color3.fromRGB(238, 240, 245)
			cap.Parent = model
		end
		return model
	end
	if terrain == 2 then
		-- Hill: one squat mound, no snow. Visibly less than a mountain.
		local model = Instance.new("Model")
		model.Name = "Hills"
		local h = size * 0.2
		local p = Instance.new("Part")
		p.Anchored = true
		p.CanCollide = false
		p.CanQuery = false
		p.CastShadow = true
		p.Material = Enum.Material.Grass
		p.Size = Vector3.new(size * 0.55, h, size * 0.55)
		local _base = base
		local _vector3 = Vector3.new(0, h / 2, 0)
		local _cFrame = CFrame.new(_base + _vector3)
		local _arg0 = CFrame.Angles(0, math.rad(30), 0)
		p.CFrame = _cFrame * _arg0
		p.Color = Color3.fromRGB(96, 118, 74)
		p.Parent = model
		return model
	end
	if terrain == 5 or terrain == 6 then
		-- Forest and swamp: trees. Swamp trees are shorter and sickly, which is the only
		-- distinction the map needs to make between the two at this scale.
		local swamp = terrain == 6
		local model = Instance.new("Model")
		model.Name = if swamp then "Swamp" else "Forest"
		local count = if swamp then 3 else 5
		local h = size * (if swamp then 0.3 else 0.42)
		do
			local i = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					i += 1
				else
					_shouldIncrement = true
				end
				if not (i < count) then
					break
				end
				local a = (i / count) * math.pi * 2
				local r = size * 0.3
				local x = base.X + math.cos(a) * r
				local z = base.Z + math.sin(a) * r
				local trunk = Instance.new("Part")
				trunk.Anchored = true
				trunk.CanCollide = false
				trunk.CanQuery = false
				trunk.CastShadow = false
				trunk.Material = Enum.Material.Wood
				trunk.Size = Vector3.new(size * 0.06, h * 0.5, size * 0.06)
				trunk.Position = Vector3.new(x, base.Y + h * 0.25, z)
				trunk.Color = Color3.fromRGB(74, 58, 44)
				trunk.Parent = model
				local canopy = Instance.new("Part")
				canopy.Anchored = true
				canopy.CanCollide = false
				canopy.CanQuery = false
				canopy.CastShadow = false
				canopy.Material = Enum.Material.Grass
				canopy.Shape = Enum.PartType.Ball
				canopy.Size = Vector3.new(size * 0.26, h * 0.62, size * 0.26)
				canopy.Position = Vector3.new(x, base.Y + h * 0.72, z)
				canopy.Color = if swamp then Color3.fromRGB(70, 88, 58) else Color3.fromRGB(58, 96, 52)
				canopy.Parent = model
			end
		end
		return model
	end
	return nil
end
--[[
	*
	 * Builds the standing scenery for every province in the frame.
	 *
	 * Ordered so that a province's *kind* wins over its terrain: a castle on a mountain is
	 * a castle, because that is the thing the player can attack. Terrain is only drawn
	 * where it is not already implied by a structure.
	 
]]
local function buildFurniture(provinces, parent)
	local folder = Instance.new("Folder")
	folder.Name = "SovereignFurniture"
	folder.Parent = parent
	local pieces = {}
	local size = tileStuds(provinces)
	local STRIDE = 8
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += STRIDE
			else
				_shouldIncrement = true
			end
			if not (i + STRIDE <= #provinces) then
				break
			end
			local id = provinces[i + 1]
			local realm = provinces[i + 2]
			local x = provinces[i + 3] * WORLD_TO_STUD
			local z = provinces[i + 4] * WORLD_TO_STUD
			local kind = provinces[i + 7]
			local terrain = provinces[i + 8]
			-- Slightly above the tile so the base of every structure is visible rather than
			-- z-fighting with the plane it stands on.
			local base = Vector3.new(x, 0.6, z)
			local tint = if realm >= 0 then realmColour(realm) else Color3.fromRGB(120, 116, 108)
			local model
			if kind == 2 then
				model = buildCastle(size, base, tint)
			elseif kind == 1 then
				model = buildCity(size, base, tint)
			elseif kind == 3 then
				model = buildVillage(size, base, tint)
			end
			local terrainModel = buildTerrain(size, base, terrain)
			if model ~= nil and terrainModel ~= nil then
				-- Both. The structure goes in front of the terrain rather than replacing it: a
				-- forest province with a castle is a castle *in* a forest.
				for _, child in terrainModel:GetChildren() do
					child.Parent = model
				end
				terrainModel:Destroy()
			elseif model == nil then
				model = terrainModel
			end
			if model ~= nil then
				model.Parent = folder
				model.Name = `Province{id}`
				local _model = model
				pieces[id] = _model
			end
		end
	end
	return {
		pieces = pieces,
	}
end
--[[
	*
	 * Shows, hides and recolours the scenery after a frame.
	 *
	 * Fog is the reason this exists at all. A fogged province must not show its castle's
	 * realm colour, and a province whose owner changed must change colour -- but the
	 * geometry itself never changes, so the whole update is a visibility flip and a tint
	 * write on pieces that are already there.
	 
]]
local function updateFurniture(model, provinces, realmColours)
	local changed = 0
	local STRIDE = 8
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += STRIDE
			else
				_shouldIncrement = true
			end
			if not (i + STRIDE <= #provinces) then
				break
			end
			local id = provinces[i + 1]
			local realm = provinces[i + 2]
			local visible = realm >= 0
			local piece = model.pieces[id]
			if piece == nil then
				continue
			end
			if piece.Parent == nil then
				continue
			end
			local shouldShow = visible
			if shouldShow == false and piece.Parent ~= nil then
				-- Keep the model in the folder but shrink it out of sight: reparenting 377 models
				-- every frame is exactly the cost this whole renderer is built to avoid.
				if piece:GetAttribute("hidden") ~= true then
					piece:SetAttribute("hidden", true)
					for _, child in piece:GetChildren() do
						if child:IsA("BasePart") then
							child.Transparency = 1
						end
					end
					changed += 1
				end
				continue
			end
			if piece:GetAttribute("hidden") == true then
				piece:SetAttribute("hidden", false)
				for _, child in piece:GetChildren() do
					if child:IsA("BasePart") then
						child.Transparency = 0
					end
				end
				changed += 1
			end
			if piece:GetAttribute("realm") == realm then
				continue
			end
			piece:SetAttribute("realm", realm)
			-- Repaint from the remembered original, never from the current colour: the second
			-- owner's tint must be as strong as the first's, not a coat over it.
			local tint = realmColours(realm)
			for _, child in piece:GetChildren() do
				if not child:IsA("BasePart") then
					continue
				end
				-- Only repaint what has a remembered original; snow caps and tree trunks carry
				-- no realm identity and must not drift toward a realm colour.
				local original = child:GetAttribute("baseColour")
				if not (type(original) == "string") then
					continue
				end
				local _binding = string.split(original, ",")
				local r = _binding[1]
				local g = _binding[2]
				local b = _binding[3]
				local _fn = Color3
				local _condition = tonumber(r)
				if _condition == nil then
					_condition = 200
				end
				local _condition_1 = tonumber(g)
				if _condition_1 == nil then
					_condition_1 = 200
				end
				local _condition_2 = tonumber(b)
				if _condition_2 == nil then
					_condition_2 = 200
				end
				local base = _fn.fromRGB(_condition, _condition_1, _condition_2)
				child.Color = if child:GetAttribute("tinted") == true then base:Lerp(tint, 0.5) else base
			end
			changed += 1
		end
	end
	return changed
end
return {
	tileSize = tileSize,
	buildMap = buildMap,
	updateMap = updateMap,
	mapCentre = mapCentre,
	mapExtent = mapExtent,
	buildFurniture = buildFurniture,
	updateFurniture = updateFurniture,
}
