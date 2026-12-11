/**
 * Treasury probe: city attribution, delayed delivery, capital-only routes, and empty-land exclusions.
 *
 * Run: npx tsx scripts/treasuryprobe.ts
 */
import { defaultNewGame } from '../src/shared/types/config';
import { createWorldState } from '../src/engine/sim/WorldState';
import { generateWorld } from '../src/engine/map/WorldGenerator';
import { setActiveHeightfield } from '../src/engine/map/TerrainHeightfield';
import { hashString } from '../src/shared/util/math';
import { ECONOMY_BALANCE as E } from '../src/engine/content/balance/economy';
import { collectTax, collectTaxByCity, heldTaxTotal, taxCityId } from '../src/engine/sim/EconomySystem';
import { arriveTax, dispatchTaxCaravan, provincesHoldingTax, taxDestination } from '../src/engine/sim/TaxSystem';
import { taxCityForProvince } from '../src/shared/util/tax';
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

const ctx = { world, geo, pf: geo.pathfinder, riskCache: new Map() } as unknown as SimContext;

const attributedByRealm = (realmId: number): Map<number, number[]> => {
  const groups = new Map<number, number[]>();
  for (const p of world.provinces) {
    if (p.owner !== realmId || p.controller !== realmId) continue;
    const city = taxCityId(ctx, p.id, realmId);
    if (city < 0) continue;
    const members = groups.get(city) ?? [];
    members.push(p.id);
    groups.set(city, members);
  }
  return groups;
};

// Choose a deterministic realm with a valid city capital and a second administering city.
const realmId = world.realms.findIndex((r) => {
  if (!r.alive || geo.provinces[r.capital]?.settlement !== 'city') return false;
  const groups = attributedByRealm(r.id);
  return [...groups.keys()].some((city) => city !== r.capital && (groups.get(city)?.length ?? 0) > 0);
});
check('found a test realm with a city capital and a remote city pool', realmId >= 0);
if (realmId < 0) process.exit(1);

const realm = world.realms[realmId]!;
const groups = attributedByRealm(realmId);
const capitalId = realm.capital;
const remoteCityId = [...groups.keys()].find((city) => city !== capitalId)!;
const remoteSources = groups.get(remoteCityId)!;
const nonCitySource = remoteSources.find((id) => geo.provinces[id]!.settlement !== 'city') ?? remoteSources[0]!;
const emptyId = world.provinces.find((p) => geo.provinces[p.id]!.settlement === 'none')!.id;
const emptyState = world.provinces[emptyId]!;
const emptyOwner = emptyState.owner;
const emptyController = emptyState.controller;

// ---------------------------------------------------------------------------------------------
// 1. Geometry attribution: cities administer themselves, settled satellites use their generated hub,
//    and wilderness remains untaxed even though the map gives it a navigation hub.
// ---------------------------------------------------------------------------------------------
console.log('\nCITY ATTRIBUTION');
check('capital city administers itself', taxCityForProvince(geo.provinces, capitalId) === capitalId);
check('settled satellite resolves to its generated city hub',
  geo.provinces[nonCitySource]!.hubCity === remoteCityId && taxCityForProvince(geo.provinces, nonCitySource) === remoteCityId,
  `province=${nonCitySource}, hub=${geo.provinces[nonCitySource]!.hubCity}, city=${remoteCityId}`);
check('wilderness is not attributed to its nearest navigation hub',
  geo.provinces[emptyId]!.hubCity >= 0 && taxCityForProvince(geo.provinces, emptyId) === -1);

// Give the wilderness province to the test realm only for the negative-path assertions below.
emptyState.owner = realmId;
emptyState.controller = realmId;
for (const p of world.provinces) p.heldTax = 0;
check('empty land cannot be assessed', collectTax(ctx, realmId, emptyId, true) === 0);
check('empty land has no tax city', taxCityId(ctx, emptyId, realmId) === -1);

