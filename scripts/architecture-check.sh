#!/usr/bin/env bash
# Architecture gate: fails on cross-layer import violations.
# Rules live in AGENTS.md §2 and .agents/skills/architecture-boundaries.md §6.
# Keep this file small and explainable — a rule that cannot be read in 5 seconds will be ignored.
set -uo pipefail
cd "$(dirname "$0")/.."

FAIL=0
viol() {
  local rule="$1" where="$2" detail="$3"
  echo "  ✗ [$rule] $where"
  printf '      %s\n' "$detail"
  FAIL=1
}

echo "architecture check…"

# ---------------------------------------------------------------- engine purity
# engine/ must never import React, the DOM, or higher layers.
for dir in src/engine/sim src/engine/combat src/engine/map src/engine/bridge; do
  [ -d "$dir" ] || continue
  hits=$(grep -rn "from 'react'\|from 'react-dom'\|from '\.\./ui/\|from '\.\./render/\|from '\.\./app/\|from '\.\./\.\./ui/\|from '\.\./\.\./render/" "$dir" --include=*.ts 2>/dev/null || true)
  [ -n "$hits" ] && viol "engine-purity" "$dir" "$hits"
  # DOM / browser APIs are forbidden in the deterministic simulation layers.
  hits=$(grep -rn "\bdocument\.\|\bwindow\.\|\bHTMLElement\b\|\blocalStorage\b\|\bnavigator\." "$dir" --include=*.ts 2>/dev/null || true)
  [ -n "$hits" ] && viol "engine-no-dom" "$dir" "$hits"
done

# ---------------------------------------------------------------- determinism API bans
for dir in src/engine/sim src/engine/combat src/engine/map src/engine/bridge; do
  [ -d "$dir" ] || continue
  hits=$(grep -rn "Math\.random(\|new Date(\|crypto\." "$dir" --include=*.ts 2>/dev/null || true)
  [ -n "$hits" ] && viol "determinism" "$dir" "$hits (use SimContext.rng / world.tick)"
done
# Date.now()/performance.now() are allowed only for save metadata (ADR-0005 allowlist); real-time
# multiplayer seat timers use a single shared adapter and are called only by workerEntry's lifecycle.
hits=$(grep -rn "Date\.now()\|performance\.now()" src/engine/sim src/engine/combat src/engine/map src/engine/bridge --include=*.ts 2>/dev/null | grep -v "savedAt: Date.now()" || true)
[ -n "$hits" ] && viol "determinism-clock" "engine" "$hits"
hits=$(grep -rn "sessionNowMs" src/engine/sim src/engine/combat src/engine/map src/engine/bridge --include=*.ts 2>/dev/null | grep -v "src/engine/sim/workerEntry.ts:" || true)
[ -n "$hits" ] && viol "determinism-session-clock" "only workerEntry may use the multiplayer wall clock" "$hits"
worker_clock_calls=$(grep -c "sessionNowMs()" src/engine/sim/workerEntry.ts 2>/dev/null || true)
[ "$worker_clock_calls" = "1" ] || viol "determinism-session-clock" "workerEntry clock adapter" "expected one call inside multiplayerWallClock(), found $worker_clock_calls"

# ---------------------------------------------------------------- shared must not depend on engine
if [ -d src/shared ]; then
  hits=$(grep -rn "from '\.\./engine/\|from '@engine/\|from '\.\./ui/\|from '\.\./render/\|from '@ui/" src/shared --include=*.ts 2>/dev/null || true)
  [ -n "$hits" ] && viol "shared-direction" "src/shared (must not import engine/ui/render)" "$hits"
  hits=$(grep -rn "\bdocument\.\|\bwindow\.\|from 'react'" src/shared --include=*.ts 2>/dev/null || true)
  [ -n "$hits" ] && viol "shared-purity" "src/shared" "$hits"
  # the type layer must not depend on the content layer (that dependency is what the Phase 2.9
  # shims existed for): types describe shapes, data owns the definitions
  hits=$(grep -rn "from '\.\./\.\./data/\|from '@data/" src/shared/types --include=*.ts 2>/dev/null || true)
  [ -n "$hits" ] && viol "shared-types-content" "src/shared/types (must not import src/data)" "$hits"
fi

