/**
 * i18n probe: prove that no text carries a game number, and that every binding resolves.
 *
 * Three claims, each checkable:
 *   1. every locale value either has no digits, or is on the audited allowlist with a reason
 *   2. every key with a `{placeholder}` is bound somewhere (manifest, or an explicit dynamic path)
 *   3. every binding resolves to text with no leftover `{...}` and no double signs
 *
 * Run: npx tsx scripts/i18nprobe.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installDom } from './smoke/dom';

const ROOT = resolve(import.meta.dirname, '..');
installDom({ mode: 'ok' });

const { en, } = await import('../src/shared/i18n/locales/en');
const { tr } = await import('../src/shared/i18n/locales/tr');
const { setLanguage, paramsOf, isParameterised, tt } = await import('../src/shared/i18n');
const { BINDINGS, bound, edictPro, edictCon, doctrineLine, cultureDesc } = await import('../src/ui/i18n-bindings');
const { EDICT_DEFS, EDICT_PILLARS, ZERO_EFFECTS } = await import('../src/data/edicts');
const { CULTURE_DEFS } = await import('../src/data/cultures');
const { BUILDING_IDS } = await import('../src/data/buildings');
const { DOCTRINE_DEFS } = await import('../src/data/doctrines');
const { UNIT_TYPES, ORDER_KINDS, COURIER_PAYLOADS, PRESETS } = await import('../src/shared/types/entities');
const { BIOMES, CULTURES, SEASONS, WEATHER_KINDS, TRAITS } = await import('../src/shared/types/world');
const { BANNER_BORDERS, BANNER_PATTERNS, DIFFICULTIES, PROVINCE_SCALES, QUALITY_PRESETS, VICTORY_KINDS, WORLD_TYPES } = await import('../src/shared/types/config');
const { DIPLOMACY_ACTIONS } = await import('../src/shared/types/diplomacy');

type Dict = Record<string, string>;
const CHRONICLE_KINDS = [
  'war', 'peace', 'siegeStart', 'siegeEnd', 'siegeLift', 'battle', 'rout', 'overrun', 'conquest', 'rebel',
  'courier', 'courierLost', 'caravanLost', 'invest', 'edict', 'treaty', 'succession', 'death', 'coalition',
  'victory', 'defeat', 'court', 'tax', 'taxSent', 'offer', 'recruit', 'unreachable', 'council', 'report',
  'season', 'revolt', 'divan', 'migration', 'build',
] as const;
const EN = en as unknown as Dict;
const TR = tr as unknown as Dict;

let fail = 0;
const check = (label: string, ok: boolean, detail = ''): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${!ok && detail ? ` — ${detail}` : ''}`);
  if (!ok) fail++;
};

/**
 * Values that legitimately contain a digit.
 *
 * Each needs a reason: the probe is the only thing stopping 'Build road (60)' from creeping back,
 * so the exceptions must be defensible one by one rather than a blanket "this file is fine".
 */
const DIGIT_OK: Record<string, string> = {
  'render.stalled': 'prose — "3D view"',
  'menu.credits': 'version string + "Three.js"',
  'guide.4': 'prose listing the control scheme',
  'hk.pause': 'a keybinding: "1–5 — speed"',
  'hk.groups': 'a keybinding: "Ctrl+1..9"',
  'ledger.corpsHint': 'a keybinding: "Ctrl+1..9"',
};

console.log('\ni18n · text carries no game values');

// ---- 1. no unaudited digits -------------------------------------------------------------------
const offenders = Object.entries(EN)
  .filter(([k, v]) => /\d/.test(v) && !(k in DIGIT_OK))
  .map(([k]) => k);
check(`no locale value carries a game number (${Object.keys(DIGIT_OK).length} audited exceptions)`, offenders.length === 0, offenders.slice(0, 6).join(', '));

// the allowlist must not rot: an entry that no longer has a digit is a stale excuse
const stale = Object.keys(DIGIT_OK).filter((k) => !(k in EN) || !/\d/.test(EN[k]!));
check('the digit allowlist has no stale entries', stale.length === 0, stale.join(', '));

// ---- 2. every parameterised key is bound ------------------------------------------------------
const boundKeys = new Set(Object.keys(BINDINGS));

