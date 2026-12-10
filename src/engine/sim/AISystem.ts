/** AI kingdoms: war declarations, campaign planning, assembly, recruitment, investment, edicts and diplomacy. */
import type { Army } from '../../shared/types/entities';
import type { PeaceTerms } from '../../shared/types/diplomacy';
import { BUILDING_IDS as BUILDINGS } from '../../data/buildings';
import type { BuildingId, Realm } from '../../shared/types/world';
import { raiseArmy, recruitUnits, setOrder, summonArmies, orderMove } from '../combat/ArmyManager';
import { armyPower, armyTotal } from '../combat/ArmyTemplate';
import { declareWar, findWar, proposePeace, proposeTreaty } from './DiplomacySystem';
import { collectTax, tryInvest } from './EconomySystem';
import { atWar, getRel, hasTreaty, isFriendly, realmProvinceIds, realmStrength } from './WorldState';
import type { SimContext } from './WorldState';
import { toggleEdict } from './VassalGovernance';
import { AI_BALANCE as AI } from '../content/balance/ai';

function enemiesOf(ctx: SimContext, r: Realm): number[] {
  const out = new Set<number>();
  for (const w of ctx.world.diplomacy.wars) {
    if (w.attackers.includes(r.id)) w.defenders.forEach((d) => out.add(d));
    if (w.defenders.includes(r.id)) w.attackers.forEach((d) => out.add(d));
  }
  return [...out];
}

function neighborRealms(ctx: SimContext, r: Realm): number[] {
  const set = new Set<number>();
  for (const p of ctx.world.provinces) {
    if (p.owner !== r.id) continue;
    for (const n of ctx.geo.provinces[p.id]!.neighbors) {
      const o = ctx.world.provinces[n]!.owner;
      if (o >= 0 && o !== r.id) set.add(o);
    }
  }
  return [...set];
}

