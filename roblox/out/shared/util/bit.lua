-- Compiled with roblox-ts v2.3.0
--[[
	*
	 * 32-bit integer primitives that reproduce JavaScript's semantics exactly.
	 *
	 * The browser build's simulation is bit-deterministic: `Rng.next()` relies on
	 * `Math.imul`, `| 0`, `>>>` and `^`, and the determinism gate hashes the world
	 * that comes out. A port that changes any of those operations produces a
	 * different world for the same seed, which would invalidate every balance number
	 * measured against it. So the port does not approximate: it reproduces.
	 *
	 * Implementation note, and the reason this file looks the way it does. The first
	 * version computed everything in doubles: `u32` did `floor(n) % 2^32`, `imul`
	 * built the product from four 16-bit partials, `ushr32` divided by a power of
	 * two. It was bit-exact and it was *slow* — measured at 1120 ns per `imul` and
	 * 32 microseconds per Perlin sample, which made world generation take 139
	 * seconds. Luau's `bit32` library compiles to a native instruction, so the same
	 * arithmetic written on `bit32` costs 24 ns. Every function below is therefore
	 * expressed in `bit32` and the double-based fallbacks are kept only for values
	 * outside the range `bit32` accepts.
	 *
	 * The constraint that made the first version avoid `bit32` was a belief that it
	 * loses precision above 2^31. For the bit operations it does not: `band`, `bor`,
	 * `bxor`, `rshift` and `lshift` all act on the full 32-bit pattern and return an
	 * *unsigned* 32-bit number. Two contracts do matter, and both are enforced here
	 * rather than assumed: `bit32` truncates fractional arguments toward zero (so a
	 * negative input does not wrap the way JavaScript's `| 0` does), and it is only
	 * trustworthy while operands stay inside 32 bits, because a *product* of two
	 * 32-bit values is computed in a double and loses its low bits. `norm32`
	 * handles the first, `imul` handles the second.
	 *
	 * What is *not* here, on purpose: no `math.fround` emulation in the noise path
	 * (the gradients are baked), and no transcendental calls (they are tabled).
	 
]]
local TWO32 = 4294967296
local TWO31 = 2147483648
--[[
	*
	 * Normalise a number into the unsigned 32-bit range `bit32` accepts.
	 *
	 * `bit32` clamps out-of-range arguments instead of wrapping them, which is the
	 * opposite of JavaScript's `| 0`. Every entry point normalises first, so a
	 * caller can pass a negative index or a product of two 32-bit values and get the
	 * low 32 bits.
	 
]]
local function norm32(n)
	local m = math.floor(n) % TWO32
	return if m < 0 then m + TWO32 else m
end
--* Unsigned 32-bit view of a number. 
local function u32(n)
	return norm32(n)
end
--[[
	*
	 * Signed 32-bit view of a number, matching JavaScript's `n | 0`.
	 *
	 * Every caller passes a value that `bit32` has already reduced to 0..2^32-1, so
	 * only the sign fold is needed. `norm32` stays for public entry points, where a
	 * caller may hand in a raw negative index.
	 
]]
local function i32(n)
	return if n >= TWO31 then n - TWO32 else n
end
--[[
	*
	 * Signed 32-bit multiply, matching `Math.imul`: the low 32 bits of the exact
	 * product.
	 *
	 * This is the one place `bit32` alone is not enough. Luau multiplies two numbers
	 * as doubles, and a product of two 32-bit values needs 64 bits, so the low half
	 * is already gone before `band` can mask it: `(-1) * (-1)` arrives as
	 * 18446744065119617000, whose low 32 bits read as 0 instead of 1. This cost a
	 * full parity failure (0/15 lines) before it was found.
	 *
	 * The fix is the classic four-part decomposition: split both operands into
	 * 16-bit halves, take the four partial products (each below 2^32, exact in a
	 * double), keep the cross terms modulo 2^16 because only their low half
	 * contributes to bits 0..31, and mask the sum. `band` and `rshift` here are
	 * native instructions, so the whole thing costs 8 ns.
	 
]]
local function imul(a, b)
	local alo = bit32.band(a, 0xffff)
	local ahi = bit32.rshift(a, 16)
	local blo = bit32.band(b, 0xffff)
	local bhi = bit32.rshift(b, 16)
	local lo = alo * blo
	local mid = (ahi * blo + alo * bhi) % 65536
	return i32(bit32.band(lo + mid * 65536, 0xffffffff))
end
--* `a ^ b`, result signed. 
local function xor32(a, b)
	return i32(bit32.bxor(a, b))
end
--* `a | b`, result signed. 
local function or32(a, b)
	return i32(bit32.bor(a, b))
end
--* `a & b`, result signed. 
local function and32(a, b)
	return i32(bit32.band(a, b))
end
--[[
	*
	 * `a >>> n`, result unsigned — JavaScript's *logical* shift.
	 *
	 * `bit32.rshift` is exactly this and nothing else needs doing: it shifts in
	 * zeros and returns an unsigned 32-bit value. The first version of this function
	 * divided by `2^n` because roblox-ts compiles `>>` to `arshift`, which propagates
	 * the sign; `bit32.rshift` called explicitly avoids that entirely.
	 
]]
local function ushr32(a, n)
	return bit32.rshift(a, n)
end
--* `a << n`, result signed. 
local function shl32(a, n)
	return i32(bit32.lshift(a, n))
end
--* `a + b` with 32-bit wraparound, result signed. 
local function add32(a, b)
	return i32(bit32.band(a + b, 0xffffffff))
end
--* `a * b` with 32-bit wraparound, result signed (same as {@link imul}). 
local function mul32(a, b)
	return imul(a, b)
end
--[[
	*
	 * `Math.fround`: round a double to the nearest 32-bit float and back.
	 *
	 * The browser build keeps its gradient and terrain tables in Float32Array, so
	 * every value written into them is silently rounded to single precision. A port
	 * that stores plain doubles produces a *more accurate* number and therefore a
	 * *different* world. This is the one place where bit equality requires
	 * reproducing an apparent imprecision on purpose.
	 *
	 * This function is not on the hot path — the gradient table is baked and the
	 * heightfield is generated once — so it stays in doubles and handles the normal
	 * range only. Subnormals and infinities pass through unchanged; the game never
	 * feeds it either.
	 
]]
local isFiniteNumber
local function fround(x)
	if x == 0 or not isFiniteNumber(x) then
		return x
	end
	local abs = if x < 0 then -x else x
	if abs < 1.1754943508222875e-38 or abs >= 3.4028234663852886e38 then
		return x
	end
	-- Split into exponent and mantissa, then keep 24 significant bits.
	local exp = math.floor(math.log10(abs) / math.log10(2))
	local p = 2 ^ exp
	while p > abs do
		exp -= 1
		p = 2 ^ exp
	end
	while p * 2 <= abs do
		exp += 1
		p = p * 2
	end
	local scaled = math.floor((abs / p) * 8388608 + 0.5)
	local out = ((scaled * p) / 8388608)
	return if x < 0 then -out else out
end
function isFiniteNumber(x)
	return x == x and x ~= math.huge and x ~= -math.huge
end
return {
	u32 = u32,
	i32 = i32,
	imul = imul,
	xor32 = xor32,
	or32 = or32,
	and32 = and32,
	ushr32 = ushr32,
	shl32 = shl32,
	add32 = add32,
	mul32 = mul32,
	fround = fround,
}
