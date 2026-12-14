-- Compiled with roblox-ts v2.3.0
--[[
	*
	 * Typed definition registry.
	 *
	 * Every game definition (units, cultures, buildings, edicts, doctrines) is
	 * looked up through a registry so that a missing or duplicated id fails loudly
	 * at boot instead of producing `undefined` deep inside a tick. Definitions are
	 * plain data: no imports from the simulation, no side effects.
	 *
	 * The browser build gets `undefined` back from a bad lookup and relies on the
	 * non-null assertion to hide the type hole. Luau has no such hole: a missing key
	 * is just `nil`, and arithmetic on it throws three systems later with no clue
	 * where the id came from. So the port makes the failure early and names the id.
	 
]]
local Registry
do
	Registry = setmetatable({}, {
		__tostring = function()
			return "Registry"
		end,
	})
	Registry.__index = Registry
	function Registry.new(...)
		local self = setmetatable({}, Registry)
		return self:constructor(...) or self
	end
	function Registry:constructor(defs, kind)
		self.map = {}
		self.order = {}
		self.kind = kind
		for _, d in defs do
			local _map = self.map
			local _id = d.id
			if _map[_id] ~= nil then
				error(`[{self.kind}] duplicate id: "{d.id}" - check data/{self.kind}`)
			end
			local _map_1 = self.map
			local _id_1 = d.id
			_map_1[_id_1] = d
			local _exp = self.order
			table.insert(_exp, d)
		end
	end
	function Registry:get(id)
		local _map = self.map
		local _id = id
		local d = _map[_id]
		if d == nil then
			error(`[{self.kind}] unknown id: "{id}" - add it to data/{self.kind}`)
		end
		return d
	end
	function Registry:has(id)
		local _map = self.map
		local _id = id
		return _map[_id] ~= nil
	end
	function Registry:all()
		return self.order
	end
	function Registry:ids()
		local out = {}
		for _, d in self.order do
			local _id = d.id
			table.insert(out, _id)
		end
		return out
	end
	function Registry:count()
		return #self.order
	end
end
--* Registries in boot order, so a validation pass can report all of them. 
local REGISTRIES = {}
local function register(r)
	local _r = r
	table.insert(REGISTRIES, _r)
	return r
end
--[[
	*
	 * Boot-time validation: every registry has entries, and every entry resolves.
	 * Returns the problems instead of throwing so a test can assert the list is
	 * empty; the boot path calls `assertDefinitions` which does throw.
	 
]]
local function validateDefinitions()
	local problems = {}
	for _, r in REGISTRIES do
		if r:count() == 0 then
			local _arg0 = `[{r.kind}] is empty`
			table.insert(problems, _arg0)
		end
		for _1, id in r:ids() do
			if not r:has(id) then
				local _arg0 = `[{r.kind}] unreadable id {id}`
				table.insert(problems, _arg0)
			end
		end
	end
	return problems
end
local function assertDefinitions()
	local problems = validateDefinitions()
	if #problems > 0 then
		error("definition validation failed:\n  " .. table.concat(problems, "\n  "))
	end
end
return {
	register = register,
	validateDefinitions = validateDefinitions,
	assertDefinitions = assertDefinitions,
	Registry = Registry,
	REGISTRIES = REGISTRIES,
}
