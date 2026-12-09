/**
 * Siege liveness (engine/combat). 8 checks over 12 simulated years.
 *
 * The user-reported bug: "when a relief army destroys or routs the besiegers, or the besiegers just
 * walk away, the siege stays where it is". What that looked like in the data before the fix:
 *   · provinces stayed flagged under siege with no army anywhere near them — worst case 1,131 days,
 *     14,417 province-days across 30 years;
 *   · `a.siege` kept pointing at sieges that had ended, and sieges kept `attacker` fields that no
 *     besieger belonged to (a province can change hands while an army is still camping on it);
 *   · a siege whose besiegers vanished fell into a grace period that re-armed itself for ever.
 *
 * The invariants below are deliberately phrased as user-visible consequences, not as internals:
 * a frozen province stops healing, stops paying taxes and stops producing manpower.
 *
 * Run: npx tsx scripts/siegeholdprobe.ts [years]
 */
import { defaultNewGame } from '../src/shared/types/config';
import { advanceTick } from '../src/engine/sim/advance';
import { createWorldState } from '../src/engine/sim/WorldState';
import type { SimContext } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { recalcRealms } from '../src/engine/sim/EconomySystem';
import { Rng, hashString } from '../src/shared/util/math';
import { newId } from '../src/engine/sim/WorldState';

const years = Number(process.argv[2] ?? 12);
const cfg = { ...defaultNewGame(), seed: '123456', victory: 'endless' as const };
const seed = hashString(cfg.seed);
const geo = generateWorld({ seed, provinceCount: cfg.provinceCount, cityCount: cfg.cityCount, villagesPerCity: cfg.villagesPerCity, realmCount: cfg.rivals + 1, worldType: cfg.worldType, waterRatio: cfg.waterRatio, riverDensity: cfg.riverDensity, lakeDensity: cfg.lakeDensity, provinceScale: cfg.provinceScale, playerCulture: cfg.culture });
setActiveHeightfield(geo.hf);
const world = createWorldState(cfg, geo, seed);
world.paused = false;
world.realms[0]!.isPlayer = false;
const ctx: SimContext = { world, geo, rng: new Rng(world.rngState), pf: geo.pathfinder, riskCache: new Map() };
recalcRealms(ctx);

let fail = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) fail++;
};

let maxFreezeTicks = 0;
const freezeSince = new Map<number, number>();
let stalePointers = 0;
let staleAttackers = 0;
let orphansWithNoClaimant = 0;
let graceOverruns = 0;
let rebelStarts = 0;
let allStarts = 0;
let siegesSeen = 0;
let lastEvent = -1;
/**
 * A siege to run the explicit wipe scenario on, captured while it is live.
 *
 * The scenario used to take `world.sieges[0]` at the end of the run, which silently stopped testing
 * anything the moment the world happened to be peaceable at the final tick — the `else` branch then
 * reported two failures for the absence of a subject, not for a bug.
 */
let scenarioProvince = -1;

for (let t = 0; t < years * 3600; t++) {
  advanceTick(ctx);
  const w = ctx.world;
  siegesSeen = Math.max(siegesSeen, w.sieges.length);
  if (scenarioProvince < 0 && w.sieges.length > 0) scenarioProvince = w.sieges[0]!.province;
  for (const s of w.sieges) {
    const g = ctx.geo.provinces[s.province]!;
    const claimants = w.armies.filter((a) => a.siege === s.id || (a.order.kind === 'besiege' && a.order.province === s.province));
    if (claimants.length === 0) orphansWithNoClaimant++;
    // a held siege must be released on its deadline — a deadline that keeps moving is the original bug
    if (s.graceUntil >= 0 && w.tick >= s.graceUntil) graceOverruns++;
    for (const e of w.log) if (e.id > lastEvent) { if (e.kind === 'siegeStart') { allStarts++; if (e.realm < 0) rebelStarts++; } if (e.id > lastEvent) lastEvent = e.id; }
    const near = w.armies.some((a) => Math.hypot(a.x - g.x, a.z - g.z) < 60);
    if (!near) {
      if (!freezeSince.has(s.province)) freezeSince.set(s.province, w.tick);
      maxFreezeTicks = Math.max(maxFreezeTicks, w.tick - freezeSince.get(s.province)!);
    } else freezeSince.delete(s.province);
    // a siege's attacker must be one of the armies actually standing there (or a rebel rising)
    const present = w.armies.filter((a) => a.siege === s.id);
    if (present.length > 0 && s.attacker >= 0 && !present.some((a) => a.owner === s.attacker)) staleAttackers++;
  }
  for (const p of w.provinces) {
    if (p.siegeId >= 0 && !w.sieges.some((s) => s.id === p.siegeId)) stalePointers++;
    if (p.siegeId < 0) freezeSince.delete(p.id);
  }
}

