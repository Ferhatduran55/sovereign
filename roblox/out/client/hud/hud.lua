-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * The HUD: what the player is looking at, what they have selected, and what they can
	 * tell it to do.
	 *
	 * Kept deliberately small. A grand-strategy HUD becomes a spreadsheet if every number
	 * the simulation knows is on screen; the panels here answer the three questions a
	 * player actually asks in a minute of play — what year is it, whose province is this,
	 * and what is my army doing — and every other number lives one click away or not at
	 * all in this build.
	 *
	 * The order flow is a two-step selection, which is the standard for the genre and the
	 * only flow that works with a mouse: click an army to select it, click a province to
	 * send it there. There is no confirmation dialog because a march can be countermanded
	 * by selecting the army again, and a modal for every order is how a strategy game
	 * becomes tedious.
	 
]]
local _clock = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "clock")
local TICKS_PER_DAY = _clock.TICKS_PER_DAY
local yearOf = _clock.yearOf
--* Renders a strength as "1.2k" once it passes a thousand. 
local function men(n)
	return if n >= 1000 then `{math.floor(n / 100) / 10}k` else `{n}`
end
--[[
	*
	 * Same rule as `DiplomacyCallbacks`: properties, not methods. `onOrder` is *already*
	 * an arrow property and the order path worked; `onSpeed` was declared with method
	 * syntax and compiled to `callbacks:onSpeed(speed)` — which passes the callbacks table
	 * as `self` and sends the *speed* where `requestSpeed.FireServer` expected nothing
	 * else. It happened to send a number either way, so the speed buttons worked by
	 * accident with every click reporting `self`.
	 
]]
local PALETTE = {
	panel = Color3.fromRGB(23, 19, 15),
	text = Color3.fromRGB(233, 224, 204),
	dim = Color3.fromRGB(160, 150, 132),
	accent = Color3.fromRGB(196, 156, 74),
}
local function panel(parent, x, y, w, h)
	local frame = Instance.new("Frame")
	frame.BackgroundColor3 = PALETTE.panel
	frame.BackgroundTransparency = 0.25
	frame.BorderSizePixel = 0
	frame.Position = UDim2.new(0, x, 0, y)
	frame.Size = UDim2.new(0, w, 0, h)
	frame.Parent = parent
	return frame
end
local function label(parent, text, size, y)
	local l = Instance.new("TextLabel")
	l.BackgroundTransparency = 1
	l.Font = Enum.Font.Gotham
	l.TextSize = size
	l.TextColor3 = PALETTE.text
	l.TextXAlignment = Enum.TextXAlignment.Left
	l.TextYAlignment = Enum.TextYAlignment.Top
	l.Position = UDim2.new(0, 10, 0, y)
	l.Size = UDim2.new(1, -20, 0, size + 6)
	l.Text = text
	l.Parent = parent
	return l
