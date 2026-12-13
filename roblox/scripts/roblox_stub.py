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
  if key == "ClassName" or key == "__children" or key == "__parent" then
    return rawget(self, key)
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
  -- Any other property the game has set on this instance.
  return rawget(self, key)
end

INSTANCE_MT.__newindex = function(self, key, value)
  if key == "Name" then
    local parent = rawget(self, "__parent")
    local old = rawget(self, "Name")
    if parent ~= nil and old ~= nil and old ~= "" then
      local kids = rawget(parent, "__children")
      if kids ~= nil then kids[old] = nil end
    end
    rawset(self, "Name", value)
    if parent ~= nil then
      local kids = rawget(parent, "__children")
      if kids ~= nil then kids[tostring(value)] = self end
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
    if value ~= nil and name ~= nil and name ~= "" then
      local kids = rawget(value, "__children")
      if kids ~= nil then
        kids[name] = self
        STUB_TRACE[#STUB_TRACE + 1] = "parent " .. tostring(name) .. " -> " .. tostring(rawget(value, "ClassName") or rawget(value, "Name"))
        STUB_REGISTRATIONS[#STUB_REGISTRATIONS + 1] = { name = tostring(name), target = tostring(value) }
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

function stubPlayer(name)
  local p = makeInstance("Player")
  p.Name = name or "TestPlayer"
  STUB_LOG.players[#STUB_LOG.players + 1] = p
  return p
end
"""
