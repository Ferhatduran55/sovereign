/**
 * `skills` — load every skill, validate it against the schema, and prove its tools exist and run.
 *
 * A skill that is prose cannot be wrong; it can only be ignored. A skill with a contract can be
 * *checked*. This is that check: every declared tool must point at a file that exists, and with
 * `--run` each one is executed once to prove it does not throw.
 *
 * Run: npx tsx .agents/skills/tools/skills.ts
 *      npx tsx .agents/skills/tools/skills.ts --run
 *      npx tsx .agents/skills/tools/skills.ts --json
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../..');
const SKILLS = join(ROOT, '.agents/skills');
const asJson = process.argv.includes('--json');
const doRun = process.argv.includes('--run');

type Gate = { id: string; run: string; blocks: string; means: string };
type Tool = { name: string; run: string; input: string; output: string; why: string };
type Skill = {
  id: string;
  version: number;
  title: string;
  titleTr?: string;
  summary: string;
  triggers: string[];
  gates: Gate[];
  tools: Tool[];
  stopConditions: string[];
  escalate?: string;
};

const problems: string[] = [];
const error = (where: string, msg: string): void => {
  problems.push(`${where}: ${msg}`);
};

// ---------------------------------------------------------------------------------------------
// load
// ---------------------------------------------------------------------------------------------
const dirs = readdirSync(SKILLS).filter((d) => {
  const p = join(SKILLS, d);
  return statSync(p).isDirectory() && d !== 'schema' && d !== 'tools';
});

const skills: { dir: string; skill: Skill; toolFiles: string[] }[] = [];

for (const dir of dirs) {
  const path = join(SKILLS, dir, 'skill.json');
  if (!existsSync(path)) {
    error(dir, 'no skill.json — a directory without a contract is not a skill');
    continue;
  }
  let skill: Skill;
  try {
    skill = JSON.parse(readFileSync(path, 'utf8')) as Skill;
  } catch (e) {
    error(dir, `skill.json is not valid JSON: ${(e as Error).message}`);
    continue;
  }

  // --- schema, hand-checked (the repo has no JSON-schema runtime and does not need one) ---
  const required = ['id', 'version', 'title', 'summary', 'triggers', 'gates', 'tools', 'stopConditions'];
  for (const k of required) if (!(k in skill)) error(`${dir}.${k}`, 'required field is missing');
  if (skill.id !== dir) error(`${dir}.id`, `"${skill.id}" does not match the directory name`);
  if (!/^[a-z][a-z0-9-]*$/.test(skill.id ?? '')) error(`${dir}.id`, 'must be lower-case kebab');
  if (!Array.isArray(skill.triggers) || skill.triggers.length === 0) error(`${dir}.triggers`, 'needs at least one trigger');
  if (!Array.isArray(skill.stopConditions) || skill.stopConditions.length === 0) {
    error(`${dir}.stopConditions`, 'needs at least one stop condition');
  }
  for (const g of skill.gates ?? []) {
    for (const k of ['id', 'run', 'blocks', 'means']) if (!(k in g)) error(`${dir}.gates[${g.id ?? '?'}].${k}`, 'missing');
    if (!['commit', 'merge', 'release'].includes(g.blocks)) error(`${dir}.gates[${g.id}].blocks`, `"${g.blocks}" is not a gate level`);
  }
  for (const t of skill.tools ?? []) {
    for (const k of ['name', 'run', 'input', 'output', 'why']) if (!(k in t)) error(`${dir}.tools[${t.name ?? '?'}].${k}`, 'missing');
    // the declared run command must point at a file that exists
    const m = /tools\/([a-z-]+\.ts)/.exec(t.run ?? '');
    if (!m) error(`${dir}.tools[${t.name}].run`, 'does not name a tools/*.ts file');
    else if (!existsSync(join(SKILLS, dir, 'tools', m[1]))) error(`${dir}.tools[${t.name}].run`, `${m[1]} does not exist`);
  }

  const toolsDir = join(SKILLS, dir, 'tools');
  const toolFiles = existsSync(toolsDir) ? readdirSync(toolsDir).filter((f) => f.endsWith('.ts')) : [];
  const declared = new Set((skill.tools ?? []).map((t) => /tools\/([a-z-]+\.ts)/.exec(t.run)?.[1]).filter(Boolean));
  for (const f of toolFiles) if (!declared.has(f)) warn(`${dir}.tools`, `${f} exists but is not declared in skill.json`);

  skills.push({ dir, skill, toolFiles });
}

function warn(where: string, msg: string): void {
  problems.push(`${where}: ${msg} (warning)`);
}

// ---------------------------------------------------------------------------------------------
// run
// ---------------------------------------------------------------------------------------------
const runResults: { tool: string; ok: boolean; ms: number }[] = [];

/**
 * Some tools compare two artifacts rather than inspect the repo. `compare` is the only one, and the
 * right inputs are a matched pair from `bench` — so the loader produces them instead of shipping two
 * fixtures that would immediately go stale.
 */
