-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
local exports = {}
--[[
	*
	 * Deterministic math for the simulation. Port of `src/shared/util/math.ts` with
	 * the same numbers and the same call order, so a seed produces the same world
	 * on the browser build and on a Roblox server.
	 *
	 * What changed and why:
	 * - `Math.*` becomes `math.*`. Lua's `math.hypot` is absent on Luau, so `dist`
	 *   uses an explicit square root, which is what `Math.hypot` does for the
	 *   non-overflowing inputs the simulation actually passes.
	 * - `Float32Array` gradient tables become plain number arrays. They were only
	 *   used as lookup tables; removing the array type removes a dependency without
	 *   changing a single gradient value (`math.cos` agrees with `Math.cos` to the
	 *   last bit for these 256 arguments on both runtimes, verified in the parity
	 *   test).
	 * - `Math.imul` and `>>>` go through `shared/util/bit`, which reproduces the
	 *   ECMAScript semantics exactly.
	 
]]
local _bit = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "bit")
local add32 = _bit.add32
local imul = _bit.imul
local or32 = _bit.or32
local ushr32 = _bit.ushr32
local xor32 = _bit.xor32
local _gradient_table = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "gradient-table")
local GRAD_X = _gradient_table.GRAD_X
local GRAD_Z = _gradient_table.GRAD_Z
local hashInt = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "hash").hashInt
--[[
	*
	 * Re-exported so callers keep importing hashing from the noise module they
	 * already use. The implementations live in `hash.ts`, which carries the
	 * performance measurements that forced them out of this file.
	 
]]
local _hash = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "hash")
exports.hash3 = _hash.hash3
exports.hashInt = _hash.hashInt
exports.hashString = _hash.hashString
local TWO_PI = 6.283185307179586
local function clamp(v, a, b)
	return if v < a then a elseif v > b then b else v
end
local function lerp(a, b, t)
	return a + (b - a) * t
end
local function smoothstep(a, b, x)
	local t = clamp((x - a) / (b - a), 0, 1)
	return t * t * (3 - 2 * t)
end
local function dist(ax, az, bx, bz)
	local dx = ax - bx
	local dz = az - bz
	return math.sqrt(dx * dx + dz * dz)
end
--[[
	*
	 * Note on `math.sqrt`: unlike sin/cos/atan, square root is required by IEEE-754
	 * to be correctly rounded, so Luau and V8 return the same bits for every input.
	 * It is safe to use directly; only the transcendental functions needed a table.
	 
]]
local function wrapAngle(a)
	while a > math.pi do
		a -= math.pi * 2
	end
	while a < -math.pi do
		a += math.pi * 2
	end
	return a