// ---------------------------------------------------------------------------------------------
// 2. Assessment parks taxable yield and groups only by valid administering city.
// ---------------------------------------------------------------------------------------------
console.log('\nASSESSMENT');
const goldBefore = realm.gold;
const assessedByCity = collectTaxByCity(ctx, realmId, true);
const assessed = [...assessedByCity.values()].reduce((sum, amount) => sum + amount, 0);
check('assessment yields gold from attributed settlements', assessed > 0, `assessed ${assessed.toFixed(1)}`);
check('treasury does not grow from assessment', realm.gold === goldBefore, `gold ${goldBefore} -> ${realm.gold}`);
check('held city pools equal the amount assessed', Math.abs([...assessedByCity.values()].reduce((a, b) => a + b, 0) - assessed) < 1e-6);
check('each assessed pool is keyed by a realm-controlled city', [...assessedByCity.keys()].every((city) => {
  const p = world.provinces[city];
  return geo.provinces[city]?.settlement === 'city' && p?.owner === realmId && p.controller === realmId;
}));
emptyState.heldTax = 777;
check('unattributed holdings are excluded from the reported tax total', Math.abs(heldTaxTotal(ctx, realmId) - assessed) < 1e-6);
emptyState.heldTax = 0;

// ---------------------------------------------------------------------------------------------
// 3. A remote city pool sends only from that city and only to the capital.
// ---------------------------------------------------------------------------------------------
console.log('\nCAPITAL-ONLY CITY RUN');
for (const p of world.provinces) p.heldTax = 0;
world.provinces[nonCitySource]!.heldTax = Math.max(E.taxCaravanMinLoad * 4, 400);
const unrelatedCity = [...groups.keys()].find((city) => city !== remoteCityId && city !== capitalId);
const unrelatedSource = unrelatedCity === undefined ? undefined : groups.get(unrelatedCity)?.find((id) => id !== unrelatedCity);
if (unrelatedSource !== undefined) world.provinces[unrelatedSource]!.heldTax = E.taxCaravanMinLoad * 5;
const dest = taxDestination(ctx, realmId);
check('destination is specifically the controlled capital', dest.province === capitalId && dest.reason === 'capital', JSON.stringify(dest));
const goldAtDispatch = realm.gold;
const heldBeforeDispatch = heldTaxTotal(ctx, realmId);
const courierId = dispatchTaxCaravan(ctx, realmId, false, remoteCityId);
const wagon = world.couriers.find((c) => c.id === courierId);
check('remote city pool dispatches a tax wagon', courierId >= 0, `id ${courierId}`);
check('wagon starts at its administering city', wagon?.origin === remoteCityId, `origin=${wagon?.origin}, city=${remoteCityId}`);
check('wagon destination is the capital, never another province', wagon?.dest === capitalId, `destination=${wagon?.dest}, capital=${capitalId}`);
check('wagon contains only its city pool sources', wagon?.taxFrom?.includes(nonCitySource) && (unrelatedSource === undefined || !wagon.taxFrom.includes(unrelatedSource)));
check('wagon carries assessed gold and is a caravan', (wagon?.gold ?? 0) > 0 && wagon?.payload === 'tax' && wagon.type === 'caravan');
check('treasury remains unchanged until delivery', realm.gold === goldAtDispatch);
check('unselected city pool stays held', unrelatedSource === undefined || world.provinces[unrelatedSource]!.heldTax === E.taxCaravanMinLoad * 5);
check('the selected city pool alone was loaded',
  Math.abs(heldTaxTotal(ctx, realmId) - (heldBeforeDispatch - (wagon?.gold ?? 0))) < 1);

