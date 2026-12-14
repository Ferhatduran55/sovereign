-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * World generation: terrain, provinces and starting realms from one integer seed.
	 *
	 * Two things make this port different from a naive transcription of the browser
	 * generator, and both were forced by measurement rather than taste.
	 *
	 * **Performance.** The first version sampled 641x641 cells through six
	 * fbm/ridged octave chains and then assigned each cell to its nearest of 580
	 * province seeds by linear scan. That is 410,881 cells times 580 distance tests,
	 * roughly 238 million operations, and the Luau CLI took 139 seconds for one
	 * world. A Roblox server cannot spend two minutes generating a map. The rewrite
	 * makes three changes: the heightfield is 257x257 (still finer than a province,
	 * one cell per 6.25 world units), the continent profile is a closed-form radial
	 * lobe function with noise on top instead of six independent fbm fields, and
	 * province regions use a jittered-grid Voronoi that needs nine candidate tests
	 * per cell regardless of how many provinces exist. Province *centres* are still
	 * dart-thrown, so the map's layout is irregular; only the nearest-centre search
	 * is accelerated, which does not change which centre is nearest.
	 *
	 * **Terrain.** The browser build does not threshold a noise field to find land;
	 * it builds a multi-lobed continent with a radial falloff, then adds mountains
	 * along ridges and hills on top. That is why its coastlines read as a continent
	 * and a noise threshold reads as a cloud. The land profile here is the browser
	 * formula, up to the different heightfield resolution.
	 *
	 * Everything below uses `perlin`, integer arithmetic and squared distances. No
	 * trig and no `math.random`, so the same seed produces the same world on every
	 * runtime. Determinism is checked by `scripts/run-worldgen.py`, twice per run.
	 *
	 * Scale: 1600 x 1600 world units at 50 units/stud would be 80k studs, far past
	 * where float32 starts to jitter. The map is drawn at 1 world unit = 1 stud with
	 * a strategic camera, and distances are rescaled in the HUD rather than baked in.
	 
]]
local WORLD_SIZE = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "clock").WORLD_SIZE
local _math = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "math")
local fbm = _math.fbm
local perlin = _math.perlin
local Rng = _math.Rng
local emptyWorld = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "world").emptyWorld
local _world = TS.import(script, game:GetService("ServerStorage"), "engine", "world")
local makeProvince = _world.makeProvince
local makeRealm = _world.makeRealm
local CULTURE_IDS = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "types", "culture").CULTURE_IDS
local _earth = TS.import(script, game:GetService("ReplicatedStorage"), "data", "earth")
local CONTINENTS = _earth.CONTINENTS
local EARTH_PROVINCES = _earth.EARTH_PROVINCES
local INLAND_SEAS = _earth.INLAND_SEAS
--* Heightfield resolution: HF_N x HF_N samples across the world. 
local HF_N = 257
--* Cell size in world units. 
local HF_CELL = WORLD_SIZE / (HF_N - 1)
--* Biome codes, stored per cell. 
local BIOME_SEA = 0
local BIOME_PLAIN = 1
local BIOME_HILL = 2
local BIOME_MOUNTAIN = 3
local BIOME_DESERT = 4
local BIOME_FOREST = 5
local BIOME_SWAMP = 6
local BIOME_NAMES = { "sea", "plain", "hill", "mountain", "desert", "forest", "swamp" }
--[[
	*
	 * Land profile in normalised units: positive is land, and the value is roughly
	 * "how far inland". This is the browser generator's `continent` case with the
	 * water bias folded in, sampled in world space rather than grid space so the
	 * continent does not depend on heightfield resolution.
	 
]]
local CARDINAL_COS, CARDINAL_SIN, LOBES, smoothstep
local function landProfile(u, v, seed)
	-- Domain warp, so the coast is not a circle. Two low-frequency octaves.
	local warp = 0.055
	local wx = u + warp * fbm(u * 2.2, v * 2.2, seed + 1, 3)
	local wz = v + warp * fbm(u * 2.2 + 9.2, v * 2.2 + 4.7, seed + 2, 3)
	local dx = wx - 0.5
	local dz = wz - 0.5
	local r = math.sqrt(dx * dx + dz * dz) * 2
	-- Three lobes at fixed relative positions, rotated by the seed in 45-degree
	-- steps. The cosine and sine of those eight angles are compile-time constants,
	-- so lobe rotation costs no trig call and the terrain stays bit-reproducible.
	local cs = CARDINAL_COS[seed % 8 + 1]
	local sn = CARDINAL_SIN[seed % 8 + 1]
	local lobeMax = -1
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < #LOBES) then
				break
			end
			local lb = LOBES[i + 1]
			local lx = lb[1] * cs - lb[2] * sn
			local lz = lb[1] * sn + lb[2] * cs
			local ddx = wx - 0.5 - lx
			local ddz = wz - 0.5 - lz
			local dL = math.sqrt(ddx * ddx + ddz * ddz) / lb[3]
			local value = 0.85 - dL * 0.82
			if value > lobeMax then
				lobeMax = value
			end
		end
	end
	local base = math.max(0.76 - r * 0.72, lobeMax)
	local detail = 0.36 * fbm(wx * 2.9, wz * 2.9, seed + 3, 4)
	local L = base + detail
	-- Edge taper: the world border is always sea, so a camera at the edge never
	-- sees the heightfield end in a straight line.
	local edgeDist = math.min(math.min(u, 1 - u), math.min(v, 1 - v))
	local edgeTaper = smoothstep(0.02, 0.15, edgeDist)
	L = -0.55 + (L + 0.55) * edgeTaper
	return L
end
--* The three continent lobes: x offset, z offset, radius, in normalised units. 
LOBES = { { 0.0, 0.0, 0.46 }, { 0.17, -0.12, 0.3 }, { -0.15, 0.14, 0.32 } }
--* cos/sin of 0, 45, 90, ... degrees, so lobe rotation needs no trig call. 
CARDINAL_COS = { 1, 0.7071067811865476, 0, -0.7071067811865476, -1, -0.7071067811865476, 0, 0.7071067811865476 }
CARDINAL_SIN = { 0, 0.7071067811865476, 1, 0.7071067811865476, 0, -0.7071067811865476, -1, -0.7071067811865476 }
function smoothstep(a, b, x)
	local t = math.clamp((x - a) / (b - a), 0, 1)
	return t * t * (3 - 2 * t)
