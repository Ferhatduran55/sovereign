#!/usr/bin/env python3
"""Shared harness for running compiled Luau modules outside Roblox.

The compiled `.lua` files reach for `game:GetService(...)` and `TS.import(...)`,
neither of which exists in the Luau CLI. This module supplies both:

- `unimport` rewrites each compiled `local x = TS.import(script, service, "a", "b")`
  into `local x = <binding>`, resolving by module *path*. Matching on the
  compiler's local name is a trap: `worldgen.ts` imports `engine/world` into a
  local called `_world`, and the harness also has a `shared/types/world` module,
  so a name-based rewrite silently substitutes the wrong table. That cost a
  debugging round; the path table below is the fix.
- `MODULE_RESOLVER` installs a `TS.import` shim plus a `game` stub before any
  module body runs, because a module can import another at load time.

Modules must be registered as they are defined, not afterwards, for the same
reason.
"""

import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out"
LUAU = Path("/tmp/luau-src/luau")

# module path -> harness binding name
IMPORT_PATHS = {
    "shared/util/bit": "__BIT",
    "shared/util/trig-table": "__TABLE",
    "shared/util/trig": "__TRIG",
    "shared/util/gradient-table": "__GRAD",
    "shared/util/hash": "HASH",
    "shared/util/math": "MATH",
    "shared/types/clock": "__CLOCK",
    "shared/types/culture": "__CULTURE",
    "shared/types/world": "WORLD",
    "data/registry": "__REGISTRY",
    "data/balance": "__BALANCE",
    "data/units": "UNITS",
    "data/cultures": "CULTURES",
    "engine/world": "ENGINE",
    "engine/combat/battle": "BATTLE",
    "shared/types/army": "ARMY",
    "engine/army/movement": "MOVEMENT",
    "shared/types/battle": "BATTLETYPES",
    "engine/ai/campaign": "AI",
    "server/remotes": "REMOTES",
    "server/campaign": "CAMPAIGN",
    "server/selfcheck": "SELFCHECK",
    "engine/worldgen": "WORLDGEN",
}

# Every compiled module the offline gates load, in dependency order: a module may
# only import something defined above it, because registration is what makes an
# import resolvable.
MODULES = [
    ("shared/util/bit", "__BIT"),
    ("shared/util/trig-table", "__TABLE"),
    ("shared/util/trig", "__TRIG"),
    ("shared/util/gradient-table", "__GRAD"),
    ("shared/util/hash", "HASH"),
    ("shared/util/math", "MATH"),
    ("shared/types/clock", "__CLOCK"),
    ("shared/types/culture", "__CULTURE"),
    ("data/registry", "__REGISTRY"),
    ("data/balance", "__BALANCE"),
    ("data/units", "UNITS"),
    ("data/cultures", "CULTURES"),
    ("data/earth", "EARTH"),
    ("shared/types/battle", "BATTLETYPES"),
    ("shared/types/army", "ARMY"),
    ("shared/types/world", "WORLD"),
    ("engine/world", "ENGINE"),
    ("engine/worldgen", "WORLDGEN"),
    ("engine/combat/battle", "BATTLE"),
    ("engine/army/movement", "MOVEMENT"),
    ("engine/army/siege", "SIEGE"),
    ("engine/ai/campaign", "AI"),
    ("engine/army/day", "DAY"),
    ("engine/fog", "FOG"),
    # Server modules, last: the client gate encodes its frame with the server's own
    # encoders, so the two cannot drift into a wire format only one side understands.
    ("server/session", "SESSION"),
    ("server/lobby", "LOBBY"),
    ("server/diplomacy", "DIPLOMACY"),
    ("server/remotes", "REMOTES"),
]

# Modules that need Roblox's presentation types (Color3, UDim2, Instance) and therefore
# cannot load under `MODULES`, whose only Roblox global is a three-line resolver. The
# engine gates and the client gate use different lists for that reason; adding a client
# module to MODULES breaks every engine gate with `Color3 is nil`.
CLIENT_MODULES = [
    ("client/map/palette", "PALETTE"),
    ("client/map/renderer", "RENDERER"),
    ("client/map/armies", "ARMIES"),
    ("client/hud/hud", "HUD"),
]

# Derived, not hand-written. A second copy of this table drifted once already
# (a module was added to MODULES but not to the import map, and the failure showed
# up as a stray `nil.BATTLE_LINES` in generated Luau rather than as a gate error).
IMPORT_PATHS.update({rel: binding for rel, binding in MODULES})
IMPORT_PATHS.update({rel: binding for rel, binding in CLIENT_MODULES})

# Installed after `roblox_stub.ROBLOX_STUB`, which already provides `game`.
MODULE_REGISTRY = """
local MODULES = {}
local function registerModule(path, tbl) MODULES[path] = tbl end
local function resolveImport(_, _, path)
  local m = MODULES[path]
  if m == nil then error("harness: module not registered: " .. tostring(path)) end
  return m
end
TS = { import = resolveImport }
"""