/**
 * Keys resolved with live world state at the call site.
 *
 * The manifest is for values that are constant, so it stays readable. A key whose number comes from
 * the current tick (a courier's ETA, a courtier's age) cannot live there — the state exists only
 * inside the render. These are listed explicitly and the probe still checks, by grep, that a call
 * site actually passes something; what it cannot check is that the value is *correct*, only that it
 * is supplied.
 */
const CALL_SITE_BOUND: Record<string, string> = {
  'army.hero': 'commander name, from the army in hand',
  'army.of': 'commander name',
  'council.context': 'the live council session',
  'couriers.eta': 'the courier eta, changes every tick',
  'couriers.taxSources': 'the count of source provinces attributed to the city pool',
  'couriers.rerouted': 'reroute count, live',
  'court.age': 'a character age, live',
  'divan.founding': 'the engine\'s own founding progress, 0..1',
  'court.house': 'the dynasty name of the viewed realm',
  'diplo.offerCede': 'the province names included in an incoming peace offer',
  'diplo.offerPay': 'the recipient-side payment amount in an incoming peace offer',
  'diplo.offerReceive': 'the recipient-side receipt amount in an incoming peace offer',
  'hud.heldTax': 'the tax assessed but not yet delivered, live every month',
  'hud.groupAssigned': 'the corps number the player just pressed',
  'info.armiesN': 'how many armies are stacked in the tile',
  'info.battleAt': 'the province the battle is in',
  'info.occupiedBy': 'the occupier and the owner, both live',
  'info.siegeOf': 'the province under siege',
  'info.totalMen': 'the summed strength of the selected armies',
  'lanGame.inviteTitle': 'the invite number shown for each parallel guest connection',
  'lanGame.status.guestError': 'a protocol error returned by the guest session boundary',
  'lanGame.status.snapshotProgress': 'the live number of verified transfer chunks received',
  'lanGame.status.snapshotReady': 'the assigned realm and tick of the accepted initial snapshot',
  'lanGame.status.welcome': 'the host-assigned realm in the live welcome frame',
  'lanGame.status.workerRejected': 'a rejection reason returned by the host Worker',
  'remote.guestLabel': 'a short anonymous UID shown in the host room roster',
  'remote.inviteExpires': 'the expiry time returned by the trusted invite service',
  'remote.inviteNumber': 'the ordinal of an invite card in the host room',
  'remote.joinedRoom': 'the short opaque room ID shown after invite redemption',
  'ledger.armiesCount': 'the corps strength shown in the ledger row',
  'ledger.corpsName': 'the corps label, which carries its number',
  'task.invest': 'the building being invested in, chosen in the drawer',
  'task.recruit': 'the unit and count the player typed',
  'timelapse.victory': 'the winning realm name',
};
// `effect.*` fragments are addressed through EFFECT_LABEL[keyof EdictEffects] rather than a string
// literal, so a literal scan cannot see them; the derived-edict check below covers them instead.
const dynamic = ['edict', 'doctrine', 'culture', 'event', 'payload', 'unit', 'building', 'reason', 'effect'];
const unbound = Object.keys(EN)
  .filter((k) => isParameterised(k as never))
  .filter((k) => !boundKeys.has(k) && !(k in CALL_SITE_BOUND))
  .filter((k) => !dynamic.some((p) => k.startsWith(`${p}.`)))
  .sort();
check(`every parameterised key is bound (${boundKeys.size} manifest + ${Object.keys(CALL_SITE_BOUND).length} call-site)`, unbound.length === 0, unbound.slice(0, 8).join(', '));

// a call-site binding whose call site vanished is a dead key, and dead keys are how locales rot
// A key can be resolved from ui/ or from app/ (toasts are raised by the orchestrator), so both are
// scanned. Missing one of them is how hud.groupAssigned looked dead when it was not.
const sources = ['src/ui', 'src/app'].flatMap((dir) =>
  readdirSync(join(ROOT, dir), { recursive: true })
    .filter((f) => /\.tsx?$/.test(String(f)))
    .map((f) => readFileSync(join(ROOT, dir, String(f)), 'utf8')),
);
for (const [key, why] of Object.entries(CALL_SITE_BOUND)) {
  void why;
  if (!sources.some((s) => s.includes(`'${key}'`))) {
    check(`call-site key '${key}' still has a call site`, false, 'declared but never used');
  }
}
const dead = Object.keys(EN).filter((k) => isParameterised(k as never) && !sources.some((s) => s.includes(`'${k}'`)) && !boundKeys.has(k) && !dynamic.some((p) => k.startsWith(`${p}.`)));
check('no parameterised key is declared but unused', dead.length === 0, dead.join(', '));