end
local function createHud(playerGui, callbacks)
	local gui = Instance.new("ScreenGui")
	gui.Name = "SovereignHud"
	gui.ResetOnSpawn = false
	gui.IgnoreGuiInset = true
	gui.Parent = playerGui
	-- ── top bar: date, speed, size of the realm ──────────────────────────────
	local top = panel(gui, 16, 16, 360, 84)
	local dateLine = label(top, "1200 · day 1", 17, 8)
	local realmLine = label(top, "", 14, 30)
	local statusLine = label(top, "", 13, 54)
	statusLine.TextColor3 = PALETTE.accent
	-- ── speed controls ───────────────────────────────────────────────────────
	local speeds = { 0, 1, 2, 4, 8 }
	local speedRow = Instance.new("Frame")
	speedRow.BackgroundTransparency = 1
	speedRow.Position = UDim2.new(0, 380, 0, 16)
	speedRow.Size = UDim2.new(0, 240, 0, 34)
	speedRow.Parent = gui
	local speedButtons = {}
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < #speeds) then
				break
			end
			local b = Instance.new("TextButton")
			b.BackgroundColor3 = PALETTE.panel
			b.BackgroundTransparency = 0.25
			b.BorderSizePixel = 0
			b.Font = Enum.Font.GothamBold
			b.TextSize = 14
			b.TextColor3 = PALETTE.text
			b.Text = if speeds[i + 1] == 0 then "❚❚" else `{speeds[i + 1]}x`
			b.Position = UDim2.new(0, i * 47, 0, 0)
			b.Size = UDim2.new(0, 43, 0, 32)
			b.Parent = speedRow
			local speed = speeds[i + 1]
			b.MouseButton1Click:Connect(function()
				return callbacks.onSpeed(speed)
			end)
			table.insert(speedButtons, b)
		end
	end
	-- ── selection panel ──────────────────────────────────────────────────────
	local sel = panel(gui, 16, 112, 360, 96)
	sel.Visible = false
	local selTitle = label(sel, "", 16, 8)
	local selBody = label(sel, "", 13, 32)
	local selHint = label(sel, "click a province to march there", 12, 62)
	selHint.TextColor3 = PALETTE.dim
	-- ── province panel (bottom right) ────────────────────────────────────────
	local prov = panel(gui, 0, 0, 300, 92)
	prov.AnchorPoint = Vector2.new(1, 1)
	prov.Position = UDim2.new(1, -16, 1, -16)
	local provName = label(prov, "", 16, 8)
	local provOwner = label(prov, "", 13, 32)
	local provGarrison = label(prov, "", 12, 55)
	local hud
	hud = {
		gui = gui,
		selected = -1,
		status = function(self, text)
			statusLine.Text = text
		end,
		setTop = function(self, tick, startYear, paused, speed, realm, provinces, armies)
			local year = yearOf(tick, startYear)
			local day = math.floor(tick / TICKS_PER_DAY) % 360
			dateLine.Text = `{year} · day {day + 1}`
			local pace = if paused then "paused" else `{speed}x`
			realmLine.Text = `Realm {realm + 1} · {provinces} provinces · {armies} armies · {pace}`
			do
				local i = 0
				local _shouldIncrement = false
				while true do
					if _shouldIncrement then
						i += 1
					else
						_shouldIncrement = true
					end
					if not (i < #speedButtons) then
						break
					end
					local active = (speeds[i + 1] == 0 and paused) or (speeds[i + 1] ~= 0 and not paused and speeds[i + 1] == speed)
					speedButtons[i + 1].BackgroundColor3 = if active then PALETTE.accent else PALETTE.panel
					speedButtons[i + 1].TextColor3 = if active then PALETTE.panel else PALETTE.text
				end
			end
		end,
		setSelection = function(self, armyId, menCount, stance)
			hud.selected = armyId
			sel.Visible = true
			selTitle.Text = `Army {armyId}`
			selBody.Text = `{men(menCount)} men · {stance}`
		end,
		clearSelection = function(self)
			hud.selected = -1
			sel.Visible = false
		end,
		setProvince = function(self, name, owner, kind, garrison)
			provName.Text = name
			provOwner.Text = `{owner} · {kind}`
			provGarrison.Text = if garrison > 0 then `garrison {men(garrison)}` else "no garrison"
		end,
	}
	return hud
end
--[[
	*
	 * The diplomacy panel: who you can fight, who you are fighting, and how to stop.
	 *
	 * A strategy game's diplomacy is usually a list of names, which is a list nobody reads.
	 * What a player actually needs to decide is "can I attack this one" and "can I get out
	 * of this war", so the panel shows each bordering realm with what the server will let
	 * you do to it, and each war you are in with a peace button.
	 *
	 * The panel never decides anything. It sends a request and shows the server's answer in
	 * the status line; a refusal arrives with a reason, and the list refreshes on the next
	 * frame. That is the only version that cannot lie about what the game will allow.
	 
]]
--* One drawn row, exposed so a test can read what the panel actually offers. 
--[[
	*
	 * Callbacks are function *properties*, not methods.
	 *
	 * Declared as `onWar(target: number): void` (method syntax) roblox-ts compiles the
	 * call site to `callbacks:onWar(target)`, which passes `callbacks` as an implicit
	 * `self` and silently shifts the real argument away. Every war button then fired with
	 * the wrong realm — a table instead of a number — and the server refused the request
	 * for a reason that pointed nowhere near the bug. Declaring them as properties with
	 * arrow types compiles to a plain function call.
	 
]]
local function createDiplomacyPanel(parent, callbacks)
	local frame = Instance.new("Frame")
	frame.Name = "Diplomacy"
	frame.BackgroundColor3 = PALETTE.panel
	frame.BackgroundTransparency = 0.12
	frame.BorderSizePixel = 0
	frame.AnchorPoint = Vector2.new(1, 0)
	frame.Position = UDim2.new(1, -16, 0, 112)
	frame.Size = UDim2.new(0, 320, 0, 360)
	frame.Visible = false
	frame.Parent = parent
	local title = Instance.new("TextLabel")
	title.BackgroundTransparency = 1
	title.Font = Enum.Font.GothamBold
	title.TextSize = 16
	title.TextColor3 = PALETTE.accent
	title.TextXAlignment = Enum.TextXAlignment.Left
	title.Position = UDim2.new(0, 12, 0, 10)
	title.Size = UDim2.new(1, -24, 0, 22)
	title.Text = "Diplomacy"
	title.Parent = frame
	local note = Instance.new("TextLabel")
	note.BackgroundTransparency = 1
	note.Font = Enum.Font.Gotham
	note.TextSize = 12
	note.TextColor3 = PALETTE.dim
	note.TextXAlignment = Enum.TextXAlignment.Left
	note.TextYAlignment = Enum.TextYAlignment.Top
	note.Position = UDim2.new(0, 12, 0, 34)
	note.Size = UDim2.new(1, -24, 0, 32)
	note.Text = ""
	note.Parent = frame
	--* Rows are pooled like the army markers; a panel rebuilt per frame would churn. 
	local rows = {}
	local ROW_HEIGHT = 38
	local panel = {
		frame = frame,
		open = function(self)
			frame.Visible = true
		end,
		close = function(self)
			frame.Visible = false
		end,
		isOpen = function(self)
			return frame.Visible
		end,
		update = function(self, list, warYear)
			-- Grow the pool as needed. The list is at most seven rows on an eight-realm map.
			while #rows < #list do
				local holder = Instance.new("Frame")
				holder.BackgroundTransparency = 1
				holder.Position = UDim2.new(0, 12, 0, 70 + #rows * ROW_HEIGHT)
				holder.Size = UDim2.new(1, -24, 0, ROW_HEIGHT - 4)
				holder.Parent = frame
				local label = Instance.new("TextLabel")
				label.BackgroundTransparency = 1
				label.Font = Enum.Font.Gotham
				label.TextSize = 13
				label.TextColor3 = PALETTE.text
				label.TextXAlignment = Enum.TextXAlignment.Left
				label.Size = UDim2.new(0.55, 0, 0, ROW_HEIGHT - 4)
				label.Text = ""
				label.Parent = holder
				local war = Instance.new("TextButton")
				war.BackgroundColor3 = Color3.fromRGB(120, 52, 44)
				war.BorderSizePixel = 0
				war.Font = Enum.Font.GothamBold
				war.TextSize = 12
				war.TextColor3 = PALETTE.text
				war.Position = UDim2.new(0.58, 0, 0, 4)
				war.Size = UDim2.new(0.19, 0, 0, ROW_HEIGHT - 12)
				war.Text = "war"
				war.Parent = holder
				local peace = Instance.new("TextButton")
				peace.BackgroundColor3 = Color3.fromRGB(48, 72, 56)
				peace.BorderSizePixel = 0
				peace.Font = Enum.Font.GothamBold
				peace.TextSize = 12
				peace.TextColor3 = PALETTE.text
				peace.Position = UDim2.new(0.79, 0, 0, 4)
				peace.Size = UDim2.new(0.19, 0, 0, ROW_HEIGHT - 12)
				peace.Text = "peace"
				peace.Parent = holder
				local index = #rows
				war.MouseButton1Click:Connect(function()
					local row = rows[index + 1]
					if row ~= nil then
						callbacks.onWar(row.target)
					end
				end)
				peace.MouseButton1Click:Connect(function()
					local row = rows[index + 1]
					if row ~= nil then
						callbacks.onPeace(row.target)
					end
				end)
				local _arg0 = {
					holder = holder,
					label = label,
					war = war,
					peace = peace,
					target = -1,
				}
				table.insert(rows, _arg0)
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
					if not (i < #rows) then
						break
					end
					local row = rows[i + 1]
					if i >= #list then
						row.holder.Visible = false
						continue
					end
					local info = list[i + 1]
					row.holder.Visible = true
					row.target = info.id
					local relation = if info.atWar then "at war" elseif info.bordering then "bordering" else "distant"
					row.label.Text = `{info.name} — {relation}`
					-- A button that the server would refuse should not be offered. Hiding it is not
					-- security -- the server refuses anyway -- but offering an action that always
					-- fails is how a UI teaches players to distrust it.
					row.war.Visible = info.bordering and not info.atWar
					row.peace.Visible = info.atWar
				end
			end
			local wait = if warYear > 0 then `Your realm may next declare war in {warYear}.` else ""
			note.Text = wait
		end,
		view = function(self)
			local out = {}
			for _, row in rows do
				if not row.holder.Visible then
					continue
				end
				local _arg0 = {
					target = row.target,
					warVisible = row.war.Visible,
					peaceVisible = row.peace.Visible,
				}
				table.insert(out, _arg0)
			end
			return out
		end,
		pressWar = function(self, target)
			for _, row in rows do
				if row.target == target and row.war.Visible then
					callbacks.onWar(target)
				end
			end
		end,
		pressPeace = function(self, target)
			for _, row in rows do
				if row.target == target and row.peace.Visible then
					callbacks.onPeace(target)
				end
			end
		end,
	}
	return panel
end
--* Appended to the panel object after construction; see `createDiplomacyPanel`. 
--[[
	*
	 * The lobby panel: choose a year, watch the votes, start the match.
	 *
	 * This is the first screen a player sees, and it exists because a Roblox server is
	 * already running a world before anyone can decide anything. The board is drawn behind
	 * it, fogged, so the year being voted on is a year the player can already see the shape
	 * of -- choosing 1450 shows you the world you are choosing it for.
	 *
	 * Two things the panel deliberately does not do:
	 *
	 * - **It does not decide the year.** It sends a proposal and draws what the server says
	 *   the tally is. A client-side majority would be a client-side majority of one client.
	 * - **It does not hide the vote.** Every proposal is shown with the realm that made it,
	 *   because a vote whose tally is private is a vote nobody can argue with.
	 
]]
--* Quick-pick years, so a player can vote without typing. 
local LOBBY_YEARS = { 0, 800, 1200, 1450, 1789, 1914, 2025 }
local function createLobbyPanel(parent, callbacks)
	local frame = Instance.new("Frame")
	frame.Name = "Lobby"
	frame.AnchorPoint = Vector2.new(0.5, 0.5)
	frame.Position = UDim2.new(0.5, 0, 0.5, 0)
	frame.Size = UDim2.new(0, 420, 0, 340)
	frame.BackgroundColor3 = PALETTE.panel
	frame.BackgroundTransparency = 0.06
	frame.BorderSizePixel = 0
	-- Hidden until the server says the lobby is open. `Frame.Visible` defaults to true, so
	-- without this the panel is on screen from the moment it is built -- including after
	-- the campaign has started, when there is nothing to vote on.
	frame.Visible = false
	frame.Parent = parent
	local title = Instance.new("TextLabel")
	title.BackgroundTransparency = 1
	title.Font = Enum.Font.GothamBold
	title.TextSize = 20
	title.TextColor3 = PALETTE.accent
	title.Size = UDim2.new(1, 0, 0, 34)
	title.Position = UDim2.new(0, 0, 0, 12)
	title.Text = "SOVEREIGN"
	title.Parent = frame
	local subtitle = Instance.new("TextLabel")
	subtitle.BackgroundTransparency = 1
	subtitle.Font = Enum.Font.Gotham
	subtitle.TextSize = 13
	subtitle.TextColor3 = PALETTE.dim
	subtitle.Size = UDim2.new(1, -32, 0, 36)
	subtitle.Position = UDim2.new(0, 16, 0, 44)
	subtitle.TextWrapped = true
	subtitle.TextXAlignment = Enum.TextXAlignment.Left
	subtitle.Text = "Choose the year the campaign opens in. The world starts frozen; the year with the most votes wins."
	subtitle.Parent = frame
	-- One button per quick-pick year.
	local yearButtons = {}
	local perRow = #LOBBY_YEARS
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < #LOBBY_YEARS) then
				break
			end
			local b = Instance.new("TextButton")
			b.BackgroundColor3 = PALETTE.panel
			b.BackgroundTransparency = 0.2
			b.BorderSizePixel = 0
			b.Font = Enum.Font.GothamBold
			b.TextSize = 13
			b.TextColor3 = PALETTE.text
			b.Size = UDim2.new(1 / perRow, -6, 0, 34)
			b.Position = UDim2.new(i / perRow, 3, 0, 86)
			b.Text = `{LOBBY_YEARS[i + 1]}`
			b.Parent = frame
			local year = LOBBY_YEARS[i + 1]
			b.MouseButton1Click:Connect(function()
				return callbacks.onPropose(year)
			end)
			table.insert(yearButtons, b)
		end
	end
	local tally = Instance.new("TextLabel")
	tally.BackgroundTransparency = 1
	tally.Font = Enum.Font.Gotham
	tally.TextSize = 13
	tally.TextColor3 = PALETTE.text
	tally.Size = UDim2.new(1, -32, 0, 120)
	tally.Position = UDim2.new(0, 16, 0, 132)
	tally.TextWrapped = true
	tally.TextXAlignment = Enum.TextXAlignment.Left
	tally.TextYAlignment = Enum.TextYAlignment.Top
	tally.Text = ""
	tally.Parent = frame
	local start = Instance.new("TextButton")
	start.BackgroundColor3 = Color3.fromRGB(48, 72, 56)
	start.BorderSizePixel = 0
	start.Font = Enum.Font.GothamBold
	start.TextSize = 16
	start.TextColor3 = PALETTE.text
	start.AnchorPoint = Vector2.new(0.5, 1)
	start.Position = UDim2.new(0.5, 0, 1, -14)
	start.Size = UDim2.new(0, 220, 0, 40)
	start.Text = "begin the campaign"
	start.Parent = frame
	start.MouseButton1Click:Connect(function()
		return callbacks.onStart()
	end)
	local panel = {
		frame = frame,
		isOpen = function(self)
			return frame.Visible
		end,
		update = function(self, phase, proposals, leadingYear, chosenYear, canStartNow, hostRealm, playerCount, claimedCount, myRealm)
			-- The panel is only for the years before the campaign opens. Once the loop is
			-- running it is not a lobby any more, and a panel that stayed up would suggest the
			-- year could still be changed.
			if phase == "playing" then
				frame.Visible = false
				return nil
			end
			frame.Visible = true
			-- Which years are in play, and who is behind them. Built from the flat pairs the
			-- server sends, so the panel can never hold a vote the server did not count.
			local counts = {}
			do
				local i = 0
				local _shouldIncrement = false
				while true do
					if _shouldIncrement then
						i += 2
					else
						_shouldIncrement = true
					end
					if not (i + 1 < #proposals) then
						break
					end
					local realm = proposals[i + 1]
					local year = proposals[i + 2]
					local list = counts[year]
					if list == nil then
						local _arg1 = { realm }
						counts[year] = _arg1
					else
						table.insert(list, realm)
					end
				end
			end
			local text = ""
			if playerCount == 0 then
				text = "Waiting for players."
			else
				-- ▼ ReadonlyMap.size ▼
				local _size = 0
				for _ in counts do
					_size += 1
				end
				-- ▲ ReadonlyMap.size ▲
				if _size == 0 then
					text = `{playerCount} here, {claimedCount} commanding a realm.\nNobody has proposed a year yet.`
				else
					for year, realms in counts do
						local who = {}
						for _, r in realms do
							local _arg0 = `R{r + 1}`
							table.insert(who, _arg0)
						end
						local mark = if year == leadingYear then "  ← leading" else ""
						text ..= `{year}: {table.concat(who, ", ")}{mark}\n`
					end
					if leadingYear >= 0 then
						text ..= `\nLeading: {leadingYear}`
					end
				end
			end
			tally.Text = text
			-- Highlight the leading year so the panel answers "what is winning" at a glance.
			do
				local i = 0
				local _shouldIncrement = false
				while true do
					if _shouldIncrement then
						i += 1
					else
						_shouldIncrement = true
					end
					if not (i < #yearButtons) then
						break
					end
					local isLead = LOBBY_YEARS[i + 1] == leadingYear
					yearButtons[i + 1].BackgroundColor3 = if isLead then PALETTE.accent else PALETTE.panel
					yearButtons[i + 1].TextColor3 = if isLead then PALETTE.panel else PALETTE.text
				end
			end
			start.Visible = true
			start.BackgroundColor3 = if canStartNow then Color3.fromRGB(48, 84, 60) else Color3.fromRGB(46, 44, 42)
			start.TextColor3 = if canStartNow then PALETTE.text else PALETTE.dim
			if canStartNow then
				start.Text = if leadingYear >= 0 then `begin in {leadingYear}` else "begin the campaign"
			elseif claimedCount > 1 then
				local _exp = claimedCount
				-- ▼ ReadonlyMap.size ▼
				local _size = 0
				for _ in counts do
					_size += 1
				end
				-- ▲ ReadonlyMap.size ▲
				start.Text = `waiting for {_exp - _size} more vote(s)`
			else
				start.Text = "propose a year to begin"
			end
			-- The button refuses nothing on the client -- the server decides -- but a button
			-- that looks pressable and does nothing is how a UI teaches players to distrust it.
			start.Active = canStartNow
			if myRealm >= 0 and hostRealm >= 0 and myRealm ~= hostRealm then
				subtitle.Text = `Realm {myRealm + 1}. The lobby is led by realm {hostRealm + 1}.`
			elseif myRealm >= 0 then
				subtitle.Text = `Realm {myRealm + 1}. Choose the year the campaign opens in.`
			end
		end,
	}
	return panel
end
return {
	createHud = createHud,
	createDiplomacyPanel = createDiplomacyPanel,
	createLobbyPanel = createLobbyPanel,
}
