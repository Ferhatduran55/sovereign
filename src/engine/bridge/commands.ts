/** Routes validated worker commands into deterministic engine operations. */
import type { Army } from '../../shared/types/entities';
import type { Command, SaveGame, WorkerMessage } from '../../shared/types/protocol';
import { clamp } from '../../shared/util/math';
import { assignCorps, balanceArmy, detachArmies, lockArmies, mergeArmies, moveSlot, orderMove, orderStop, raiseArmy, recruitUnits, setArmyPreset, setOrder, setStance, splitArmy, summonArmies } from '../combat/ArmyManager';
import { chooseDoctrine, openCouncil } from '../combat/WarCouncil';
import { answerOffer, handleDiplomacy } from '../sim/DiplomacySystem';
import { sendCourier } from '../sim/CourierSystem';
import { collectTax, recalcRealms, tryInvest, buildingCost } from '../sim/EconomySystem';
import { constructBridge, constructRoad, migrateVillage } from '../sim/SettlementSystem';
import { WORLD_VERSION, emit } from '../sim/WorldState';
import type { SimContext } from '../sim/WorldState';
import { dispatchTaxCaravan } from '../sim/TaxSystem';
import { appointGovernor, toggleEdict, establishDivan, setDivanDirective } from '../sim/VassalGovernance';
import { sandboxOp } from './sandbox';

type PostMessage = (message: WorkerMessage) => void;
export type GameCommand = Exclude<Command, { type: 'init' | 'load' }>;

type CommandHandlers = {
  [K in GameCommand['type']]: (
    ctx: SimContext,
    command: Extract<GameCommand, { type: K }>,
    post: PostMessage,
  ) => void;
};

function heroNear(ctx: SimContext, realm: number, provinceId: number): Army | undefined {
  const r = ctx.world.realms[realm];
  const g = ctx.geo.provinces[provinceId];
  if (!r || !g) return undefined;
  const hero = ctx.world.armies.find((army) => army.id === r.heroArmyId);
  return hero && Math.hypot(hero.x - g.x, hero.z - g.z) < 45 ? hero : undefined;
}

function heroOriginProvince(ctx: SimContext, realm: number): number {
  const r = ctx.world.realms[realm];
  if (!r) return 0;
  const hero = ctx.world.armies.find((army) => army.id === r.heroArmyId);
  return hero && hero.lastProvince >= 0 ? hero.lastProvince : r.capital;
}