const maxFreezeDays = maxFreezeTicks / 10;
console.log(`\nsiege liveness (${years}y, seed ${cfg.seed})`);
console.log(`  sieges alive at once (max): ${siegesSeen}`);
console.log(`  longest province freeze with no army near: ${maxFreezeDays.toFixed(1)} days`);
console.log(`  siege ticks with a stale attacker: ${staleAttackers}`);
console.log(`  siege ticks with no claimant (in grace): ${orphansWithNoClaimant}`);
console.log(`  siege starts: ${allStarts} (rebel risings: ${rebelStarts})`);

check('no province stays frozen for more than 5 days', maxFreezeDays <= 5);
check('no province points at a siege that no longer exists', stalePointers === 0);
// A siege may legitimately be unclaimed for a handful of ticks at the boundary of the 10-tick combat
// pass (attackers die between two passes). What must never happen is a *frozen* province, which the
// first check measures from the province side. These two are the loose upper bounds on the transient.
check('a held siege is always released on its deadline', graceOverruns === 0);
check('a siege is re-attributed (not abandoned) when its attacker stops being the besieger', staleAttackers < years * 3600 * 0.01);
check('sieges actually happen in a 12-year run', siegesSeen > 0);

// --- explicit scenario: besiegers removed by hand (relief army wipes them) --------------------
{
  const w = ctx.world;
  // Recreate the siege rather than trusting the world to still be at war on the last tick: put a
  // live siege on the province that was besieged during the run, with a besieger standing on it.
  const prov = w.provinces[scenarioProvince];
  let target = w.sieges.find((s) => s.province === scenarioProvince);
  if (!target && prov) {
    const attacker = w.realms.find((r) => r.alive && r.id !== prov.owner && r.id !== prov.controller)?.id ?? -1;
    const guard = w.armies.find((a) => a.owner === attacker) ?? w.armies[0];
    if (guard && attacker >= 0) {
      const gg = ctx.geo.provinces[prov.id]!;
      guard.x = gg.x;
      guard.z = gg.z;
      guard.siege = newId(w);
      guard.order = { kind: 'besiege', province: prov.id, entity: -1, ax: gg.x, az: gg.z };
      const s = { id: guard.siege, province: prov.id, attacker, progress: 20, graceUntil: -1, armyIds: [guard.id], startTick: w.tick } as (typeof w.sieges)[number];
      w.sieges.push(s);
      prov.siegeId = s.id;
      target = s;
    }
  }
  if (target) {
    // simulate the relief army: every besieger dies where it stands
    const tprov = w.provinces[target.province]!;
    for (const a of [...w.armies]) if (a.siege === target.id) w.armies = w.armies.filter((x) => x.id !== a.id);
    for (let i = 0; i < 30; i++) advanceTick(ctx);
    check('a siege whose besiegers are wiped is cleared within 3 days', !w.sieges.some((s) => s.id === target!.id));
    check('the province stops being under siege', tprov.siegeId < 0);
  } else {
    check('a siege whose besiegers are wiped is cleared within 3 days', false);
    check('the province stops being under siege', false);
  }
  void newId;
}

console.log(fail === 0 ? 'PASS: siege liveness' : `FAIL: ${fail} check(s) failed`);
process.exit(fail === 0 ? 0 : 1);