MODULE_RESOLVER = """
-- Stand-ins for the Roblox globals the compiled modules touch at load time.
-- TS.import is routed through the table registry so a module can import another
-- while it is being defined; GetService returns an opaque table because the
-- resolver only ever looks at the import path, never the service.
game = { GetService = function(name) return { __service = name } end }
local MODULES = {}
local function registerModule(path, tbl) MODULES[path] = tbl end
local function resolveImport(_, _, path)
  local m = MODULES[path]
  if m == nil then error("harness: module not registered: " .. tostring(path)) end
  return m
end
"""


def chunk(rel: str) -> str:
    """One compiled module, minus the RuntimeLib require on line 1."""
    src = (OUT / f"{rel}.lua").read_text()
    return "\n".join(src.split("\n")[1:])


def resolve_import_path(owner: str, args: str) -> str:
    """The module path an import refers to, given the importing module's path.

    roblox-ts emits two shapes:

        TS.import(script, game:GetService("ServerStorage"), "engine", "world")
        TS.import(script, script.Parent, "palette")

    The first names an absolute path from the root. The second is relative, and the
    part it names is a sibling of the importing module — `client/map/renderer`
    importing `"palette"` means `client/map/palette`. Resolving only the quoted segments
    (which is what this did first) turns that into the nonsense path `palette` and the
    gate fails with a message about a missing binding rather than about a missing path.
    """
    quoted = re.findall(r'"([^"]+)"', args)
    if "GetService" in args:
        # Absolute import: the first quoted string is the service, which is not part of
        # the module path. `game:GetService("ServerStorage")` and
        # `game:GetService("ReplicatedStorage")` both name the root.
        return "/".join(quoted[1:])
    if "script.Parent" in args:
        # Relative import: the quoted tail is joined to the importer's directory.
        tail = "/".join(quoted)
        head = owner.rsplit("/", 1)[0] if "/" in owner else ""
        return f"{head}/{tail}" if head else tail
    return "/".join(quoted)


def unimport(src: str, owner: str = "") -> str:
    """Resolve every TS.import in a compiled module to a harness binding."""

    def repl(match: "re.Match[str]") -> str:
        name = match.group(1)
        path = resolve_import_path(owner, match.group(2))
        target = IMPORT_PATHS.get(path)
        if target is None:
            raise KeyError(f"no harness binding for {path} (imported as {name})")
        return f"local {name} = {target}"

    src = re.sub(r"^local TS = .*$", "", src, flags=re.M)
    src = re.sub(r'^local (\w+) = TS\.import\(script, (.+)\)$', repl, src, flags=re.M)
    # Member-access imports inline:  TS.import(...).foo
    #
    # Matched with a balanced-paren scan rather than a regex. The argument list can
    # contain parentheses of its own — `game:GetService("ReplicatedStorage")` is the
    # common case — and a non-greedy regex stops at the inner closing paren, producing
    # `nil, "shared", "util", "hash").hashInt` and a parse error fifty lines later.
    src = replace_inline_imports(src, owner)
    return src


def replace_inline_imports(src: str, owner: str) -> str:
    """Replaces every `TS.import(...)` expression outside a `local x = ...` line."""
    out: list[str] = []
    i = 0
    marker = "TS.import("
    while True:
        at = src.find(marker, i)
        if at < 0:
            out.append(src[i:])
            break
        # Find the matching close paren.
        depth = 1
        j = at + len(marker)
        while j < len(src) and depth > 0:
            ch = src[j]
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
            j += 1
        args = src[at + len(marker) : j - 1]
        out.append(src[i:at])
        out.append(IMPORT_PATHS.get(resolve_import_path(owner, args), "nil"))
        i = j
    return "".join(out)


def module_expr(rel: str, binding: str, aliases: dict) -> str:
    """A `local BINDING=(function() <module> end)()` plus its registration."""
    body = unimport(chunk(rel), rel)
    for name, target in aliases.items():
        body = re.sub(rf"^local {re.escape(name)} = .*$", "", body, flags=re.M) if target is None else body
    return f'local {binding}=(function()\n{body}\nend)()'


def run_parts(parts: list[str], probe: str, timeout: int = 300) -> tuple[int, str, str]:
    """Runs a program assembled from parts with no resolver prepended.

    `run` always prepends `MODULE_RESOLVER`, which defines a minimal `game`. Gates that
    need the full Roblox stub cannot use it: the stub's `game` is a service tree, and a
    second `game` definition would shadow it.
    """
    program = "\n".join(parts) + "\n" + probe
    return run(program, timeout=timeout)


def run(program: str, *args: str, timeout: int = 300) -> tuple[int, str, str]:
    """Run a Luau program and return (exit code, stdout, stderr)."""
    path = ROOT / ".harness.luau"
    # argv is declared first: the probe reads `arg` at its own top level, and a
    # declaration appended after it is not yet in scope while it runs.
    argv = "{" + ", ".join(repr(a) for a in args) + "}"
    path.write_text(f"local arg = {argv}\n" + program)
    try:
        # -O2 is the level Roblox compiles scripts at; the CLI defaults to -O1,
        # which is measurably slower and misrepresents server cost.
        r = subprocess.run([str(LUAU), "-O2", str(path)], capture_output=True, text=True, timeout=timeout)
        return r.returncode, r.stdout, r.stderr
    finally:
        pass  # keep the program for inspection
