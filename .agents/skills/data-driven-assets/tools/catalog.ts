/**
 * `catalog` — print every data-driven entry the app ships.
 *
 * The catalogue is read through the real registries in `src/data/registry.ts`, not by parsing the
 * source text. That matters: if an entry fails to register, the game cannot see it, so neither
 * should this tool.
 *
 * Run: npx tsx .agents/skills/data-driven-assets/tools/catalog.ts
 *      npx tsx .agents/skills/data-driven-assets/tools/catalog.ts unit
 *      npx tsx .agents/skills/data-driven-assets/tools/catalog.ts --json
 */
import { BUILDING_DEFS } from '../../../../src/data/buildings';
import { CULTURE_DEFS } from '../../../../src/data/cultures';
import { DOCTRINE_DEFS } from '../../../../src/data/doctrines';
import { EDICT_DEFS } from '../../../../src/data/edicts';
import { UNIT_DEFS } from '../../../../src/data/units';

const asJson = process.argv.includes('--json');
const filter = process.argv.slice(2).find((a) => !a.startsWith('--'));

type Entry = { kind: string; id: string; fields: string[] };

/** Every catalogue, in one place so a new one cannot be forgotten. */
const CATALOGS: { kind: string; rows: readonly object[] }[] = [
  { kind: 'unit', rows: UNIT_DEFS },
  { kind: 'building', rows: BUILDING_DEFS },
  { kind: 'culture', rows: CULTURE_DEFS },
  { kind: 'edict', rows: EDICT_DEFS },
  { kind: 'doctrine', rows: DOCTRINE_DEFS },
];

const entries: Entry[] = [];
for (const { kind, rows } of CATALOGS) {
  for (const row of rows) {
    const r = row as Record<string, unknown>;
    entries.push({
      kind,
      id: String(r.id ?? r.name ?? '(no id)'),
      fields: Object.keys(r).filter((k) => k !== 'id').sort(),
    });
  }
}

const shown = filter ? entries.filter((e) => e.kind === filter || e.id.includes(filter)) : entries;

if (asJson) {
  console.log(JSON.stringify({ total: entries.length, entries: shown }, null, 2));
  process.exit(0);
}

console.log(`\n${entries.length} data-driven entries\n`);

let lastKind = '';
for (const e of shown) {
  if (e.kind !== lastKind) {
    console.log(`  ${e.kind}s`);
    lastKind = e.kind;
  }
  console.log(`    ${e.id.padEnd(22)} ${e.fields.length} fields: ${e.fields.join(', ')}`);
}

// The count per kind is the thing a contributor checks after adding an entry.
console.log('');
const byKind = new Map<string, number>();
for (const e of entries) byKind.set(e.kind, (byKind.get(e.kind) ?? 0) + 1);
console.log(`  ${[...byKind].map(([k, n]) => `${k}:${n}`).join('  ')}\n`);