const COMMAND_HANDLERS: CommandHandlers = {
  setSpeed: (ctx, command) => { ctx.world.speed = clamp(Math.round(command.speed), 1, 5); },
  setPaused: (ctx, command) => { if (!ctx.world.victory) ctx.world.paused = command.paused; },
  move: (ctx, command) => orderMove(ctx, ctx.world.playerRealm, command.ids, command.x, command.z, command.append, command.mode),
  stop: (ctx, command) => orderStop(ctx, ctx.world.playerRealm, command.ids),
  stance: (ctx, command) => setStance(ctx, ctx.world.playerRealm, command.ids, command.stance),
  order: (ctx, command) => setOrder(ctx, ctx.world.playerRealm, command.ids, command.kind, command.province, command.entity),
  merge: (ctx, command) => mergeArmies(ctx, ctx.world.playerRealm, command.ids),
  split: (ctx, command) => splitArmy(ctx, ctx.world.playerRealm, command.id, command.slotIds),
  preset: (ctx, command) => setArmyPreset(ctx, ctx.world.playerRealm, command.id, command.preset),
  autoBalance: (ctx, command) => balanceArmy(ctx, ctx.world.playerRealm, command.id),
  moveSlot: (ctx, command) => moveSlot(ctx, ctx.world.playerRealm, command.id, command.slotId, command.line),
  lock: (ctx, command) => lockArmies(ctx, ctx.world.playerRealm, command.ids, command.locked),
  corps: (ctx, command) => assignCorps(ctx, ctx.world.playerRealm, command.key, command.ids),
  recruit: (ctx, command) => {
    const me = ctx.world.playerRealm;
    if (heroNear(ctx, me, command.province)) recruitUnits(ctx, me, command.province, command.unit, command.count);
    else sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: command.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: `cmd:recruit:${command.unit}:${command.count}` });
  },
  raiseArmy: (ctx, command) => {
    const me = ctx.world.playerRealm;
    if (heroNear(ctx, me, command.province)) raiseArmy(ctx, me, command.province);
    else sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: command.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: 'cmd:raiseArmy' });
  },
  summon: (ctx, command) => summonArmies(ctx, ctx.world.playerRealm, command.leadId, command.ids),
  detach: (ctx, command) => detachArmies(ctx, ctx.world.playerRealm, command.ids),
  courier: (ctx, command) => sendCourier(ctx, ctx.world.playerRealm, {
    kind: command.kind, from: command.from, to: command.to, gold: command.gold, manpower: command.manpower,
    armyId: command.armyId, mode: command.mode, invest: command.invest,
  }),
  courierBundle: (ctx, command) => sendCourier(ctx, ctx.world.playerRealm, {
    kind: 'order', from: command.from, to: command.to, gold: 0, manpower: 0, armyId: -1,
    mode: command.mode, invest: '', tasks: command.tasks,
  }),
  establishDivan: (ctx, command) => {
    const me = ctx.world.playerRealm;
    if (heroNear(ctx, me, command.province)) establishDivan(ctx, me, command.province);
    else sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: command.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'moveDivan' }] });
  },
  setDivanDirective: (ctx, command) => {
    const me = ctx.world.playerRealm;
    const realm = ctx.world.realms[me];
    const province = realm && realm.divan.province >= 0 ? realm.divan.province : realm?.capital ?? 0;
    if (heroNear(ctx, me, province)) {
      setDivanDirective(ctx, me, command.focus, command.autoTax, command.autoBuild, command.autoRecruit, command.budgetReserve);
    } else {
      sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'divanDirective', focus: command.focus, autoTax: command.autoTax, autoBuild: command.autoBuild, autoRecruit: command.autoRecruit, budgetReserve: command.budgetReserve }] });
    }
  },
  migrateVillage: (ctx, command) => {
    const me = ctx.world.playerRealm;
    if (heroNear(ctx, me, command.from)) migrateVillage(ctx, me, command.from, command.to);
    else sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: command.from, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'migrateVillage', to: command.to }] });
  },
  buildRoad: (ctx, command) => {
    const me = ctx.world.playerRealm;
    if (heroNear(ctx, me, command.from)) constructRoad(ctx, me, command.from, command.to);
    else sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: command.from, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'buildRoad', to: command.to }] });
  },
  buildRoadAt: (ctx, command) => {
    const me = ctx.world.playerRealm;
    const province = ctx.world.provinces[command.province];
    if (!province || province.owner !== me) return;
    if (heroNear(ctx, me, command.province)) {
      constructRoad(ctx, me, { x: command.ax, z: command.az }, { x: command.bx, z: command.bz });
    } else {
      sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: command.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'buildRoadAt', ax: command.ax, az: command.az, bx: command.bx, bz: command.bz }] });
    }
  },
  buildBridge: (ctx, command) => {
    const me = ctx.world.playerRealm;
    if (heroNear(ctx, me, command.province)) constructBridge(ctx, me, command.province, command.x, command.z);
    else sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: command.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: '', tasks: [{ kind: 'buildBridge', x: command.x, z: command.z }] });
  },
  invest: (ctx, command) => {
    const me = ctx.world.playerRealm;
    const province = ctx.world.provinces[command.province];
    if (!province) return;
    if (command.via === 'hero') {
      if (heroNear(ctx, me, command.province)) tryInvest(ctx, me, command.province, command.building, 'hero', false);
      else emit(ctx, 'unreachable', me, { reason: 'hero' }, 'warn', { province: command.province });
      return;
    }
    const cost = buildingCost(province.buildings[command.building]);
    const realm = ctx.world.realms[me]!;
    if (realm.gold >= cost) {
      sendCourier(ctx, me, { kind: 'gold', from: heroOriginProvince(ctx, me), to: command.province, gold: cost, manpower: 0, armyId: -1, mode: command.mode, invest: command.building });
    }
  },
  sendTaxCaravan: (ctx, command) => dispatchTaxCaravan(ctx, ctx.world.playerRealm, command.expedite),
  collectTax: (ctx, command) => {
    const me = ctx.world.playerRealm;
    if (command.province < 0) {
      const from = heroOriginProvince(ctx, me);
      let sum = 0;
      for (const province of ctx.world.provinces) {
        if (province.owner !== me || province.controller !== me) continue;
        if (heroNear(ctx, me, province.id)) sum += collectTax(ctx, me, province.id, true);
        else sendCourier(ctx, me, { kind: 'order', from, to: province.id, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: 'cmd:collectTax' });
      }
      if (sum > 0) emit(ctx, 'tax', me, { gold: Math.round(sum) }, 'good');
    } else if (heroNear(ctx, me, command.province)) {
      collectTax(ctx, me, command.province, true);
    } else {
      sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: command.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: 'cmd:collectTax' });
    }
    recalcRealms(ctx);
  },
  holdCourt: (ctx, command) => {
    const me = ctx.world.playerRealm;
    const province = ctx.world.provinces[command.province];
    const realm = ctx.world.realms[me]!;
    const cost = 30 + (province ? province.unrest * 1.5 : 0);
    if (!province || province.owner !== me || realm.gold < cost) return;
    if (heroNear(ctx, me, command.province)) {
      realm.gold -= cost;
      province.unrest = Math.max(0, province.unrest - Math.min(14, 4 + province.unrest * 0.4));
      province.loyalty = Math.min(100, province.loyalty + 5);
      realm.prestige += 1;
      emit(ctx, 'court', me, { province: ctx.geo.provinces[province.id]!.name }, 'good', { province: province.id });
    } else {
      sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: command.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: 'cmd:holdCourt' });
    }
  },
  diplomacy: (ctx, command) => handleDiplomacy(ctx, ctx.world.playerRealm, command.action, command.target, command.terms),
  answerOffer: (ctx, command) => answerOffer(ctx, command.id, command.accept),
  edict: (ctx, command) => {
    toggleEdict(ctx, ctx.world.playerRealm, command.id, command.enable);
    recalcRealms(ctx);
  },
  governor: (ctx, command) => {
    const me = ctx.world.playerRealm;
    if (heroNear(ctx, me, command.province)) appointGovernor(ctx, me, command.province);
    else sendCourier(ctx, me, { kind: 'order', from: heroOriginProvince(ctx, me), to: command.province, gold: 0, manpower: 0, armyId: -1, mode: 'fastest', invest: 'cmd:governor' });
  },
  councilOpen: (ctx, command, post) => {
    const session = openCouncil(ctx, ctx.world.playerRealm, command.context, command.armyId, command.targetId);
    if (session) post({ type: 'council', session });
  },
  councilChoose: (ctx, command) => chooseDoctrine(ctx, ctx.world.playerRealm, command.sessionId, command.doctrine),
  siegeMode: (ctx, command) => {
    const siege = ctx.world.sieges.find((candidate) => candidate.id === command.id);
    if (siege && siege.attacker === ctx.world.playerRealm) siege.mode = command.mode;
  },
  save: (ctx, command, post) => {
    ctx.world.rngState = ctx.rng.state;
    const save: SaveGame = {
      version: WORLD_VERSION,
      name: command.name,
      savedAt: Date.now(),
      checksum: ctx.geo.checksum,
      config: ctx.world.config,
      world: structuredClone(ctx.world),
      client: null,
    };
    post({ type: 'saved', reqId: command.reqId, save });
  },
  sandbox: (ctx, command) => sandboxOp(ctx, command.op),
};

/** Dispatches one command, then snapshots RNG state and publishes resulting changes. */
export function handleCommand(
  ctx: SimContext,
  command: GameCommand,
  post: PostMessage,
  flush: () => void,
): void {
  // The mapped type guarantees a handler for every command kind. This cast bridges TypeScript's
  // loss of key/value correlation for indexed access; the discriminant selects the matching entry.
  const handler = COMMAND_HANDLERS[command.type] as (
    context: SimContext,
    entry: GameCommand,
    send: PostMessage,
  ) => void;
  handler(ctx, command, post);
  ctx.world.rngState = ctx.rng.state;
  flush();
}