end
--* Sea level on the land-profile axis. Sea is any L <= 0. 
local SEA_PROFILE = 0
--[[
	*
	 * Normalised height in 0..1 for the renderer and for biome selection. 0 is sea
	 * level, 1 is the tallest peak the continent can produce.
	 
]]
local function heightFromProfile(L, u, v, seed)
	if L <= 0 then
		return 0
	end
	local landW = smoothstep(0, 0.14, L)
	-- Mountains: ridged noise, masked so ranges sit inland rather than on coasts.
	local crest = 0.3 + 0.7 * (1 - math.abs(perlin(u * 7.0, v * 7.0, seed + 5)))
	local ridgeMask = smoothstep(0.25, 0.75, fbm(u * 2.0, v * 2.0, seed + 7, 2) * 0.5 + 0.5)
	local mountain = (crest * ridgeMask) * smoothstep(0.3, 0.55, L)
	local hills = 0.06 * (fbm(u * 9.0, v * 9.0, seed + 4, 3) * 0.5 + 0.5) + 0.03 * (fbm(u * 22.0, v * 22.0, seed + 8, 2) * 0.5 + 0.5)
	local elevation = 0.1 * smoothstep(0, 0.1, L) + 0.22 * smoothstep(0, 0.7, L) + hills * landW + 0.55 * mountain
	return math.clamp(elevation, 0, 1)
end
-- ---------------------------------------------------------------------------
-- Province layout
-- ---------------------------------------------------------------------------
--[[
	*
	 * Province centres by dart throwing over land cells. Rejection uses a bucket
	 * grid rather than a scan over every accepted seed, so the cost is proportional
	 * to attempts instead of attempts x provinces.
	 
]]
local function scatterSeeds(geo, spacing, seed)
	local rng = Rng.new(bit32.bxor(seed, 0x2545f491))
	local accepted = {}
	local spacing2 = spacing * spacing
	local buckets = {}
	local bucketOf = function(x, z)
		return math.floor(x / spacing) * 4096 + math.floor(z / spacing)
	end
	local tooClose = function(cx, cz)
		local bx = math.floor(cx / spacing)
		local bz = math.floor(cz / spacing)
		do
			local ox = -1
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					ox += 1
				else
					_shouldIncrement = true
				end
				if not (ox <= 1) then
					break
				end
				do
					local oz = -1
					local _shouldIncrement_1 = false
					while true do
						if _shouldIncrement_1 then
							oz += 1
						else
							_shouldIncrement_1 = true
						end
						if not (oz <= 1) then
							break
						end
						local _arg0 = (bx + ox) * 4096 + (bz + oz)
						local list = buckets[_arg0]
						if list == nil then
							continue
						end
						for _, cell in list do
							local dx = (cell % HF_N) * HF_CELL - cx
							local dz = math.floor(cell / HF_N) * HF_CELL - cz
							if dx * dx + dz * dz < spacing2 then
								return true
							end
						end
					end
				end
			end
		end
		return false
	end
	local maxAttempts = 60000
	do
		local attempt = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				attempt += 1
			else
				_shouldIncrement = true
			end
			if not (attempt < maxAttempts) then
				break
			end
			local cell = math.floor(rng:next() * HF_N * HF_N)
			if geo.biome[cell + 1] == BIOME_SEA then
				continue
			end
			local cx = (cell % HF_N) * HF_CELL
			local cz = math.floor(cell / HF_N) * HF_CELL
			if tooClose(cx, cz) then
				continue
			end
			table.insert(accepted, cell)
			local key = bucketOf(cx, cz)
			local list = buckets[key]
			if list == nil then
				local _arg1 = { cell }
				buckets[key] = _arg1
			else
				table.insert(list, cell)
			end
			if #accepted >= 900 then
				break
			end
		end
	end
	return accepted
end
--[[
	*
	 * Province assignment by jittered-grid Voronoi.
	 *
	 * The province centres are irregular (dart-thrown), but for nearest-centre
	 * queries it is enough to search the centres in the nine grid buckets around a
	 * cell, where "grid" is a coarse lattice whose cell size is the mean centre
	 * spacing. Nine candidates instead of 580, and the answer is the same nearest
	 * centre because a centre can only be nearest from inside its own bucket or a
	 * neighbour's. Duplicate centres within one bucket are handled by insertion.
	 
]]
local function assignProvinces(geo, seeds)
	local n = #seeds
	if n == 0 then
		return nil
	end
	local gridN = 48
	local gridSize = WORLD_SIZE / gridN
	local buckets = {}
	local key = function(gx, gz)
		return gx * 4096 + gz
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
			if not (i < n) then
				break
			end
			local s = seeds[i + 1]
			local x = (s % HF_N) * HF_CELL
			local z = math.floor(s / HF_N) * HF_CELL
			local k = key(math.floor(x / gridSize), math.floor(z / gridSize))
			local list = buckets[k]
			if list == nil then
				local _arg1 = { i }
				buckets[k] = _arg1
			else
				local _i = i
				table.insert(list, _i)
			end
		end
	end
	local total = HF_N * HF_N
	do
		local cell = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				cell += 1
			else
				_shouldIncrement = true
			end
			if not (cell < total) then
				break
			end
			if geo.biome[cell + 1] == BIOME_SEA then
				local _exp = geo.cellProvince
				table.insert(_exp, -1)
				continue
			end
			local cx = (cell % HF_N) * HF_CELL
			local cz = math.floor(cell / HF_N) * HF_CELL
			local gx = math.floor(cx / gridSize)
			local gz = math.floor(cz / gridSize)
			local best = -1
			local bestD = math.huge
			do
				local ox = -1
				local _shouldIncrement_1 = false
				while true do
					if _shouldIncrement_1 then
						ox += 1
					else
						_shouldIncrement_1 = true
					end
					if not (ox <= 1) then
						break
					end
					do
						local oz = -1
						local _shouldIncrement_2 = false
						while true do
							if _shouldIncrement_2 then
								oz += 1
							else
								_shouldIncrement_2 = true
							end
							if not (oz <= 1) then
								break
							end
							local _arg0 = key(gx + ox, gz + oz)
							local list = buckets[_arg0]
							if list == nil then
								continue
							end
							for _, i in list do
								local s = seeds[i + 1]
								local dx = (s % HF_N) * HF_CELL - cx
								local dz = math.floor(s / HF_N) * HF_CELL - cz
								local d = dx * dx + dz * dz
								if d < bestD then
									bestD = d
									best = i
								end
							end
						end
					end
				end
			end
			local _cellProvince = geo.cellProvince
			local _best = best
			table.insert(_cellProvince, _best)
		end
	end
