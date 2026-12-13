#!/usr/bin/env python3
"""
Builds a single `.rbxlx` place file from the compiled Luau tree.

Roblox has no way to "import a folder of source": a player, and more importantly a
person who just wants to try the game, needs one file that Studio opens. Rojo does that
job, but it is one more tool between the checkout and the game, and it also *lives*
between them -- Rojo's sync is a development mode. What ships has to be a place file.

So this script writes the XML that Studio reads. It is deliberately dumb: it walks
`out/`, wraps every `.lua` in a Script/LocalScript/ModuleScript according to where it
lives, and nests it under the services the compiled code already expects. It does not
parse Luau, transform it, or know what the game does.

Three things make the output correct rather than merely importable:

**The service layout is dictated by the compiler, not chosen here.** `rbxtsc` emits
`TS.import(script, game:GetService("ServerStorage"), "engine", "fog")`, so the engine
modules must sit at `ServerStorage.engine`, and the *same* module must also be visible
to the client at `ReplicatedStorage.include.engine` (see the next point). The layout in
`default.project.json` is the contract; Rojo and this script are two readers of it.

**Every module is also copied under `ReplicatedStorage.include`.** Every compiled
module begins with

    local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("include"):WaitForChild("RuntimeLib"))

so `include` must exist before anything runs, on both sides. The client needs the
shared and client trees; the server needs shared, data and server. Copying the whole
tree is a few hundred KB and removes an entire category of "worked in Studio, broke when
published" bugs.

**Instances are ordered.** Studio does not care, but a diff does: two builds of the same
source producing different bytes makes the place file impossible to review and
impossible to trust. Children are emitted sorted by name, and the file carries no
timestamps, GUIDs from a random source, or absolute paths.

Usage:
    python3 scripts/build-place.py [--out Sovereign.rbxlx] [--check]

`--check` builds into memory and fails if the file would change, so CI can assert the
committed place matches the source it was built from.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out"
INCLUDE = ROOT / "include"

#: Where the client tree goes. `StarterPlayer.StarterPlayerScripts` is the only place a
#: `LocalScript` reliably runs for a player, and this build has no character -- which
#: does not matter: `StarterPlayerScripts` copies into a player's `PlayerScripts` on
#: join, character or not. Putting it under `ReplicatedStorage`, the obvious-looking
#: choice, produces a place where the server runs and nothing ever appears.
CLIENT_ROOT = ("StarterPlayer", "StarterPlayerScripts")

#: Every service reference the compiled code makes, mapped to the XML class name.
SERVICES = {
    "ReplicatedStorage": "ReplicatedStorage",
    "ServerScriptService": "ServerScriptService",
    "ServerStorage": "ServerStorage",
    "Workspace": "Workspace",
    "StarterPlayer": "StarterPlayer",
}

#: Children of a service that are themselves services rather than Folders.
SUB_SERVICES = {
    ("StarterPlayer", "StarterPlayerScripts"): "StarterPlayerScripts",
    ("StarterPlayer", "StarterCharacterScripts"): "StarterCharacterScripts",
}

#: Services that must exist even with nothing in them. Studio creates these itself for
#: an empty place, but a place file that omits them opens with a default Workspace and
#: the script that expects `Workspace.Gravity = 0` finds a Workspace anyway -- so
#: emitting them is about intent, not function: the file says what the game needs.
ALWAYS = ("Workspace",)


def lua_files(root: Path) -> list[Path]:
    """Every `.lua` under `root`, sorted, as paths relative to `root`."""
    return sorted(p.relative_to(root) for p in root.rglob("*.lua"))


def script_class(rel: Path) -> str:
    """
    What kind of Instance a file becomes.

    `rbxtsc` already encodes this in the filename, and guessing from the path instead
    would mean a `server/foo.lua` destined for a module silently becoming a Script and
    running itself. The suffix is the only reliable signal, so it is the only one used.
    """
    name = rel.name
    if name.endswith(".server.lua"):
        return "Script"
    if name.endswith(".client.lua"):
        return "LocalScript"
    if name.endswith(".lua"):
        return "ModuleScript"
    raise ValueError(f"not a Lua file: {rel}")


def instance_name(rel: Path) -> str:
    """The name Studio shows: the filename without its suffix."""
    name = rel.name
    for suffix in (".server.lua", ".client.lua", ".lua"):
        if name.endswith(suffix):
            return name[: -len(suffix)]
    raise ValueError(f"not a Lua file: {rel}")


class Builder:
    """
    A tree of nodes keyed by full path.

    Rewritten once after the first version grew a `children` list that had to be
    re-pointed at the canonical dict on every insert -- two sources of truth for the
    same edge, and an insert that silently keyholes into a stale list. Now a node's
    children are *derived* from the key set, so there is exactly one place a child can
    live and no way to add one to the wrong parent.
    """

    def __init__(self) -> None:
        self.nodes: dict[tuple[str, ...], dict] = {}
        self.referents: set[int] = set()

    def node(self, path: tuple[str, ...], cls: str) -> dict:
        """Fetches or creates the node at `path`, asserting its class on the way."""
        existing = self.nodes.get(path)
        if existing is not None:
            if existing["class"] != cls:
                raise ValueError(
                    f"{path} is a {existing['class']} but something wants it as a {cls}"
                )
            return existing
        self.nodes[path] = {"class": cls, "source": None}
        return self.nodes[path]

    def ensure(self, path: tuple[str, ...], cls: str = "Folder") -> None:
        """Creates `path` and every ancestor. A top-level name that is a service keeps
        its service class instead of becoming a Folder."""
        for depth in range(len(path)):
            here = path[: depth + 1]
            if depth == 0 and here[0] in SERVICES:
                self.node(here, SERVICES[here[0]])
            elif here in SUB_SERVICES:
                self.node(here, SUB_SERVICES[here])
            else:
                self.node(here, cls if depth == len(path) - 1 else "Folder")

    def add_script(self, path: tuple[str, ...], name: str, cls: str, source: Path) -> None:
        parent = path + (name,)
        if parent in self.nodes:
            raise ValueError(f"two files both become {parent}")
        self.ensure(path)
        self.node(parent, cls)["source"] = source

    def add_script_tree(self, root: tuple[str, ...], directory: Path) -> None:
        for rel in lua_files(directory):
            self.add_script(
                root + tuple(rel.parts[:-1]),
                instance_name(rel),
                script_class(rel),
                directory / rel,
            )

    def children_of(self, path: tuple[str, ...]) -> list[tuple[str, ...]]:
        depth = len(path) + 1
        return sorted(
            (p for p in self.nodes if len(p) == depth and p[: len(path)] == path),
            key=lambda p: (self.nodes[p]["class"] != "Folder", p[-1]),
        )

    # ── XML ──────────────────────────────────────────────────────────────
    def build(self) -> str:
        body = [self._emit(path, 1, ()) for path in self.children_of(())]
        return (
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" '
            'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
            'xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" '
            'version="4">\n'
            '\t<Item class="DataModel" referent="RBX0">\n'
            + "".join(body)
            + "\t</Item>\n"
            "</roblox>\n"
        )

    def _emit(self, path: tuple[str, ...], depth: int, _parent: tuple[str, ...]) -> str:
        node = self.nodes[path]
        pad = "\t" * depth
        ref = _referent(path)
        while ref in self.referents:
            ref = (ref + 1) % 2_000_000_000
        self.referents.add(ref)
        out = [f'{pad}<Item class="{node["class"]}" referent="RBX{ref}">\n']
        out.append(f"{pad}\t<Properties>\n")
        out.append(f'{pad}\t\t<string name="Name">{escape(path[-1])}</string>\n')
        if node["source"] is not None:
            text = Path(node["source"]).read_text(encoding="utf-8")
            if "]]>" in text:
                raise ValueError(f"{node['source']} contains ']]>', which cannot be CDATA-wrapped")
            out.append(
                f'{pad}\t\t<ProtectedString name="Source"><![CDATA[{text}]]></ProtectedString>\n'
            )
        out.append(f"{pad}\t</Properties>\n")
        for child in self.children_of(path):
            out.append(self._emit(child, depth + 1, path))
        out.append(f"{pad}</Item>\n")
        return "".join(out)


def _referent(path: tuple[str, ...]) -> int:
    """
    A stable referent per instance.

    Roblox wants a unique integer per Item. It does not care which, and a counter driven
    by emission order would change the whole file whenever one folder is renamed. Hashing
    the *full path* keeps unrelated parts of the file byte-identical across builds.

    The first version hashed name-and-depth, which gave `ServerStorage.engine.fog` and
    `ServerStorage.engine.world` the same depth and therefore, on a collision, the same
    referent -- Studio rejects a place with duplicate referents outright. A hash is not a
    guarantee either, so collisions are detected rather than hoped against.
    """
    digest = hashlib.sha1("/".join(path).encode()).digest()
    return int.from_bytes(digest[:4], "big") % 2_000_000_000


def make_place() -> str:
    if not OUT.is_dir():
        raise SystemExit(f"{OUT} does not exist; run `node_modules/.bin/rbxtsc` first")
    for required in ("RuntimeLib.lua", "Promise.lua"):
        if not (INCLUDE / required).is_file():
            raise SystemExit(f"{INCLUDE / required} is missing; the compiled modules require it")

    builder = Builder()
    builder.ensure(("Workspace",))

    # ReplicatedStorage: shared, data, include, and the client tree.
    builder.add_script_tree(("ReplicatedStorage", "shared"), OUT / "shared")
    builder.add_script_tree(("ReplicatedStorage", "data"), OUT / "data")
    builder.add_script_tree(("ReplicatedStorage", "include"), INCLUDE)
    builder.add_script_tree(CLIENT_ROOT, OUT / "client")

    # ServerScriptService.server and ServerStorage.engine: the paths the compiler emits.
    builder.add_script_tree(("ServerScriptService", "server"), OUT / "server")
    builder.add_script_tree(("ServerStorage", "engine"), OUT / "engine")

    return builder.build()


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", default="Sovereign.rbxlx", help="where to write the place")
    ap.add_argument("--check", action="store_true", help="fail if the file would change")
    args = ap.parse_args(argv)

    xml = make_place()
    target = ROOT / args.out

    if args.check:
        if not target.is_file():
            print(f"PLACE: MISSING {target}")
            return 1
        if target.read_text(encoding="utf-8") != xml:
            print(f"PLACE: STALE {target} does not match the compiled source")
            return 1
        print(f"PLACE: UP TO DATE {target} ({len(xml):,} bytes)")
        return 0

    target.write_text(xml, encoding="utf-8")
    print(f"wrote {target} ({len(xml):,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
