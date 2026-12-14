# Sovereign — Roblox

A turn-of-the-13th-century grand strategy game: 580 provinces, eight realms, armies that
march, sieges that take a month, and a war that can end in a peace you did not ask for.

## Play it

1. Download **`Sovereign.rbxlx`** from this folder.
2. Open Roblox Studio → **File → Open from File** → pick the file.
3. Press **Play** (F5).

That is the whole install. No Rojo, no plugins, no package manager.

The first run takes a second: the server builds Earth, then you land in the **lobby**.

## The lobby

Pick a year — 0 to 2026 — and the campaign opens there. The year is a **vote**: everyone
in the lobby proposes one, the year with the most proposals wins, and a tie goes to the
earlier year. The board is drawn behind the panel, so you can see the world you are
choosing a year for.

The year is not a label. A campaign in 400 BC has no siege engines and provinces that feed
a third as many people as the same ground in 1950. Six eras: Iron Age, Classical,
Medieval, Gunpowder, Industrial, Modern.

You command one of eight realms; the other seven are run by the AI until other players
join and take them.

## What you are looking at

The map is the Earth: 392 real provinces, from Londinium to Yakutsk, at their real
coordinates, drawn as a board of tiles seen from above. Each tile's colour is the realm
that owns it, and terrain stands on it as geometry — mountains are ridges, forests are
trees, castles are castles. Dark tiles are *fog*: you cannot see who owns them or what
armies stand on them, and the server does not send you that information at all.

| | |
|---|---|
| **Click an army**, then a province | march there |
| **1x 2x 4x 8x** | vote for the world's speed — the slowest vote wins |
| **❚❚** | vote to pause; one pause stops the world for everyone |
| **diplomacy** | declare war on a neighbour, or offer peace in a war you are in |

The buttons are votes, not controls, because the world is shared. Everything is
server-authoritative: the client draws and asks, and the server can refuse.

## Rebuilding the place

The `.rbxlx` is generated from the compiled Luau, and the gate that checks it is
`scripts/run-place-check.py`:

```sh
node_modules/.bin/rbxtsc          # TypeScript → Luau
python3 scripts/build_place.py    # Luau → Sovereign.rbxlx
bash scripts/gates.sh             # all thirteen gates
```

`build_place.py` is not a bundler; it wraps each compiled file in the Instance class its
name implies and nests it where the compiler's `TS.import` calls expect it. The place is
a build artifact, committed so that playing does not require building.

## Layout

```
ReplicatedStorage
  include/       roblox-ts runtime (RuntimeLib, Promise)
  shared/        types, clock, math, trig tables — no engine calls
  data/          units, cultures, balance
ServerScriptService/server
  main.server    boot, remotes, sessions, the campaign loop
ServerStorage/engine
  worldgen, fog, combat, army, ai
StarterPlayer/StarterPlayerScripts
  main.client    camera, input, frame handling
  map/           tiles, scenery, army markers
  hud/           date, speed, selection, diplomacy
```

The engine is deterministic from one seed, and the server proves it at boot: a world
that cannot reproduce itself must not host a match.

## Tests

Thirteen gates, all passing, covering the data tables, world generation, battle maths,
marching, the AI, the client, a whole campaign played as a player, fog of war, sessions,
multiplayer authority, and the place file itself. `docs/roblox-notes.md` explains what
each one is for and what it caught.
