/**
 * The treasury loop: tax is assessed in the provinces, carried by a caravan, and credited on arrival.
 *
 * Before this module, `collectTax` wrote straight into `realm.gold`, so the caravan on the map was
 * decoration — the money had already been spent before the wagon left. Now a province holds its tax
 * until a caravan loads it, and the treasury only grows when that caravan arrives.
 *
 * Where a caravan goes (the player's rule):
 *   1. the capital, if the realm still holds and controls it
 *   2. otherwise the province the ruler is standing in
 *   3. otherwise the nearest province the realm still controls
 *   4. otherwise nothing can be delivered — the tax stays held
 */
import type { SimContext } from './WorldState';
import { emit } from './WorldState';
import { ECONOMY_BALANCE as E } from '../content/balance/economy';
import { deliverTax, heldTaxTotal, loadTax } from './EconomySystem';
import { sendCourier } from './CourierSystem';

/** Why a caravan is going where it is going. The UI shows this, so a detour is never unexplained. */
export type TaxRouteReason = 'capital' | 'ruler' | 'nearest' | 'none';

export interface TaxDestination {
  province: number;
  reason: TaxRouteReason;
}

/**
 * Pick where this realm's tax should be delivered.
 *
 * Returns `{ province: -1, reason: 'none' }` when the realm controls nothing — the caller must not
 * dispatch a caravan to nowhere.
 */
export function taxDestination(ctx: SimContext, realmId: number): TaxDestination {
  const w = ctx.world;
  const r = w.realms[realmId];
  if (!r || !r.alive) return { province: -1, reason: 'none' };

  const usable = (id: number): boolean => {
    const p = w.provinces[id];
    if (!p || p.owner !== realmId || p.controller !== realmId) return false;
    // A besieged province cannot receive a delivery: the wagon would drive into the siege lines.
    return p.siegeId < 0;
  };

  // 1. the capital
  if (r.capital >= 0 && usable(r.capital)) return { province: r.capital, reason: 'capital' };

  // 2. wherever the ruler is standing — the realm's ruler is a Character on the realm itself
  const king = r.ruler;
  if (king && king.province >= 0 && usable(king.province)) return { province: king.province, reason: 'ruler' };

  // 3. the nearest province still under control
  let best = -1;
  let bestDist = Infinity;
  const from = ctx.geo.provinces[r.capital >= 0 ? r.capital : 0];
  if (from) {
    for (const p of w.provinces) {
      if (!usable(p.id)) continue;
      const g = ctx.geo.provinces[p.id];
      if (!g) continue;
      const d = Math.hypot(g.x - from.x, g.z - from.z);
      if (d < bestDist) {
        bestDist = d;
        best = p.id;
      }
    }
  }
  if (best >= 0) return { province: best, reason: 'nearest' };

  return { province: -1, reason: 'none' };
}

/** Provinces that are holding tax for this realm and are safe to load from. */
export function provincesHoldingTax(ctx: SimContext, realmId: number): number[] {
  const out: number[] = [];
  for (const p of ctx.world.provinces) {
    if (p.owner !== realmId || p.controller !== realmId) continue;
    if (p.heldTax < 1) continue;
    if (p.siegeId >= 0) continue;
    out.push(p.id);
  }
  return out;
}

/**
 * Send one caravan if the realm has enough held tax to be worth a wagon.
 *
 * Returns the courier id, or -1 when there was nothing to send. The caller is `monthlyTax` (on the
 * interval) or the player pressing "send now".
 */
export function dispatchTaxCaravan(ctx: SimContext, realmId: number, expedite = false): number {
  const w = ctx.world;
  const r = w.realms[realmId];
  if (!r) return -1;

  const dest = taxDestination(ctx, realmId);
  if (dest.province < 0) return -1;

  // The destination may also be a source: tax held *at* the capital would otherwise sit there for
  // ever, because a caravan to the capital excludes the capital from its own pick-up list. Loading it
  // means the wagon collects on the way in — still delayed, never instant.
  const sources = provincesHoldingTax(ctx, realmId);
  if (sources.length === 0) return -1;

  // Snapshot exactly what each province held so a failed dispatch can be undone without drift.
  const snapshot = sources.map((id) => w.provinces[id]!.heldTax);
  const loaded = loadTax(ctx, realmId, sources, 1);
  const restore = (): void => {
    sources.forEach((id, i) => {
      const p = w.provinces[id];
      if (p) p.heldTax = snapshot[i]!;
    });
  };
  if (loaded < E.taxCaravanMinLoad) {
    // Too little to justify a wagon: put it back so nothing is silently lost to rounding.
    restore();
    return -1;
  }

  // Start the wagon at the source furthest from the destination, so it actually covers ground.
  const to0 = ctx.geo.provinces[dest.province];
  let origin = sources[0]!;
  let far = -1;
  for (const id of sources) {
    const g = ctx.geo.provinces[id];
    if (!g || !to0) continue;
    const d = Math.hypot(g.x - to0.x, g.z - to0.z);
    if (d > far) {
      far = d;
      origin = id;
    }
  }
  const to = ctx.geo.provinces[dest.province];
  if (!to) return -1;

  // Reuse the real courier factory rather than hand-building a Courier: it computes the path, the
  // season-aware ETA and the risk grid. The cargo is already loaded, so `gold` here is carried, not
  // deducted from the treasury — that is the one difference from a player-ordered shipment.
  const courier = sendCourier(
    ctx,
    realmId,
    { kind: 'tax', from: origin, to: dest.province, gold: 0, manpower: 0, armyId: -1, mode: expedite ? 'fastest' : 'safest', invest: '' },
    true,
  );
  if (!courier) {
    // The route was unreachable: put the load back exactly so it is not lost to a failed dispatch.
    restore();
    return -1;
  }
  courier.gold = loaded;
  courier.taxFrom = sources;
  if (expedite) {
    // The express run is faster and costs a fee; the fee is taken from the treasury, not the cargo.
    courier.speed = E.taxCaravanSpeed * E.taxCaravanExpediteMul;
    r.gold = Math.max(0, r.gold - Math.round(loaded * 0.05));
  }

  if (r.isPlayer) {
    emit(ctx, 'taxSent', realmId, { gold: Math.round(loaded), province: to0?.name ?? '' }, 'info', { province: dest.province });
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
 * Monthly hook: send a caravan when the interval has elapsed.
 *
 * Assessment itself happens in `monthlyEconomy` (it owns the realm-wide pass); this only decides
 * when to move the money, which is what keeps the map from filling with a wagon per province per
 * month.
 */
export function monthlyTax(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    if (!r.alive) continue;
    r.taxCaravanTimer = (r.taxCaravanTimer ?? 0) + 1;
    if (r.taxCaravanTimer < E.taxCaravanIntervalDays / 30) continue;
    r.taxCaravanTimer = 0;
    dispatchTaxCaravan(ctx, r.id);
  }
}
