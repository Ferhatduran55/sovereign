-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Client entry point.
	 *
	 * The client owns no game state. It receives frames, keeps the last one, and draws.
	 * Every interaction becomes a request; if the server disagrees, the next frame wins.
	 * That is the same discipline the browser build enforces with its ClientWorld mirror,
	 * and it is what makes a modified client harmless.
	 *
	 * Composition, in the order it matters:
	 *
	 *   1. **The map.** Built from the first frame's province list, updated in place after
	 *      that. It is the only thing on screen at all times and the only click target.
	 *   2. **The armies.** Banners over the tiles, moved by every frame. A player reads the
	 *      map through them: an army not drawn is an army the player does not have.
	 *   3. **The HUD.** Date, speed, selection, province. It never holds state the server
	 *      does not also hold — `selected` is the client's own cursor, not the game's.
	 *   4. **The camera.** Fixed strategic angle looking down the map. Roblox's default
	 *      camera would put the player inside a tile; this build has no close-up play yet,
	 *      so the camera is a controlled top-down view rather than a free one.
	 *
	 * The order flow is: click an army of your realm to select it, click a province to
	 * march there. The server validates and replies, and the reply is shown in the status
	 * line — a refused order that vanishes silently is indistinguishable from a broken
	 * client.
	 
]]
local _renderer = TS.import(script, script.Parent, "map", "renderer")
local buildFurniture = _renderer.buildFurniture
local buildMap = _renderer.buildMap
local mapCentre = _renderer.mapCentre
local mapExtent = _renderer.mapExtent
local updateFurniture = _renderer.updateFurniture
local updateMap = _renderer.updateMap
local _armies = TS.import(script, script.Parent, "map", "armies")
local createArmyModel = _armies.createArmyModel
local updateArmies = _armies.updateArmies
local _hud = TS.import(script, script.Parent, "hud", "hud")
local createDiplomacyPanel = _hud.createDiplomacyPanel
local createHud = _hud.createHud
local createLobbyPanel = _hud.createLobbyPanel
local realmColour = TS.import(script, script.Parent, "map", "palette").realmColour
local remotesFolder = game:GetService("ReplicatedStorage"):WaitForChild("SovereignRemotes")
local worldFrame = remotesFolder:WaitForChild("WorldFrame")
local requestSpeed = remotesFolder:WaitForChild("RequestSpeed")
local requestOrder = remotesFolder:WaitForChild("RequestOrder")
local orderReply = remotesFolder:WaitForChild("OrderReply")
local assignment = remotesFolder:WaitForChild("Assignment")
local requestDiplomacy = remotesFolder:WaitForChild("RequestDiplomacy")
local diplomacyReply = remotesFolder:WaitForChild("DiplomacyReply")
local requestLobby = remotesFolder:WaitForChild("RequestLobby")
local lobbyUpdate = remotesFolder:WaitForChild("LobbyUpdate")
--* A frame flattened into what the client draws. See `broadcastWorld`. 
local PROVINCE_STRIDE = 8
local ARMY_STRIDE = 11
local lastFrame
local mapModel
local armyModel
local furniture
local hud
local diplomacy
local lobby
--* The realm this client was assigned by the server, learned from its own armies. 
local myRealm = -1
local player = game:GetService("Players").LocalPlayer
local playerGui = player:WaitForChild("PlayerGui")
-- ── camera ────────────────────────────────────────────────────────────────
local camera = game:GetService("Workspace").CurrentCamera
if camera ~= nil then
	camera.CameraType = Enum.CameraType.Scriptable
	-- The world generates on the server, which takes a moment, and the map is built from
	-- the first frame. Until then the camera has to point *somewhere*: the default camera
	-- sits at the origin looking at nothing, which reads as a broken game rather than a
	-- loading one.
	camera.CFrame = CFrame.lookAt(Vector3.new(0, 2400, 2600), Vector3.new(0, 0, 0))
