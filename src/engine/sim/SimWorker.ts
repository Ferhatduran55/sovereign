/**
 * SimWorker: headless deterministic simulation at 10 TPS with delta-state messaging,
 * save/load serialization and sandbox hooks. Bundled as an inline Web Worker.
 */
import type { SandboxOp, Command, DeltaPacket, SaveGame, WorkerMessage } from '../../shared/types/protocol';
import type { Army } from '../../shared/types/entities';
import { SEASONS, DAYS_PER_YEAR } from '../../shared/types/world';
import { Rng, clamp, hashString } from '../../shared/util/math';
import { generateWorld, toPacket } from '../map/WorldGenerator';
import type { WorldGeometry } from '../map/WorldGenerator';
import { setActiveHeightfield } from '../map/TerrainHeightfield';
import { WORLD_VERSION, checkVictory, createWorldState, emit, newId } from './WorldState';
import { migrateSave } from '../../shared/save/migrate';
import type { SimContext, WorldState } from './WorldState';
import { collectTax, dailyEconomy, governorInvestments, monthlyEconomy, recalcRealms, tryInvest, buildingCost } from './EconomySystem';
import { dailySupply, monthlySupply } from './SupplySystem';
import { dailyGovernance, monthlyGovernance, appointGovernor, toggleEdict, establishDivan, setDivanDirective, monthlyDivan } from './VassalGovernance';
import { constructBridge, constructRoad, migrateVillage } from './SettlementSystem';
import { answerOffer, checkRealmDeath, dailyDiplomacy, declareWar, endWar, findWar, handleDiplomacy, monthlyDiplomacy } from './DiplomacySystem';
import { monthlyDynasty, seasonTransition, updateWeather } from './DynastySystem';
import { sendCourier, tickCouriers } from './CourierSystem';
import { tickAI } from './AISystem';
import {
  assignCorps, balanceArmy, dailyArmies, detachArmies, lockArmies, mergeArmies, monthlyArmies, moveSlot, orderMove, orderStop, raiseArmy,
  recruitUnits, setArmyPreset, setOrder, setStance, splitArmy, summonArmies, tickArmies,
} from '../combat/ArmyManager';
import { buildArmy } from '../combat/ArmyTemplate';
import { validateDefinitions } from '../../data/registry';
import '../../data/units';
import '../../data/cultures';
import '../../data/buildings';
import '../../data/edicts';
import '../../data/doctrines';
import { tickCombat } from '../combat/CombatResolver';
import { chooseDoctrine, openCouncil } from '../combat/WarCouncil';

const scope = self as unknown as { postMessage: (m: WorkerMessage, t?: Transferable[]) => void; onmessage: ((e: MessageEvent<Command>) => void) | null };
const post = (m: WorkerMessage, t: Transferable[] = []): void => scope.postMessage(m, t);

let ctx: SimContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

class Track<T extends { id: number }> {
  private prev = new Map<number, string>();
  diff(items: T[], force: boolean): { changed: T[]; removed: number[] } {
    const seen = new Set<number>();
    const changed: T[] = [];
    for (const it of items) {
      seen.add(it.id);
      const s = JSON.stringify(it);
      if (force || this.prev.get(it.id) !== s) {
        this.prev.set(it.id, s);
        changed.push(it);
      }
    }
    const removed: number[] = [];
    for (const id of [...this.prev.keys()]) {
      if (!seen.has(id)) {
        removed.push(id);
        this.prev.delete(id);
      }
    }
    return { changed, removed };
  }
  reset(): void {
    this.prev.clear();
  }
}
const tRealms = new Track<WorldState['realms'][number]>();
const tProv = new Track<WorldState['provinces'][number]>();
const tArmies = new Track<WorldState['armies'][number]>();
const tCour = new Track<WorldState['couriers'][number]>();
const tSieges = new Track<WorldState['sieges'][number]>();
const tBattles = new Track<WorldState['battles'][number]>();
const tCorps = new Track<WorldState['corps'][number]>();
let lastWeather = '';
let lastDiplo = '';
let lastEvent = 0;
let lastTick = -1;
let lastVictory = '';
let lastSandbox = '';
let lastSnapLen = 0;
let lastDynRoads = 0;
let lastDynBridges = 0;
let lastSettlementChanges = 0;

function resetTracking(): void {
  [tRealms, tProv, tArmies, tCour, tSieges, tBattles, tCorps].forEach((t) => t.reset());
  lastWeather = '';
  lastDiplo = '';
  lastEvent = 0;
  lastTick = -1;
  lastVictory = '';
  lastSandbox = '';
  lastSnapLen = 0;
  lastDynRoads = 0;
  lastDynBridges = 0;
  lastSettlementChanges = 0;
}

