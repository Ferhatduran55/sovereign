/**
 * `violations` — run the architecture gate and hand back structured results.
 *
 * The gate prints for humans; a human reads it once and moves on. An agent needs `{ rule, scope,
 * hit }` so it can decide what to fix. This wrapper runs the same script and parses both scanners.
 *
 * Run: npx tsx .agents/skills/architecture-boundaries/tools/violations.ts
 *      npx tsx .agents/skills/architecture-boundaries/tools/violations.ts --json
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../../..');
const asJson = process.argv.includes('--json');

type Violation = { rule: string; scope: string; hits: string[] };

const result = spawnSync('bash', ['scripts/architecture-check.sh'], { cwd: ROOT, encoding: 'utf8' });
const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;

// The gate's format is a line starting with `  ✗ [rule] scope`, then indented hits beneath it.
const violations: Violation[] = [];
let current: Violation | null = null;
for (const line of output.split('\n')) {
  const head = /^\s+✗ \[([a-z0-9-]+)\]\s*(.*)$/.exec(line);
  if (head) {
    current = { rule: head[1], scope: head[2].trim(), hits: [] };
    violations.push(current);
    continue;
  }
  const hit = /^\s{4,}(\S.*)$/.exec(line);
  if (hit && current) {
    current.hits.push(hit[1].trim());
    continue;
  }
  if (line.trim().length === 0) current = null;
}

const passed = result.status === 0;

if (asJson) {
  console.log(JSON.stringify({ passed, exitCode: result.status, violations }, null, 2));
} else if (passed) {
  console.log('✓ architecture gate passes — no violations');
} else {
  console.log(`✗ architecture gate fails — ${violations.length} rule(s) broken\n`);
  for (const v of violations) {
    console.log(`  [${v.rule}] ${v.scope}`);
    console.log(`    ${v.hits.length} hit(s)`);
    for (const h of v.hits.slice(0, 5)) console.log(`      ${h}`);
    if (v.hits.length > 5) console.log(`      … and ${v.hits.length - 5} more`);
    console.log('');
  }
}

process.exit(passed ? 0 : 1);
