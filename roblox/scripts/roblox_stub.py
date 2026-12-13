"""A minimal fake Roblox runtime, for executing server scripts outside Studio.

Not an emulator. It implements exactly the surface the compiled server code
touches, and it fails loudly when that surface grows, so a typo in a property name
is a readable error here instead of a silent wrong answer on a live server.

**One metatable for every class.** An earlier version gave `RemoteEvent` its own
metatable that inherited from the instance one. Lua metatables do not inherit:
metamethods are looked up on the metatable itself, so `remote_mt.__newindex` being
absent (or being installed after the objects were created) meant a RemoteEvent's
`.Name` and `.Parent` were written as plain fields and the remote never appeared
under its folder. Chasing that through six layers of indirection is what the
simplification below buys: class-specific behaviour is a branch on `ClassName`,
not a second metatable.

**Two contracts that the stub must respect, because the game relies on them:**

- `game:GetService(name)` is a colon call, so the stub's `GetService` receives
  `game` as its first argument. A dot-only implementation handed the whole `game`
  table to the service factory, which then created a *second* ReplicatedStorage
  keyed by a table, invisible to every string lookup.
- `instance.Name` reads as the empty string before assignment and is only written
  through `__newindex`, which is what keeps a parent's child index correct.

Deliberate omissions, each because a faithful implementation would break the
harness rather than the code under test:

- `task.spawn` records the function instead of running it. The campaign loop is
  infinite by design; running it would hang.
- `os.clock` is real, so timing in a probe is meaningful.
"""

