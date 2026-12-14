#!/usr/bin/env python3
"""Run the client's presentation code against the stub and check what it draws.

The client was the only part of the port with no gate at all: it compiled, which
proved it parsed, and nothing else. This gate boots it against a fake Roblox
runtime with a generated world and checks the three things a player would notice
immediately if they were wrong:

  - the map builds one tile per province and updates in place;
  - armies get banners, and the banners move and are returned to the pool;
  - the HUD reports the date, the realm and the selection.

It also checks the properties a renderer is easy to get wrong and hard to see:
that tiles are the right size for the world scale, that the map is centred on the
camera, and that a frame which changes nothing does not rewrite every tile.

Usage: python3 scripts/run-client-check.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import harness
import roblox_stub

PROBE = r'''
local failures, checks = 0, 0
local function check(name, cond, detail)
  checks = checks + 1
  if not cond then
    failures = failures + 1
    REAL_PRINT("FAIL " .. name .. (detail and (" (" .. detail .. ")") or ""))
  end
end

local SEED = 123456
local w = WORLDGEN.placeRealms(WORLDGEN.generateGeography(SEED, 464), 8, SEED)

-- Build the frame the server broadcasts, using the server's own encoder so the
-- client is tested against the real wire format rather than a hand-written one.
local realms, provinces, armies = {}, {}, {}
for _, r in ipairs(w.realms) do
  realms[#realms + 1] = r.id
  realms[#realms + 1] = r.alive and 1 or 0
  realms[#realms + 1] = #r.provinces
  realms[#realms + 1] = r.stability
  realms[#realms + 1] = r.prestige
end
for _, p in ipairs(w.provinces) do
  provinces[#provinces + 1] = p.id
  provinces[#provinces + 1] = p.realm
  provinces[#provinces + 1] = p.x
  provinces[#provinces + 1] = p.z
  provinces[#provinces + 1] = math.floor(p.prosperity)
  provinces[#provinces + 1] = math.floor(p.population / 100)
  provinces[#provinces + 1] = REMOTES.kindCode(p.kind)
  provinces[#provinces + 1] = REMOTES.terrainCode(p.terrain)
end
for _, r in ipairs(w.realms) do
  if #armies < 3 * 11 then AI.raiseArmy(w, r, 2000) end
end
for _, a in ipairs(w.armies) do
  armies[#armies + 1] = a.id
  armies[#armies + 1] = a.owner
  armies[#armies + 1] = a.province
  armies[#armies + 1] = a.x
  armies[#armies + 1] = a.z
  armies[#armies + 1] = a.destination
  armies[#armies + 1] = ARMY.armyStrength(a)
  armies[#armies + 1] = REMOTES.stanceCode(a.stance)
  armies[#armies + 1] = a.battle
  armies[#armies + 1] = a.siege
  armies[#armies + 1] = math.floor(a.morale * 100)
end

-- 1. the map builds one tile per province
local workspace = game.GetService("Workspace")
local model = RENDERER.buildMap(provinces, workspace)
-- `#tiles` is the length of a table keyed by province id, which is not what it holds.
-- Count explicitly: this is the exact mistake that made the gate report 376 tiles for
-- 377 provinces and look like a renderer bug.
local tileCount = 0
for _ in pairs(model.tiles) do tileCount = tileCount + 1 end
check("one tile per province", tileCount == #w.provinces,
  string.format("%d vs %d", tileCount, #w.provinces))

-- 2. tiles are correctly sized and placed for the world scale
local sample = model.tiles[0]
check("sample tile exists", sample ~= nil)
if sample then
  local p = w.provinces[1]
  local expectedX = p.x * PALETTE.WORLD_TO_STUD
  check("tile sits at the province's world position",
    math.abs(sample.part.Position.X - expectedX) < 1,
    string.format("%.1f vs %.1f", sample.part.Position.X, expectedX))
  check("tile is 1 stud thick", sample.part.Size.Y == 1, tostring(sample.part.Size.Y))
  check("tile carries its province id", sample.part:GetAttribute("province") == 0,
    tostring(sample.part:GetAttribute("province")))
  check("tile is anchored and not collidable", sample.part.Anchored == true and sample.part.CanCollide == false)
end

-- 3. the camera frames the whole map
local centre = RENDERER.mapCentre(model)
local extent = RENDERER.mapExtent(model)
REAL_PRINT(string.format("map: %d tiles, extent %.0f studs, centre (%.0f, %.0f)",
  #w.provinces, extent, centre.X, centre.Z))
check("map extent is plausible for 464 provinces", extent > 2000 and extent < 8000, string.format("%.0f", extent))
-- A tile must be big enough to see and small enough not to swallow its neighbours.
local size = RENDERER.tileSize(provinces)
print(string.format("tile %.1f world units = %.0f studs, span %.0f studs", size, size * PALETTE.WORLD_TO_STUD, extent))
check("tile is visible", size * PALETTE.WORLD_TO_STUD > 8, string.format("%.1f studs", size * PALETTE.WORLD_TO_STUD))
check("tile does not overlap its neighbours", size < 80, string.format("%.1f units", size))

-- 4. updates are incremental: a frame with no changes writes nothing
local changed = RENDERER.updateMap(model, provinces)
check("no-op frame changes nothing", changed == 0, tostring(changed))

-- 5. a province changing hands repaints exactly one tile
local oldOwner = w.provinces[1].realm
local newOwner = (oldOwner + 1) % 8
local painted = {}
for i = 1, #provinces do painted[i] = provinces[i] end
painted[2] = newOwner
local changed2 = RENDERER.updateMap(model, painted)
check("one owner change repaints one tile", changed2 == 1, tostring(changed2))
check("repaint uses the new owner's colour",
  model.tiles[0].owner == newOwner, string.format("%d", model.tiles[0].owner))
local color = model.tiles[0].part.Color
check("repainted tile has a real colour", color.R >= 0 and color.R <= 1, tostring(color.R))

-- 6. armies get banners, which move
local armyModel = ARMIES.createArmyModel(workspace)
ARMIES.updateArmies(armyModel, armies)
local markers = 0
for _ in pairs(armyModel.markers) do markers = markers + 1 end
check("every army gets a marker", markers == #w.armies, string.format("%d vs %d", markers, #w.armies))

local firstMarker
for _, m in pairs(armyModel.markers) do firstMarker = m break end
if firstMarker then
  local before = firstMarker.banner.Position
  -- Move the first army and update again.
  local moved = {}
  for i = 1, #armies do moved[i] = armies[i] end
  moved[4] = moved[4] + 100
  ARMIES.updateArmies(armyModel, moved)
  local after = firstMarker.banner.Position
  check("a moving army's banner moves", (after.X - before.X) ~= 0,
    string.format("%.0f -> %.0f", before.X, after.X))
  check("banner is raised above the tile", after.Y > 10, tostring(after.Y))
  check("banner shows strength", firstMarker.text.Text ~= "", firstMarker.text.Text)
end

-- 7. destroyed armies return their marker to the pool
local fewer = {}
for i = 1, 11 do fewer[i] = armies[i] end
ARMIES.updateArmies(armyModel, fewer)
local remaining = 0
for _ in pairs(armyModel.markers) do remaining = remaining + 1 end
check("destroyed armies lose their markers", remaining == 1, tostring(remaining))
check("markers are pooled, not destroyed", #armyModel.free == #w.armies - 1,
  string.format("%d free", #armyModel.free))

-- 8. the HUD renders the date and the realm
local playerGui = game.GetService("Players").LocalPlayer:WaitForChild("PlayerGui")
local orders, speeds = 0, 0
local hud = HUD.createHud(playerGui, {
  onOrder = function() orders = orders + 1 end,
  onSpeed = function() speeds = speeds + 1 end,
})
check("HUD makes a screen gui", hud.gui ~= nil)
-- A tick ten years and five days into a campaign, computed from the clock rather than
-- hard-coded: the first version of this check wrote `360 * 1200 + 45` and asserted the
-- HUD said 1200, which is true only if a year is 1200 ticks. It is 360 days.
local tenYears = 10 * __CLOCK.DAYS_PER_YEAR * __CLOCK.TICKS_PER_DAY + 5 * __CLOCK.TICKS_PER_DAY
-- `startYear` is now an argument: the lobby votes on the year, so the HUD cannot assume
-- the campaign opened in a constant. This check passes 1200 so the assertion below still
-- reads "ten years after the start".
hud:setTop(tenYears, 1200, false, 4, 2, 37, 3)
-- The labels live inside frames, not directly on the ScreenGui, so a one-level scan
-- finds nothing. Walk the whole tree: this is what the HUD gate should have done the
-- first time, and its absence made every HUD check fail for a reason that had nothing
-- to do with the HUD.
local function collect(node, out)
  for _, child in pairs(rawget(node, "__children") or {}) do
    local t = rawget(child, "Text")
    if type(t) == "string" and t ~= "" then out[#out + 1] = t end
    collect(child, out)
  end
end
local texts = {}
collect(hud.gui, texts)
local joined = table.concat(texts, " | ")
REAL_PRINT("HUD text: " .. joined)
check("HUD shows the year", string.find(joined, tostring(__CLOCK.START_YEAR + 10)) ~= nil, joined)
check("HUD shows the speed", string.find(joined, "4x") ~= nil, joined)
check("HUD shows the province count", string.find(joined, "37") ~= nil, joined)

-- 9. selection shows and clears
hud:setSelection(7, 1240, "marching")
check("selection is recorded", hud.selected == 7, tostring(hud.selected))
hud:clearSelection()
check("selection clears", hud.selected == -1)

-- 10. the diplomacy panel offers exactly what the server will allow -----------
local warCalls, peaceCalls = {}, {}
local diplo = HUD.createDiplomacyPanel(game.GetService("Players").LocalPlayer:WaitForChild("PlayerGui"), {
  onWar = function(t) warCalls[#warCalls + 1] = t end,
  onPeace = function(t) peaceCalls[#peaceCalls + 1] = t end,
  onAccept = function(t) end,
})
check("the diplomacy panel starts closed", diplo.isOpen() == false)
diplo:open()
check("the diplomacy panel opens", diplo:isOpen() == true)

local rows = {
  { id = 2, name = "Realm 3", bordering = true, atWar = false },
  { id = 5, name = "Realm 6", bordering = true, atWar = true },
  { id = 7, name = "Realm 8", bordering = false, atWar = false },
}
diplo:update(rows, 0)
local view = diplo:view()
check("the panel draws one row per realm", #view == 3, tostring(#view))
-- A bordering, peaceful realm offers war but not peace.
check("a bordering peaceful realm offers war", view[1].warVisible == true)
check("a bordering peaceful realm does not offer peace", view[1].peaceVisible == false)
-- An enemy offers peace but not war.
check("an enemy offers peace", view[2].peaceVisible == true)
check("an enemy does not offer war", view[2].warVisible == false)
-- A realm we do not border offers neither. This is the case that stops the client
-- from advertising a war the server's declaration check would refuse.
check("a distant realm offers neither", view[3].warVisible == false and view[3].peaceVisible == false)

diplo:pressWar(2)
check("pressing war sends that row's realm", #warCalls == 1 and warCalls[1] == 2,
  string.format("%d calls, first %s", #warCalls, tostring(warCalls[1])))
-- Pressing an action a row does not offer must do nothing at all.
diplo:pressWar(7)
check("pressing war on a distant realm does nothing", #warCalls == 1, tostring(#warCalls))
diplo:pressPeace(5)
check("pressing peace sends that row's realm", #peaceCalls == 1 and peaceCalls[1] == 5,
  string.format("%d calls, first %s", #peaceCalls, tostring(peaceCalls[1])))

diplo:close()
check("the diplomacy panel closes", diplo.isOpen() == false)

-- 10b. the map has scenery, not just coloured squares ------------------------
-- Build a small frame with one province of every kind and terrain, so the scenery
-- builder is exercised on every branch rather than only on whatever the seed happens
-- to produce.
local sframe = {}
local function prov(id, realm, x, z, kind, terrain)
  sframe[#sframe + 1] = id; sframe[#sframe + 1] = realm
  sframe[#sframe + 1] = x;  sframe[#sframe + 1] = z
  sframe[#sframe + 1] = 40; sframe[#sframe + 1] = 1200
  sframe[#sframe + 1] = kind; sframe[#sframe + 1] = terrain
end
prov(10, 0, 10, 10, 2, 1)   -- castle on a plain
prov(11, 1, 30, 10, 1, 1)   -- city
prov(12, 0, 50, 10, 3, 1)   -- village
prov(13, 0, 70, 10, 0, 3)   -- bare mountain
prov(14, 0, 90, 10, 0, 2)   -- bare hill
prov(15, 0, 110, 10, 0, 5)  -- forest
prov(16, 0, 130, 10, 0, 6)  -- swamp
local space = Instance.new("Folder")
local fx = RENDERER.buildFurniture(sframe, space)
-- A roblox-ts `Map` compiles to a plain Luau table, so the probe counts with `pairs`
-- rather than calling `:size()` the way the TypeScript source reads.
local function countPieces(t)
  local n = 0
  for _ in pairs(t) do n = n + 1 end
  return n
end
check("scenery is built for every province that has any", countPieces(fx.pieces) == 7,
  tostring(countPieces(fx.pieces)))
check("a castle is a castle", fx.pieces[10].Name == "Province10" and #fx.pieces[10]:GetChildren() >= 5)
check("a city is not a castle", fx.pieces[11] ~= nil and #fx.pieces[11]:GetChildren() >= 4)
check("a village is smaller than a city",
  #fx.pieces[12]:GetChildren() < #fx.pieces[11]:GetChildren(),
  string.format("village %d, city %d", #fx.pieces[12]:GetChildren(), #fx.pieces[11]:GetChildren()))
check("mountains are geometry, not a tint", fx.pieces[13] ~= nil and #fx.pieces[13]:GetChildren() >= 2)
check("hills exist but are not mountains",
  fx.pieces[14] ~= nil and #fx.pieces[14]:GetChildren() < #fx.pieces[13]:GetChildren())
check("a forest is trees", fx.pieces[15] ~= nil and #fx.pieces[15]:GetChildren() >= 4)

-- Fog must hide the scenery as well as the tile colour, or a player sees the shape of
-- an enemy capital through the fog while the tile under it is dark.
local hiddenFrame = {}
for i = 1, #sframe do hiddenFrame[i] = sframe[i] end
hiddenFrame[2] = -1   -- province 10 falls out of sight
RENDERER.updateFurniture(fx, hiddenFrame, PALETTE.realmColour)
-- The first child of a castle Model is a Part; find it rather than indexing, because
-- the model's children include the parts only (there are no nested models once the
-- terrain merge has happened).
local function firstPart(model)
  for _, child in pairs(model:GetChildren()) do
    if child.IsA ~= nil and child:IsA("BasePart") then return child end
  end
  return nil
end
local castlePart = firstPart(fx.pieces[10])
if castlePart == nil then
  local kids = fx.pieces[10]:GetChildren()
  check("DEBUG castle children", false, "count=" .. tostring(#kids) .. " class=" .. tostring(rawget(fx.pieces[10], "ClassName")))
end
check("fog hides the scenery on a province", castlePart ~= nil and castlePart.Transparency == 1,
  castlePart ~= nil and tostring(castlePart.Transparency) or "no parts")
local cityPart = firstPart(fx.pieces[11])
check("fog leaves visible scenery alone", cityPart ~= nil and cityPart.Transparency == 0)

-- ...and coming back into sight must restore it, which is the case a one-way hide
-- would fail silently on.
RENDERER.updateFurniture(fx, sframe, PALETTE.realmColour)
check("scenery returns when a province is seen again",
  firstPart(fx.pieces[10]).Transparency == 0)

-- A province changing hands must repaint, and repainting twice must not compound:
-- the second owner's tint is applied to the *original* stone, not to the first owner's.
RENDERER.updateFurniture(fx, sframe, PALETTE.realmColour)
local stone = firstPart(fx.pieces[10])
local asRealm0 = stone.Color
hiddenFrame[2] = 3
RENDERER.updateFurniture(fx, hiddenFrame, PALETTE.realmColour)
local asRealm3 = stone.Color
hiddenFrame[2] = 0
RENDERER.updateFurniture(fx, hiddenFrame, PALETTE.realmColour)
check("a province changing hands repaints its scenery", asRealm0 ~= asRealm3)
check("repainting does not compound", stone.Color == asRealm0,
  string.format("%s vs %s", tostring(stone.Color), tostring(asRealm0)))

-- 10c. the lobby panel draws the vote it is given ---------------------------
local proposed, started = {}, 0
local lobby = HUD.createLobbyPanel(game.GetService("Players").LocalPlayer:WaitForChild("PlayerGui"), {
  onPropose = function(year) proposed[#proposed + 1] = year end,
  onStart = function() started = started + 1 end,
})
check("the lobby panel starts closed", lobby.isOpen() == false)

-- Two players back 1200, one backs 1600. The server says 1200 leads; the panel must
-- agree with the server rather than recompute the majority itself.
lobby:update("open", { 0, 1200, 1, 1200, 2, 1600 }, 1200, 0, true, 0, 3, 3, 0)
check("the lobby panel opens while the lobby is open", lobby.isOpen() == true)

-- The start button must look available exactly when the server says it can start: a
-- button that looks pressable and does nothing is how a UI teaches distrust.
local function findButton(root, text)
  for _, child in pairs(rawget(root, "__children") or {}) do
    if child.Text == text then return child end
    local found = findButton(child, text)
    if found ~= nil then return found end
  end
  return nil
end
check("a start button exists", findButton(lobby.frame, "begin in 1200") ~= nil)

-- Fewer votes than players: the button says what it is waiting for, and is not active.
lobby:update("open", { 0, 1200 }, 1200, 0, false, 0, 3, 3, 0)
local waiting = findButton(lobby.frame, "waiting for 2 more vote(s)")
check("the button says what it is waiting for", waiting ~= nil)
check("the button is not active while waiting", waiting ~= nil and waiting.Active == false)

-- Once the campaign opens the panel removes itself: the year is no longer changeable,
-- and a panel that stayed up would suggest otherwise.
lobby:update("playing", {}, -1, 1450, false, 0, 3, 3, 0)
check("the lobby panel closes when the campaign starts", lobby.isOpen() == false)

-- A year button sends a proposal to the server rather than changing anything locally.
local yearButton = findButton(lobby.frame, "1450")
check("a quick-pick year button exists", yearButton ~= nil)
if yearButton ~= nil then
  -- The stub stores a connected handler under `__handler_<event>`; reach for the same
  -- slot rather than replacing the event table, which the panel already holds a
  -- reference to.
  local handler = rawget(yearButton, "__handler_MouseButton1Click")
  if handler ~= nil then handler() end
  check("a year button proposes that year", #proposed == 1 and proposed[1] == 1450,
    string.format("%d proposals, first %s", #proposed, tostring(proposed[1])))
end

-- 11. a province panel renders
hud:setProvince("Province 12", "realm 3", "castle", 850)
check("province panel accepts a province", true)

-- 11. the input path: a click on a tile finds that province
local ws = game.GetService("Workspace")
local targetTile = model.tiles[5]
STUB_LOG.raycastHit = { part = targetTile.part }
local hit = ws:Raycast(Vector3.new(0, 1000, 0), Vector3.new(0, -1, 0), nil)
check("a click hits the tile under the cursor", hit ~= nil and hit.Instance == targetTile.part)
if hit then
  check("the hit carries the province id", hit.Instance:GetAttribute("province") == 5,
    tostring(hit.Instance:GetAttribute("province")))
end

REAL_PRINT(string.format("%d checks, %d failures", checks, failures))
if failures > 0 then error("client checks failed") end
'''


def main() -> int:
    # The client gate needs the full stub — Instance, Color3, a camera, a raycast — not
    # the minimal resolver the engine gates use. `harness.run` prepends the resolver,
    # which defines its own `game` and would shadow the stub's, so this gate assembles
    # its own program instead: stub first, then the modules, then the probe.
    lines = [roblox_stub.ROBLOX_STUB]
    lines.append(harness.MODULE_REGISTRY)
    for rel, binding in harness.MODULES + harness.CLIENT_MODULES:
        lines.append(harness.module_expr(rel, binding, {}))
        lines.append(f'registerModule("{rel.replace("/", ".")}", {binding})')
    code, out, err = harness.run_parts(lines, PROBE, timeout=900)
    print(out)
    if err.strip():
        print("STDERR:", err[:3000])
    ok = code == 0 and ", 0 failures" in out
    print("CLIENT GATE:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