function buildDelta(full: boolean): DeltaPacket | null {
  if (!ctx) return null;
  const w = ctx.world;
  const slow = full || w.tick % 5 === 0 || w.paused;
  const realms = slow ? tRealms.diff(w.realms, full) : { changed: [], removed: [] };
  const provs = slow ? tProv.diff(w.provinces, full) : { changed: [], removed: [] };
  const armies = tArmies.diff(w.armies, full);
  const cour = tCour.diff(w.couriers, full);
  const sieges = tSieges.diff(w.sieges, full);
  const battles = tBattles.diff(w.battles, full);
  const corps = tCorps.diff(w.corps, full);
  const wj = JSON.stringify(w.weather);
  const weather = full || wj !== lastWeather ? w.weather : null;
  lastWeather = wj;
  let diplomacy = null;
  if (slow) {
    const dj = JSON.stringify(w.diplomacy);
    if (full || dj !== lastDiplo) diplomacy = w.diplomacy;
    lastDiplo = dj;
  }
  const events = w.log.filter((e) => e.id > lastEvent);
  if (events.length) lastEvent = events[events.length - 1]!.id;
  const vj = JSON.stringify(w.victory);
  const victory = full || vj !== lastVictory ? w.victory : null;
  lastVictory = vj;
  const sj = JSON.stringify(w.sandbox);
  const sandbox = full || sj !== lastSandbox ? w.sandbox : null;
  lastSandbox = sj;
  const snapshots = full || w.snapshots.length !== lastSnapLen ? w.snapshots : null;
  lastSnapLen = w.snapshots.length;
  const dynamicRoads = full || w.dynamicRoads.length !== lastDynRoads ? w.dynamicRoads : null;
  lastDynRoads = w.dynamicRoads.length;
  const dynamicBridges = full || w.dynamicBridges.length !== lastDynBridges ? w.dynamicBridges : null;
  lastDynBridges = w.dynamicBridges.length;
  const settlementChanges = full || w.settlementChanges.length !== lastSettlementChanges ? w.settlementChanges : null;
  lastSettlementChanges = w.settlementChanges.length;
  const nothing =
    !full && lastTick === w.tick && !realms.changed.length && !provs.changed.length && !armies.changed.length && !armies.removed.length && !cour.changed.length && !cour.removed.length &&
    !sieges.changed.length && !sieges.removed.length && !battles.changed.length && !battles.removed.length && !corps.changed.length && !corps.removed.length && !weather && !diplomacy &&
    !events.length && !victory && !sandbox && !dynamicRoads && !dynamicBridges && !settlementChanges;
  lastTick = w.tick;
  if (nothing) return null;
  return {
    full, tick: w.tick, speed: w.speed, paused: w.paused,
    realms: realms.changed, provinces: provs.changed,
    armies: armies.changed, armiesRemoved: armies.removed,
    couriers: cour.changed, couriersRemoved: cour.removed,
    sieges: sieges.changed, siegesRemoved: sieges.removed,
    battles: battles.changed, battlesRemoved: battles.removed,
    corps: corps.changed, corpsRemoved: corps.removed,
    weather, diplomacy, events, victory, sandbox,
    playerRealm: w.playerRealm, throneProvince: w.throneProvince,
    config: full ? w.config : null, snapshots, terrainMods: w.terrainMods.length,
    dynamicRoads, dynamicBridges, settlementChanges,
  };
}

function flush(full = false): void {
  const d = buildDelta(full);
  if (d) post({ type: 'delta', packet: d });
}

function daily(c: SimContext): void {
  const w = c.world;
  updateWeather(c);
  seasonTransition(c);
  dailyEconomy(c);
  dailySupply(c);
  dailyGovernance(c);
  dailyDiplomacy(c);
  dailyArmies(c);
  tickAI(c);
  checkVictory(c);
  if (w.victory && !w.paused) w.paused = true;
  const day = Math.floor(w.tick / 10);
  if (day % 30 === 0) {
    monthlyEconomy(c);
    governorInvestments(c);
    monthlySupply(c);
    monthlyGovernance(c);
    monthlyDivan(c);
    monthlyDynasty(c);
    monthlyDiplomacy(c);
    monthlyArmies(c);
    recalcRealms(c);
    checkRealmDeath(c);
  }
  if (day % 90 === 0 && day > 0) {
    let s = '';
    for (const p of w.provinces) s += String.fromCharCode(65 + p.owner + 1);
    w.snapshots.push({ tick: w.tick, owners: s });
  }
}

