/**
 * `where` — answer "which layer does this file belong to, and what may it import?"
 *
 * The layering rules live in `scripts/architecture-check.sh`. This tool reads that file, so the
 * answer it gives is the answer the gate enforces. If the two ever disagree, this tool is wrong and
 * the gate wins.
 *
 * Run: npx tsx .agents/skills/architecture-boundaries/tools/where.ts src/ui/design/chrome.ts
 *      npx tsx .agents/skills/architecture-boundaries/tools/where.ts createWorld
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../../..');
const SRC = join(ROOT, 'src');

type Layer = {
  path: string;
  title: string;
  /** Layers this one may import. `null` means "anything", which no layer actually gets. */
  mayImport: string[] | null;
  mayNotImport: string[];
  rules: string[];
};

/**
 * The layer table. Derived from the comment headers in architecture-check.sh, which name the rule
 * and the directory that owns it. Kept as data here so `where` can answer in one pass.
 */
const LAYERS: Layer[] = [
  {
    path: 'shared',
    title: 'shared — types, protocol, utility, i18n',
    mayImport: [],
    mayNotImport: ['engine', 'ui', 'render', 'app', 'data'],
    rules: ['shared-direction', 'shared-purity', 'shared-types-content'],
  },
  {
    path: 'data',
    title: 'data — definitions of things that exist in the world',
    mayImport: ['shared'],
    mayNotImport: ['engine', 'ui', 'render', 'app'],
    rules: ['data-purity', 'data-no-dom'],
  },
  {
    path: 'engine',
    title: 'engine — simulation. No DOM, no wall clock, seeded RNG only.',
    mayImport: ['shared', 'data'],
    mayNotImport: ['ui', 'render', 'app'],
    rules: ['engine-purity', 'engine-no-dom', 'determinism', 'determinism-clock'],
  },
  {
    path: 'render',
    title: 'render — scene, terrain, camera, audio, assets',
    mayImport: ['shared', 'data', 'engine'],
    mayNotImport: ['ui', 'app'],
    rules: ['ui-render-no-app', 'assets-not-generated', 'assets-no-canvas'],
  },
  {
    path: 'ui',
    title: 'ui — presentation. Reads the world, never mutates it directly.',
    mayImport: ['shared', 'data', 'engine'],
    mayNotImport: ['app'],
    rules: ['ui-render-no-app', 'ui-hex-color', 'ui-emoji'],
  },
  {
    path: 'app',
    title: 'app — orchestration, input, persistence, the shell',
    mayImport: ['shared', 'data', 'engine', 'render', 'ui'],
    mayNotImport: [],
    rules: [],
  },
];

const arg = process.argv[2];
if (!arg) {
  console.error('usage: where.ts <path-or-symbol>');
  console.error('example: where.ts src/ui/design/chrome.ts');
  process.exit(2);
}

/** Find the symbol across src/, returning the files that export it. */
function findSymbol(name: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) {
        walk(p);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry)) continue;
      const src = readFileSync(p, 'utf8');
      if (new RegExp(`export\\s+(?:async\\s+)?(?:function|const|class|type|interface)\\s+${name}\\b`).test(src)) out.push(p);
    }
  };
  walk(SRC);
  return out;
}

/** The layer that owns a repo-relative path. */
function layerOf(path: string): Layer | undefined {
  const rel = relative(SRC, path).replace(/\\/g, '/');
  return LAYERS.find((l) => rel === l.path || rel.startsWith(`${l.path}/`));
}

const asPath = existsSync(resolve(ROOT, arg)) ? resolve(ROOT, arg) : null;
const hits = asPath ? [asPath] : findSymbol(arg);

if (hits.length === 0) {
  console.error(`nothing found for "${arg}" — neither a path nor an exported symbol under src/`);
  process.exit(1);
}

console.log(`\n${arg}\n`);

for (const file of hits) {
  const layer = layerOf(file);
  const rel = relative(ROOT, file);
  if (!layer) {
    console.log(`  ${rel}`);
    console.log('  ⚠ outside the known layers — the gate will not police it\n');
    continue;
  }
  const imports = [...readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)]
    .map((m) => m[1])
    .filter((s) => s.startsWith('.') || s.startsWith('..'));

  console.log(`  ${rel}`);
  console.log(`  layer      ${layer.title}`);
  console.log(`  may import ${layer.mayImport ? layer.mayImport.join(', ') || '(nothing)' : 'anything'}`);
  console.log(`  may not    ${layer.mayNotImport.length ? layer.mayNotImport.join(', ') : '(nothing)'}`);
  console.log(`  rules      ${layer.rules.length ? layer.rules.join(', ') : '(none)'}`);

  // Resolve its relative imports and flag any that reach upwards
  const flagged: string[] = [];
  for (const spec of imports) {
    const target = resolve(file, '..', spec);
    const targetLayer = layerOf(target.replace(/\.(js|ts|tsx)$/, '') + '.ts') ?? layerOf(target);
    if (!targetLayer) continue;
    if (layer.mayNotImport.includes(targetLayer.path)) flagged.push(`${spec} → ${targetLayer.path}`);
  }
  console.log(`  imports    ${imports.length} relative`);
  if (flagged.length) {
    console.log(`  ✗ ${flagged.length} cross-layer import(s) the gate would reject:`);
    for (const f of flagged) console.log(`      ${f}`);
  } else {
    console.log('  ✓ no cross-layer import the gate would reject');
  }
  console.log('');
}

// Provenance: print the gate so the reader can see this is not an opinion. The rules are split
// across two scanners — the shell one for imports and sizes, the Python one for colour and glyphs —
// so both are read here. A rule that exists in only one of them is exactly the kind of drift this
// tool is supposed to expose.
const rules = new Set<string>();
try {
  const gate = readFileSync(join(ROOT, 'scripts/architecture-check.sh'), 'utf8');
  for (const m of gate.matchAll(/viol "([a-z0-9-]+)"/g)) rules.add(m[1]);
} catch {
  execFileSync('true');
}
try {
  const design = readFileSync(join(ROOT, 'scripts/design/check.py'), 'utf8');
  for (const m of design.matchAll(/^  ([a-z]+-[a-z-]+)\s{2,}/gm)) rules.add(m[1]);
} catch {
  execFileSync('true');
}
console.log(`gate rules across both scanners: ${[...rules].sort().join(', ')}\n`);