end
local function frameCamera(centre, extent)
	if camera == nil then
		return nil
	end
	-- A 70-degree field of view sees about 1.4x its height at the distance of the
	-- subject, so a map of `extent` studs needs roughly that much altitude, with a
	-- little margin for the HUD down the sides.
	local altitude = extent * 0.85
	camera.CFrame = CFrame.lookAt(Vector3.new(centre.X, altitude, centre.Z + extent * 0.42), centre)
end
local lighting = game:GetService("Lighting")
lighting.Ambient = Color3.fromRGB(64, 60, 54)
lighting.OutdoorAmbient = Color3.fromRGB(80, 76, 68)
lighting.Brightness = 2
-- ── diplomacy panel ───────────────────────────────────────────────────────
local function buildDiplomacy()
	diplomacy = createDiplomacyPanel(playerGui, {
		onWar = function(target)
			return requestDiplomacy:FireServer("war", target)
		end,
		onPeace = function(target)
			return requestDiplomacy:FireServer("peace", target)
		end,
		onAccept = function(target)
			return requestDiplomacy:FireServer("accept", target)
		end,
	})
end
-- ── HUD ───────────────────────────────────────────────────────────────────
hud = createHud(playerGui, {
	onOrder = function(armyId, provinceId)
		return requestOrder:FireServer(armyId, provinceId)
	end,
	onSpeed = function(speed)
		return requestSpeed:FireServer(speed)
	end,
})
buildDiplomacy()
-- ── lobby ─────────────────────────────────────────────────────────────────
lobby = createLobbyPanel(playerGui, {
	onPropose = function(year)
		return requestLobby:FireServer("year", year)
	end,
	onStart = function()
		return requestLobby:FireServer("start")
	end,
})
lobbyUpdate.OnClientEvent:Connect(function(phase, proposals, leadingYear, chosenYear, canStart, hostRealm, playerCount, claimedCount)
	local _result = lobby
	if _result ~= nil then
		_result:update(phase, proposals, leadingYear, chosenYear, canStart, hostRealm, playerCount, claimedCount, myRealm)
	end
	-- The lobby panel owns the screen until the campaign opens; once it closes, the HUD
	-- is what the player reads.
	if phase == "playing" and hud ~= nil then
		hud:status(`{chosenYear} · the campaign has begun`)
	end
end)
local diplomacyButton = Instance.new("TextButton")
diplomacyButton.Name = "DiplomacyToggle"
diplomacyButton.AnchorPoint = Vector2.new(1, 0)
diplomacyButton.Position = UDim2.new(1, -16, 0, 16)
diplomacyButton.Size = UDim2.new(0, 132, 0, 32)
diplomacyButton.BackgroundColor3 = Color3.fromRGB(23, 19, 15)
diplomacyButton.BackgroundTransparency = 0.2
diplomacyButton.BorderSizePixel = 0
diplomacyButton.Font = Enum.Font.GothamBold
diplomacyButton.TextSize = 14
diplomacyButton.TextColor3 = Color3.fromRGB(196, 156, 74)
diplomacyButton.Text = "diplomacy"
diplomacyButton.Parent = playerGui
diplomacyButton.MouseButton1Click:Connect(function()
	if diplomacy == nil then
		return nil
	end
	if diplomacy:isOpen() then
		diplomacy:close()
	else
		diplomacy:open()
	end
end)
-- ── loading ───────────────────────────────────────────────────────────────
-- The server generates ~580 provinces before it sends anything. On a cold server that
-- is a few hundred milliseconds, but a player staring at an empty sky has no way to
-- tell that from a game that failed to load, so the wait is stated rather than implied.
local loading = Instance.new("ScreenGui")
loading.Name = "SovereignLoading"
loading.IgnoreGuiInset = true
loading.ResetOnSpawn = false
loading.Parent = playerGui
local loadingText = Instance.new("TextLabel")
loadingText.BackgroundColor3 = Color3.fromRGB(18, 16, 14)
loadingText.BackgroundTransparency = 0
loadingText.BorderSizePixel = 0
loadingText.Size = UDim2.new(1, 0, 1, 0)
loadingText.Font = Enum.Font.GothamBold
loadingText.TextSize = 20
loadingText.TextColor3 = Color3.fromRGB(196, 156, 74)
loadingText.Text = "SOVEREIGN\nraising the world…"
loadingText.TextScaled = false
loadingText.Parent = loading
local function doneLoading()
	loading:Destroy()