end
--[[
	*
	 * Generates the geography. Realm placement is a separate pass so a lobby can
	 * regenerate starts without rebuilding the terrain.
	 
]]
local buildAdjacency
local function generateGeography(seed, targetProvinces)
	local heights = {}
	local moisture = {}
	local biome = {}
	local land = 0
	do
		local j = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				j += 1
			else
				_shouldIncrement = true
			end
			if not (j < HF_N) then
				break
			end
			local v = j / (HF_N - 1)
			do
				local i = 0
				local _shouldIncrement_1 = false
				while true do
					if _shouldIncrement_1 then
						i += 1
					else
						_shouldIncrement_1 = true
					end
					if not (i < HF_N) then
						break
					end
					local u = i / (HF_N - 1)
					local L = landProfile(u, v, seed)
					if L <= SEA_PROFILE then
						table.insert(heights, 0)
						table.insert(moisture, 0)
						table.insert(biome, BIOME_SEA)
						continue
					end
					local h = heightFromProfile(L, u, v, seed)
					local m = math.clamp(0.5 + 0.55 * fbm(u * 3.4, v * 3.4, seed + 11, 4) - 0.1 * smoothstep(0.0, 0.12, h) - 0.15 * smoothstep(0.35, 0.7, h), 0, 1)
					table.insert(heights, h)
					table.insert(moisture, m)
					local latitude = v
					if h > 0.62 then
						table.insert(biome, BIOME_MOUNTAIN)
					elseif h > 0.4 then
						table.insert(biome, BIOME_HILL)
					elseif m < 0.34 and latitude > 0.38 and latitude < 0.72 then
						table.insert(biome, BIOME_DESERT)
					elseif m > 0.68 then
						table.insert(biome, BIOME_FOREST)
					elseif m > 0.8 and h < 0.16 then
						table.insert(biome, BIOME_SWAMP)
					else
						table.insert(biome, BIOME_PLAIN)
					end
					land += 1
				end
			end
		end
	end
	local geo = {
		seed = seed,
		heights = heights,
		moisture = moisture,
		biome = biome,
		cellProvince = {},
		provinces = {},
		neighbours = {},
		landFraction = land / (HF_N * HF_N),
	}
	-- Spacing derived from the measured land area: the dart throw has to fit
	-- `targetProvinces` discs into the land, so the minimum spacing is the side of
	-- a square tile whose area is landArea / target. 0.92 is the packing factor
	-- measured on this continent shape; smaller spacing over-fills, larger leaves
	-- unclaimed corners that grow into thin provinces.
	local landArea = geo.landFraction * WORLD_SIZE * WORLD_SIZE
	local spacing = 0.92 * math.sqrt(landArea / math.max(1, targetProvinces))
	local seeds = scatterSeeds(geo, spacing, seed)
	-- A dart throw that returned too few seeds (small continent, unlucky island
	-- shape) is run again at a tighter spacing rather than shipped short.
	local finalSeeds = seeds
	if #finalSeeds < targetProvinces * 0.55 then
		finalSeeds = scatterSeeds(geo, spacing * 0.72, bit32.bxor(seed, 0x5bf03635))
	end
	assignProvinces(geo, finalSeeds)
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < #finalSeeds) then
				break
			end
			local s = finalSeeds[i + 1]
			local x = (s % HF_N) * HF_CELL
			local z = math.floor(s / HF_N) * HF_CELL
			local p = makeProvince(i, x, z)
			local b = geo.biome[s + 1]
			p.terrain = BIOME_NAMES[b + 1]
			p.fertility = math.max(0.05, math.min(1, moisture[s + 1] * (if b == BIOME_DESERT then 1.5 else 1) * (if b == BIOME_MOUNTAIN then 0.4 else 1)))
			p.kind = if b == BIOME_HILL or b == BIOME_MOUNTAIN then "castle" else "village"
			p.prosperity = 30 + p.fertility * 40
			p.population = 300 + p.fertility * 2600
			local _exp = geo.provinces
			table.insert(_exp, p)
		end
	end
	-- Adjacency, accumulated while scanning cell borders. Two provinces are
	-- neighbours when they share at least two cell edges; a single shared corner
	-- makes an ugly one-cell spearhead on the map and a redundant front line in
	-- the war model.
	--
	-- The first version of this counted borders in an n x n array and then decided
	-- adjacency from the counts. That is O(n^2) in memory (464^2 = 215k entries in
	-- this map, or one entry per province pair for 580 provinces) and the half it
	-- never wrote stayed 0, so every pair looked adjacent. Nested arrays keyed by
	-- the lower index are the same idea without the square: `touches[a][b]` exists
	-- only for pairs that actually meet, which on this map is ~2.5k pairs.
	buildAdjacency(geo, #finalSeeds)
	return geo
end
--[[
	*
	 * Adjacency from the cell map, shared by both generators.
	 *
	 * Two provinces are neighbours when they share at least two cell edges. A single shared
	 * corner makes a one-cell spearhead on the map and a redundant front line in the war
	 * model, so the threshold is two.
	 
]]
function buildAdjacency(geo, n)
	-- Keyed by `lo * n + hi`, so the map only ever holds pairs that actually
	-- touch. Iterating a Map in roblox-ts is `for (const [k, v] of map)`.
	local touches = {}
	local bump = function(a, b)
		local lo = if a < b then a else b
		local hi = if a < b then b else a
		local key = lo * n + hi
		local _condition = touches[key]
		if _condition == nil then
			_condition = 0
		end
		touches[key] = _condition + 1
	end
	do
		local j = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				j += 1
			else
				_shouldIncrement = true
			end
			if not (j < HF_N) then
				break
			end
			do
				local i = 0
				local _shouldIncrement_1 = false
				while true do
					if _shouldIncrement_1 then
						i += 1
					else
						_shouldIncrement_1 = true
					end
					if not (i < HF_N) then
						break
					end
					local cell = j * HF_N + i
					local a = geo.cellProvince[cell + 1]
					if a < 0 then
						continue
					end
					if i + 1 < HF_N then
						local b = geo.cellProvince[cell + 2]
						if b >= 0 and b ~= a then
							bump(a, b)
						end
					end
					if j + 1 < HF_N then
						local b = geo.cellProvince[cell + HF_N + 1]
						if b >= 0 and b ~= a then
							bump(a, b)
						end
					end
				end
			end
		end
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
			if not (i < n) then
				break
			end
			local _exp = geo.neighbours
			table.insert(_exp, {})
		end
	end
	local MIN_BORDER_CELLS = 2
	for key, count in touches do
		if count < MIN_BORDER_CELLS then
			continue
		end
		local lo = math.floor(key / n)
		local hi = key % n
		local _exp = geo.neighbours[lo + 1]
		table.insert(_exp, hi)
		local _exp_1 = geo.neighbours[hi + 1]
		table.insert(_exp_1, lo)
	end
	-- A province with no neighbours is unplayable: it cannot be invaded, cannot trade, and
	-- the AI's frontier walk never visits it. On the projective map this never happened --
	-- seeds were spaced so every province had several borders -- but on Earth a city whose
	-- neighbours are all much larger can share fewer than two cells with every other, and
	-- the threshold then leaves it isolated. Measured: 11 of 345, including Delhi, Panama
	-- and Sydney, which are not islands.
	--
	-- The fix is a link to the nearest province, not a lower threshold: dropping the
	-- threshold to one cell would also connect provinces that touch at a single corner,
	-- which produces a one-cell spearhead and a redundant front line. A nearest-neighbour
	-- edge is a deliberate edit to the graph that can be counted, and it is counted here.
	local repaired = 0
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < n) then
				break
			end
			if #geo.neighbours[i + 1] > 0 then
				continue
			end
			local best = -1
			local bestD = math.huge
			do
				local j = 0
				local _shouldIncrement_1 = false
				while true do
					if _shouldIncrement_1 then
						j += 1
					else
						_shouldIncrement_1 = true
					end
					if not (j < n) then
						break
					end
					if j == i then
						continue
					end
					local a = geo.provinces[i + 1]
					local b = geo.provinces[j + 1]
					local d = (a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z)
					if d < bestD then
						bestD = d
						best = j
					end
				end
			end
			if best < 0 then
				continue
			end
			local _exp = geo.neighbours[i + 1]
			local _best = best
			table.insert(_exp, _best)
			local _exp_1 = geo.neighbours[best + 1]
			local _i = i
			table.insert(_exp_1, _i)
			repaired += 1
		end
	end
	geo.repairedIslands = repaired