function step(c: SimContext): void {
  const w = c.world;
  w.tick++;
  tickArmies(c);
  tickCombat(c);
  tickCouriers(c);
  if (w.tick % 10 === 0) daily(c);
}

function loop(): void {
  if (!ctx) return;
  const w = ctx.world;
  if (!w.paused && !w.victory) {
    const steps = clamp(Math.round(w.speed), 1, 5);
    for (let i = 0; i < steps; i++) step(ctx);
  }
  flush();
}

function copyGeometry(geo: WorldGeometry): { packet: ReturnType<typeof toPacket>; transfer: Transferable[] } {
  const pk = toPacket(geo);
  const hf = {
    ...pk.hf,
    heights: pk.hf.heights.slice(),
    moisture: pk.hf.moisture.slice(),
    forest: pk.hf.forest.slice(),
    waterSurface: pk.hf.waterSurface.slice(),
    flowX: pk.hf.flowX.slice(),
    flowZ: pk.hf.flowZ.slice(),
  };
  const raster = pk.raster.slice();
  return { packet: { ...pk, hf, raster }, transfer: [hf.heights.buffer, hf.moisture.buffer, hf.forest.buffer, hf.waterSurface.buffer, hf.flowX.buffer, hf.flowZ.buffer, raster.buffer] };
}

function boot(config: SaveGame['config'], save: SaveGame | null): void {
  validateDefinitions(import.meta.env?.DEV ?? false);
  const seed = hashString(config.seed);
  const geo = generateWorld(
    {
      seed,
      provinceCount: config.provinceCount,
      cityCount: config.cityCount,
      villagesPerCity: config.villagesPerCity,
      realmCount: config.rivals + 1,
      worldType: config.worldType,
      waterRatio: config.waterRatio,
      riverDensity: config.riverDensity,
      lakeDensity: config.lakeDensity,
      provinceScale: config.provinceScale,
      playerCulture: config.culture,
    },
    (stage, pct) => post({ type: 'progress', stage, pct }),
  );
  setActiveHeightfield(geo.hf);
  let world: WorldState;
  if (save) {
    if (save.checksum !== geo.checksum) post({ type: 'error', message: 'checksum' });
    world = save.world;
    if (!world.dynamicRoads) world.dynamicRoads = [];
    if (!world.dynamicBridges) world.dynamicBridges = [];
    if (!world.settlementChanges) world.settlementChanges = [];
  } else world = createWorldState(config, geo, seed);
  const rng = new Rng(world.rngState);
  ctx = { world, geo, rng, pf: geo.pathfinder, riskCache: new Map() };
  for (const m of world.terrainMods) ctx.pf.applyMod(m);
  for (const r of world.dynamicRoads) ctx.pf.markRoad(r.points, r.major);
  for (const b of world.dynamicBridges) ctx.pf.markBridge(b.x, b.z, b.length * 0.5 + 10);
  for (const ch of world.settlementChanges) {
    const gp = geo.provinces[ch.id];
    if (gp) {
      gp.settlement = ch.settlement;
      gp.x = ch.x;
      gp.z = ch.z;
      if (ch.name) gp.name = ch.name;
    }
  }
  if (!save) {
    recalcRealms(ctx);
    for (const r of world.realms) r.manpower = Math.round(r.manpowerMax * 0.6);
    world.paused = true;
  }
  resetTracking();
  const g = copyGeometry(geo);
  post({ type: 'geometry', packet: g.packet }, g.transfer);
  flush(true);
  if (!timer) timer = setInterval(loop, 100);
}

function heroNear(c: SimContext, realm: number, provId: number): Army | undefined {
  const r = c.world.realms[realm];
  const g = c.geo.provinces[provId];
  if (!r || !g) return undefined;
  const hero = c.world.armies.find((a) => a.id === r.heroArmyId);
  return hero && Math.hypot(hero.x - g.x, hero.z - g.z) < 45 ? hero : undefined;
}

function heroOriginProvince(c: SimContext, realm: number): number {
  const r = c.world.realms[realm];
  if (!r) return 0;
  const hero = c.world.armies.find((a) => a.id === r.heroArmyId);
  return hero && hero.lastProvince >= 0 ? hero.lastProvince : r.capital;
}

