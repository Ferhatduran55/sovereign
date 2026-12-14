-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Army markers.
	 *
	 * An army on the strategic map is a banner and a number: a tall thin part in the
	 * realm's colour, raised above the tile plane so it reads against the map, plus one
	 * floating label with its strength. That is exactly as much as the player needs to
	 * answer the only two questions a strategic map has to answer — where are my armies,
	 * and how strong is the one coming at me — and nothing more, because a map covered in
	 * unit models is a map nobody can read at a glance.
	 *
	 * Markers are pooled. An army is destroyed and raised often enough that allocating a
	 * part pair per army would leave the client's part count growing over a long campaign;
	 * a pool keeps it flat at the high-water mark.
	 
]]
local WORLD_TO_STUD = TS.import(script, script.Parent, "palette").WORLD_TO_STUD
local _palette = TS.import(script, script.Parent, "palette")
local armyColor = _palette.armyColor
local stanceColor = _palette.stanceColor
local function createArmyModel(parent)
	local folder = Instance.new("Folder")
	folder.Name = "SovereignArmies"
	folder.Parent = parent
	return {
		markers = {},
		folder = folder,
		free = {},
	}
end
local function makeMarker(model)
	local banner = Instance.new("Part")
	banner.Name = "Army"
	banner.Anchored = true
	banner.CanCollide = false
	banner.Material = Enum.Material.Neon
	banner.Size = Vector3.new(14, 46, 14)
	banner.Transparency = 0.1
	banner.Parent = model.folder
	-- A billboard rather than a surface label: it must stay readable from above at any
	-- camera angle, and a SurfaceGui on a vertical part vanishes when seen from the top.
	local billboard = Instance.new("BillboardGui")
	billboard.Name = "Strength"
	billboard.Size = UDim2.new(0, 84, 0, 30)
	billboard.StudsOffset = Vector3.new(0, 34, 0)
	billboard.AlwaysOnTop = true
	billboard.MaxDistance = 2400
	billboard.Parent = banner
	local text = Instance.new("TextLabel")
	text.Size = UDim2.new(1, 0, 1, 0)
	text.BackgroundTransparency = 1
	text.Font = Enum.Font.GothamBold
	text.TextSize = 16
	text.TextColor3 = Color3.fromRGB(240, 236, 228)
	text.TextStrokeTransparency = 0.4
	text.Text = ""
	text.Parent = billboard
	return {
		army = -1,
		banner = banner,
		label = billboard,
		text = text,
		x = 0,
		z = 0,
		owner = -1,
		stance = -1,
		men = -1,
	}
end
--[[
	*
	 * Updates markers from a frame.
	 *
	 * Armies are identified by id and the frame carries all of them, so the update is a
	 * set difference: update the ones that are present and changed, return the unused ones
	 * to the pool, and take new ones from it. Deleting the part on every disappearance and
	 * creating a new one on every raise would be the obvious implementation and would leak
	 * instance churn across a campaign.
	 
]]
local function updateArmies(model, armies)
	local seen = {}
	local STRIDE = 11
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += STRIDE
			else
				_shouldIncrement = true
			end
			if not (i + STRIDE <= #armies) then
				break
			end
			local id = armies[i + 1]
			local owner = armies[i + 2]
			local x = armies[i + 4]
			local z = armies[i + 5]
			local men = armies[i + 7]
			local stance = armies[i + 8]
			seen[id] = true
			local marker = model.markers[id]
			if marker == nil then
				local _result
				if #model.free > 0 then
					local _exp = model.free
					-- ▼ Array.pop ▼
					local _length = #_exp
					local _result_1 = _exp[_length]
					_exp[_length] = nil
					-- ▲ Array.pop ▲
					_result = _result_1
				else
					_result = makeMarker(model)
				end
				marker = _result
				marker.army = id
				local _markers = model.markers
				local _marker = marker
				_markers[id] = _marker
				-- Force a full redraw on reuse: the pooled marker still holds the dead army's
				-- position and colour.
				marker.x = math.huge
			end
			if marker.x == x and marker.z == z and marker.owner == owner and marker.stance == stance and marker.men == men then
				continue
			end
			marker.banner.Position = Vector3.new(x * WORLD_TO_STUD, 30, z * WORLD_TO_STUD)
			marker.banner.Color = if stance == 4 or stance == 5 then stanceColor(stance) else armyColor(owner)
			-- The number is what the player reads; the stance is the colour's job. A siege and
			-- a march both show men, because both are answered by "how many".
			marker.text.Text = if men >= 1000 then `{math.floor(men / 100) / 10}k` else `{men}`
			marker.x = x
			marker.z = z
			marker.owner = owner
			marker.stance = stance
			marker.men = men
		end
	end
	-- Return the markers of armies that are gone.
	local gone = {}
	for id in model.markers do
		if seen[id] ~= true then
			table.insert(gone, id)
		end
	end
	for _, id in gone do
		local marker = model.markers[id]
		if marker == nil then
			continue
		end
		marker.banner.Position = Vector3.new(0, -500, 0)
		local _exp = model.free
		table.insert(_exp, marker)
		model.markers[id] = nil
	end
end
return {
	createArmyModel = createArmyModel,
	updateArmies = updateArmies,
}