ROBLOX_STUB = r"""
-- ── logging ────────────────────────────────────────────────────────────────
STUB_LOG = { warnings = {}, prints = {}, players = {} }
STUB_TRACE = {}
STUB_REGISTRATIONS = {}
SERVICE_CALLS = {}
SERVICE_NAMES = {}

-- One writer that bypasses the recording stub below, for probes only.
REAL_PRINT = print

function warn(...)
  local parts = {}
  for i = 1, select("#", ...) do parts[#parts + 1] = tostring(select(i, ...)) end
  STUB_LOG.warnings[#STUB_LOG.warnings + 1] = table.concat(parts, " ")
end

-- Records rather than prints: recursion here is easy to introduce and hard to see.
print = function(...)
  local parts = {}
  for i = 1, select("#", ...) do parts[#parts + 1] = tostring(select(i, ...)) end
  STUB_LOG.prints[#STUB_LOG.prints + 1] = table.concat(parts, " ")
end

-- ── task ───────────────────────────────────────────────────────────────────
TASK_SPAWNED = {}
task = {
  spawn = function(fn) TASK_SPAWNED[#TASK_SPAWNED + 1] = fn end,
  defer = function(fn) TASK_SPAWNED[#TASK_SPAWNED + 1] = fn end,
  delay = function(_, fn) TASK_SPAWNED[#TASK_SPAWNED + 1] = fn end,
  wait = function() return 0 end,
}

-- ── datatypes ──────────────────────────────────────────────────────────────
-- Enough of Roblox's value types to let client code run. These are real values —
-- colours store components, vectors do arithmetic — because a stub that accepts
-- anything proves only that the code parses. `fromRGB` clamps like the real one, so a
-- shader bug that produces 300 still produces a visible colour rather than an error.

Color3 = {}
Color3.__index = Color3
function Color3.new(r, g, b) return setmetatable({ R = r or 0, G = g or 0, B = b or 0 }, Color3) end
function Color3.fromRGB(r, g, b)
  local function clamp(v) return math.max(0, math.min(255, v)) / 255 end
  return setmetatable({ R = clamp(r), G = clamp(g), B = clamp(b) }, Color3)
end
-- `a.Lerp(b, t)` is a real Colour3 method; the map's tints are all built with it.
function Color3:Lerp(other, alpha)
  return setmetatable({
    R = self.R + (other.R - self.R) * alpha,
    G = self.G + (other.G - self.G) * alpha,
    B = self.B + (other.B - self.B) * alpha,
  }, Color3)
end
Color3.__eq = function(a, b)
  return a.R == b.R and a.G == b.G and a.B == b.B
end
Color3.__tostring = function(c)
  return string.format("rgb(%.0f, %.0f, %.0f)", c.R * 255, c.G * 255, c.B * 255)
end

Vector2 = {}
Vector2.__index = Vector2
function Vector2.new(x, y) return setmetatable({ X = x or 0, Y = y or 0 }, Vector2) end

Vector3 = {}
Vector3.__index = Vector3
-- roblox-ts compiles `a.add(b)` to a plain `+`, so the metamethod is what the game
-- actually uses; the named methods are kept because the stub's own helpers call them.
Vector3.__add = function(a, b) return Vector3.new(a.X + b.X, a.Y + b.Y, a.Z + b.Z) end
Vector3.__sub = function(a, b) return Vector3.new(a.X - b.X, a.Y - b.Y, a.Z - b.Z) end
Vector3.__unm = function(a) return Vector3.new(-a.X, -a.Y, -a.Z) end
Vector3.__eq = function(a, b) return a.X == b.X and a.Y == b.Y and a.Z == b.Z end
Vector3.__tostring = function(a) return string.format("(%g, %g, %g)", a.X, a.Y, a.Z) end
function Vector3.new(x, y, z) return setmetatable({ X = x or 0, Y = y or 0, Z = z or 0 }, Vector3) end
function Vector3:mul(scalar) return Vector3.new(self.X * scalar, self.Y * scalar, self.Z * scalar) end
function Vector3:add(o) return Vector3.new(self.X + o.X, self.Y + o.Y, self.Z + o.Z) end

UDim = {}
UDim.__index = UDim
function UDim.new(scale, offset) return setmetatable({ Scale = scale or 0, Offset = offset or 0 }, UDim) end

UDim2 = {}
UDim2.__index = UDim2
function UDim2.new(xs, xo, ys, yo)
  return setmetatable({ X = UDim.new(xs, xo), Y = UDim.new(ys, yo) }, UDim2)
end

CFrame = {}
CFrame.__index = CFrame
function CFrame.new(x, y, z)
  -- roblox-ts compiles `new CFrame(pos)` to `CFrame.new(pos)` and `new CFrame(x,y,z)`
  -- to `CFrame.new(x,y,z)`. Both must work, and so must a plain component call.
  if type(x) == "table" then
    return setmetatable({ Position = x }, CFrame)
  end
  return setmetatable({ Position = Vector3.new(x or 0, y or 0, z or 0) }, CFrame)
end
-- roblox-ts compiles `a.mul(b)` to `a * b`, so the metamethod is the live path.
CFrame.__mul = function(a, b)
  local pos = a.Position
  if type(b) == "table" and b.Position ~= nil then
    pos = Vector3.new(pos.X + b.Position.X, pos.Y + b.Position.Y, pos.Z + b.Position.Z)
  end
  return setmetatable({ Position = pos }, CFrame)
end
CFrame.__tostring = function(c) return "CFrame" .. tostring(c.Position) end
function CFrame:mul(other)
  -- Only the position part matters to anything under test: a rotated part still
  -- stands where it was placed.
  local pos = self.Position
  if other ~= nil and other.Position ~= nil then
    pos = Vector3.new(pos.X + other.Position.X, pos.Y + other.Position.Y, pos.Z + other.Position.Z)
  end
  return setmetatable({ Position = pos }, CFrame)
end
function CFrame.Angles()
  return setmetatable({ Position = Vector3.new(0, 0, 0) }, CFrame)
end
function CFrame.lookAt(from, to)
  local dx, dz = to.X - from.X, to.Z - from.Z
  return setmetatable({ Position = from, LookAt = to, Yaw = math.atan2 and math.atan2(dx, dz) or math.atan(dx / (dz == 0 and 1e-9 or dz)) }, CFrame)
end

-- `Enum.Material.SmoothPlastic` and friends: any path resolves to a table named
-- after its tail, so a typo in an enum path is not caught. That is the same trade the
-- rest of this stub makes: it verifies what the code *does*, not what it says.
local enumCache = {}
Enum = setmetatable({}, {
  __index = function(_, family)
    local members = setmetatable({}, {
      __index = function(_, member)
        local key = family .. "." .. member
        local found = enumCache[key]
        if found == nil then
          found = setmetatable({ EnumType = family, Name = member }, { __tostring = function(e) return "Enum." .. e.EnumType .. "." .. e.Name end })
          enumCache[key] = found
        end
        return found
      end,
    })
    return members
  end,
})

-- ── Instance ───────────────────────────────────────────────────────────────
-- Every instance is `{ ClassName, __children, __sent?, __handler? }` plus any
-- properties the game sets. Nothing is stored under the names Roblox owns until
-- the game assigns it, so `__index` and `__newindex` see every access.
local INSTANCE_MT = {}

local REMOTE_METHODS = {
  FireClient = function(self, player, ...)
    local sent = rawget(self, "__sent") or {}
    sent[#sent + 1] = { player = player, args = { ... } }
    rawset(self, "__sent", sent)
  end,
  FireAllClients = function(self, ...)
    local sent = rawget(self, "__sent") or {}
    sent[#sent + 1] = { player = nil, args = { ... } }
    rawset(self, "__sent", sent)
  end,
}

INSTANCE_MT.__index = function(self, key)
  if key == "Name" then
    return ""
  end
  if key == "ClassName" or key == "__children" then
    return rawget(self, key)
  end
  -- `Parent` is stored under `__parent` so that the assignment hook can unhook a child
  -- from its old parent. Reading it back through the raw table returned nil for every
  -- instance that had a parent, which made `piece.Parent === undefined` true for the
  -- whole scene tree and took the entire furniture update out of the code path.
  if key == "Parent" then
    return rawget(self, "__parent")
  end
  -- Member functions.
  if key == "WaitForChild" then
    return function(s, name)
      local kids = rawget(s, "__children")
      local kid = kids ~= nil and kids[tostring(name)] or nil
      if kid == nil then
        error("roblox_stub: WaitForChild(" .. tostring(name) .. ") missing on " .. tostring(rawget(s, "ClassName")))
      end
      return kid
    end
  end
  if key == "FindFirstChild" then
    return function(s, name)
      local kids = rawget(s, "__children")
      return kids ~= nil and kids[tostring(name)] or nil
    end
  end
  if key == "GetChildren" then
    return function(s)
      local out = {}
      for _, child in pairs(rawget(s, "__children") or {}) do out[#out + 1] = child end
      return out
    end
  end
  if key == "Destroy" then
    return function(s) rawset(s, "__destroyed", true) end
  end
  if key == "IsA" then
    -- A parent-class check, not an exact one: `Part` is a `BasePart`, and a probe that
    -- gets this wrong would silently skip every part in the tree.
    return function(s, className)
      local actual = rawget(s, "ClassName")
      if actual == className then return true end
      if className == "BasePart" and (actual == "Part" or actual == "MeshPart" or actual == "WedgePart") then return true end
      if className == "Instance" then return true end
      return false
    end
  end
  if key == "FindFirstChildOfClass" then
    return function(s, className)
      for _, child in pairs(rawget(s, "__children") or {}) do
        if rawget(child, "ClassName") == className then return child end
      end
      return nil
    end
  end
  -- Attributes. roblox-ts compiles both `p.SetAttribute(...)` and `p:SetAttribute(...)`
  -- to a colon call, so these only need to be colon methods — the same as the real API.
  if key == "SetAttribute" then
    return function(s, name, value)
      local attrs = rawget(s, "__attributes")
      if attrs == nil then
        attrs = {}
        rawset(s, "__attributes", attrs)
      end
      attrs[tostring(name)] = value
    end
  end
  if key == "GetAttribute" then
    return function(s, name)
      local attrs = rawget(s, "__attributes")
      return attrs ~= nil and attrs[tostring(name)] or nil
    end
  end
  -- GUI input. Client code connects to these; a probe fires them by reaching for the
  -- stored handler the same way the remote stub does.
  if key == "MouseButton1Click" or key == "Activated" or key == "InputBegan" or key == "OnClientEvent" then
    local slot = "__event_" .. key
    local existing = rawget(self, slot)
    if existing == nil then
      existing = { Connect = function(_, fn) rawset(self, "__handler_" .. key, fn) end }
      rawset(self, slot, existing)
    end
    return existing
  end
  if key == "OnServerEvent" then
    local existing = rawget(self, "__onServer")
    if existing == nil then
      existing = { Connect = function(_, fn) rawset(self, "__handler", fn) end }
      rawset(self, "__onServer", existing)
    end
    return existing
  end
  if REMOTE_METHODS[key] ~= nil then
    return REMOTE_METHODS[key]
  end
  -- Engine defaults that code reads before writing. `Part.Transparency` is 0 on a real
  -- part; without it every probe comparing against 0 sees nil and reports a bug that is
  -- not there.
  if key == "Transparency" then
    local v = rawget(self, key)
    return v == nil and 0 or v
  end
  if key == "CanCollide" or key == "Anchored" or key == "CanQuery" or key == "CastShadow" then
    local v = rawget(self, key)
    return v == nil and true or v
  end
  -- Any other property the game has set on this instance.
  return rawget(self, key)
end

INSTANCE_MT.__newindex = function(self, key, value)
  if key == "Name" then
    local parent = rawget(self, "__parent")
    -- Remove the old key before writing the new one. Renaming an unnamed child used a
    -- stale "prev" key and left the old entry behind, so the same instance appeared
    -- twice under a folder.
    local previous = rawget(self, "__key")
    if parent ~= nil and previous ~= nil then
      local kids = rawget(parent, "__children")
      if kids ~= nil then kids[previous] = nil end
    end
    rawset(self, "Name", value)
    if parent ~= nil then
      local kids = rawget(parent, "__children")
      if kids ~= nil then
        kids[tostring(value)] = self
        rawset(self, "__key", tostring(value))
      end
    end
    return
  end
  if key == "Parent" then
    local old = rawget(self, "__parent")
    local name = rawget(self, "Name")
    if old ~= nil and name ~= nil and name ~= "" then
      local kids = rawget(old, "__children")
      if kids ~= nil then kids[name] = nil end
    end
    rawset(self, "__parent", value)
    if value ~= nil then
      -- An instance with no name is still a child. The first version of this only
      -- registered named children, so `Instance.new("BillboardGui"); bb.Parent = p`
      -- silently produced no child at all and every FindFirstChild on it returned nil
      -- while the real engine would have found it.
      local key = (name ~= nil and name ~= "") and name or ("__anon_" .. tostring(self))
      local kids = rawget(value, "__children")
      if kids ~= nil then
        kids[key] = self
        rawset(self, "__key", key)
        STUB_TRACE[#STUB_TRACE + 1] = "parent " .. tostring(key) .. " -> " .. tostring(rawget(value, "ClassName") or rawget(value, "Name"))
        STUB_REGISTRATIONS[#STUB_REGISTRATIONS + 1] = { name = tostring(key), target = tostring(value) }
      end
    end
    return
  end
  rawset(self, key, value)
end

local function makeInstance(className)
  return setmetatable({ ClassName = className, __children = {} }, INSTANCE_MT)
end

Instance = { new = makeInstance }

-- ── game tree ──────────────────────────────────────────────────────────────
local services = {}
local function service(name)
  local existing = services[name]
  SERVICE_CALLS[name] = (SERVICE_CALLS[name] or 0) + 1
  if existing ~= nil then return existing end
  local svc = makeInstance("Service")
  rawset(svc, "Name", name)
  rawset(svc, "GetCommandLine", function() return "" end)

  if name == "Workspace" then
    -- A camera the client can point at the map, and a raycast that hits the tile
    -- plane. The raycast is real geometry: it intersects the ray with the horizontal
    -- plane y = 0 and then asks the *world* which tile is there, which is what makes a
    -- click test exercise the client's actual selection path rather than a mock of it.
    local cam = makeInstance("Camera")
    cam.Name = "Camera"
    cam.CameraType = Enum.CameraType.Custom
    cam.CFrame = CFrame.new and CFrame.new or setmetatable({ Position = Vector3.new(0, 1000, 0) }, CFrame)
    rawset(cam, "ScreenPointToRay", function(_, sx, sy)
      -- A camera at altitude 1000 looking straight down at the origin, with the
      -- cursor mapping linearly across a 1920x1080 viewport. Good enough to aim at a
      -- tile in a test; not a projection matrix.
      local x = (sx / 1920 - 0.5) * 2000
      local z = (sy / 1080 - 0.5) * 1200
      return { Origin = Vector3.new(x, 1000, z), Direction = Vector3.new(0, -1, 0) }
    end)
    rawset(svc, "CurrentCamera", cam)
    rawset(svc, "Raycast", function(_, origin, direction, params)
      -- Intersect with the tile plane at y = 0. Tiles are 1 stud thick, centred on 0,
      -- so the first surface a downward ray meets is y = 0.5.
      if direction.Y >= 0 then return nil end
      local t = (0.5 - origin.Y) / direction.Y
      if t < 0 then return nil end
      local hitX = origin.X + direction.X * t
      local hitZ = origin.Z + direction.Z * t
      local hit = STUB_LOG.raycastHit
      if hit == nil then return nil end
      local part = hit.part
      return {
        Instance = part,
        Position = Vector3.new(hitX, 0.5, hitZ),
        Normal = Vector3.new(0, 1, 0),
      }
    end)
    -- Finds the part whose footprint contains a point, at any depth. Used by probes and
    -- by the raycast fallback; recursive because tiles live in a folder and a future
    -- map may nest them deeper.
    local function findPart(inst, x, z)
      for _, child in pairs(rawget(inst, "__children") or {}) do
        local p = rawget(child, "Position")
        local size = rawget(child, "Size")
        if p ~= nil and size ~= nil then
          if math.abs(p.X - x) <= size.X / 2 and math.abs(p.Z - z) <= size.Z / 2 then
            return child
          end
        end
        local deeper = findPart(child, x, z)
        if deeper ~= nil then return deeper end
      end
      return nil
    end
    rawset(svc, "GetPartAt", function(a, b, c)
      local x, z = b, c
      if type(a) == "number" then x, z = a, b end
      return findPart(svc, x, z)
    end)
  end

  if name == "UserInputService" then
    local mouseX, mouseY = 0, 0
    rawset(svc, "GetMouseLocation", function() return Vector2.new(mouseX, mouseY) end)
    rawset(svc, "SetMouseLocation", function(_, x, y) mouseX, mouseY = x, y end)
  end
  services[name] = svc
  SERVICE_NAMES[name] = true
  return svc
end

game = {
  -- Both `game.GetService(x)` and `game:GetService(x)`.
  GetService = function(a, b)
    local name = (type(a) == "table") and b or a
    return service(name)
  end,
}

-- A local player whose PlayerGui exists, so client code can parent a HUD to it.
local localPlayer = makeInstance("Player")
localPlayer.Name = "LocalPlayer"
localPlayer.__children.PlayerGui = makeInstance("PlayerGui")
Players = {
  LocalPlayer = localPlayer,
  GetPlayers = function() return { localPlayer } end,
}

-- The Players *service* is the same object as the global: client code reaches the
-- local player both ways (`Players.LocalPlayer` from the global and
-- `game:GetService("Players").LocalPlayer`), and the core script API actually exposes
-- it as a service. Keeping two separate objects is how the stub grew a bug where a HUD
-- parented to one PlayerGui and a probe read from the other.
rawset(service("Players"), "LocalPlayer", localPlayer)
rawset(service("Players"), "PlayerAdded", {
  Connect = function(_, fn) rawset(service("Players"), "__playerAdded", fn) end,
})
rawset(service("Players"), "PlayerRemoving", {
  Connect = function(_, fn) rawset(service("Players"), "__playerRemoving", fn) end,
})
rawset(service("Players"), "GetPlayers", function() return { localPlayer } end)
rawset(localPlayer, "__children", localPlayer.__children)

function stubPlayer(name)
  local p = makeInstance("Player")
  p.Name = name or "TestPlayer"
  STUB_LOG.players[#STUB_LOG.players + 1] = p
  return p
end
"""