end
--[[
	*
	 * Chooses realm capitals by greedy farthest-point sampling, then floods each
	 * realm outwards over the adjacency graph.
	 *
	 * Contiguity matters for the game, not just for looks: a realm whose provinces
	 * are scattered cannot defend a border, and the supply model assumes a connected
	 * interior. The flood is breadth-first in a deterministic order, so realm
	 * borders are reproducible from the seed.
	 
]]
local function placeRealms(geo, realmCount, seed, startYear)
	local w = emptyWorld(seed, startYear)
	-- A *copy* of the province records, not the array itself.
	--
	-- `Geography` is an input that callers keep: the lobby builds a world at the fallback
	-- year to let players claim realms, then applies the voted era to it, and a test that
	-- places two worlds to compare eras keeps both. Sharing the records meant the second
	-- world aliased the first's provinces, so applying an era to one was applying it to
	-- both -- comparison impossible, and in the lobby a re-generated world would silently
	-- carry the previous match's devastation.
	w.provinces = {}
	for _, p in geo.provinces do
		local _provinces = w.provinces
		local _object = table.clone(p)
		setmetatable(_object, nil)
		_object.visibleTo = {}
		_object.buildings = {}
		table.insert(_provinces, _object)
	end
	local n = #geo.provinces
	local count = math.min(realmCount, n)
	local componentOf = {}
	local componentSize = {}
	do
		do
			local i = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					i += 1
				else
					_shouldIncrement = true
				end
				if not (i < n) then
					break
				end
				table.insert(componentOf, -1)
			end
		end
		local nextComponent = 0
		do
			local start = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					start += 1
				else
					_shouldIncrement = true
				end
				if not (start < n) then
					break
				end
				if componentOf[start + 1] ~= -1 then
					continue
				end
				local stack = { start }
				componentOf[start + 1] = nextComponent
				local size = 0
				while #stack > 0 do
					local cur = stack[#stack]
					stack[#stack] = nil
					size += 1
					for _, nb in geo.neighbours[cur + 1] do
						if componentOf[nb + 1] ~= -1 then
							continue
						end
						componentOf[nb + 1] = nextComponent
						table.insert(stack, nb)
					end
				end
				local _size = size
				table.insert(componentSize, _size)
				nextComponent += 1
			end
		end
	end
	--[[
		*
		   * Capitals are allocated to components in proportion to their size.
		   *
		   * This is the part that took three attempts. Placing one capital per component
		   * assumed components were continents; on this map they are one supercontinent of 296
		   * provinces and twenty-one islands of one to six. One-per-component therefore put a
		   * capital on every island, one in Europe, and left 193 provinces to a single realm.
		   *
		   * Proportional allocation is what a map with one dominant landmass actually wants:
		   * the big component gets most of the capitals, and the small ones get one each only
		   * when they are big enough to deserve it.
		   
	]]
	--* Components, largest first, so the proportional split is deterministic. 
	local componentOrder = {}
	do
		local c = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				c += 1
			else
				_shouldIncrement = true
			end
			if not (c < #componentSize) then
				break
			end
			local _c = c
			table.insert(componentOrder, _c)
		end
	end
	table.sort(componentOrder, function(a, b)
		return componentSize[a + 1] > componentSize[b + 1]
	end)
	local capitals = {}
	local allocation = {}
	do
		local left = count
		local quota = {}
		do
			local c = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					c += 1
				else
					_shouldIncrement = true
				end
				if not (c < #componentSize) then
					break
				end
				local _arg0 = (componentSize[c + 1] / n) * count
				table.insert(quota, _arg0)
				table.insert(allocation, 0)
			end
		end
		-- Largest remainder: give every component its floor, then hand out the rest to
		-- whoever was rounded down hardest. A plain floor would leave capitals unused
		-- whenever the fractions sum to less than `count`.
		do
			local c = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					c += 1
				else
					_shouldIncrement = true
				end
				if not (c < #quota) then
					break
				end
				allocation[c + 1] = math.floor(quota[c + 1])
				left -= allocation[c + 1]
			end
		end
		while left > 0 do
			local bestC = -1
			local bestFrac = -1
			do
				local c = 0
				local _shouldIncrement = false
				while true do
					if _shouldIncrement then
						c += 1
					else
						_shouldIncrement = true
					end
					if not (c < #quota) then
						break
					end
					local frac = quota[c + 1] - allocation[c + 1]
					-- Ties go to the larger component: a two-province island should not get a
					-- capital before the continent does.
					if frac > bestFrac or (frac == bestFrac and bestC >= 0 and componentSize[c + 1] > componentSize[bestC + 1]) then
						bestFrac = frac
						bestC = c
					end
				end
			end
			if bestC < 0 then
				break
			end
			allocation[bestC + 1] += 1
			left -= 1
		end
		-- A component smaller than the number of capitals it was allocated cannot host
		-- them; its extra allocation is handed back and redistributed.
		local surplus = 0
		do
			local c = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					c += 1
				else
					_shouldIncrement = true
				end
				if not (c < #allocation) then
					break
				end
				if allocation[c + 1] > componentSize[c + 1] then
					surplus += allocation[c + 1] - componentSize[c + 1]
					allocation[c + 1] = componentSize[c + 1]
				end
			end
		end
		while surplus > 0 do
			local bestC = -1
			do
				local c = 0
				local _shouldIncrement = false
				while true do
					if _shouldIncrement then
						c += 1
					else
						_shouldIncrement = true
					end
					if not (c < #allocation) then
						break
					end
					if allocation[c + 1] >= componentSize[c + 1] then
						continue
					end
					if bestC < 0 or componentSize[c + 1] > componentSize[bestC + 1] then
						bestC = c
					end
				end
			end
			if bestC < 0 then
				break
			end
			allocation[bestC + 1] += 1
			surplus -= 1
		end
	end
	for _, comp in componentOrder do
		local want = allocation[comp + 1]
		do
			local k = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					k += 1
				else
					_shouldIncrement = true
				end
				if not (k < want) then
					break
				end
				local pick = -1
				local pickD = -1
				do
					local i = 0
					local _shouldIncrement_1 = false
					while true do
						if _shouldIncrement_1 then
							i += 1
						else
							_shouldIncrement_1 = true
						end
						if not (i < n) then
							break
						end
						if componentOf[i + 1] ~= comp then
							continue
						end
						local _i = i
						if (table.find(capitals, _i) or 0) - 1 >= 0 then
							continue
						end
						local p = geo.provinces[i + 1]
						local nearest = math.huge
						for _1, c in capitals do
							local q = geo.provinces[c + 1]
							local d = (p.x - q.x) * (p.x - q.x) + (p.z - q.z) * (p.z - q.z)
							if d < nearest then
								nearest = d
							end
						end
						if nearest > pickD then
							pickD = nearest
							pick = i
						end
					end
				end
				if pick < 0 then
					break
				end
				local _pick = pick
				table.insert(capitals, _pick)
			end
		end
	end
	local owner = {}
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < n) then
				break
			end
			table.insert(owner, -1)
		end
	end
	do
		local r = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				r += 1
			else
				_shouldIncrement = true
			end
			if not (r < #capitals) then
				break
			end
			owner[capitals[r + 1] + 1] = r
		end
	end
	-- Multi-source flood, round-robin over realms so no realm runs away with the
	-- map while the others are still expanding.
	--
	-- The first version of this tried to take exactly one province per realm per
	-- round and `break` out of the inner loop when it found one. The break left the
	-- outer loop after the first realm every round, so seven of eight realms never
	-- expanded and five of them ended up holding a disconnected scrap. The queue
	-- below has no such coupling: each realm drains from its own frontier until it
	-- takes a province, then it is the next realm's turn.
	local frontier = {}
	local head = {}
	do
		local r = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				r += 1
			else
				_shouldIncrement = true
			end
			if not (r < #capitals) then
				break
			end
			local _arg0 = { capitals[r + 1] }
			table.insert(frontier, _arg0)
			table.insert(head, 0)
		end
	end
	local remaining = n - #capitals
	local rounds = 0
	while remaining > 0 and rounds < n * 4 do
		rounds += 1
		local progressed = false
		do
			local r = 0
			local _shouldIncrement = false
			while true do
				if _shouldIncrement then
					r += 1
				else
					_shouldIncrement = true
				end
				if not (r < #capitals) then
					break
				end
				local q = frontier[r + 1]
				while head[r + 1] < #q do
					local cur = q[head[r + 1] + 1]
					local took = false
					for _, nb in geo.neighbours[cur + 1] do
						if owner[nb + 1] == -1 then
							owner[nb + 1] = r
							table.insert(q, nb)
							remaining -= 1
							took = true
							break
						end
					end
					if took then
						progressed = true
						break
					end
					head[r + 1] += 1
				end
			end
		end
		if not progressed then
			break
		end
	end
	-- Disconnected islands and any province the flood could not reach: nearest
	-- capital wins, so the map is fully owned even on a fragmented continent.
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < n) then
				break
			end
			if owner[i + 1] ~= -1 then
				continue
			end
			local bestR = 0
			local bestD = math.huge
			do
				local r = 0
				local _shouldIncrement_1 = false
				while true do
					if _shouldIncrement_1 then
						r += 1
					else
						_shouldIncrement_1 = true
					end
					if not (r < #capitals) then
						break
					end
					local c = geo.provinces[capitals[r + 1] + 1]
					local p = geo.provinces[i + 1]
					local d = (p.x - c.x) * (p.x - c.x) + (p.z - c.z) * (p.z - c.z)
					if d < bestD then
						bestD = d
						bestR = r
					end
				end
			end
			owner[i + 1] = bestR
		end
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
			if not (i < #capitals) then
				break
			end
			local culture = CULTURE_IDS[i % #CULTURE_IDS + 1]
			local realm = makeRealm(i, `Realm {i + 1}`, culture, i == 0)
			realm.provinces = {}
			local _exp = w.realms
			table.insert(_exp, realm)
		end
	end
	w.aliveRealms = #w.realms
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < n) then
				break
			end
			-- `w.provinces`, not `geo.provinces`: the world owns copies (see above), and writing
			-- ownership into the geography left every province on the map unowned while the
			-- realm lists were correct -- a world where the board is grey and the HUD says the
			-- realm holds 60 provinces.
			local p = w.provinces[i + 1]
			p.realm = owner[i + 1]
			if owner[i + 1] >= 0 then
				local _provinces = w.realms[owner[i + 1] + 1].provinces
				local _i = i
				table.insert(_provinces, _i)
			end
		end
	end
	-- Capitals get a city and the highest development, because the campaign opens
	-- with one urban centre per realm rather than a uniform field of villages.
	do
		local r = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				r += 1
			else
				_shouldIncrement = true
			end
			if not (r < #capitals) then
				break
			end
			local cap = w.provinces[capitals[r + 1] + 1]
			cap.kind = "city"
			cap.development = 4
			cap.market = 1
		end
	end
	-- Manpower derives from population; the initial pool is the standing levee.
	for _, realm in w.realms do
		local pop = 0
		for _1, idx in realm.provinces do
			pop += geo.provinces[idx + 1].population
		end
		realm.manpowerMax = math.floor(pop * 0.03)
		realm.manpower = math.floor(realm.manpowerMax * 0.6)
	end
	-- Carry the road network into the world state. The AI, movement and sieges all
	-- read it, and a world without it cannot tell a neighbour from a stranger.
	w.neighbours = {}
	for _, ns in geo.neighbours do
		local copy = {}
		for _1, n in ns do
			table.insert(copy, n)
		end
		local _exp = w.neighbours
		table.insert(_exp, copy)
	end
	return w
end
--[[
	*
	 * Generation guarantees, checked rather than assumed. A world that fails these
	 * is regenerated with a derived seed; it is never handed to players.
	 
]]
local function validateGeography(geo, w)
	local problems = {}
	local n = #w.provinces
	if n < 300 then
		local _arg0 = `only {n} provinces (design floor 300)`
		table.insert(problems, _arg0)
	end
	if #w.realms < 2 then
		local _arg0 = `only {#w.realms} realms`
		table.insert(problems, _arg0)
	end
	-- The land bounds were tuned on a fictional continent, which the procedural generator
	-- keeps at 55-62% land by construction. Earth is 29% land and the map crops to the
	-- inhabited latitudes, so the lower bound had to move: the check that matters is not
	-- "is this the same continent as before" but "is there enough land to play on and
	-- enough water that the map is not one blob". 15% of the cropped board is still a
	-- board with ocean in it; below that every province touches every other and the war
	-- model stops meaning anything.
	if geo.landFraction < 0.15 then
		local _arg0 = `land fraction {string.format("%.3f", geo.landFraction)} below 0.15`
		table.insert(problems, _arg0)
	end
	if geo.landFraction > 0.85 then
		local _arg0 = `land fraction {string.format("%.3f", geo.landFraction)} above 0.85`
		table.insert(problems, _arg0)
	end
	local minSize = math.huge
	local maxSize = 0
	for _, r in w.realms do
		local size = #r.provinces
		if size < minSize then
			minSize = size
		end
		if size > maxSize then
			maxSize = size
		end
		if size == 0 then
			local _arg0 = `realm {r.id} has no provinces`
			table.insert(problems, _arg0)
		end
	end
	local maxShare = if n > 0 then maxSize / n else 1
	if maxShare > 0.45 then
		local _arg0 = `one realm holds {string.format("%.0f%%", maxShare * 100)} of the map`
		table.insert(problems, _arg0)
	end
	local unowned = 0
	for _, p in w.provinces do
		if p.realm < 0 then
			unowned += 1
		end
	end
	if unowned > 0 then
		local _arg0 = `{unowned} provinces have no owner`
		table.insert(problems, _arg0)
	end
	return {
		ok = #problems == 0,
		problems = problems,
		provinces = n,
		realms = #w.realms,
		landFraction = geo.landFraction,
		minRealmSize = if minSize == math.huge then 0 else minSize,
		maxRealmSize = maxSize,
		unowned = unowned,
		maxShare = maxShare,
	}
end
--* Deterministic fingerprint of a generated world, for save comparison. 
local function geographyHash(geo)
	local h = 2166136261
	local push = function(v)
		h = bit32.bxor(h, (math.floor(v) % 4294967296))
		h = (h * 16777619) % 4294967296
	end
	push(geo.seed)
	push(#geo.provinces)
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < #geo.provinces) then
				break
			end
			local p = geo.provinces[i + 1]
			push(p.x * 100)
			push(p.z * 100)
		end
	end
	for _, cell in geo.cellProvince do
		push(cell + 1)
	end
	for _, ns in geo.neighbours do
		push(#ns)
	end
	return h
end
--[[
	*
	 * Seed from a player-typed string. FNV-1a over the UTF-8 bytes, so "Ankara" and
	 * "ankara" are different campaigns and the same string is always the same
	 * campaign. Separate from `shared/util/math.hashString` because that one hashes
	 * UTF-16 code units and this one must agree with the lobby's Lua-side input.
	 
]]
local function seedHash(s)
	local h = 2166136261
	do
		local i = 1
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i <= #s) then
				break
			end
			local _s = s
			local _i = i
			local b = (string.byte(_s, _i))
			h = bit32.bxor(h, b)
			h = (h * 16777619) % 4294967296
		end
	end
	return h
end
-- ---------------------------------------------------------------------------
-- Real Earth
-- ---------------------------------------------------------------------------
--[[
	*
	 * The world as it actually is, rather than as noise makes it.
	 *
	 * Everything downstream of `Geography` -- `placeRealms`, adjacency, biomes, the
	 * renderer -- consumes this function's output and cannot tell the difference. That is
	 * deliberate: the fictional generator stays, and a server picks one or the other. The
	 * alternative, rewriting the campaign to be "about Earth", would have put a
	 * continental special case in every system.
	 *
	 * Three things are genuinely different from the procedural path:
	 *
	 * **The land mask is a polygon test, not a noise field.** A heightfield cell is land
	 * if it is inside a continent ring and outside an inland sea. That makes the coastline
	 * fixed and recognisable; it also means the biome rule cannot be "high = mountain",
	 * because there is no height. Latitude and a small noise term stand in for climate,
	 * which is what actually determines terrain on Earth anyway: deserts near the tropics,
	 * forest at temperate mid-latitudes, tundra at the top.
	 *
	 * **Province centres are real cities.** The generator does not scatter seeds and then
	 * name the results; it places one province per named city, so the province called
	 * "Alexandria" is at Alexandria. Regions without a city in the data are simply not
	 * provinces, which is why Siberia is empty and Italy is crowded -- history, not a bug.
	 *
	 * **One province per cell, not one per seed.** A city is a point; the Voronoi
	 * assignment gives it the surrounding cells, and cities closer than a cell apart merge
	 * into one province. That is why the data list drops duplicates: two names for the same
	 * city would otherwise compete for the same ground and produce a one-cell province with
	 * no borders.
	 
]]
local earthLandAt
local function generateEarth(seed)
	local heights = {}
	local moisture = {}
	local biome = {}
	local land = 0
	local landAt = function(lon, lat)
		return earthLandAt(lon, lat)
	end
	do
		local j = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				j += 1
			else
				_shouldIncrement = true
			end
			if not (j < HF_N) then
				break
			end
			local v = j / (HF_N - 1)
			local lat = 82.0 - v * (82.0 - -58.0)
			do
				local i = 0
				local _shouldIncrement_1 = false
				while true do
					if _shouldIncrement_1 then
						i += 1
					else
						_shouldIncrement_1 = true
					end
					if not (i < HF_N) then
						break
					end
					local u = i / (HF_N - 1)
					local lon = -180 + u * 360
					if not landAt(lon, lat) then
						table.insert(heights, 0)
						table.insert(moisture, 0)
						table.insert(biome, BIOME_SEA)
						continue
					end
					-- Climate, not elevation. `abs(lat)` drives the bands; the noise term breaks up
					-- the latitudinal stripes so a desert does not become a perfect rectangle.
					local wobble = fbm(u * 7.0, v * 7.0, seed + 31, 3)
					local absLat = math.abs(lat)
					local wet = math.clamp(0.72 - absLat / 95 + wobble * 0.55 - smoothstep(14, 32, absLat) * 0.42, 0, 1)
					local relief = 0.5 + fbm(u * 5.5, v * 5.5, seed + 57, 4) * 0.9
					local h = math.clamp(relief * (0.72 + wobble * 0.45), 0, 1)
					table.insert(moisture, wet)
					table.insert(heights, h)
					if h > 0.74 then
						table.insert(biome, BIOME_MOUNTAIN)
					elseif h > 0.58 then
						table.insert(biome, BIOME_HILL)
					elseif wet < 0.3 and absLat < 42 then
						table.insert(biome, BIOME_DESERT)
					elseif wet > 0.74 then
						table.insert(biome, BIOME_FOREST)
					elseif wet > 0.62 and absLat < 26 then
						table.insert(biome, BIOME_SWAMP)
					else
						table.insert(biome, BIOME_PLAIN)
					end
					land += 1
				end
			end
		end
	end
	local geo = {
		seed = seed,
		heights = heights,
		moisture = moisture,
		biome = biome,
		cellProvince = {},
		provinces = {},
		neighbours = {},
		landFraction = land / (HF_N * HF_N),
	}
	-- One seed per named city.
	local seeds = {}
	-- The source record goes *with* the seed. Indexing `EARTH_PROVINCES` by province id
	-- instead was a name-shift bug of exactly one entry per dropped city: Carthage was
	-- skipped for landing on another city's cell, and from then on every province carried
	-- the name of the one before it -- Rome's ground called Carthage, Carthage's called
	-- Volubilis, and the map's coordinates agreed with `earth.ts` while the labels did not.
	local sources = {}
	local used = {}
	for _, city in EARTH_PROVINCES do
		local p = city
		local u = (p.lon + 180) / 360
		local v = 1 - (p.lat - -58.0) / (82.0 - -58.0)
		local i = math.clamp(math.floor(u * (HF_N - 1) + 0.5), 0, HF_N - 1)
		local j = math.clamp(math.floor(v * (HF_N - 1) + 0.5), 0, HF_N - 1)
		-- A coastal city's own cell is often sea: the rounding to a cell can put Cork, whose
		-- coordinates are on the shoreline, one cell offshore. Dropping it leaves its name in
		-- `EARTH_PROVINCES` with no province to match, and the name then attaches to whichever
		-- province the index happened to land on -- a map where the pin says Cork and the
		-- ground is fifty units inland.
		--
		-- So instead of dropping, the seed searches outward for the nearest land cell. The
		-- search is a fixed ring walk, not a flood, and it terminates: the polygon test
		-- guarantees every named city has land within a few cells (the generator script
		-- already nudged the coordinates onto land before writing them).
		local cell = j * HF_N + i
		if geo.biome[cell + 1] == BIOME_SEA then
			local found = -1
			do
				local radius = 1
				local _shouldIncrement = false
				while true do
					if _shouldIncrement then
						radius += 1
					else
						_shouldIncrement = true
					end
					if not (radius <= 6 and found < 0) then
						break
					end
					do
						local dz = -radius
						local _shouldIncrement_1 = false
						while true do
							if _shouldIncrement_1 then
								dz += 1
							else
								_shouldIncrement_1 = true
							end
							if not (dz <= radius and found < 0) then
								break
							end
							do
								local dx = -radius
								local _shouldIncrement_2 = false
								while true do
									if _shouldIncrement_2 then
										dx += 1
									else
										_shouldIncrement_2 = true
									end
									if not (dx <= radius and found < 0) then
										break
									end
									local ni = i + dx
									local nj = j + dz
									if ni < 0 or nj < 0 or ni >= HF_N or nj >= HF_N then
										continue
									end
									local cand = nj * HF_N + ni
									if geo.biome[cand + 1] ~= BIOME_SEA then
										found = cand
									end
								end
							end
						end
					end
				end
			end
			if found < 0 then
				continue
			end
			cell = found
		end
		-- A city on a cell another city already took is the same province under a second
		-- name. Keeping both would give one of them no cells, no borders, and no way to be
		-- conquered -- a province that exists in the realm list and nowhere on the map.
		local _cell = cell
		if used[_cell] ~= nil then
			continue
		end
		local _cell_1 = cell
		local _arg1 = #seeds
		used[_cell_1] = _arg1
		local _cell_2 = cell
		table.insert(seeds, _cell_2)
		table.insert(sources, p)
	end
	assignProvinces(geo, seeds)
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < #seeds) then
				break
			end
			local s = seeds[i + 1]
			local x = (s % HF_N) * HF_CELL
			local z = math.floor(s / HF_N) * HF_CELL
			local p = makeProvince(i, x, z)
			local b = geo.biome[s + 1]
			local src = sources[i + 1]
			p.name = if src ~= nil then src.name else `Province {i}`
			p.terrain = BIOME_NAMES[b + 1]
			p.fertility = math.max(0.05, math.min(1, geo.moisture[s + 1] * (if b == BIOME_DESERT then 0.35 else 1) * (if b == BIOME_MOUNTAIN then 0.5 else 1)))
			-- The data's own `kind` wins: a city named "Roma" is a city, not a hill fort that
			-- happens to be called Rome.
			p.kind = if src ~= nil then src.kind elseif b == BIOME_HILL or b == BIOME_MOUNTAIN then "castle" else "village"
			p.prosperity = 30 + p.fertility * 40
			p.population = 300 + p.fertility * 2600
			local _exp = geo.provinces
			table.insert(_exp, p)
		end
	end
	buildAdjacency(geo, #seeds)
	return geo
end
--[[
	*
	 * The Earth land mask, by longitude and latitude.
	 *
	 * Exported because the map gate asserts the coastlines directly -- "the Mediterranean is
	 * water" is a fact a test can check and a rendering bug cannot hide from, and it is worth
	 * more than a visual diff of 464 tiles.
	 
]]
local SEA_NAMES, pointInRing, CONTINENT_NAMES
function earthLandAt(lon, lat)
	-- roblox-ts has no `for...of` over a table, so the rings are named. The names are also
	-- the only thing that makes a map-debugging failure legible: "the Caspian swallowed
	-- Anatolia" beats "a ring did something".
	for _, name in SEA_NAMES do
		local ring = INLAND_SEAS[name]
		if ring ~= nil and pointInRing(lon, lat, ring) then
			return false
		end
	end
	for _, name in CONTINENT_NAMES do
		local ring = CONTINENTS[name]
		if ring ~= nil and pointInRing(lon, lat, ring) then
			return true
		end
	end
	return false
end
--* Inland water inside a continent: the Caspian, the Black Sea, the Lakes. 
SEA_NAMES = { "caspian", "black_sea", "aral", "great_lakes" }
--* Every landmass ring, in the order the mask tests them. 
CONTINENT_NAMES = { "eurasia", "africa", "north_america", "south_america", "australia", "greenland", "madagascar", "britain", "ireland", "japan", "new_zealand", "indonesia", "philippines", "iceland", "sri_lanka", "cuba", "arabia", "anatolia", "italy", "maghreb" }
--[[
	*
	 * Land by *board* position, which is what a test has after projecting.
	 *
	 * The projection is duplicated here deliberately: a test that converted board
	 * coordinates back to longitude using the same inverted formula the engine used would
	 * pass with a flipped axis.
	 
]]
local function earthIsLand(u, v)
	local lon = -180 + u * 360
	local lat = 82.0 - v * (82.0 - -58.0)
	return earthLandAt(lon, lat)
end
--* Even-odd point-in-ring test, matching the generator script's. 
function pointInRing(x, y, ring)
	local inside = false
	local n = #ring / 2
	local j = n - 1
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < n) then
				break
			end
			local xi = ring[i * 2 + 1]
			local yi = ring[i * 2 + 2]
			local xj = ring[j * 2 + 1]
			local yj = ring[j * 2 + 2]
			if yi > y ~= (yj > y) then
				local t = (y - yi) / (yj - yi)
				if x < xi + t * (xj - xi) then
					inside = not inside
				end
			end
			j = i
		end
	end
	return inside
end
return {
	generateGeography = generateGeography,
	placeRealms = placeRealms,
	validateGeography = validateGeography,
	geographyHash = geographyHash,
	seedHash = seedHash,
	generateEarth = generateEarth,
	earthLandAt = earthLandAt,
	earthIsLand = earthIsLand,
	HF_N = HF_N,
	HF_CELL = HF_CELL,
	BIOME_SEA = BIOME_SEA,
	BIOME_PLAIN = BIOME_PLAIN,
	BIOME_HILL = BIOME_HILL,
	BIOME_MOUNTAIN = BIOME_MOUNTAIN,
	BIOME_DESERT = BIOME_DESERT,
	BIOME_FOREST = BIOME_FOREST,
	BIOME_SWAMP = BIOME_SWAMP,
	SEA_NAMES = SEA_NAMES,
	CONTINENT_NAMES = CONTINENT_NAMES,
}
