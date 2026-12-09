/**
 * `compare` — diff two benchmark records and say what moved.
 *
 * A balance change is a claim about a difference. This turns two `bench` records into that
 * difference, with a direction that respects what "better" means for each KPI (more sieges finished
 * is good; more provinces occupied is not necessarily).
 *
 * Run: npx tsx .agents/skills/balance-and-simulation/tools/compare.ts before.json after.json
 */
import { readFileSync } from 'node:fs';

type Record_ = {
  schema: string;
  params: Record<string, unknown>;
  kpis: Record<string, number | null>;
};

const [beforePath, afterPath] = process.argv.slice(2);
if (!beforePath || !afterPath) {
  console.error('usage: compare.ts <before.json> <after.json>');
  process.exit(2);
}

const load = (p: string): Record_ => {
  const d = JSON.parse(readFileSync(p, 'utf8')) as Record_;
  if (d.schema !== 'sovereign.benchmark/1') {
    console.error(`${p} is not a sovereign.benchmark/1 record`);
    process.exit(2);
  }
  return d;
};

const before = load(beforePath);
const after = load(afterPath);

// The comparison is only meaningful if the run parameters match.
const pk = Object.keys(before.params);
const mismatched = pk.filter((k) => before.params[k] !== after.params[k]);
if (mismatched.length > 0) {
  console.log(`⚠ parameters differ: ${mismatched.map((k) => `${k} ${before.params[k]}→${after.params[k]}`).join(', ')}`);
  console.log('  the deltas below mix a balance change with a different run\n');
}

/**
 * Direction that counts as improvement, per KPI.
 * `up` = a rise is better, `down` = a fall is better, `neutral` = report only.
 */
const GOOD: Record<string, 'up' | 'down' | 'neutral'> = {
  siegeCompletionPct: 'up',
  siegeEnd: 'up',
  siegesLifted: 'neutral',
  battles: 'neutral',
  overruns: 'neutral',
  worldGold: 'neutral',
  occupiedProvinces: 'down',
  besiegedProvinces: 'down',
  avgProsperity: 'up',
  avgUnrest: 'down',
  idleArmies: 'down',
  totalArmies: 'neutral',
};

const keys = [...new Set([...Object.keys(before.kpis), ...Object.keys(after.kpis)])].sort();
let improved = 0;
let regressed = 0;
let unmeasured = 0;

console.log(`\ncompare  ${beforePath}  →  ${afterPath}\n`);
console.log(`  ${'KPI'.padEnd(20)} ${'before'.padStart(10)} ${'after'.padStart(10)} ${'delta'.padStart(10)}  verdict`);
console.log(`  ${'-'.repeat(20)} ${'-'.repeat(10)} ${'-'.repeat(10)} ${'-'.repeat(10)}  -------`);

for (const k of keys) {
  const a = before.kpis[k] ?? null;
  const b = after.kpis[k] ?? null;

  if (a === null || b === null) {
    unmeasured++;
    console.log(`  ${k.padEnd(20)} ${String(a ?? '—').padStart(10)} ${String(b ?? '—').padStart(10)} ${'—'.padStart(10)}  unmeasured`);
    continue;
  }

  const delta = b - a;
  const pct = a === 0 ? null : (delta / Math.abs(a)) * 100;
  const deltaText = `${delta > 0 ? '+' : ''}${Number(delta.toFixed(2))}${pct === null ? '' : ` (${pct > 0 ? '+' : ''}${pct.toFixed(0)}%)`}`;

  const direction = GOOD[k] ?? 'neutral';
  let verdict = 'neutral';
  if (direction !== 'neutral' && delta !== 0) {
    const better = direction === 'up' ? delta > 0 : delta < 0;
    verdict = better ? 'better' : 'WORSE';
    if (better) improved++;
    else regressed++;
  }

  console.log(
    `  ${k.padEnd(20)} ${a.toFixed(1).padStart(10)} ${b.toFixed(1).padStart(10)} ${deltaText.padStart(10)}  ${verdict}`,
  );
}

console.log('');
if (regressed > 0) {
  console.log(`  ✗ ${regressed} KPI(s) moved the wrong way, ${improved} improved, ${unmeasured} unmeasured`);
  console.log('    a balance change that helps one metric and hurts another is a trade-off — say so in the commit\n');
  process.exit(1);
}
console.log(`  ✓ ${improved} improved, 0 regressed, ${unmeasured} unmeasured\n`);