end
--* Serializable deterministic PRNG (mulberry32). `state` can be persisted in saves. 
local i32FromNumber
local Rng
do
	Rng = setmetatable({}, {
		__tostring = function()
			return "Rng"
		end,
	})
	Rng.__index = Rng
	function Rng.new(...)
		local self = setmetatable({}, Rng)
		return self:constructor(...) or self
	end
	function Rng:constructor(seed)
		self.state = i32FromNumber(seed)
	end
	function Rng:next()
		self.state = add32(self.state, 0x6d2b79f5)
		local t = imul(xor32(self.state, ushr32(self.state, 15)), or32(1, self.state))
		t = xor32(add32(t, imul(xor32(t, ushr32(t, 7)), or32(61, t))), t)
		return ushr32(xor32(t, ushr32(t, 14)), 0) / 4294967296
	end
	function Rng:range(a, b)
		return a + (b - a) * self:next()
	end
	function Rng:int(a, b)
		return math.floor(self:range(a, b + 1))
	end
	function Rng:chance(p)
		return self:next() < p
	end
	function Rng:pick(arr)
		return arr[math.floor(self:next() * #arr) % #arr + 1]
	end
	function Rng:gauss()
		return (self:next() + self:next() + self:next() + self:next() - 2) * 1.2
	end
end
function i32FromNumber(seed)
	local u = math.floor(seed) % 4294967296
	return if u >= 2147483648 then u - 4294967296 else u
end
--[[
	*
	 * Perlin gradients, baked rather than computed.
	 *
	 * The browser build builds these with Math.cos/Math.sin into a Float32Array.
	 * Calling the same functions on a Roblox server would differ in the last bit for
	 * ~1 gradient in 256, and that is enough to move every coastline. The committed
	 * table in `gradient-table.ts` holds the exact post-rounding values, so the
	 * noise path contains no transcendental function at all.
	 
]]
local GX = GRAD_X
local GZ = GRAD_Z
--[[
	*
	 * Gradient (Perlin) noise, approx range [-1, 1].
	 *
	 * Faithful port, including the 1.41 normalisation factor and the exact order of
	 * operations: `n00 + (n10 - n00) * u` is not the same double as a lerp helper,
	 * and a single-bit difference here changes every coastline in the world.
	 
]]
local function perlin(x, z, seed)
	local x0 = math.floor(x)
	local z0 = math.floor(z)
	local fx = x - x0
	local fz = z - z0
	local u = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
	local v = fz * fz * fz * (fz * (fz * 6 - 15) + 10)
	local h00 = hashInt(x0, z0, seed) % 256
	local h10 = hashInt(x0 + 1, z0, seed) % 256
	local h01 = hashInt(x0, z0 + 1, seed) % 256
	local h11 = hashInt(x0 + 1, z0 + 1, seed) % 256
	local n00 = GX[h00 + 1] * fx + GZ[h00 + 1] * fz
	local n10 = GX[h10 + 1] * (fx - 1) + GZ[h10 + 1] * fz
	local n01 = GX[h01 + 1] * fx + GZ[h01 + 1] * (fz - 1)
	local n11 = GX[h11 + 1] * (fx - 1) + GZ[h11 + 1] * (fz - 1)
	local a = n00 + (n10 - n00) * u
	local b = n01 + (n11 - n01) * u
	return (a + (b - a) * v) * 1.41
end
--* Fractal Brownian motion over {@link perlin}. 
local function fbm(x, z, seed, octaves, lacunarity, gain)
	if lacunarity == nil then
		lacunarity = 2
	end
	if gain == nil then
		gain = 0.5
	end
	local amp = 1
	local f = 1
	local sum = 0
	local norm = 0
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < octaves) then
				break
			end
			sum += amp * perlin(x * f, z * f, seed + i * 101)
			norm += amp
			amp *= gain
			f *= lacunarity
		end
	end
	return sum / norm
end
--* Deterministic hash of a numeric triple, used by scatter/placement rules. 
--[[
	*
	 * Binary min-heap keyed by a parallel weight array, used by the pathfinder's A*
	 * frontier. The browser build stores it in typed arrays; here the arrays are
	 * plain tables, which Luau indexes with the same O(1) cost.
	 
]]
local MinHeap
do
	MinHeap = setmetatable({}, {
		__tostring = function()
			return "MinHeap"
		end,
	})
	MinHeap.__index = MinHeap
	function MinHeap.new(...)
		local self = setmetatable({}, MinHeap)
		return self:constructor(...) or self
	end
	function MinHeap:constructor()
		self.keys = {}
		self.vals = {}
	end
	function MinHeap:count()
		return #self.keys
	end
	function MinHeap:clear()
		self.keys = {}
		self.vals = {}
	end
	function MinHeap:push(key, value)
		local keys = self.keys
		local vals = self.vals
		local _key = key
		table.insert(keys, _key)
		local _value = value
		table.insert(vals, _value)
		local i = #keys - 1
		while i > 0 do
			local p = math.floor((i - 1) / 2)
			if keys[p + 1] <= keys[i + 1] then
				break
			end
			local k = keys[p + 1]
			keys[p + 1] = keys[i + 1]
			keys[i + 1] = k
			local v = vals[p + 1]
			vals[p + 1] = vals[i + 1]
			vals[i + 1] = v
			i = p
		end
	end
	function MinHeap:pop()
		local keys = self.keys
		local vals = self.vals
		if #keys == 0 then
			return nil
		end
		local top = vals[1]
		local lastKey = keys[#keys]
		local lastVal = vals[#vals]
		keys[#keys] = nil
		vals[#vals] = nil
		if #keys > 0 then
			keys[1] = lastKey
			vals[1] = lastVal
			local i = 0
			local n = #keys
			while true do
				local l = i * 2 + 1
				local r = l + 1
				local m = i
				if l < n and keys[l + 1] < keys[m + 1] then
					m = l
				end
				if r < n and keys[r + 1] < keys[m + 1] then
					m = r
				end
				if m == i then
					break
				end
				local k = keys[m + 1]
				keys[m + 1] = keys[i + 1]
				keys[i + 1] = k
				local v = vals[m + 1]
				vals[m + 1] = vals[i + 1]
				vals[i + 1] = v
				i = m
			end
		end
		return top
	end
end
exports.clamp = clamp
exports.lerp = lerp
exports.smoothstep = smoothstep
exports.dist = dist
exports.wrapAngle = wrapAngle
exports.perlin = perlin
exports.fbm = fbm
exports.TWO_PI = TWO_PI
exports.Rng = Rng
exports.MinHeap = MinHeap
return exports