function sandboxOp(c: SimContext, op: SandboxOp): void {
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

function handle(cmd: Command): void {
  if (cmd.type === 'init') {
    boot(cmd.config, null);
    return;
  }
  if (cmd.type === 'load') {
    // upgrade instead of rejecting: a v3 save has no `world.councils`, a v2 save predates the
    // WorldState type split. Migration is deterministic, so a migrated save keeps simulating
    // exactly like the original process did.
    let save = cmd.save;
    try {
      save = migrateSave(cmd.save).save;
      if (save.world.version < WORLD_VERSION) save.world.version = WORLD_VERSION;
    } catch {
      post({ type: 'error', message: 'version' });
      return;
    }
    boot(save.config, save);
    return;
  }
  const c = ctx;
  if (!c) return;
  const w = c.world;
  const me = w.playerRealm;
  switch (cmd.type) {
    case 'setSpeed': w.speed = clamp(Math.round(cmd.speed), 1, 5); break;
    case 'setPaused': if (!w.victory) w.paused = cmd.paused; break;
    case 'move': orderMove(c, me, cmd.ids, cmd.x, cmd.z, cmd.append, cmd.mode); break;
    case 'stop': orderStop(c, me, cmd.ids); break;
    case 'stance': setStance(c, me, cmd.ids, cmd.stance); break;
    case 'order': setOrder(c, me, cmd.ids, cmd.kind, cmd.province, cmd.entity); break;
    case 'merge': mergeArmies(c, me, cmd.ids); break;
    case 'split': splitArmy(c, me, cmd.id, cmd.slotIds); break;
    case 'preset': setArmyPreset(c, me, cmd.id, cmd.preset); break;
    case 'autoBalance': balanceArmy(c, me, cmd.id); break;
    case 'moveSlot': moveSlot(c, me, cmd.id, cmd.slotId, cmd.line); break;
    case 'lock': lockArmies(c, me, cmd.ids, cmd.locked); break;
    case 'corps': assignCorps(c, me, cmd.key, cmd.ids); break;
    case 'recruit': {
      if (heroNear(c, me, cmd.province)) recruitUnits(c, me, cmd.province, cmd.unit, cmd.count);
      else sendCourier(c, me, { kind: 'order', from: heroOriginProvince(c, me), to: cmd.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: `cmd:recruit:${cmd.unit}:${cmd.count}` });
      break;
    }
    case 'raiseArmy': {
      if (heroNear(c, me, cmd.province)) raiseArmy(c, me, cmd.province);
      else sendCourier(c, me, { kind: 'order', from: heroOriginProvince(c, me), to: cmd.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: 'cmd:raiseArmy' });
      break;
    }
    case 'summon': summonArmies(c, me, cmd.leadId, cmd.ids); break;
    case 'detach': detachArmies(c, me, cmd.ids); break;
    case 'courier': sendCourier(c, me, { kind: cmd.kind, from: cmd.from, to: cmd.to, gold: cmd.gold, manpower: cmd.manpower, armyId: cmd.armyId, mode: cmd.mode, invest: cmd.invest }); break;
    case 'courierBundle': sendCourier(c, me, { kind: 'order', from: cmd.from, to: cmd.to, gold: 0, manpower: 0, armyId: -1, mode: cmd.mode, invest: '', tasks: cmd.tasks }); break;
    case 'establishDivan': {
      if (heroNear(c, me, cmd.province)) establishDivan(c, me, cmd.province);
      else sendCourier(c, me, { kind: 'order', from: heroOriginProvince(c, me), to: cmd.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'moveDivan' }] });
      break;
    }
    case 'setDivanDirective': {
      const r = w.realms[me];
      const dProv = r && r.divan.province >= 0 ? r.divan.province : r?.capital ?? 0;
      if (heroNear(c, me, dProv)) setDivanDirective(c, me, cmd.focus, cmd.autoTax, cmd.autoBuild, cmd.autoRecruit, cmd.budgetReserve);
      else sendCourier(c, me, { kind: 'order', from: heroOriginProvince(c, me), to: dProv, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'divanDirective', focus: cmd.focus, autoTax: cmd.autoTax, autoBuild: cmd.autoBuild, autoRecruit: cmd.autoRecruit, budgetReserve: cmd.budgetReserve }] });
      break;
    }
    case 'migrateVillage': {
      if (heroNear(c, me, cmd.from)) migrateVillage(c, me, cmd.from, cmd.to);
      else sendCourier(c, me, { kind: 'order', from: heroOriginProvince(c, me), to: cmd.from, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'migrateVillage', to: cmd.to }] });
      break;
    }
    case 'buildRoad': {
      if (heroNear(c, me, cmd.from)) constructRoad(c, me, cmd.from, cmd.to);
      else sendCourier(c, me, { kind: 'order', from: heroOriginProvince(c, me), to: cmd.from, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'buildRoad', to: cmd.to }] });
      break;
    }
    case 'buildBridge': {
      if (heroNear(c, me, cmd.province)) constructBridge(c, me, cmd.province, cmd.x, cmd.z);
      else sendCourier(c, me, { kind: 'order', from: heroOriginProvince(c, me), to: cmd.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'buildBridge', x: cmd.x, z: cmd.z }] });
      break;
    }
    case 'invest': {
      const p = w.provinces[cmd.province];
      if (!p) break;
      if (cmd.via === 'hero') {
        if (heroNear(c, me, cmd.province)) tryInvest(c, me, cmd.province, cmd.building, 'hero', false);
        else emit(c, 'unreachable', me, { reason: 'hero' }, 'warn', { province: cmd.province });
      } else {
        const cost = buildingCost(p.buildings[cmd.building]);
        const r = w.realms[me]!;
        if (r.gold >= cost) sendCourier(c, me, { kind: 'gold', from: heroOriginProvince(c, me), to: cmd.province, gold: cost, manpower: 0, armyId: -1, mode: cmd.mode, invest: cmd.building });
      }
      break;
    }
    case 'collectTax': {
      if (cmd.province < 0) {
        const from = heroOriginProvince(c, me);
        let sum = 0;
        for (const p of w.provinces) {
          if (p.owner !== me || p.controller !== me) continue;
          if (heroNear(c, me, p.id)) sum += collectTax(c, me, p.id, true);
          else sendCourier(c, me, { kind: 'order', from, to: p.id, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: 'cmd:collectTax' });
        }
        if (sum > 0) emit(c, 'tax', me, { gold: Math.round(sum) }, 'good');
      } else if (heroNear(c, me, cmd.province)) {
        collectTax(c, me, cmd.province, true);
      } else {
        sendCourier(c, me, { kind: 'order', from: heroOriginProvince(c, me), to: cmd.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: 'cmd:collectTax' });
      }
      recalcRealms(c);
      break;
    }
    case 'holdCourt': {
      const p = w.provinces[cmd.province];
      const r = w.realms[me]!;
      const cost = 30 + (p ? p.unrest * 1.5 : 0);
      if (p && p.owner === me && r.gold >= cost) {
        if (heroNear(c, me, cmd.province)) {
          r.gold -= cost;
          p.unrest = Math.max(0, p.unrest - Math.min(14, 4 + p.unrest * 0.4));
          p.loyalty = Math.min(100, p.loyalty + 5);
          r.prestige += 1;
          emit(c, 'court', me, { province: c.geo.provinces[p.id]!.name }, 'good', { province: p.id });
        } else {
          sendCourier(c, me, { kind: 'order', from: heroOriginProvince(c, me), to: cmd.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: 'cmd:holdCourt' });
        }
      }
      break;
    }
    case 'diplomacy': handleDiplomacy(c, me, cmd.action, cmd.target, cmd.terms); break;
    case 'answerOffer': answerOffer(c, cmd.id, cmd.accept); break;
    case 'edict': toggleEdict(c, me, cmd.id, cmd.enable); recalcRealms(c); break;
    case 'governor': {
      if (heroNear(c, me, cmd.province)) appointGovernor(c, me, cmd.province);
      else sendCourier(c, me, { kind: 'order', from: heroOriginProvince(c, me), to: cmd.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: 'cmd:governor' });
      break;
    }
    case 'councilOpen': {
      const s = openCouncil(c, me, cmd.context, cmd.armyId, cmd.targetId);
      if (s) post({ type: 'council', session: s });
      break;
    }
    case 'councilChoose': chooseDoctrine(c, me, cmd.sessionId, cmd.doctrine); break;
    case 'siegeMode': {
      const s = w.sieges.find((x) => x.id === cmd.id);
      if (s && s.attacker === me) s.mode = cmd.mode;
      break;
    }
    case 'save': {
      w.rngState = c.rng.state;
      const save: SaveGame = { version: WORLD_VERSION, name: cmd.name, savedAt: Date.now(), checksum: c.geo.checksum, config: w.config, world: structuredClone(w), client: null };
      post({ type: 'saved', reqId: cmd.reqId, save });
      break;
    }
    case 'sandbox': sandboxOp(c, cmd.op); break;
  }
  w.rngState = c.rng.state;
  flush();
}

scope.onmessage = (e: MessageEvent<Command>): void => {
  try {
    handle(e.data);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) });
  }
};

export {};