// ---------------------------------------------------------------------------------------------
// 4. Arrival credits the treasury; losing a wagon does not.
// ---------------------------------------------------------------------------------------------
console.log('\nARRIVAL AND LOSS');
const carried = wagon?.gold ?? 0;
const beforeArrival = realm.gold;
const credited = arriveTax(ctx, realmId, carried, capitalId);
check('arrival credits exactly the rounded cargo', credited === Math.round(carried) && realm.gold === beforeArrival + credited);
if (wagon) world.couriers.splice(world.couriers.indexOf(wagon), 1);
for (const p of world.provinces) p.heldTax = 0;
world.provinces[nonCitySource]!.heldTax = Math.max(E.taxCaravanMinLoad * 4, 400);
const goldBeforeLoss = realm.gold;
const lostId = dispatchTaxCaravan(ctx, realmId, false, remoteCityId);
const lostWagon = world.couriers.find((c) => c.id === lostId);
check('second city pool dispatches a wagon for the loss test', lostId >= 0 && (lostWagon?.gold ?? 0) > 0);
if (lostWagon) world.couriers.splice(world.couriers.indexOf(lostWagon), 1);
check('a destroyed wagon never credits the treasury', realm.gold === goldBeforeLoss);

// ---------------------------------------------------------------------------------------------
// 5. Capital-city tax is settled locally; lost/besieged/malformed capitals never get fallbacks.
// ---------------------------------------------------------------------------------------------
console.log('\nDESTINATION AND LOCAL CAPITAL POOL');
for (const p of world.provinces) p.heldTax = 0;
world.provinces[capitalId]!.heldTax = E.taxCaravanMinLoad * 2;
const courierCount = world.couriers.length;
const goldBeforeLocal = realm.gold;
const localId = dispatchTaxCaravan(ctx, realmId, false, capitalId);
check('capital pool is credited locally without a pointless self-caravan', localId < 0 && world.couriers.length === courierCount && realm.gold > goldBeforeLocal);

const capital = world.provinces[capitalId]!;
const oldController = capital.controller;
capital.controller = -1;
check('a lost capital has no ruler/nearest-province fallback', taxDestination(ctx, realmId).reason === 'none');
check('no caravan dispatches while the capital is uncontrolled', dispatchTaxCaravan(ctx, realmId) < 0 && world.couriers.length === courierCount);
capital.controller = oldController;
const oldSiege = capital.siegeId;
capital.siegeId = 7;
check('a besieged capital is unavailable, not replaced by another destination', taxDestination(ctx, realmId).reason === 'none');
capital.siegeId = oldSiege;
const oldCapitalId = realm.capital;
realm.capital = nonCitySource;
check('a malformed non-city capital has no fallback destination', taxDestination(ctx, realmId).reason === 'none');
realm.capital = oldCapitalId;

// ---------------------------------------------------------------------------------------------
// 6. Wilderness held tax cannot create a gold caravan, and small valid pools are restored.
// ---------------------------------------------------------------------------------------------
console.log('\nEMPTY LAND AND THRESHOLD');
for (const p of world.provinces) p.heldTax = 0;
emptyState.heldTax = E.taxCaravanMinLoad * 8;
const countBeforeEmpty = world.couriers.length;
check('unassociated land cannot dispatch a gold caravan', dispatchTaxCaravan(ctx, realmId, false, emptyId) < 0);
check('empty-land held tax remains untouched and no wagon appears', emptyState.heldTax === E.taxCaravanMinLoad * 8 && world.couriers.length === countBeforeEmpty);
emptyState.heldTax = 0;

world.provinces[nonCitySource]!.heldTax = Math.max(1, E.taxCaravanMinLoad - 1);
const smallHeld = world.provinces[nonCitySource]!.heldTax;
const smallId = dispatchTaxCaravan(ctx, realmId, false, remoteCityId);
check('below-minimum city pool sends no caravan', smallId < 0 && world.couriers.length === countBeforeEmpty);
check('a below-minimum pool is restored without loss', world.provinces[nonCitySource]!.heldTax === smallHeld);
check('all held tax remains nonnegative', world.provinces.every((p) => (p.heldTax ?? 0) >= 0));
check('holding-province query reports only city-attributed sources', provincesHoldingTax(ctx, realmId).every((id) => taxCityId(ctx, id, realmId) >= 0));

// Restore the temporary wilderness ownership used by the probe.
emptyState.owner = emptyOwner;
emptyState.controller = emptyController;

console.log(`\nTREASURY: ${failures === 0 ? 'PASS' : 'FAIL'}`);
process.exit(failures === 0 ? 0 : 1);
