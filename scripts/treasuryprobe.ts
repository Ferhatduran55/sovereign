/**
 * Treasury probe: prove tax is never instant, and that the money is actually conserved.
 *
 * The complaint was that gold appeared the moment a courier was sent, instead of arriving with
 * the caravan.
 * These checks pin the fixed loop — assessed, held in the province, carried by a wagon, credited on
 * arrival, lost with the wagon if it dies — and prove no step invents or destroys gold.
 *
 * Run: npx tsx scripts/treasuryprobe.ts
 */
import { defaultNewGame } from '../src/shared/types/config';
import { createWorldState } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { hashString } from '../src/shared/util/math';
import { ECONOMY_BALANCE as E } from '../src/engine/content/balance/economy';
import { collectTax, heldTaxTotal } from '../src/engine/sim/EconomySystem';
import { arriveTax, dispatchTaxCaravan, provincesHoldingTax, taxDestination } from '../src/engine/sim/TaxSystem';
import type { SimContext } from '../src/engine/sim/WorldState';

const cfg = { ...defaultNewGame(), seed: '123456' };
const seed = hashString(cfg.seed);
const geo = generateWorld({
  seed,
  provinceCount: cfg.provinceCount,
  cityCount: cfg.cityCount,
  villagesPerCity: cfg.villagesPerCity,
  realmCount: cfg.rivals + 1,
  worldType: cfg.worldType,
  waterRatio: cfg.waterRatio,
  riverDensity: cfg.riverDensity,
  lakeDensity: cfg.lakeDensity,
  provinceScale: cfg.provinceScale,
  playerCulture: cfg.culture,
});
setActiveHeightfield(geo.hf);
const world = createWorldState(cfg, geo, seed);