function manageArmies(ctx: SimContext, r: Realm, enemies: number[]): void {
  const w = ctx.world;
  const mine = w.armies.filter((a) => a.owner === r.id);
  const field = mine.filter((a) => !a.isHero && a.battle < 0 && a.stance !== 'rout' && a.attachedTo < 0 && armyTotal(a) > 0);
  const hero = mine.find((a) => a.isHero);
  const capital = ctx.geo.provinces[r.capital]!;
  if (hero && hero.order.kind === 'none' && hero.battle < 0) setOrder(ctx, r.id, [hero.id], 'defend', r.capital, -1);
  // rebel suppression comes first: rebels have no realm (-1), so `enemies` never lists them and
  // without this no army ever retakes a rebel-held province (Phase 3.3: 98 provinces lost by y30)
  const rebelHeld = w.provinces.filter((p) => p.owner === r.id && p.controller !== r.id && !(p.controller >= 0 && isFriendly(w, r.id, p.controller)));
  if (rebelHeld.length) {
    const free = field.filter((a) => a.path.length === 0 && a.siege < 0 && a.order.kind !== 'besiege');
    const takers = Math.min(free.length, Math.max(1, Math.ceil(rebelHeld.length / AI.rebelPerArmy)));
    for (let i = 0; i < takers && i < free.length; i++) {
      const a = free.sort((x, y) => armyPower(y) - armyPower(x))[i]!;
      const ag = ctx.geo.provinces[a.lastProvince] ?? capital;
      const target = rebelHeld.sort((x, y) => Math.hypot(ctx.geo.provinces[x.id]!.x - ag.x, ctx.geo.provinces[x.id]!.z - ag.z) - Math.hypot(ctx.geo.provinces[y.id]!.x - ag.x, ctx.geo.provinces[y.id]!.z - ag.z))[i % rebelHeld.length]!;
      const tg = ctx.geo.provinces[target.id]!;
      setOrder(ctx, r.id, [a.id], 'besiege', target.id, -1);
      orderMove(ctx, r.id, [a.id], tg.x, tg.z, false, 'fastest');
      a.order = { kind: 'besiege', province: target.id, entity: -1, ax: tg.x, az: tg.z };
    }
  }
  if (enemies.length === 0) {
    for (const a of field) if (a.order.kind === 'none' || a.order.kind === 'besiege' || a.order.kind === 'hunt') {
      const owned = w.provinces.filter((p) => p.owner === r.id && ctx.geo.provinces[p.id]!.settlement !== 'none');
      const pick = owned.length ? owned[Math.floor(ctx.rng.next() * owned.length)]! : w.provinces[r.capital]!;
      setOrder(ctx, r.id, [a.id], ctx.rng.chance(0.5) ? 'patrol' : 'defend', pick.id, -1);
    }
    return;
  }
  // target: weakest nearby enemy province
  let target = -1;
  let best = 1e9;
  const anchor = field[0] ?? hero;
  const ax = anchor ? anchor.x : capital.x;
  const az = anchor ? anchor.z : capital.z;
  for (const p of w.provinces) {
    // the independent throne city is a prize for whoever reaches it first
    const neutral = p.owner < 0 && p.controller < 0;
    if (!neutral && (!enemies.includes(p.owner) || p.controller === r.id)) continue;
    const g = ctx.geo.provinces[p.id]!;
    const score = Math.hypot(g.x - ax, g.z - az) + p.garrison * 0.15 + (g.settlement === 'city' ? -30 : 0) + (neutral ? -60 : 0);
    if (score < best) {
      best = score;
      target = p.id;
    }
  }
  if (target < 0) return;
  // threat check: only enemy armies that can actually reach our capital in a few days count
  const myPower = field.reduce((s, a) => s + armyPower(a), 0);
  let enemyPower = 0;
  for (const e of w.armies) {
    if (!enemies.includes(e.owner) || e.battle >= 0) continue;
    if (Math.hypot(e.x - capital.x, e.z - capital.z) > AI.threatRadius) continue;
    enemyPower += armyPower(e);
  }
  const idle = field.filter((a) => a.path.length === 0 && a.siege < 0 && (a.order.kind === 'none' || a.order.kind === 'patrol' || a.order.kind === 'defend'));
  if (idle.length === 0) return;
  const lead = [...idle].sort((a, b) => armyPower(b) - armyPower(a))[0]!;
  if (myPower < enemyPower * AI.attackRatioDefault) {
    // outmatched: keep a share of the host on the offensive so wars can still progress
    const keep = Math.max(1, Math.floor(idle.length * AI.offensiveShare));
    const sorted = [...idle].sort((a, b) => armyPower(b) - armyPower(a));
    for (const a of sorted.slice(keep)) setOrder(ctx, r.id, [a.id], 'defend', r.capital, -1);
    idle.length = 0;
    idle.push(...sorted.slice(0, keep));
    if (idle.length === 0) return;
  }
  const tg = ctx.geo.provinces[target]!;
  if (idle.length > 1 && enemyPower > myPower * 0.5) {
    summonArmies(ctx, r.id, lead.id, idle.filter((a) => a.id !== lead.id).map((a) => a.id));
  }
  setOrder(ctx, r.id, [lead.id], 'besiege', target, -1);
  orderMove(ctx, r.id, [lead.id], tg.x, tg.z, false, 'fastest');
  lead.order = { kind: 'besiege', province: target, entity: -1, ax: tg.x, az: tg.z };
  if (idle.length === 1 || enemyPower <= myPower * 0.5) {
    for (const a of idle) {
      if (a.id === lead.id) continue;
      const other = w.provinces.find((p) => enemies.includes(p.owner) && p.controller !== r.id && p.id !== target);
      if (other) {
        const og = ctx.geo.provinces[other.id]!;
        setOrder(ctx, r.id, [a.id], 'besiege', other.id, -1);
        orderMove(ctx, r.id, [a.id], og.x, og.z, false, 'fastest');
        a.order = { kind: 'besiege', province: other.id, entity: -1, ax: og.x, az: og.z };
      }
    }
  }
}

