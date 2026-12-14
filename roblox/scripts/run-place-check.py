#!/usr/bin/env python3
"""
Place gate: the thing a person actually opens.

Every other gate in this repository tests code. This one tests the *artifact*: the
`.rbxlx` that someone downloads, double-clicks, and expects to play. It exists because
a place file has failure modes no unit test can see -- a service emitted as a plain
Folder, a LocalScript in a container that does not run scripts, source truncated by an
XML escape, two instances sharing a referent -- and every one of them produces a file
that looks fine, opens with an error, and runs nothing.

What it asserts, and why each one is a bug that actually happened:

1. **The file parses.** Duplicate referents and malformed CDATA make Studio refuse the
   file outright. Both were live in the first version of the builder.

2. **The services are services.** A `Folder` named `ServerStorage` is not
   `ServerStorage`; `GetService` finds the real, empty one and every `WaitForChild`
   hangs. This was the first version's bug: four top-level Folders, a place that opens
   to a blank grey sky and a server script waiting forever.

3. **The compiled layout is where the compiler looks.** `rbxtsc` emits absolute paths
   (`TS.import(script, game:GetService("ServerStorage"), "engine", "fog")`), so the
   tree must match `default.project.json` exactly. This gate reads the emitted Luau and
   checks each module the code imports is present at the path the code names.

4. **Source is not corrupted.** Every script's text is compared byte-for-byte with the
   file it came from. `]]>` in a comment would silently truncate a module.

5. **The client can actually run.** The `LocalScript` must be under
   `StarterPlayer.StarterPlayerScripts`, and its siblings must be where `script.Parent`
   says they are.

6. **The place is reproducible.** Building twice produces the same bytes. A place that
   changes on every build cannot be reviewed, and a stale committed place is worse than
   none at all.

7. **The committed Luau is not stale.** `out/` is checked in (see `roblox/.gitignore`),
   which is what lets this gate -- and therefore the artifact -- be verified on a fresh
   clone. The cost of that decision is that the compiled Luau can drift from `src/`.
   When the compiler is installed, the gate rebuilds and compares; when it is not, the
   check is skipped rather than failed, because a reader without a toolchain should still
   be able to verify the place they downloaded.
"""

from __future__ import annotations

import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import build_place  # noqa: E402  (the builder is the thing under test)

checks = 0
failures: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    global checks
    checks += 1
    if not ok:
        failures.append(f"{name}{(' — ' + detail) if detail else ''}")
        print(f"FAIL {name}" + (f" ({detail})" if detail else ""))
    else:
        print(f" ok  {name}")


def name_of(item: ET.Element) -> str | None:
    n = item.find('Properties/string[@name="Name"]')
    return None if n is None else n.text


def trails(root: ET.Element) -> dict[int, tuple[str, ...]]:
    """The name path of every Item, keyed by id, DataModel's own name excluded."""
    found: dict[int, tuple[str, ...]] = {}

    def walk(item: ET.Element, trail: tuple[str, ...]) -> None:
        n = name_of(item)
        here = trail + (n,) if n is not None else trail
        found[id(item)] = here
        for child in item.findall("Item"):
            walk(child, here)

    walk(root, ())
    return found


def source_of(item: ET.Element) -> str:
    s = item.find('Properties/ProtectedString[@name="Source"]')
    return "" if s is None or s.text is None else s.text


def main() -> int:
    # ── build twice: reproducible ────────────────────────────────────────────
    first = build_place.make_place()
    second = build_place.make_place()
    check("the place builds deterministically", first == second,
          f"{len(first)} vs {len(second)} bytes")

    tmp = ROOT / ".place-gate.rbxlx"
    tmp.write_text(first, encoding="utf-8")
    try:
        return inspect(tmp, first)
    finally:
        tmp.unlink(missing_ok=True)


