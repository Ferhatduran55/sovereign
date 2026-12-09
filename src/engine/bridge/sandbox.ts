/** Applies developer sandbox operations to an already initialized simulation. */
import { DAYS_PER_YEAR, SEASONS } from '../../shared/types/world';
import type { SandboxOp } from '../../shared/types/protocol';
import { clamp } from '../../shared/util/math';
import { buildArmy } from '../combat/ArmyTemplate';
import { declareWar, endWar, findWar } from '../sim/DiplomacySystem';
import { recalcRealms } from '../sim/EconomySystem';
import { newId } from '../sim/WorldState';
import type { SimContext } from '../sim/WorldState';

export function sandboxOp(c: SimContext, op: SandboxOp): void {
  const w = c.world;
  if (!w.sandbox.enabled) return;
  const me = w.realms[w.playerRealm]!;
  switch (op.op) {
    case 'addGold': me.gold += op.amount; break;
    case 'addManpower': me.manpower = Math.min(me.manpowerMax * 3, me.manpower + op.amount); break;
    case 'spawnArmy': {
      const r = w.realms[op.realm];
      if (!r) break;
      const type = op.unit;
      const a = buildArmy(newId(w), op.realm, r.ruler.name, op.x, op.z, [{ id: newId(w), type, count: op.count, maxCount: op.count, line: type === 'archer' || type === 'siege' ? 'rear' : 'center', xp: 0.2 }], { name: r.ruler.name, title: 'marshal', skill: 5 });
      if (c.pf.isWalkable(op.x, op.z)) w.armies.push(a);
      break;
    }
    case 'toggleFog': w.sandbox.fogOfWar = op.value; break;
    case 'editProvince': {
      const p = w.provinces[op.id];
      if (!p) break;
      if (op.prosperity !== undefined) p.prosperity = clamp(op.prosperity, 0, 100);
      if (op.loyalty !== undefined) p.loyalty = clamp(op.loyalty, 0, 100);
      if (op.owner !== undefined && w.realms[op.owner]) {
        p.owner = op.owner;
        p.controller = op.owner;
        p.siegeId = -1;
      }
      break;
    }
    case 'buff': w.sandbox[op.key] = clamp(op.value, 0.1, 10); break;
    case 'weather': {
      const rw = w.weather[op.region];
      if (rw) {
        rw.kind = op.kind;
        rw.until = w.tick + 400;
      }
      break;
    }
    case 'season': {
      const yearStart = Math.floor(w.tick / (DAYS_PER_YEAR * 10)) * DAYS_PER_YEAR * 10;
      w.tick = yearStart + SEASONS.indexOf(op.season) * 900;
      break;
    }
    case 'treaty': {
      if (op.a === op.b || !w.realms[op.a] || !w.realms[op.b]) break;
      if (op.kind === 'war') declareWar(c, op.a, op.b);
      else if (op.kind === 'peace') {
        const war = findWar(c, op.a, op.b);
        if (war) endWar(c, war, null, op.a, op.b);
      } else {
        w.diplomacy.treaties = w.diplomacy.treaties.filter((t) => !(t.kind === op.kind && ((t.a === op.a && t.b === op.b) || (t.a === op.b && t.b === op.a))));
        w.diplomacy.treaties.push({ id: w.diplomacy.nextId++, kind: op.kind, a: op.a, b: op.b, since: w.tick, until: -1 });
      }
      break;
    }
  }
  recalcRealms(c);
}
