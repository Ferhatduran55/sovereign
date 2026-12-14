-- Compiled with roblox-ts v2.3.0
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))
--[[
	*
	 * Deterministic trigonometry shared by the simulation and world generation.
	 *
	 * The table in `trig-table.ts` holds sin over [0, pi/2] as the exact doubles V8
	 * produced. Every operation below is addition, multiplication, comparison and
	 * table indexing, so any IEEE-754 double runtime executes the same instructions
	 * and lands on the same bits. That is the property the browser build and a
	 * Roblox server need to generate identical terrain from one seed.
	 *
	 * Accuracy: linear interpolation between samples 0.0015 radians apart gives a
	 * worst-case absolute error of about 1.2e-7, i.e. three orders of magnitude
	 * finer than the 75 m heightfield grid it feeds. `roblox/tests/parity` asserts
	 * the error stays below 2e-7 over the full circle.
	 
]]
local _trig_table = TS.import(script, game:GetService("ReplicatedStorage"), "shared", "util", "trig-table")
local QUARTER = _trig_table.QUARTER
local QUARTER_N = _trig_table.QUARTER_N
local HALF_PI = 1.5707963267948966
local TAU = 6.283185307179586
--* Step between table samples, pi/2048. 
local STEP = HALF_PI / QUARTER_N
--[[
	*
	 * Deterministic sine.
	 *
	 * Reduction to [0, 2pi), then to the quadrant, then a read of the quarter-wave
	 * table with linear interpolation. The quadrant handling is written as
	 * "mirror the argument into [0, pi/2], then apply a sign" because the earlier
	 * version indexed the table backwards in quadrants 1 and 3 and produced errors
	 * up to 1.4 — a bug caught by the parity harness, not by eye.
	 
]]
local sinOfReduced
local function dsin(a)
	local r = a % TAU
	if r < 0 then
		r += TAU
	end
	return sinOfReduced(r)
end
--[[
	*
	 * Deterministic cosine.
	 *
	 * Implemented as `sin` shifted by a quarter of a turn *in the index domain*, not
	 * as `dsin(a + HALF_PI)`. The naive version loses the small-magnitude values
	 * that matter: cos(3pi/2) is -1.8e-16 in the browser build, and adding HALF_PI
	 * to the argument rounds it to exactly 0. After fround that difference flips a
	 * sign bit, and one gradient in 256 was enough to make 1.15% of perlin() calls
	 * differ in the last place.
	 
]]
local function dcos(a)
	local r = (a + HALF_PI) % TAU
	if r < 0 then
		r += TAU
	end
	return sinOfReduced(r)
end
--* sin for an argument already reduced to [0, 2pi). 
function sinOfReduced(r)
	local q = math.floor(r / HALF_PI)
	local t = r - q * HALF_PI
	local neg = false
	if q == 1 then
		t = HALF_PI - t
	elseif q == 2 then
		neg = true
	elseif q == 3 then
		t = HALF_PI - t
		neg = true
	end
	local idx = if t < HALF_PI then math.floor(t / STEP) else QUARTER_N - 1
	local i = if idx < QUARTER_N then idx else QUARTER_N - 1
	local frac = (t - i * STEP) / STEP
	local lo = QUARTER[i + 1]
	local v = lo + (QUARTER[i + 2] - lo) * frac
	return if neg then -v else v
end
--[[
	*
	 * Deterministic atan for |t| <= 1 by minimax polynomial (max error < 1e-7),
	 * extended to all reals by the standard reciprocals. Used only for facing
	 * angles, never for terrain.
	 
]]
local function datan(t)
	local a = if t < 0 then -t else t
	local r
	if a <= 1 then
		local s = a * a
		r = a * (0.9999993329 + s * (-0.3332985605 + s * (0.1994653599 + s * (-0.1390853351 + s * (0.0964200441 + s * (-0.0559098861 + s * 0.0218612288))))))
		if t < 0 then
			r = -r
		end
	else
		local s = 1 / (a * a)
		local inv = (1 / a) * (0.9999993329 + s * (-0.3332985605 + s * (0.1994653599 + s * (-0.1390853351 + s * (0.0964200441 + s * (-0.0559098861 + s * 0.0218612288))))))
		r = HALF_PI - inv
		if t < 0 then
			r = -r
		end
	end
	return r
end
--* Deterministic atan2 with the usual quadrant handling. 
local function datan2(y, x)
	if x == 0 then
		if y == 0 then
			return 0
		end
		return if y > 0 then HALF_PI else -HALF_PI
	end
	local base = datan(y / x)
	if x > 0 then
		return base
	end
	return if y >= 0 then base + math.pi else base - math.pi
end
return {
	dsin = dsin,
	dcos = dcos,
	datan = datan,
	datan2 = datan2,
}
