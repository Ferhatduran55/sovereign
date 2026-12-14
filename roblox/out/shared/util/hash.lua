-- Compiled with roblox-ts v2.3.0
--[[
	*
	 * Integer coordinate hashing for the noise fields and the cell index.
	 *
	 * This exists as its own module, rather than a private function inside `math`,
	 * because of how Luau compiles calls. A private function in the same module is
	 * still a call, and `hashInt` runs four times per Perlin sample and up to 34
	 * times per heightfield cell; at 1.4 microseconds per call in the interpreter
	 * (measured: see `docs/roblox-notes.md`) it dominated world generation. Luau
	 * inlines small leaf functions well when they are written as straight-line
	 * arithmetic, and keeping them in a module with no imports means the compiled
	 * chunk has no upvalue indirection at all.
	 *
	 * Correctness is not negotiable here: these are the exact operations the
	 * browser build's `hashInt` performs, and `scripts/parity-run.py` compares their
	 * output against Node bit for bit. The comment on `imul` records the failure
	 * mode that a "simplified" version causes.
	 
]]
--[[
	*
	 * Signed 32-bit multiply, matching `Math.imul`: the low 32 bits of the exact
	 * product.
	 *
	 * Luau multiplies as doubles, so a product of two 32-bit values loses its low
	 * half before any mask can see it: `(-1) * (-1)` arrives as
	 * 18446744065119617000, whose low 32 bits read as 0 instead of 1. This cost a
	 * full parity failure before it was found. The four-part decomposition below
	 * keeps every intermediate below 2^32, which a double holds exactly.
	 *
	 * Operands are taken as-is: `bit32.band` truncates them to 32 bits, which is the
	 * same reduction `Math.imul` performs. Negative inputs are fine; `band` takes the
	 * two's-complement pattern.
	 
]]
local function imul(a, b)
	local alo = bit32.band(a, 0xFFFF)
	local ahi = bit32.rshift(a, 16)
	local blo = bit32.band(b, 0xFFFF)
	local bhi = bit32.rshift(b, 16)
	local lo = alo * blo
	local mid = (ahi * blo + alo * bhi) % 65536
	return bit32.band(lo + mid * 65536, 0xFFFF_FFFF)
end
--* Combine a 32-bit word into a signed result, matching JavaScript's `| 0`. 
local function signed(n)
	return if n >= 2147483648 then n - 4294967296 else n
end
--[[
	*
	 * The noise hash: three integer coordinates to a 32-bit unsigned value.
	 *
	 * A single expression chain rather than a sequence of local assignments, because
	 * each `local` in Luau is a register move and this function is called four times
	 * per noise sample. The three constants are the browser build's.
	 
]]
local function hashInt(x, z, s)
	local h = bit32.band(imul(x, 374761393) + imul(z, 668265263) + imul(s, 1274126177), 0xFFFF_FFFF)
	local a = bit32.bxor(h, bit32.rshift(h, 13))
	local m = imul(signed(a), 1274126177)
	return bit32.bxor(m, bit32.rshift(m, 16))
end
--[[
	*
	 * Unseeded 3-integer hash, used for prop scatter and per-cell variation where
	 * reproducibility across a reload matters but matching the browser build does
	 * not. Same constants as the browser build's `hash3` so a shared seed still gives
	 * a similar-looking scatter.
	 
]]
local function hash3(x, y, z)
	local h = bit32.band(imul(x, 73856093) + imul(y, 19349663) + imul(z, 83492791), 0xFFFF_FFFF)
	local a = bit32.bxor(h, bit32.rshift(h, 13))
	local m = imul(a, 1274126177)
	return bit32.bxor(m, bit32.rshift(m, 16))
end
--[[
	*
	 * FNV-1a over a string's bytes, matching the browser build's `hashString`.
	 * `string.byte(s, i)` returns the byte of the i-th position (1-based) while the
	 * JavaScript original reads `charCodeAt(i)` (0-based) over an ASCII seed, so the
	 * two agree for every seed the game accepts.
	 
]]
local function hashString(s)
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
			local _fn = bit32
			local _exp = h
			local _s = s
			local _i = i
			h = _fn.bxor(_exp, (string.byte(_s, _i)))
			h = bit32.band(imul(h, 16777619), 0xFFFF_FFFF)
		end
	end
	return h
end
return {
	imul = imul,
	hashInt = hashInt,
	hash3 = hash3,
	hashString = hashString,
}
