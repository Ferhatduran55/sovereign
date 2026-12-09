/**
 * `bench` — run the simulation headless and emit a benchmark record.
 *
 * This wraps `scripts/simcheck.ts`, which already runs the real simulation with no renderer. The
 * point of the wrapper is the *output shape*: a JSON record that `compare` can diff and that matches
 * what `docs/benchmarks/` stores. A balance claim that cannot be diffed is an opinion.
 *
 * Run: npx tsx .agents/skills/balance-and-simulation/tools/bench.ts --years 30 --seed 123456
 *      npx tsx .agents/skills/balance-and-simulation/tools/bench.ts --json > /tmp/before.json
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../../..');

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const years = arg('years', '30');
const seed = arg('seed', '123456');
const difficulty = arg('difficulty', 'normal');
const rivals = arg('rivals', '5');
const asJson = process.argv.includes('--json');

// simcheck is the canonical harness: same engine code, no renderer, no worker.
const run = spawnSync('npx', ['tsx', 'scripts/simcheck.ts', years, seed, difficulty, rivals], {
  cwd: ROOT,
  encoding: 'utf8',
});
const text = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;

if (run.status !== 0) {
  console.error('simcheck failed');
  console.error(text.slice(-3000));
  process.exit(run.status ?? 1);
}

/**
 * Pull the KPIs the benchmark records care about.
 *
 * simcheck prints two machine-readable blocks — `event kinds: a:1 b:2` and the audits — and those are
 * what is parsed here. A KPI that cannot be read becomes `null`, never `0`: a missing measurement and
 * a measured zero must not look alike in a benchmark diff.
 */
const eventKinds = (): Record<string, number> => {
  const line = /^event kinds:\s*(.+)$/m.exec(text);
  const out: Record<string, number> = {};
  if (!line) return out;
  for (const m of line[1].matchAll(/([a-zA-Z]+):(\d+)/g)) out[m[1]] = Number(m[2]);
  return out;
};

const kinds = eventKinds();
const num = (re: RegExp): number | null => {
  const m = re.exec(text);
  return m ? Number(m[1].replace(/,/g, '')) : null;
};

/** Summed over every realm row: the world's end-state treasury. */
const totalGold = (): number | null => {
  const rows = [...text.matchAll(/^\s+realm \d+.*gold=\s*(\d+)/gm)];
  return rows.length ? rows.reduce((a, m) => a + Number(m[1]), 0) : null;
};

const kpis = {
  // event counts straight from the sim's event log
  siegeStart: kinds.siegeStart ?? null,
  siegeEnd: kinds.siegeEnd ?? null,
  siegesLifted: kinds.siegeLift ?? null,
  battles: kinds.battle ?? null,
  overruns: kinds.overrun ?? null,
  // a siege conclusion rate near zero means sieges stall instead of resolving
  siegeCompletionPct:
    kinds.siegeStart && kinds.siegeEnd !== undefined
      ? Number(((kinds.siegeEnd / kinds.siegeStart) * 100).toFixed(1))
      : null,
  // world end-state economy
  worldGold: totalGold(),
  occupiedProvinces: num(/occupied: (\d+)/),
  besiegedProvinces: num(/besieged: (\d+)/),
  avgProsperity: num(/prosperity avg=([\d.]+)/),
  avgUnrest: num(/unrest avg=([\d.]+)/),
  // armies that are not doing anything: a high ratio means the AI is idle
  idleArmies: num(/idle armies: (\d+)/),
  totalArmies: num(/idle armies: \d+\/(\d+)/),
};

const record = {
  schema: 'sovereign.benchmark/1',
  producedBy: '.agents/skills/balance-and-simulation/tools/bench.ts',
  params: { years: Number(years), seed: Number(seed), difficulty, rivals: Number(rivals) },
  kpis,
  rawTail: text.trim().split('\n').slice(-12),
};

if (asJson) {
  console.log(JSON.stringify(record, null, 2));
} else {
  console.log(`\nbenchmark · ${years} years · seed ${seed} · ${difficulty} · ${rivals} rivals\n`);
  for (const [k, v] of Object.entries(kpis)) {
    console.log(`  ${k.padEnd(18)} ${v === null ? '—' : v}`);
  }
  const nulls = Object.values(kpis).filter((v) => v === null).length;
  if (nulls > 0) {
    console.log(`\n  ⚠ ${nulls} KPI(s) could not be read — simcheck's wording may have changed.`);
    console.log('    The raw tail is kept in the record so nothing is lost.');
  }
  console.log('\n  record: rerun with --json to diff against a baseline\n');
}
