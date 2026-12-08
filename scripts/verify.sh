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

# 4. determinism -------------------------------------------------------------
run "determinism (same seed → same world)" npx tsx scripts/determinism.ts 5 123456

if [ "$FAST" -eq 0 ]; then
  # 5-8. balance benchmarks (record; do not fail on KPI drift — review them instead)
  run "simcheck 30y (balance)" bash -c "npx tsx scripts/simcheck.ts 30 123456 normal 5 | tail -14"
  run "simprobe 15y (sieges/churn)" bash -c "npx tsx scripts/simprobe.ts 15 | tail -2"
  run "victoryprobe (win conditions)" bash -c "npx tsx scripts/victoryprobe.ts"
  run "armyprobe (sizes/siege math)" bash -c "npx tsx scripts/armyprobe.ts | tail -6"
  run "migrateprobe (save upgrades)" bash -c "npx tsx scripts/migrateprobe.ts | tail -3"
  run "hotkeyprobe (input contract)" bash -c "npx tsx scripts/hotkeyprobe.ts | tail -2"
fi

echo ""
echo "══════════════════════════════════════════════"
if [ -n "$FAILED" ]; then
  echo "VERIFY: FAIL —$FAILED"
  exit 1
fi
echo "VERIFY: PASS  (record new KPIs in docs/benchmarks/ if balance changed)"
