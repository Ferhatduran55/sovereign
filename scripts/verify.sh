#!/usr/bin/env bash
# Single verification gate. Run after every change; it is the definition of "green".
#
#   npm run verify            full gate (recommended before commit)
#   npm run verify -- --fast   skips the long benchmarks (tsc + build + arch + determinism)
#
# Each phase/commit that touches balance must record before/after numbers in docs/benchmarks/.
set -uo pipefail
cd "$(dirname "$0")/.."

FAST=0
[ "${1:-}" = "--fast" ] && FAST=1

STEP=0
FAILED=""
# Each step is a shell function, not `bash -c ...` — a subshell loses the `pipefail` set above, and
# a missing script piped into `tail` then reports ✓. That silent green happened with `simprobe`.
run_ts() {
  npx tsx "$@" > /tmp/step.out 2>&1
  local rc=$?
  tail -n "${TAIL_LINES:-6}" /tmp/step.out
  return $rc
}

run() {
  local name="$1"; shift
  STEP=$((STEP + 1))
  echo ""
  echo "── [$STEP] $name"
  if "$@"; then
    echo "   ✓ $name"
  else
    echo "   ✗ $name"
    FAILED="$FAILED $name"
  fi
}

# 1. types -------------------------------------------------------------------
run "typecheck (tsc --noEmit)" npx tsc --noEmit

# 2. bundle ------------------------------------------------------------------
build() {
  npm run build 2>&1 | grep -E "dist/|error|✓ built" || true
  return "${PIPESTATUS[0]}"
}
run "build (vite single-file)" build

# 3. layer boundaries --------------------------------------------------------
run "architecture boundaries" bash scripts/architecture-check.sh
run "UI DOM and icon probe" run_ts scripts/uidomprobe.ts
run "UI panel placement probe" run_ts scripts/uipositionprobe.ts
run "Mobile interaction probe" run_ts scripts/mobileprobe.ts
run "Chronicle event-filter probe" run_ts scripts/chronicleprobe.ts
run "map realm label probe" run_ts scripts/maplabelprobe.ts
run "multiplayer protocol probe" run_ts scripts/multiplayerprobe.ts
run "session quality probe" run_ts scripts/sessionQualityProbe.ts
run "LAN quality UI probe" run_ts scripts/lanGameQualityUiProbe.ts
run "Firebase config/ICE probe" run_ts scripts/firebaseprobe.ts
run "Firebase remote room/signaling probe" run_ts scripts/firebaseRemoteSessionProbe.ts
run "Firebase remote join panel probe" run_ts scripts/firebaseRemotePanelProbe.ts
run "Firebase Functions build" npm --prefix functions run build
run "Firebase Emulator probe typecheck" npm run firebase-emulator-probe-typecheck
run "Firebase Functions lifecycle probe" run_ts scripts/firebasefunctionprobe.ts

# 4. application boot ---------------------------------------------------------
# Covers the path the gate never touched: constructing the renderer and mounting the shell in a DOM,
# with WebGL present, missing, blocked, and failing mid-session. Cheap (~20 s) so it runs in --fast
# too: a blank page is a worse regression than any balance drift.
boot_all() {
  local mode
  for mode in ok null throw stall; do
    npx tsx scripts/smoke/boot.ts "$mode" > "/tmp/boot-$mode.log" 2>&1 || {
      echo "  ✗ mode=$mode"
      grep -E "✗|Error" "/tmp/boot-$mode.log" | head -4
      return 1
    }
    echo "  ✓ mode=$mode"
  done
}
run "bootcheck (DOM boot: WebGL ok/missing/blocked/stalled)" boot_all
TAIL_LINES=14 run "frameloop (rAF containment)" run_ts scripts/smoke/frameloop.ts
# the menu alone does not touch the world: kits, lettering and heraldry are only built once a game
# starts, which is exactly where a broken asset import would hide
TAIL_LINES=8 run "scene smoke (repo assets decode + label)" run_ts scripts/smoke/scene.ts

# 5. determinism -------------------------------------------------------------
run "determinism (same seed → same world)" npx tsx scripts/determinism.ts 5 123456

if [ "$FAST" -eq 0 ]; then
  # 6+. balance benchmarks (record; do not fail on KPI drift — review them instead)
  run "simcheck 30y (balance)" run_ts scripts/simcheck.ts 30 123456 normal 5
  run "simprobe 15y (sieges/churn)" run_ts scripts/siegeprobe.ts
  TAIL_LINES=12 run "siegeholdprobe (siege liveness)" run_ts scripts/siegeholdprobe.ts 12 15
  run "victoryprobe (win conditions)" run_ts scripts/victoryprobe.ts
  run "armyprobe (sizes/siege math)" run_ts scripts/armyprobe.ts
  run "migrateprobe (save upgrades)" run_ts scripts/migrateprobe.ts
  run "battleresumeprobe (mid-battle save/resume)" run_ts scripts/battleresumeprobe.ts
  run "hotkeyprobe (input contract)" run_ts scripts/hotkeyprobe.ts
  TAIL_LINES=4 run "selectionprobe (click rules)" run_ts scripts/selectionprobe.ts
  TAIL_LINES=4 run "uistateprobe (ui store)" run_ts scripts/uistateprobe.ts
  TAIL_LINES=3 run "hudprobe (hud update accounting)" run_ts scripts/hudprobe.ts
  TAIL_LINES=6 run "assetprobe (no runtime generation)" run_ts scripts/assetprobe.ts
  TAIL_LINES=10 run "rivercrossingprobe (water barrier + crossings)" run_ts scripts/rivercrossingprobe.ts
  TAIL_LINES=20 run "i18nprobe (no text carries a game value)" run_ts scripts/i18nprobe.ts
  TAIL_LINES=6 run "treasuryprobe (tax is never instant)" run_ts scripts/treasuryprobe.ts
  TAIL_LINES=8 run "corpsprobe (corps orders, free roads, frontier Divan)" run_ts scripts/corpsprobe.ts
fi

echo ""
echo "══════════════════════════════════════════════"
if [ -n "$FAILED" ]; then
  echo "VERIFY: FAIL —$FAILED"
  exit 1
fi
echo "VERIFY: PASS  (record new KPIs in docs/benchmarks/ if balance changed)"
