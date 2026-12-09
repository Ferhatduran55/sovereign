/**
 * `layers` — the layer table with live file counts, scraped from the tree and the gate.
 *
 * Prose goes stale the moment a directory is added. This reads the actual `src/` tree so the table
 * cannot drift, and cross-checks the directory list against the rules the gate enforces.
 *
 * Run: npx tsx .agents/skills/architecture-boundaries/tools/layers.ts
 *      npx tsx .agents/skills/architecture-boundaries/tools/layers.ts --json
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../../..');
const SRC = join(ROOT, 'src');
const asJson = process.argv.includes('--json');

/** direct imports each layer is allowed, by convention. `*` = everything. */
const ALLOWED: Record<string, string> = {
  shared: '— (nothing)',
  data: 'shared',
  engine: 'shared, data',
  render: 'shared, data, engine',
  ui: 'shared, data, engine',
  app: 'shared, data, engine, render, ui',
};

const counts = (dir: string): { files: number; lines: number } => {
  let files = 0;
  let lines = 0;
  const walk = (d: string): void => {
    for (const entry of readdirSync(d)) {
      const p = join(d, entry);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(entry)) {
        files++;
        lines += readFileSync(p, 'utf8').split('\n').length;
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  return { files, lines };
};

// The rules that actually exist, read from both scanners.
const rules = new Set<string>();
try {
  for (const m of readFileSync(join(ROOT, 'scripts/architecture-check.sh'), 'utf8').matchAll(/viol "([a-z0-9-]+)"/g)) rules.add(m[1]);
} catch {
  /* the gate is optional for this report */
}
try {
  for (const m of readFileSync(join(ROOT, 'scripts/design/check.py'), 'utf8').matchAll(/^  ([a-z]+-[a-z-]+)\s{2,}/gm)) rules.add(m[1]);
} catch {
  /* ditto */
}

const layers = readdirSync(SRC)
  .filter((d) => statSync(join(SRC, d)).isDirectory())
  .sort()
  .map((d) => ({ layer: d, ...counts(join(SRC, d)), allowed: ALLOWED[d] ?? '⚠ not in the layer table' }));

if (asJson) {
  console.log(JSON.stringify({ layers, rules: [...rules].sort() }, null, 2));
  process.exit(0);
}

console.log(`\nsrc/ layers — ${layers.reduce((a, l) => a + l.files, 0)} files\n`);
console.log(`  ${'layer'.padEnd(10)} ${'files'.padStart(6)} ${'lines'.padStart(7)}  may import`);
console.log(`  ${'-'.repeat(10)} ${'-'.repeat(6)} ${'-'.repeat(7)}  ----------`);
for (const l of layers) {
  console.log(`  ${l.layer.padEnd(10)} ${String(l.files).padStart(6)} ${String(l.lines).padStart(7)}  ${l.allowed}`);
}

console.log(`\n  ${rules.size} gate rules: ${[...rules].sort().join(', ')}`);

const unknown = layers.filter((l) => l.allowed.startsWith('⚠'));
if (unknown.length > 0) {
  console.log(`\n  ⚠ ${unknown.length} directory/directories are not in the layer table: ${unknown.map((l) => l.layer).join(', ')}`);
  console.log('    add them to this tool and to scripts/architecture-check.sh, or the gate does not police them');
}
console.log('');