function peaceLogic(ctx: SimContext, r: Realm): void {
  const w = ctx.world;
  for (const war of [...w.diplomacy.wars]) {
    if (!war.attackers.includes(r.id) && !war.defenders.includes(r.id)) continue;
    const isAtt = war.attackers.includes(r.id);
    const enemyLead = isAtt ? war.leaderD : war.leaderA;
    if ((isAtt ? war.leaderA : war.leaderD) !== r.id) continue;
    const ws = isAtt ? war.warscore : -war.warscore;
    const age = w.tick - war.started;
    // Phase 3.3: never end a war early unless it is decisively won or lost — otherwise peace
    // interrupts sieges mid-progress and no province ever changes hands.
    const decisive = ws >= AI.peaceWarscoreHigh || ws <= AI.peaceWarscoreLow;
    const wanting = ws < AI.peaceWarscoreLow || r.warExhaustion > AI.peaceExhaustion || age > AI.peaceMaxWarTicks || ws > AI.peaceWarscoreHigh;
    if (wanting && (decisive || age > AI.peaceMinWarTicks)) {
      if (w.diplomacy.offers.some((o) => o.from === r.id && o.action === 'proposePeace')) continue;
      const terms: PeaceTerms = { provinces: [], tribute: 0, vassalize: false };
      if (ws > 15) {
        let budget = ws * AI.peaceBudgetPerScore;
        const cand = w.provinces.filter((p) => p.owner === enemyLead && p.controller === r.id).sort((a, b) => b.prosperity - a.prosperity);
        for (const p of cand) {
          const cost = ctx.geo.provinces[p.id]!.settlement === 'city' ? 20 : 12;
          if (budget >= cost) {
            terms.provinces.push(p.id);
            budget -= cost;
          }
        }
        // a decisive winner also takes the enemy province that borders its own land, even if it
        // never occupied it — this is how a won war actually changes the map
        if (ws >= AI.peaceWarscoreHigh) {
          const mine = new Set(realmProvinceIds(w, r.id));
          const border = w.provinces
            .filter((p) => p.owner === enemyLead && !terms.provinces.includes(p.id) && ctx.geo.provinces[p.id]!.neighbors.some((n) => mine.has(n)))
            .sort((a, b) => b.prosperity - a.prosperity);
          for (const p of border) {
            const city = ctx.geo.provinces[p.id]!.settlement === 'city';
            const cost = city ? AI.peaceCostBorderCity : AI.peaceCostBorderVillage;
            if (budget >= cost) {
              terms.provinces.push(p.id);
              budget -= cost;
            }
            if (terms.provinces.length >= AI.peaceMaxBorderClaims) break;
          }
        }
      } else if (ws < AI.peaceWarscoreLow) terms.tribute = -Math.min(150, Math.max(0, r.gold) * AI.peaceTributeFraction);
      proposePeace(ctx, r.id, enemyLead, terms);
    }
  }
}

