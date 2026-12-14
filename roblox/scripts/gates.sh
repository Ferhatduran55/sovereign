#!/usr/bin/env bash
# Runs every offline gate the port has. This is what `npm run verify` calls and
# what CI should call; if it exits non-zero, the branch is not shippable.
#
# Why these fifteen, and what each one actually proves:
#
#   parity-run     every scalar the noise, RNG and hash code produces matches the
#                  browser build bit for bit. This is the port's contract with the
#                  web code: same seed, same world.
#   parity-bulk    20,000 random perlin/fbm samples, compared as parsed floats
#                  rather than as text, because text comparison produced 25,540
#                  false failures early on.
#   data-check     the data layer loads under Luau and every registry resolves.
#   worldgen       a world generates twice from one seed, identically, and the
#                  result is sane: every province owned, every realm contiguous,
#                  land fraction in band, provinces above the floor.
#   battle         the combat resolver terminates, conserves men, reproduces from a
#                  seed, and produces the force-ratio curve the design calls for.
#   server smoke   the server entry point boots against a fake Roblox runtime, makes
#                  its remotes, generates a populated world, passes its own
#                  determinism check, and survives malformed client payloads.
#   march          armies walk at their slowest unit's pace, arrive when predicted,
#                  starve in enemy ground, and do it identically twice.
#   client         the map builds a tile per province at a size derived from the map's
#                  own density, armies get pooled banners that move, the HUD renders the
#                  date and the selection, and a click resolves to the province under it.
#   play           the whole loop as a player: raise a levy, march it to the front,
#                  take a province, have it contested by a relief force, and check the
#                  realm lists still partition the map. Every other gate tests a system;
#                  this one tests the seams, which is where the province off-by-one lived.
#   fog            the frame the server sends carries no data a realm cannot see: fogged
#                  provinces arrive with owner -1, enemy armies in the fog are absent
#                  entirely. This is the anticheat, and it is structure rather than
#                  rendering -- the client has nothing to hide.
#   lobby          the year vote: majority wins, a tie goes to the earlier year, a year
#                  outside 0..2026 is refused rather than indexing past the era table,
#                  and no era has a gap that would hand an Iron Age campaign modern
#                  armies. Every year in 0..2026 is walked.
#   earth          the map is Earth: coastlines where they should be, named provinces at
#                  their real coordinates, and eight realms that partition the world
#                  without one of them taking half of it.
#   place          the artifact, not the code: a downloadable `.rbxlx` whose services
#                  are services, whose LocalScript sits where Roblox runs it, and whose
#                  source is byte-identical to the compiled Luau. Every other gate here
#                  tests a module; this one tests the file someone double-clicks.
#   session        the multiplayer model: one player per realm, spectators when the
#                  server is full, a departing player hands their realm back to the AI,
#                  speed is a vote resolved to the slowest, and every malformed or
#                  hostile remote payload is refused.
#   campaign AI    eight realms run thirty simulated years: wars start and end,
#                  provinces change hands, the economy stays solvent without hoarding,
#                  and every one of those outcomes reproduces from the seed. This gate
#                  exists because the first version of the AI passed every other gate
#                  while producing a map where nothing was ever decided.
#
# The Luau CLI must exist at /tmp/luau-src/luau; `npm run verify` explains how to
# build it if it is missing.

set -u
cd "$(dirname "$0")/.." || exit 1

if [ ! -x /tmp/luau-src/luau ]; then
  echo "Luau CLI missing. Build it with:"
  echo "  git clone --depth 1 https://github.com/luau-lang/luau /tmp/luau-src"
  echo "  cd /tmp/luau-src && make -j\$(nproc) luau"
  exit 2
fi

echo "compiling"
if ! ./node_modules/.bin/rbxtsc; then
  echo "COMPILE FAILED"
  exit 1
fi

fail=0
run() {
  local name="$1"
  shift
  echo "── $name"
  if python3 "$@" > /tmp/gate.out 2>&1; then
    tail -3 /tmp/gate.out | sed 's/^/   /'
  else
    echo "   FAILED"
    tail -25 /tmp/gate.out | sed 's/^/   /'
    fail=1
  fi
}

run "parity (bit-exact vs browser build)" scripts/parity-run.py
run "parity bulk (20k noise samples)"      scripts/parity-bulk.py
run "data layer"                           scripts/run-data-check.py
run "world generation"                     scripts/run-worldgen.py
run "battle resolution"                    scripts/run-battle-check.py
run "army movement and supply"             scripts/run-march-check.py
run "campaign AI (30 simulated years)"     scripts/run-ai-check.py
run "client map, armies and HUD"           scripts/run-client-check.py
run "the loop end to end (as a player)"    scripts/run-play-check.py
run "fog of war and what reaches a client" scripts/run-fog-check.py
run "multiplayer sessions and authority"   scripts/run-session-check.py
run "the lobby and the year vote"          scripts/run-lobby-check.py
run "the map is Earth"                     scripts/run-earth-check.py
run "the place someone actually opens"     scripts/run-place-check.py
run "server boot and remotes"              scripts/run-server-smoke.py

if [ "$fail" -ne 0 ]; then
  echo
  echo "GATES FAILED"
  exit 1
fi
echo
echo "ALL GATES PASS"
