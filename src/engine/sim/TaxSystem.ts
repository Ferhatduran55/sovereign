/**
 * The treasury loop: tax is assessed in the provinces, carried by a caravan, and credited on arrival.
 *
 * Before this module, `collectTax` wrote straight into `realm.gold`, so the caravan on the map was
 * decoration — the money had already been spent before the wagon left. Now a province holds its tax
 * until a caravan loads it, and the treasury only grows when that caravan arrives.
 *
 * Tax is pooled by administering city. Settled villages and castles attach to their generated hub city;
 * empty or unassociated land is never assessed or loaded. Each city's tax run ends at the capital.
 * If the capital is unavailable, the tax stays held until the capital is controlled again.
 */
import type { SimContext } from './WorldState';
import { emit } from './WorldState';
import { ECONOMY_BALANCE as E } from '../content/balance/economy';
import { deliverTax, heldTaxTotal, loadTax, taxCityId } from './EconomySystem';
import { sendCourier } from './CourierSystem';

/** Why a caravan is going where it is going. The UI shows this, so a detour is never unexplained. */
export type TaxRouteReason = 'capital' | 'none';

export interface TaxDestination {
  province: number;
  reason: TaxRouteReason;
}

/**
 * Tax runs have one destination: the capital. If it is lost, uncontrolled, malformed or besieged,
 * hold the city pools rather than silently diverting revenue to the ruler or another province.
 */
export function taxDestination(ctx: SimContext, realmId: number): TaxDestination {
  const w = ctx.world;
  const r = w.realms[realmId];
  if (!r || !r.alive || r.capital < 0) return { province: -1, reason: 'none' };
  const capital = w.provinces[r.capital];
  const capitalGeo = ctx.geo.provinces[r.capital];
  if (!capital || !capitalGeo || capitalGeo.settlement !== 'city') return { province: -1, reason: 'none' };
  if (capital.owner !== realmId || capital.controller !== realmId || capital.siegeId >= 0) return { province: -1, reason: 'none' };
  return { province: r.capital, reason: 'capital' };
}

/** Provinces holding tax for this realm, optionally restricted to one administering city. */
export function provincesHoldingTax(ctx: SimContext, realmId: number, cityId?: number): number[] {
  const out: number[] = [];
  for (const p of ctx.world.provinces) {
    if (p.owner !== realmId || p.controller !== realmId || p.heldTax < 1 || p.siegeId >= 0) continue;
    if (taxCityId(ctx, p.id, realmId) < 0) continue;
    if (cityId !== undefined && taxCityId(ctx, p.id, realmId) !== cityId) continue;
    out.push(p.id);
  }
  return out;
}

/**
 * Send one city pool to the realm's capital.
 *
 * `cityId` is supplied by the monthly per-city pass. A manual "send now" chooses the largest ready
 * city pool. Returns a courier id, or -1 when nothing was dispatched (capital-city tax is credited
 * locally and therefore also returns -1).
 */
export function dispatchTaxCaravan(ctx: SimContext, realmId: number, expedite = false, cityId?: number): number {
  const w = ctx.world;
  const r = w.realms[realmId];
  if (!r) return -1;

  const dest = taxDestination(ctx, realmId);
  if (dest.province < 0) return -1;

  const allSources = provincesHoldingTax(ctx, realmId);
  if (allSources.length === 0) return -1;
  const pools = new Map<number, { provinces: number[]; total: number }>();
  for (const id of allSources) {
    const city = taxCityId(ctx, id, realmId);
    if (city < 0) continue;
    const pool = pools.get(city) ?? { provinces: [], total: 0 };
    pool.provinces.push(id);
    pool.total += w.provinces[id]!.heldTax;
    pools.set(city, pool);
  }
  if (pools.size === 0) return -1;
  const selectedCity = cityId ?? [...pools.keys()].sort((a, b) => pools.get(b)!.total - pools.get(a)!.total || a - b)[0]!;
  const pool = pools.get(selectedCity);
  if (!pool) return -1;
  const sources = pool.provinces;
  const cityGeo = ctx.geo.provinces[selectedCity];
  const destGeo = ctx.geo.provinces[dest.province];
  if (!cityGeo || cityGeo.settlement !== 'city' || !destGeo) return -1;

  // A city pool is an atomic bucket: failed routing or a too-small caravan restores every source.
  const snapshot = sources.map((id) => w.provinces[id]!.heldTax);
  const restore = (): void => {
    sources.forEach((id, i) => {
      const p = w.provinces[id];
      if (p) p.heldTax = snapshot[i]!;
    });
  };
  const loaded = loadTax(ctx, realmId, sources, 1);
  if (loaded <= 0) return -1;

  // Tax attributed to the capital is already at its destination. Clear it locally; never spawn a
  // pointless capital-to-itself wagon. Remote cities still need a real caravan and the usual minimum.
  if (selectedCity === dest.province) {
    arriveTax(ctx, realmId, loaded, dest.province);
    return -1;
  }
  if (loaded < E.taxCaravanMinLoad) {
    restore();
    return -1;
  }

  // The caravan starts at its administering city, not at an arbitrary village or empty province.
  const courier = sendCourier(
    ctx,
    realmId,
    { kind: 'tax', from: selectedCity, to: dest.province, gold: 0, manpower: 0, armyId: -1, mode: expedite ? 'fastest' : 'safest', invest: '' },
    true,
  );
  if (!courier) {
    restore();
    return -1;
  }
  courier.gold = loaded;
  courier.taxFrom = sources;
  if (expedite) {
    courier.speed = E.taxCaravanSpeed * E.taxCaravanExpediteMul;
    r.gold = Math.max(0, r.gold - Math.round(loaded * 0.05));
  }

  if (r.isPlayer) {
    emit(ctx, 'taxSent', realmId, { gold: Math.round(loaded), province: destGeo.name }, 'info', { province: dest.province });
  }
  return courier.id;
}

/**
 * Called by the courier system when a tax caravan arrives: credit the treasury.
 *
 * Split out so the arrival path and the probe use the same code — a probe that reimplements the
 * credit would prove nothing about the game.
 */
export function arriveTax(ctx: SimContext, realmId: number, amount: number, dest: number): number {
  const credited = deliverTax(ctx, realmId, amount);
  if (credited > 0) {
    const g = ctx.geo.provinces[dest];
    emit(ctx, 'tax', realmId, { gold: credited, province: g?.name ?? '' }, 'good', { province: dest });
  }
  return credited;
}

/** How much tax this realm is sitting on, across every province. */
export function heldTax(ctx: SimContext, realmId: number): number {
  return heldTaxTotal(ctx, realmId);
}

/**
 * Monthly hook: run each settled city's pool to the capital after the collection interval.
 *
 * Assessment belongs to `monthlyEconomy`; this pass only moves money already assigned to a city.
 */
export function monthlyTax(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    if (!r.alive) continue;
    r.taxCaravanTimer = (r.taxCaravanTimer ?? 0) + 1;
    if (r.taxCaravanTimer < E.taxCaravanIntervalDays / 30) continue;
    r.taxCaravanTimer = 0;
    const cityIds = [...new Set(provincesHoldingTax(ctx, r.id).map((id) => taxCityId(ctx, id, r.id)).filter((id) => id >= 0))].sort((a, b) => a - b);
    for (const cityId of cityIds) dispatchTaxCaravan(ctx, r.id, false, cityId);
  }
}
