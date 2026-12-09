/**
 * `determinism` — check the world hash against the recorded baseline.
 *
 * The hash `e9dc750842175f85` (seed 123456, 5 years) is the contract this repo treats as sacred:
 * UI work must not move it, and simulation work may only move it deliberately, with the new hash in
 * the commit body. This tool reads the baseline from the benchmark records instead of hard-coding a
 * second copy, so the number has exactly one home.
 *
 * Run: npx tsx .agents/skills/balance-and-simulation/tools/determinism.ts
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../../..');
const BENCH = join(ROOT, 'docs/benchmarks');

/** The canonical pair: the same seed twice, plus a different seed to prove seed-sensitivity. */
const SEED = '123456';
const YEARS = '5';

// --- where the baseline comes from -------------------------------------------------------------
// Prefer the newest benchmark record that states a hash; fall back to the constant that verify.sh
// uses. Reading it from the records means updating the baseline is a data change, not a code change.
function baselineFromRecords(): string | null {
  try {
    const files = readdirSync(BENCH)
      .filter((f) => f.endsWith('.md') || f.endsWith('.json'))
      .sort()
      .reverse();
    for (const f of files) {
      const text = readFileSync(join(BENCH, f), 'utf8');
      const m = /\b([0-9a-f]{16})\b/.exec(text);
      if (m) return m[1];
    }
  } catch {
    return null;
  }
  return null;
}

const expected = baselineFromRecords();
if (!expected) {
  console.error('no recorded baseline hash found under docs/benchmarks/');
  console.error('run `npm run determinism -- 5 123456` once and record the hash in a benchmark file first');
  process.exit(2);
}

// --- run the real thing ------------------------------------------------------------------------
const run = spawnSync('npx', ['tsx', 'scripts/determinism.ts', YEARS, SEED], { cwd: ROOT, encoding: 'utf8' });
const text = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;

const runs = [...text.matchAll(/run\d=([0-9a-f]{16})/g)].map((m) => m[1]);
const other = /other=([0-9a-f]{16})/.exec(text)?.[1] ?? null;

console.log(`\ndeterminism · seed ${SEED} · ${YEARS} years\n`);
console.log(`  baseline   ${expected}`);

if (runs.length < 2) {
  console.error('\n  ✗ could not read two run hashes — determinism.ts did not print them');
  console.error(text.slice(-1500));
  process.exit(1);
}

const [run1, run2] = runs;
console.log(`  run 1      ${run1}`);
console.log(`  run 2      ${run2}`);

let fail = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) fail++;
};

console.log('');
check('the two runs agree (the simulation is deterministic)', run1 === run2);
check('the seed still produces the recorded baseline', run1 === expected);
check('a different seed produces a different world (it is actually seeded)', other !== null && other !== run1);

if (run1 !== expected) {
  console.log('\n  ⚠ the hash moved.');
  console.log('    If this change is UI-only, that is a defect: something reached into the sim.');
  console.log('    If it is a simulation change, state the new hash and the reason in the commit body,');
  console.log('    and record it in docs/benchmarks/ so this tool picks it up.');
}

console.log(`\nDETERMINISM: ${fail === 0 ? 'PASS' : `FAIL (${fail})`}\n`);
process.exit(fail === 0 ? 0 : 1);