let failures = 0;
const check = (label: string, ok: boolean, detail = ''): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${!ok && detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

// The generator already built the real pathfinder onto `geo`; the worker reuses it, so the probe
// exercises the same routing the game does.
const ctx = {
  world,
  geo,
  pf: geo.pathfinder,
  riskCache: new Map(),
} as unknown as SimContext;

/** A realm that holds at least three provinces, so source and destination can differ. */
const realmId = world.realms.findIndex((r) => r.alive && world.provinces.filter((p) => p.owner === r.id && p.controller === r.id).length >= 3);
check('found a test realm', realmId >= 0);

const realm = world.realms[realmId]!;
const owned = world.provinces.filter((p) => p.owner === realmId && p.controller === realmId).map((p) => p.id);

// ---------------------------------------------------------------------------------------------
// 1. assessment parks the tax instead of crediting it
// ---------------------------------------------------------------------------------------------
console.log('\nASSESSMENT');
for (const p of world.provinces) p.heldTax = 0;
const goldBefore = realm.gold;
let assessed = 0;
for (const id of owned) assessed += collectTax(ctx, realmId, id, true);

check('assessment yields gold', assessed > 0, `assessed ${assessed.toFixed(1)}`);
check('treasury did NOT grow from assessment', realm.gold === goldBefore, `gold ${goldBefore} -> ${realm.gold}`);
check('province holds exactly what was assessed', Math.abs(heldTaxTotal(ctx, realmId) - assessed) < 1e-6, `held ${heldTaxTotal(ctx, realmId)} vs assessed ${assessed}`);

// ---------------------------------------------------------------------------------------------
// 2. assessment is a recurring yield, but it must never grow the treasury by itself
// ---------------------------------------------------------------------------------------------
console.log('\nACCRUAL ONLY');
const goldAfterFirst = realm.gold;
for (const id of owned) collectTax(ctx, realmId, id, true);
check('repeated assessment still never credits the treasury', realm.gold === goldAfterFirst, `gold ${goldAfterFirst} -> ${realm.gold}`);
check('repeated assessment accretes into held tax', heldTaxTotal(ctx, realmId) > assessed);

// ---------------------------------------------------------------------------------------------
// 3. dispatch moves the load out of the province without touching the treasury
// ---------------------------------------------------------------------------------------------
console.log('\nDISPATCH');
// Enough to justify a wagon.
world.provinces[owned[0]!]!.heldTax = Math.max(E.taxCaravanMinLoad * 4, 400);
const goldAtDispatch = realm.gold;
const heldAtDispatch = heldTaxTotal(ctx, realmId);
const dest = taxDestination(ctx, realmId);
check('destination resolves', dest.province >= 0, JSON.stringify(dest));
check('destination is controlled by the realm or the ruler', dest.reason !== 'none');

const courierId = dispatchTaxCaravan(ctx, realmId, false);
check('a wagon was dispatched', courierId >= 0, `id ${courierId}`);
const wagon = world.couriers.find((c) => c.id === courierId);
check('wagon carries the tax payload', wagon?.payload === 'tax', `payload ${wagon?.payload}`);
check('wagon carries the assessed gold', (wagon?.gold ?? 0) > 0, `gold ${wagon?.gold}`);
check('treasury still untouched at dispatch', realm.gold === goldAtDispatch, `gold ${goldAtDispatch} -> ${realm.gold}`);
check('province yield was emptied into the wagon', Math.abs(heldTaxTotal(ctx, realmId) - (heldAtDispatch - (wagon?.gold ?? 0))) < 1, `held ${heldTaxTotal(ctx, realmId)}`);
check('wagon is a caravan on the map', wagon?.type === 'caravan', `type ${wagon?.type}`);

// ---------------------------------------------------------------------------------------------
// 4. arrival is the one place gold enters the treasury
// ---------------------------------------------------------------------------------------------
console.log('\nARRIVAL');
const carried = wagon?.gold ?? 0;
const beforeArrival = realm.gold;
const credited = arriveTax(ctx, realmId, carried, dest.province);
check('arrival credits the treasury', realm.gold === beforeArrival + credited, `gold ${beforeArrival} -> ${realm.gold}, credited ${credited}`);
check('credited equals what the wagon carried', Math.abs(credited - Math.round(carried)) <= 1, `credited ${credited} vs carried ${carried}`);

// ---------------------------------------------------------------------------------------------
// 5. a lost wagon loses the money — it never reaches the treasury
// ---------------------------------------------------------------------------------------------
console.log('\nLOSS');
world.provinces[owned[1] ?? owned[0]!]!.heldTax = Math.max(E.taxCaravanMinLoad * 4, 400);
const lostId = dispatchTaxCaravan(ctx, realmId, false);
const lostWagon = world.couriers.find((c) => c.id === lostId);
const goldOnWagon = lostWagon?.gold ?? 0;
check('second wagon dispatched', lostId >= 0 && goldOnWagon > 0);
if (lostWagon) {
  // The courier step removes raided caravans instead of calling arriveTax; simulate that removal.
  world.couriers.splice(world.couriers.indexOf(lostWagon), 1);
}
const afterLoss = realm.gold;
check('destroyed wagon adds nothing to the treasury', afterLoss === goldAtDispatch + credited, `gold ${afterLoss}`);

// ---------------------------------------------------------------------------------------------
// 6. routing follows the stated rule: capital first
// ---------------------------------------------------------------------------------------------
console.log('\nROUTING');
const cap = world.provinces.find((p) => p.owner === realmId && p.controller === realmId);
if (cap && realm.capital >= 0) {
  const capBefore = world.provinces[realm.capital]!;
  const wasSiege = capBefore.siegeId;
  capBefore.siegeId = -1;
  check('a healthy capital is the destination', taxDestination(ctx, realmId).reason === 'capital');
  // A besieged capital must not receive the wagon: the next rule takes over.
  capBefore.siegeId = 7;
  const besieged = taxDestination(ctx, realmId);
  check('a besieged capital is skipped', besieged.province !== realm.capital || besieged.reason === 'none', JSON.stringify(besieged));
  capBefore.siegeId = wasSiege;
}

// ---------------------------------------------------------------------------------------------
// 7. too small a load is not worth a wagon, and nothing is lost
// ---------------------------------------------------------------------------------------------
console.log('\nTHRESHOLD');
for (const p of world.provinces) p.heldTax = 0;
world.provinces[owned[0]!]!.heldTax = Math.max(1, E.taxCaravanMinLoad - 1);
const heldSmall = heldTaxTotal(ctx, realmId);
const smallId = dispatchTaxCaravan(ctx, realmId, false);
check('below the threshold no wagon is sent', smallId < 0, `id ${smallId}`);
check('the small load is not lost', Math.abs(heldTaxTotal(ctx, realmId) - heldSmall) < 1e-6, `held ${heldTaxTotal(ctx, realmId)} vs ${heldSmall}`);

check('no province is left with negative held tax', world.provinces.every((p) => (p.heldTax ?? 0) >= 0));
check('holding provinces are reported', Array.isArray(provincesHoldingTax(ctx, realmId)));

console.log(`\nTREASURY: ${failures === 0 ? 'PASS' : 'FAIL'}`);
process.exit(failures === 0 ? 0 : 1);