end
-- ── frame handling ────────────────────────────────────────────────────────
worldFrame.OnClientEvent:Connect(function(tick, paused, speed, realms, provinces, armies, wars, borders, startYear)
	lastFrame = {
		tick = tick,
		startYear = startYear,
		paused = paused,
		speed = speed,
		realms = realms,
		provinces = provinces,
		armies = armies,
		wars = wars,
		borders = borders,
	}
	if loading.Parent ~= nil then
		doneLoading()
	end
	if mapModel == nil then
		local workspace = game:GetService("Workspace")
		mapModel = buildMap(provinces, workspace)
		-- Scenery is built once from the first frame: terrain and province kind never
		-- change during a campaign, so the geometry is static and only its tint moves.
		furniture = buildFurniture(provinces, workspace)
		frameCamera(mapCentre(mapModel), mapExtent(mapModel))
	else
		updateMap(mapModel, provinces)
	end
	if furniture ~= nil then
		updateFurniture(furniture, provinces, realmColour)
	end
	if armyModel == nil then
		armyModel = createArmyModel(game:GetService("Workspace"))
	end
	updateArmies(armyModel, armies)
	local provinceCount = #provinces / PROVINCE_STRIDE
	local armyCount = #armies / ARMY_STRIDE
	local myProvinces = 0
	if myRealm >= 0 then
		do
			local i = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					i += PROVINCE_STRIDE
				else
					_shouldIncrement = true
				end
				if not (i < #provinces) then
					break
				end
				if provinces[i + 2] == myRealm then
					myProvinces += 1
				end
			end
		end
	end
	local myArmies = 0
	if myRealm >= 0 then
		do
			local i = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					i += ARMY_STRIDE
				else
					_shouldIncrement = true
				end
				if not (i < #armies) then
					break
				end
				if armies[i + 2] == myRealm then
					myArmies += 1
				end
			end
		end
	end
	local _result = hud
	if _result ~= nil then
		_result:setTop(tick, startYear, paused, speed, myRealm, if myRealm >= 0 then myProvinces else provinceCount, if myRealm >= 0 then myArmies else armyCount)
	end
	-- Diplomacy rows, rebuilt from the frame rather than tracked separately: the frame
	-- is the only thing that knows which wars exist, and a panel that keeps its own copy
	-- of the war list is a panel that goes stale the first time an AI makes peace.
	if diplomacy ~= nil and myRealm >= 0 then
		local rows = {}
		do
			local i = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					i += 5
				else
					_shouldIncrement = true
				end
				if not (i < #realms) then
					break
				end
				local id = realms[i + 1]
				local alive = realms[i + 2] == 1
				if not alive or id == myRealm then
					continue
				end
				local atWarWith = false
				do
					local w = 0
					local _shouldIncrement_1 = false
					while true do
						if _shouldIncrement_1 then
							w += 3
						else
							_shouldIncrement_1 = true
						end
						if not (w + 3 <= #wars) then
							break
						end
						if (wars[w + 1] == myRealm and wars[w + 2] == id) or (wars[w + 1] == id and wars[w + 2] == myRealm) then
							atWarWith = true
						end
					end
				end
				local _arg0 = {
					id = id,
					name = `Realm {id + 1}`,
					bordering = (table.find(borders, id) or 0) - 1 >= 0,
					atWar = atWarWith,
				}
				table.insert(rows, _arg0)
			end
		end
		diplomacy:update(rows, 0)
	end
end)
-- ── input ─────────────────────────────────────────────────────────────────
local playerScripts = game:GetService("Players").LocalPlayer
--[[
	*
	 * Click handling.
	 *
	 * A ray from the camera through the cursor, intersected with the tile plane, is the
	 * only way to map a screen position to a province that survives a rotated or zoomed
	 * camera. Reading the clicked part's `province` attribute is then exact — no nearest-
	 * centre search, no ambiguity at a border — which is what makes selecting the province
	 * you actually meant possible.
	 
]]
local armyNear, armyIndex, stanceName
game:GetService("UserInputService").InputBegan:Connect(function(input)
	if input.UserInputType ~= Enum.UserInputType.MouseButton1 then
		return nil
	end
	local frame = lastFrame
	if frame == nil or mapModel == nil or hud == nil then
		return nil
	end
	local mouse = game:GetService("UserInputService"):GetMouseLocation()
	local _unitRay = camera
	if _unitRay ~= nil then
		_unitRay = _unitRay:ScreenPointToRay(mouse.X, mouse.Y)
	end
	local unitRay = _unitRay
	if unitRay == nil then
		return nil
	end
	local hit = game:GetService("Workspace"):Raycast(unitRay.Origin, unitRay.Direction * 20000, RaycastParams.new())
	if hit == nil then
		hud:clearSelection()
		return nil
	end
	local attribute = hit.Instance:GetAttribute("province")
	if attribute == nil then
		return nil
	end
	local provinceId = attribute
	-- Province panel always updates: the player needs to know what they are clicking
	-- even before they have an army.
	local base = provinceId * PROVINCE_STRIDE
	local owner = frame.provinces[base + 2]
	local kind = frame.provinces[base + 7]
	local kindName = if kind == 1 then "city" elseif kind == 2 then "castle" elseif kind == 3 then "village" else "wilderness"
	local ownerName = if owner >= 0 then `realm {owner + 1}` else "unclaimed"
	hud:setProvince(`Province {provinceId + 1}`, ownerName, kindName, 0)
	if hud.selected >= 0 then
		-- An army is selected: this click is an order.
		hud:status(`marching to province {provinceId + 1}`)
		requestOrder:FireServer(hud.selected, provinceId)
		return nil
	end
	-- Nothing selected: try to select an army near this province.
	local armyId = armyNear(frame.armies, provinceId)
	if armyId >= 0 then
		local idx = armyIndex(frame.armies, armyId)
		if idx >= 0 then
			local stance = stanceName(frame.armies[idx + 8])
			hud:setSelection(armyId, frame.armies[idx + 7], stance)
			hud:status("select a province to march")
		end
	end
end)
--* The first army standing in a province, or -1. 
function armyNear(armies, provinceId)
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += ARMY_STRIDE
			else
				_shouldIncrement = true
			end
			if not (i < #armies) then
				break
			end
			if armies[i + 3] == provinceId then
				return armies[i + 1]
			end
		end
	end
	return -1
end
function armyIndex(armies, armyId)
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += ARMY_STRIDE
			else
				_shouldIncrement = true
			end
			if not (i < #armies) then
				break
			end
			if armies[i + 1] == armyId then
				return i
			end
		end
	end
	return -1
end
function stanceName(stance)
	if stance == 1 then
		return "marching"
	end
	if stance == 2 then
		return "camped"
	end
	if stance == 3 then
		return "besieging"
	end
	if stance == 4 then
		return "in battle"
	end
	if stance == 5 then
		return "routing"
	end
	if stance == 6 then
		return "defending"
	end
	if stance == 7 then
		return "raiding"
	end
	return "idle"
end
--[[
	*
	 * Realm assignment.
	 *
	 * The server decides which realm a player commands and says so once. Until it does, the
	 * client draws the map but not a realm's numbers — the alternative, guessing from the
	 * first army in the frame, shows the wrong realm to every player but one.
	 
]]
assignment.OnClientEvent:Connect(function(realmId, name, culture)
	myRealm = realmId
	if hud == nil then
		return nil
	end
	if realmId < 0 then
		hud:status("spectating — no realm available")
		return nil
	end
	hud:status(`commanding {name} ({culture})`)
end)
orderReply.OnClientEvent:Connect(function(ok, reason)
	if hud == nil then
		return nil
	end
	hud:status(if ok then reason else `refused: {reason}`)
	if ok then
		hud:clearSelection()
	end
end)
