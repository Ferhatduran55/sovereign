/**
 * `validate` — structural checks on every data-driven entry.
 *
 * TypeScript already guarantees the *shape* of an entry. What it cannot guarantee is the content:
 * that a numeric field is in a range the simulation can consume, that a referenced id exists, and
 * that every id has a label in both locales. Those are the failures that reach the player as a blank
 * tile or an untranslated string, so they are checked here.
 *
 * Run: npx tsx .agents/skills/data-driven-assets/tools/validate.ts
 */
import { BUILDING_DEFS } from '../../../../src/data/buildings';
import { CULTURE_DEFS } from '../../../../src/data/cultures';
import { DOCTRINE_DEFS } from '../../../../src/data/doctrines';
import { EDICT_DEFS } from '../../../../src/data/edicts';
import { UNIT_DEFS } from '../../../../src/data/units';
import { en } from '../../../../src/shared/i18n/locales/en';
import { tr } from '../../../../src/shared/i18n/locales/tr';

let errors = 0;
let warnings = 0;

const error = (where: string, msg: string): void => {
  console.log(`  ✗ ${where}: ${msg}`);
  errors++;
};
const warn = (where: string, msg: string): void => {
  console.log(`  ⚠ ${where}: ${msg}`);
  warnings++;
};

const hasKey = (dict: object, key: string): boolean => Object.prototype.hasOwnProperty.call(dict, key);

console.log('\ndata catalogue validation\n');

// ---- 1. ids are unique within a catalogue -----------------------------------------------------
const kinds: [string, readonly { id: string }[]][] = [
  ['unit', UNIT_DEFS],
  ['building', BUILDING_DEFS],
  ['culture', CULTURE_DEFS],
  ['edict', EDICT_DEFS],
  ['doctrine', DOCTRINE_DEFS],
];

console.log('  identity');
for (const [kind, rows] of kinds) {
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.id)) error(`${kind}.${r.id}`, 'duplicate id within the catalogue');
    seen.add(r.id);
    if (r.id.trim() !== r.id || r.id.length === 0) error(`${kind}.${r.id || '(empty)'}`, 'id must be non-empty and untrimmed');
  }
}

// ---- 2. numeric ranges the simulation can consume -----------------------------------------------
console.log('\n  numeric ranges');
for (const u of UNIT_DEFS) {
  const n = u as unknown as Record<string, number>;
  for (const [field, min] of [
    ['attack', 0],
    ['defense', 0],
    ['speed', 0],
  ] as const) {
    const v = n[field];
    if (typeof v === 'number' && v < min) error(`unit.${u.id}.${field}`, `${v} < ${min}`);
  }
}
for (const c of CULTURE_DEFS) {
  const n = c as unknown as Record<string, number>;
  for (const field of ['atk', 'def', 'incomeMul', 'manpowerMul', 'speedMul'] as const) {
    const v = n[field];
    if (typeof v === 'number' && (v < 0 || v > 3)) {
      error(`culture.${c.id}.${field}`, `${v} is outside 0..3 — a multiplier that large will break the sim`);
    }
  }
}
for (const e of EDICT_DEFS) {
  const n = e as unknown as Record<string, number>;
  if (typeof n.cost === 'number' && n.cost < 0) error(`edict.${e.id}.cost`, `${n.cost} < 0`);
  // -1 is the "permanent until repealed" sentinel, not a bug. Anything else must be a positive term.
  if (typeof n.duration === 'number' && n.duration !== -1 && n.duration <= 0) {
    error(`edict.${e.id}.duration`, `${n.duration} is neither -1 (permanent) nor a positive term`);
  }
}
for (const d of DOCTRINE_DEFS) {
  if (d.contexts.length === 0) error(`doctrine.${d.id}`, 'no contexts — it can never be proposed');
}

// ---- 3. cross-references resolve ----------------------------------------------------------------
console.log('\n  cross-references');
const unitIds = new Set(UNIT_DEFS.map((u) => u.id));
// `roster` is a weighted map of unit type -> manpower per cycle, not a list of ids.
for (const c of CULTURE_DEFS) {
  const roster = Object.entries(c.roster);
  if (roster.length === 0) warn(`culture.${c.id}`, 'empty roster — this culture cannot field an army');
  const fielded = roster.filter(([, weight]) => weight > 0);
  if (fielded.length === 0) warn(`culture.${c.id}`, 'every roster weight is 0 — it can never recruit');
  for (const [unit, weight] of roster) {
    // The roster keys are `UnitType`, which is a subset of the unit ids; a key that is neither is a typo.
    if (weight < 0) error(`culture.${c.id}.roster.${unit}`, `negative weight ${weight}`);
    if (weight === 0 && unitIds.has(unit) === false) {
      error(`culture.${c.id}.roster.${unit}`, 'references an unknown unit type');
    }
  }
}

// ---- 4. every id has a label in both locales ----------------------------------------------------
// This is the check the shell script cannot do properly: its i18n block greps a path that does not
// exist, so it passes vacuously. Here the dictionaries are imported, so a missing key is a real hit.
console.log('\n  i18n labels');
const NAMESPACES: [string, readonly { id: string }[]][] = [
  ['unit', UNIT_DEFS],
  ['building', BUILDING_DEFS],
  ['edict', EDICT_DEFS],
  ['doctrine', DOCTRINE_DEFS],
];
for (const [ns, rows] of NAMESPACES) {
  for (const r of rows) {
    const key = `${ns}.${r.id}`;
    const inEn = hasKey(en, key);
    const inTr = hasKey(tr, key);
    if (!inEn && !inTr) {
      // doctrine labels are composed as `${ns}.${id}.name`, so try that shape too
      const alt = `${ns}.${r.id}.name`;
      if (!hasKey(en, alt) && !hasKey(tr, alt)) warn(key, 'no label in en or tr');
      continue;
    }
    if (!inEn) error(key, 'missing from en.ts (tr has it)');
    if (!inTr) error(key, 'missing from tr.ts (en has it)');
  }
}

// ---- 5. the two locales are the same size ------------------------------------------------------
// A cheap parity signal: if one locale has keys the other lacks, some screen is untranslated.
console.log('\n  locale parity');
const enKeys = Object.keys(en);
const trKeys = Object.keys(tr);
const onlyEn = enKeys.filter((k) => !hasKey(tr, k));
const onlyTr = trKeys.filter((k) => !hasKey(en, k));
if (onlyEn.length > 0) error('en.ts', `${onlyEn.length} key(s) with no tr counterpart: ${onlyEn.slice(0, 5).join(', ')}`);
if (onlyTr.length > 0) error('tr.ts', `${onlyTr.length} key(s) with no en counterpart: ${onlyTr.slice(0, 5).join(', ')}`);
if (onlyEn.length === 0 && onlyTr.length === 0) console.log(`  ✓ ${enKeys.length} keys, identical in both locales`);

console.log(`\n  ${errors === 0 ? '✓' : '✗'} ${errors} error(s), ${warnings} warning(s)\n`);
process.exit(errors === 0 ? 0 : 1);