function prepareInputs(dir: string, toolName: string): boolean {
  if (toolName !== 'compare') return true;
  const bench = join(SKILLS, 'balance-and-simulation/tools/bench.ts');
  const r = spawnSync('npx', ['tsx', bench, '--years', '3', '--seed', '123456', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 180_000,
  });
  if (r.status !== 0) return false;
  writeFileSync('/tmp/sovereign-a.json', r.stdout);
  writeFileSync('/tmp/sovereign-b.json', r.stdout);
  return true;
}

if (doRun) {
  // make sure the comparison inputs exist before any tool is invoked
  for (const { skill } of skills) {
    for (const t of skill.tools) prepareInputs(skill.id, t.name);
  }
  for (const { dir, skill } of skills) {
    for (const t of skill.tools) {
      const started = Date.now();
      // The declared `run` is the contract; strip a leading `npx tsx ` and re-invoke it ourselves so
      // the working directory is the repo root regardless of where this loader was called from.
      const rel = /tools\/[a-z-]+\.ts/.exec(t.run);
      if (!rel) {
        runResults.push({ tool: `${dir}/${t.name}`, ok: false, ms: 0 });
        continue;
      }
      // everything after the script path is the tool's own argument list
      const parts = t.run.split(' ');
      const scriptAt = parts.findIndex((a) => a.endsWith(rel[0]));
      const args = parts.slice(scriptAt + 1).map((a) => a.replace(/^\.agents\//, ''));
      const r = spawnSync('npx', ['tsx', join('.agents/skills', dir, rel[0]), ...args], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 120_000,
      });
      const ok = r.status === 0;
      if (!ok) error(`${dir}/${t.name}`, `exited ${r.status}: ${(r.stderr ?? '').slice(-200)}`);
      runResults.push({ tool: `${dir}/${t.name}`, ok, ms: Date.now() - started });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------------------------
const blocking = problems.filter((p) => !p.endsWith('(warning)'));

if (asJson) {
  console.log(
    JSON.stringify(
      {
        ok: blocking.length === 0,
        skills: skills.map(({ skill, toolFiles }) => ({
          id: skill.id,
          version: skill.version,
          tools: toolFiles,
          gates: skill.gates.map((g) => g.id),
        })),
        runResults,
        problems,
      },
      null,
      2,
    ),
  );
} else {
  console.log(`\n${skills.length} skills\n`);
  console.log(`  ${'id'.padEnd(26)} ${'v'.padStart(2)}  ${'tools'.padStart(5)}  ${'gates'.padStart(5)}  title`);
  console.log(`  ${'-'.repeat(26)} ${'-'.repeat(2)}  ${'-'.repeat(5)}  ${'-'.repeat(5)}  -----`);
  for (const { skill, toolFiles } of skills) {
    console.log(
      `  ${skill.id.padEnd(26)} ${String(skill.version).padStart(2)}  ${String(toolFiles.length).padStart(5)}  ${String(skill.gates.length).padStart(5)}  ${skill.title}`,
    );
  }

  if (runResults.length > 0) {
    console.log('\n  tools executed\n');
    for (const r of runResults) {
      console.log(`  ${r.ok ? '✓' : '✗'} ${r.tool.padEnd(40)} ${String(r.ms).padStart(6)} ms`);
    }
  }

  if (problems.length > 0) {
    console.log('\n  problems\n');
    for (const p of problems) console.log(`    ${p}`);
  }

  console.log(`\nSKILLS: ${blocking.length === 0 ? 'PASS' : `FAIL (${blocking.length})`}${doRun ? ` · ${runResults.filter((r) => r.ok).length}/${runResults.length} tools ran` : ''}\n`);
}

process.exit(blocking.length === 0 ? 0 : 1);