def inspect(path: Path, xml_text: str) -> int:
    # ── 1. it parses ─────────────────────────────────────────────────────────
    try:
        root = ET.parse(path).getroot()
    except ET.ParseError as e:
        check("the place is well-formed XML", False, str(e))
        return report()
    check("the place is well-formed XML", True)

    model = root.find("Item")
    check("the root is a DataModel", model is not None and model.get("class") == "DataModel")

    referents = [i.get("referent") for i in root.iter("Item")]
    check("every instance has a referent", all(r is not None for r in referents))
    duplicates = len(referents) - len(set(referents))
    check("no two instances share a referent", duplicates == 0, f"{duplicates} duplicates")

    # ── 2. services are services ─────────────────────────────────────────────
    top = {name_of(c): c.get("class") for c in model.findall("Item")}
    for service in ("ReplicatedStorage", "ServerScriptService", "ServerStorage", "Workspace"):
        check(f"{service} is the service, not a Folder", top.get(service) == service,
              f"got {top.get(service)}")
    starter = next((c for c in model.findall("Item") if name_of(c) == "StarterPlayer"), None)
    check("StarterPlayer exists", starter is not None)

    path_of = trails(model)

    # ── 3. the layout matches what the compiled code imports ──────────────────
    by_trail: dict[tuple[str, ...], ET.Element] = {}
    for item in model.iter("Item"):
        t = path_of[id(item)]
        if t:
            by_trail[t] = item

    # Every absolute import in the emitted Luau, resolved against the tree.
    import_re = re.compile(
        r'TS\.import\(\s*script,\s*game:GetService\("(\w+)"\)((?:\s*,\s*"[^"]+")+)\s*\)'
    )
    resolved = 0
    missing: list[str] = []
    for lua in sorted(build_place.OUT.rglob("*.lua")):
        text = lua.read_text(encoding="utf-8")
        for service, chain in import_re.findall(text):
            parts = tuple(re.findall(r'"([^"]+)"', chain))
            trail = (service,) + parts
            resolved += 1
            if trail not in by_trail:
                missing.append(f"{service}.{'.'.join(parts)} (from {lua.name})")
    check("every absolute import resolves in the place", not missing,
          "; ".join(missing[:3]))
    check("the compiled code actually imports modules", resolved > 20, str(resolved))

    # The relative imports are the client's: `script.Parent.map.renderer`.
    client_items = [t for t in by_trail if t[:2] == ("StarterPlayer", "StarterPlayerScripts")]
    check("the client tree is under StarterPlayerScripts", len(client_items) >= 5,
          str(len(client_items)))
    client_root = ("StarterPlayer", "StarterPlayerScripts")
    for required in (("map", "renderer"), ("map", "armies"), ("map", "palette"), ("hud", "hud")):
        check(f"the client can find {'/'.join(required)}",
              client_root + required in by_trail)

    # ── 4. source is intact ──────────────────────────────────────────────────
    expected: dict[tuple[str, ...], str] = {}
    for base, label in (
        (build_place.OUT / "shared", ("ReplicatedStorage", "shared")),
        (build_place.OUT / "data", ("ReplicatedStorage", "data")),
        (build_place.INCLUDE, ("ReplicatedStorage", "include")),
        (build_place.OUT / "server", ("ServerScriptService", "server")),
        (build_place.OUT / "engine", ("ServerStorage", "engine")),
        (build_place.OUT / "client", client_root),
    ):
        for lua in sorted(base.rglob("*.lua")):
            stem = lua.name
            for suffix in (".server.lua", ".client.lua", ".lua"):
                if stem.endswith(suffix):
                    stem = stem[: -len(suffix)]
                    break
            expected[label + lua.relative_to(base).parts[:-1] + (stem,)] = lua.read_text(
                encoding="utf-8"
            )

    emitted = 0
    corrupt: list[str] = []
    for trail, item in by_trail.items():
        if item.get("class") not in ("ModuleScript", "Script", "LocalScript"):
            continue
        emitted += 1
        want = expected.get(trail)
        if want is None:
            corrupt.append(f"{'.'.join(trail)} is not a file")
        elif source_of(item) != want:
            corrupt.append(
                f"{'.'.join(trail)} differs ({len(source_of(item))} vs {len(want)} bytes)"
            )
    check("every module's source is byte-identical to its file", not corrupt,
          "; ".join(corrupt[:3]))
    check("every compiled module is in the place", emitted == len(expected),
          f"{emitted} emitted, {len(expected)} files")

    # ── 5. the entry points are the right kind of script ─────────────────────
    server_entry = by_trail.get(("ServerScriptService", "server", "main"))
    check("the server entry point is a Script",
          server_entry is not None and server_entry.get("class") == "Script")
    client_entry = by_trail.get(client_root + ("main",))
    check("the client entry point is a LocalScript",
          client_entry is not None and client_entry.get("class") == "LocalScript")
    check("the client entry point is under StarterPlayerScripts",
          client_entry is not None)

    # ── 6b. the committed Luau matches the source ────────────────────────────
    check_compiled_is_current()

    # ── 6. every module can reach the runtime library ────────────────────────
    # Every compiled module's first non-comment line requires
    # ReplicatedStorage.include.RuntimeLib. It is the one dependency that must exist
    # before any other script runs.
    runtime = by_trail.get(("ReplicatedStorage", "include", "RuntimeLib"))
    check("RuntimeLib is in ReplicatedStorage.include", runtime is not None)
    promise = by_trail.get(("ReplicatedStorage", "include", "Promise"))
    check("Promise is beside RuntimeLib", promise is not None)

    boots = [
        t for t, i in by_trail.items()
        if i.get("class") in ("ModuleScript", "Script", "LocalScript")
        and "RuntimeLib" in source_of(i)
    ]
    check("the compiled modules were built by roblox-ts", len(boots) > 20, str(len(boots)))

    return report()


def check_compiled_is_current() -> None:
    """
    Rebuilds if the compiler is present and compares `out/` against the result.

    A stale `out/` is the failure mode that checking it in introduces: someone edits
    `src/`, forgets to rebuild, and the place keeps shipping the old behaviour while the
    source says otherwise. The place gate would still pass, because the place matches
    the Luau -- and the Luau would be lying.
    """
    import subprocess

    compiler = ROOT / "node_modules" / ".bin" / "rbxtsc"
    if not compiler.exists():
        print(" ok  the committed Luau is current (skipped: no compiler installed)")
        return

    before = {p: p.read_bytes() for p in build_place.OUT.rglob("*.lua")}
    try:
        result = subprocess.run(
            [str(compiler)], cwd=str(ROOT), capture_output=True, text=True, timeout=600
        )
    except (OSError, subprocess.SubprocessError) as e:
        check("the compiler runs", False, str(e))
        return
    check("the compiler runs", result.returncode == 0, result.stderr.strip()[:200])

    after = {p: p.read_bytes() for p in build_place.OUT.rglob("*.lua")}
    drifted = [str(p.relative_to(ROOT)) for p in after if before.get(p) != after[p]]
    vanished = [str(p.relative_to(ROOT)) for p in before if p not in after]
    check(
        "the committed Luau matches the TypeScript source",
        not drifted and not vanished,
        "stale: " + ", ".join((drifted + vanished)[:3]),
    )


def report() -> int:
    print()
    if failures:
        print(f"PLACE GATE: FAIL ({checks} checks, {len(failures)} failures)")
        for f in failures:
            print(f"  - {f}")
        return 1
    print(f"PLACE GATE: PASS ({checks} checks)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