function think(ctx: SimContext, r: Realm): void {
  const w = ctx.world;
  const enemies = enemiesOf(ctx, r);
  const day = w.tick / 10;
  // war declaration
  if (enemies.length === 0 && day > AI.warGraceDays && ctx.rng.chance(AI.warChanceBase + r.ai.aggression * AI.warChancePerAggression)) {
    const my = realmStrength(w, r.id);
    // aggressive rulers accept a worse force ratio; merchants only strike the weak
    const base = r.ai.personality === 'defensive' ? AI.attackRatioDefensive : AI.attackRatioDefault;
    const gate = r.ai.personality === 'merchant' ? AI.merchantAttackRatio : base + r.ai.aggression * AI.aggressionRatioBonus;
    let best = -1;
    let bs = 1e9;
    for (const o of neighborRealms(ctx, r)) {
      const O = w.realms[o]!;
      if (!O.alive || hasTreaty(w, 'truce', r.id, o) || isFriendly(w, r.id, o) || hasTreaty(w, 'nap', r.id, o)) continue;
      if ((o === w.playerRealm || O.isPlayer) && day < AI.playerGraceDays) continue;
      const ratio = realmStrength(w, o) / Math.max(1, my);
      // the throne holder is everyone's rival — otherwise a realm parks on the free city uncontested
      const throne = w.throneHolder === o ? AI.throneRivalryBonus : 0;
      const score = ratio - (getRel(w, r.id, o) < AI.rivalryRelation ? AI.rivalryBonus : 0) - throne - r.ai.aggression * AI.aggressionTargetWeight;
      if (ratio < gate && score < bs) {
        bs = score;
        best = o;
      }
    }
    if (best >= 0) declareWar(ctx, r.id, best);
  }
  // Divan setup: every realm automates its council once it can afford one (Phase 3.5)
  if (r.divan && r.divan.province >= 0) {
    r.divan.autoTax = AI.divanAutoTax;
    r.divan.autoBuild = AI.divanAutoBuild;
    r.divan.autoRecruit = AI.divanAutoRecruit;
    r.divan.budgetReserve = AI.divanBudgetReserve;
    if (r.divan.focus === 'balanced' && day > AI.warGraceDays) {
      r.divan.focus =
        r.ai.personality === 'merchant'
          ? AI.divanFocusMerchant
          : r.ai.personality === 'defensive'
            ? AI.divanFocusDefensive
            : AI.divanFocusExpansionist;
    }
  }
  // manual taxation for the rest (calm, wealthy provinces), so revenue is not purely automatic
  if (r.gold < AI.raiseMinGold * AI.manualTaxShare && ctx.rng.chance(0.5)) {
    const calm = w.provinces.filter((p) => p.owner === r.id && p.controller === r.id && p.taxHeat < 30 && p.unrest < 40 && p.prosperity > 40);
    const pick = calm[Math.floor(ctx.rng.next() * calm.length)];
    if (pick) collectTax(ctx, r.id, pick.id, false);
  }
  peaceLogic(ctx, r);
  manageArmies(ctx, r, enemies);
  // recruitment: demand scales with war and with surplus treasury (Phase 3.1)
  const field = w.armies.filter((a) => a.owner === r.id && !a.isHero);
  const peaceDemand = AI.armyBase + Math.floor(r.provinceCount / AI.armyPerProvinces);
  const warDemand = AI.armyWarBase + Math.floor(r.provinceCount / AI.armyPerProvincesWar);
  const monthly = Math.max(50, r.income);
  const surplusArmies = r.gold > monthly * AI.surplusGoldMonths ? 1 : 0;
  const want = (enemies.length ? warDemand + AI.armyWarBonus : peaceDemand) + surplusArmies;
  const cities = w.provinces.filter((p) => p.owner === r.id && p.controller === r.id && ctx.geo.provinces[p.id]!.settlement === 'city' && p.siegeId < 0);
  if (field.length < want && cities.length && r.gold > AI.raiseMinGold && r.manpower > AI.raiseMinManpower) {
    const p = cities[Math.floor(ctx.rng.next() * cities.length)]!;
    raiseArmy(ctx, r.id, p.id, AI.raiseScaleMin + ctx.rng.next() * AI.raiseScaleSpread);
  } else if (
    cities.length &&
    field.length &&
    r.gold > Math.max(AI.raiseMinGold, monthly * AI.surplusGoldMonths) &&
    r.manpower > r.manpowerMax * AI.reinforceManpowerReserve
  ) {
    // reinforce existing regiments towards manpower capacity instead of hoarding gold
    const troops = field.reduce((sum, a) => sum + armyTotal(a), 0);
    if (troops < r.manpowerMax * AI.reinforceBelowRatio) {
      // grow the closest field army instead of creating a new one per batch
      const target = [...field].sort((a, b) => armyTotal(b) - armyTotal(a))[0]!;
      const p = Math.max(0, target.lastProvince);
      const prov = w.provinces[p];
      if (prov && prov.owner === r.id && prov.controller === r.id) {
        recruitUnits(ctx, r.id, p, 'spear', AI.reinforceBatch, target.id);
      }
    }
  }
  // investment
  if (r.gold > AI.investMinGold && ctx.rng.chance(AI.investChance)) {
    const owned = w.provinces.filter((p) => p.owner === r.id && p.prosperity > 40);
    if (owned.length) {
      const p = owned[Math.floor(ctx.rng.next() * owned.length)]!;
      let best: BuildingId = 'irrigation';
      let bl = 9;
      for (const b of BUILDINGS) if (p.buildings[b] < bl) {
        bl = p.buildings[b];
        best = b;
      }
      tryInvest(ctx, r.id, p.id, best, 'vassal', false);
    }
  }
  // edicts
  const hasLevy = r.edicts.some((e) => e.id === 'levy');
  if (enemies.length && !hasLevy && r.gold > 300) toggleEdict(ctx, r.id, 'levy', true);
  else if (!enemies.length && hasLevy) toggleEdict(ctx, r.id, 'levy', false);
  // diplomacy
  if (ctx.rng.chance(AI.offerChance)) {
    const others = w.realms.filter((o) => o.alive && o.id !== r.id && !atWar(w, r.id, o.id));
    if (others.length) {
      const o = others[Math.floor(ctx.rng.next() * others.length)]!;
      const kind = r.ai.personality === 'merchant' ? 'trade' : ctx.rng.chance(0.4) ? 'alliance' : ctx.rng.chance(0.5) ? 'nap' : 'trade';
      if (getRel(w, r.id, o.id) > 0 && !hasTreaty(w, kind, r.id, o.id)) proposeTreaty(ctx, kind, r.id, o.id);
    }
  }
}

export function tickAI(ctx: SimContext): void {
  const w = ctx.world;
  for (const r of w.realms) {
    if (!r.alive || r.isPlayer || w.tick < r.ai.nextThink) continue;
    r.ai.nextThink = w.tick + ctx.rng.int(AI.thinkTicksMin, AI.thinkTicksMax);
    think(ctx, r);
  }
}

export function aiHasWar(ctx: SimContext, id: number): boolean {
  return !!findWar(ctx, id, id) || enemiesOf(ctx, ctx.world.realms[id]!).length > 0;
}

export type { Army };