# ---------------------------------------------------------------- data layer
if [ -d src/data ]; then
  hits=$(grep -rn "from '\.\./engine/\|from '@engine/\|from '\.\./ui/\|from '\.\./render/" src/data --include=*.ts 2>/dev/null || true)
  [ -n "$hits" ] && viol "data-purity" "src/data" "$hits"
  hits=$(grep -rn "\bdocument\.\|\bwindow\.\|from 'react'" src/data --include=*.ts 2>/dev/null || true)
  [ -n "$hits" ] && viol "data-no-dom" "src/data" "$hits"
fi

# ---------------------------------------------------------------- ui / render must not reach app/
for dir in src/ui src/render; do
  [ -d "$dir" ] || continue
  hits=$(grep -rn "from '\.\./app/\|from '@app/" "$dir" --include=*.ts --include=*.tsx 2>/dev/null || true)
  [ -n "$hits" ] && viol "ui-render-no-app" "$dir" "$hits"
done

# ---------------------------------------------------------------- i18n key parity (cheap, catches half-translated commits)
# The path used to be src/i18n/locales/, which does not exist — so this whole block was inert and
# reported parity on a file it never read. Locale files live under src/shared/i18n/locales/.
I18N_EN=src/shared/i18n/locales/en.ts
I18N_TR=src/shared/i18n/locales/tr.ts
if [ -f "$I18N_EN" ] && [ -f "$I18N_TR" ]; then
  en=$(grep -o "^  '[^']*':" "$I18N_EN" | sort)
  tr=$(grep -o "^  '[^']*':" "$I18N_TR" | sort)
  missing_tr=$(comm -23 <(echo "$en") <(echo "$tr"))
  missing_en=$(comm -13 <(echo "$en") <(echo "$tr"))
  [ -n "$missing_tr" ] && viol "i18n-parity" "tr.ts missing" "$missing_tr"
  [ -n "$missing_en" ] && viol "i18n-parity" "en.ts missing" "$missing_en"
else
  # A missing locale file must fail loudly, not skip: that is exactly how the block went dead.
  viol "i18n-parity" "locale file not found" "expected $I18N_EN and $I18N_TR"
fi

# ---------------------------------------------------------------- assets are repo files, not runtime output
# The render layer may place and decode assets; it may not *build* models or paint textures at runtime
# (user directive: "no production out of the asset factory"). Baked kits: render/assets/kits.ts,
# lettering: render/assets/font.ts, heraldry: render/assets/heraldry.ts (markup, no canvas).
if [ -d src/render ]; then
  hits=$(grep -rn "GeoBuilder\|mergeGeometries\|new THREE\.\(Box\|Cylinder\|Cone\|Sphere\|Torus\|Ring\|Lathe\|Extrude\|Tube\)Geometry" src/render --include=*.ts 2>/dev/null | grep -v "assets/kits.ts" | grep -v "^src/render/assets/AssetFactory.ts:[0-9]*: *//" || true)
  [ -n "$hits" ] && viol "assets-not-generated" "render loads repo assets, it does not build meshes" "$hits"
  hits=$(grep -rn "CanvasTexture\|toDataURL" src/render src/ui --include=*.ts 2>/dev/null | grep -v ":[0-9]*: *\*" | grep -v ":[0-9]*: *//" || true)
  [ -n "$hits" ] && viol "assets-no-canvas" "no runtime-painted textures (heraldry is markup, models are kits)" "$hits"
fi

# ---------------------------------------------------------------- design-system own-source rules
# Palette and glyphs have exactly two homes: src/ui/design/tokens.ts and src/ui/design/icons.ts.
# A literal hex or emoji elsewhere in src/ui means the interface has forked from its own design
# system (the plates would show one thing and the game another). The rules live in a Python file
# because they need Unicode ranges, which grep cannot express portably.
python3 scripts/design/check.py || FAIL=1

# ---------------------------------------------------------------- file size budget (systems stay small)
big=$(find src -name '*.ts' -o -name '*.tsx' 2>/dev/null | xargs wc -l 2>/dev/null | awk '$1 > 1450 && $2 != "total" {print $1" lines: "$2}')
[ -n "$big" ] && viol "file-size" "over 1450 lines (split it, see AGENTS.md §4)" "$big"

if [ "$FAIL" -ne 0 ]; then
  echo "architecture check: FAIL"
  exit 1
fi
echo "architecture check: PASS"