// ---- 3. every binding resolves ----------------------------------------------------------------
console.log('\ni18n · bindings resolve');
for (const lang of ['en', 'tr'] as const) {
  setLanguage(lang);
  const broken: string[] = [];
  for (const key of boundKeys) {
    const out = bound(key as never);
    if (/\{\w+\}/.test(out)) broken.push(`${key}=${out}`);
    if (/[+＋]\s*-|-\s*-\s*\d/.test(out)) broken.push(`${key} double-sign=${out}`);
  }
  check(`[${lang}] all ${boundKeys.size} manifest bindings fill every placeholder`, broken.length === 0, broken.slice(0, 3).join(' | '));
}

// ---- 4. placeholders match between locales -----------------------------------------------------
console.log('\ni18n · locales agree on shape');
const shapeMismatch = Object.keys(EN)
  .filter((k) => paramsOf(k as never).sort().join(',') !== [...(TR[k] ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(','))
  .sort();
check('tr uses exactly the same placeholders as en', shapeMismatch.length === 0, shapeMismatch.slice(0, 6).join(', '));

// ---- 4b. data-composed labels resolve instead of leaking raw keys -------------------------------
const runtimeKeys = new Set<string>();
const add = (prefix: string, values: readonly (string | number)[]): void => {
  values.forEach((value) => runtimeKeys.add(`${prefix}.${value}`));
};
add('loading', ['start', 'terrain', 'rivers', 'provinces', 'settlements', 'roads', 'raster', 'done', 'upload']);
add('worldtype', WORLD_TYPES);
add('scale', PROVINCE_SCALES);
add('pattern', BANNER_PATTERNS);
add('border', BANNER_BORDERS);
add('culture', CULTURES);
add('victory', [...VICTORY_KINDS, 'defeat']);
add('difficulty', DIFFICULTIES);
add('quality', QUALITY_PRESETS);
add('detail', [1, 2, 3]);
add('tier', ['city', 'tactical', 'operational', 'strategic']);
add('mapmode', ['terrain', 'political', 'supply', 'diplomacy']);
add('season', SEASONS);
add('weather', WEATHER_KINDS);
add('unit', UNIT_TYPES);
add('biome', BIOMES);
add('settlement', ['city', 'castle', 'village', 'none']);
add('building', BUILDING_IDS);
add('stance', ['idle', 'march', 'camp', 'siege', 'ambush', 'patrol', 'rout', 'battle', 'defend', 'hunt', 'raid', 'escort']);
add('order', ORDER_KINDS);
add('route', ['fastest', 'safest']);
add('title', ['king', 'heir', 'marshal', 'bailiff']);
add('trait', TRAITS);
add('action', DIPLOMACY_ACTIONS);
DIPLOMACY_ACTIONS.forEach((action) => runtimeKeys.add(`action.${action}.tip`));
add('status', ['war', 'alliance', 'nap', 'trade', 'truce', 'vassal', 'coalition']);
add('result', ['accepted', 'rejected', 'success', 'failure', 'disaster']);
add('pillar', EDICT_PILLARS);
add('siegemode', ['starve', 'assault']);
add('divanfocus', ['balanced', 'economy', 'military', 'defense', 'stability']);
add('preset', PRESETS);
add('sbtreaty', ['war', 'peace', 'alliance', 'nap', 'trade']);
add('reason', ['rout', 'shattered', 'cornered', 'outnumbered']);
add('payload', [...COURIER_PAYLOADS, 'tax', 'trade']);
add('council', ['battle', 'siege', 'campaign']);
add('mod', ['cavalry', 'rain', 'mud', 'enemyLight', 'infantry', 'hills', 'enemyRanged', 'forest', 'scouting', 'fog', 'overcast', 'winter', 'supplies', 'walls', 'siegeTrain', 'garrisonLow']);
add('fx', Object.keys(ZERO_EFFECTS));
add('doctrine', DOCTRINE_DEFS.flatMap((doctrine) => [`${doctrine.id}.name`, `${doctrine.id}.desc`]));
add('edict', EDICT_DEFS.flatMap((edict) => [`${edict.id}.name`, `${edict.id}.desc`]));
add('unitname', CULTURES.flatMap((culture) => UNIT_TYPES.map((unit) => `${culture}.${unit}`)));
add('city', ['keep', 'barracks', 'market', 'council', 'granary', 'gates']);
add('log.kind', CHRONICLE_KINDS);
for (const reason of ['abandoned', 'invalid', 'expired']) runtimeKeys.add(`siege.lift.${reason}`);

const unresolvedRuntimeKeys = [...runtimeKeys].filter((key) => tt(key) === key).sort();
check(`all ${runtimeKeys.size} data-composed labels resolve`, unresolvedRuntimeKeys.length === 0, unresolvedRuntimeKeys.slice(0, 10).join(', '));
for (const lang of ['en', 'tr'] as const) {
  setLanguage(lang);
  const unresolved = [...runtimeKeys].filter((key) => tt(key) === key).sort();
  check(`[${lang}] runtime labels never render as raw keys`, unresolved.length === 0, unresolved.slice(0, 10).join(', '));
}

// ---- 5. derived edict lines are sane -----------------------------------------------------------
console.log('\ni18n · derived edict lines');
setLanguage('en');
const badEdicts: string[] = [];
for (const def of EDICT_DEFS) {
  const pro = edictPro(def.id);
  const con = edictCon(def.id);
  const anyPositive = Object.entries(def.effects).some(([n, v]) => (n === 'unrest' || n === 'upkeepMul' ? v < 0 : v > 0) && Math.round(v * 100) !== 0);
  const anyNegative = Object.entries(def.effects).some(([n, v]) => (n === 'unrest' || n === 'upkeepMul' ? v > 0 : v < 0) && Math.round(v * 100) !== 0);
  if (anyPositive && pro.trim() === '') badEdicts.push(`${def.id}: lost its benefit line`);
  if (anyNegative && con.trim() === '') badEdicts.push(`${def.id}: lost its cost line`);
  if (/\b0%/.test(pro + con)) badEdicts.push(`${def.id}: prints a 0% effect`);
  if (/--/.test(pro + con)) badEdicts.push(`${def.id}: double minus`);
}
check(`every edict derives a readable benefit and cost (${EDICT_DEFS.length} edicts)`, badEdicts.length === 0, badEdicts.slice(0, 4).join(' | '));

// ---- 6. culture descriptions that quote a bonus actually quote it ------------------------------
console.log('\ni18n · culture bonuses');
setLanguage('en');
const badCultures: string[] = [];
for (const c of CULTURE_DEFS) {
  const text = cultureDesc(c.id);
  const bonus = Math.round((c.incomeMul - 1) * 100);
  if (bonus > 0 && /\+(\{income\})|%\{income\}/.test(EN[`culture.${c.id}.desc`] ?? '') && !text.includes(String(bonus))) {
    badCultures.push(`${c.id}: expected ${bonus}% in the text`);
  }
  if (/\{income\}/.test(text)) badCultures.push(`${c.id}: unfilled {income}`);
}
check('culture descriptions state the bonus from CULTURE_DEFS', badCultures.length === 0, badCultures.join(' | '));

// ---- 7. the doctrine lines ---------------------------------------------------------------------
console.log('\ni18n · doctrine lines');
setLanguage('en');
check('shieldWall pro quotes the combat multiplier', doctrineLine('shieldWall', 'pro').includes('30%'), doctrineLine('shieldWall', 'pro'));
check('shieldWall con quotes the offence cost', doctrineLine('shieldWall', 'con').includes('15%'), doctrineLine('shieldWall', 'con'));
check('forcedMarch quotes speed and duration', doctrineLine('forcedMarch', 'pro').includes('40%') && doctrineLine('forcedMarch', 'pro').includes('6 days'), doctrineLine('forcedMarch', 'pro'));
check('a doctrine with no numbers passes through cleanly', !/\{\w+\}/.test(doctrineLine('ambush', 'pro')), doctrineLine('ambush', 'pro'));

console.log(`\nI18N: ${fail === 0 ? 'PASS' : `FAIL (${fail})`}\n`);
process.exit(fail === 0 ? 0 : 1);
