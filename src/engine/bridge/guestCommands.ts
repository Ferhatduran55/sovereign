/** Host-side actor authorization and application for guest gameplay commands. */
import type { GuestGameplayCommand } from '../../shared/types/session';
import { WORLD_SIZE } from '../../shared/types/world';
import type { WorkerMessage } from '../../shared/types/protocol';
import { atWar } from '../sim/WorldState';
import type { SimContext, WorldState } from '../sim/WorldState';
import { provinceAt } from '../map/WorldGenerator';
import { handleCommand } from './commands';

export type GuestCommandApplicationError = 'not-authorized' | 'match-ended';
export type GuestCommandPost = (message: WorkerMessage) => void;

function provinceCurrentlyVisible(ctx: SimContext, realmId: number, provinceId: number): boolean {
  return Number.isSafeInteger(provinceId) && provinceId >= 0 &&
    ctx.world.vision?.[realmId]?.current[provinceId] === true;
}

function provinceStateIsKnown(ctx: SimContext, realmId: number, provinceId: number): boolean {
  const province = ctx.world.provinces[provinceId];
  if (!province) return false;
  // Guest snapshots are always fog-filtered, including when the host disables its own fog setting.
  // Match that projection exactly: current vision or fully controlled home land, never a command ACK
  // that reveals the live state of an unseen, occupied province.
  return provinceCurrentlyVisible(ctx, realmId, provinceId) ||
    (province.owner === realmId && province.controller === realmId);
}

function ownsProvince(ctx: SimContext, realmId: number, provinceId: number, controlled = false): boolean {
  const province = ctx.world.provinces[provinceId];
  return !!province && provinceStateIsKnown(ctx, realmId, provinceId) && province.owner === realmId &&
    (!controlled || province.controller === realmId);
}

function ownsArmy(world: WorldState, realmId: number, armyId: number, allowBattle = false): boolean {
  const army = world.armies.find((entry) => entry.id === armyId);
  return !!army && army.owner === realmId && (allowBattle || army.battle < 0);
}

function ownsArmies(world: WorldState, realmId: number, ids: readonly number[], allowBattle = false): boolean {
  return ids.length > 0 && ids.length <= 64 && new Set(ids).size === ids.length &&
    ids.every((id) => Number.isSafeInteger(id) && id >= 0 && ownsArmy(world, realmId, id, allowBattle));
}

function coordinateBelongsTo(ctx: SimContext, realmId: number, x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z) || x < 0 || z < 0 || x > WORLD_SIZE || z > WORLD_SIZE) return false;
  const provinceId = provinceAt(ctx.geo, x, z);
  return provinceId >= 0 && ownsProvince(ctx, realmId, provinceId);
}

/** Validate all actor-owned IDs, province targets, and references before invoking a shared handler. */
export function authorizeGuestGameplayCommand(
  ctx: SimContext,
  realmId: number,
  command: GuestGameplayCommand,
): GuestCommandApplicationError | null {
  const world = ctx.world;
  const realm = world.realms[realmId];
  if (!realm || realm.id !== realmId || !realm.alive || !realm.isPlayer) return 'not-authorized';
  if (world.victory) return 'match-ended';

  switch (command.type) {
    case 'move': case 'stop': case 'stance': case 'order': case 'merge': case 'lock': case 'detach':
      if (!ownsArmies(world, realmId, command.ids)) return 'not-authorized';
      if (command.type === 'order') {
        if (command.province >= 0 && command.province >= world.provinces.length) return 'not-authorized';
        if ((command.kind === 'raid' || command.kind === 'besiege') &&
            (command.province < 0 || !provinceCurrentlyVisible(ctx, realmId, command.province) ||
              !atWar(world, realmId, world.provinces[command.province]?.owner ?? -1))) return 'not-authorized';
        if (command.kind === 'escort' && (!ownsArmy(world, realmId, command.entity) || command.entity < 0)) return 'not-authorized';
        if (command.kind !== 'escort' && command.entity !== -1) return 'not-authorized';
      }
      break;
    case 'split': {
      const army = world.armies.find((entry) => entry.id === command.id);
      if (!army || army.owner !== realmId || army.battle >= 0 ||
          new Set(command.slotIds).size !== command.slotIds.length || !command.slotIds.every((id) => army.slots.some((slot) => slot.id === id))) return 'not-authorized';
      break;
    }
    case 'preset': case 'autoBalance':
      if (!ownsArmy(world, realmId, command.id)) return 'not-authorized';
      break;
    case 'moveSlot': {
      const army = world.armies.find((entry) => entry.id === command.id);
      if (!army || army.owner !== realmId || army.battle >= 0 || !army.slots.some((slot) => slot.id === command.slotId)) return 'not-authorized';
      break;
    }
    case 'corps':
      if (!ownsArmies(world, realmId, command.ids)) return 'not-authorized';
      break;
    case 'summon':
      if (!ownsArmy(world, realmId, command.leadId) ||
          (command.ids.length > 0 && !ownsArmies(world, realmId, command.ids))) return 'not-authorized';
      break;
    case 'recruit': case 'raiseArmy': case 'establishDivan': case 'governor': case 'holdCourt':
      if (!ownsProvince(ctx, realmId, command.province)) return 'not-authorized';
      break;
    case 'collectTax':
      if (command.province >= 0 && !ownsProvince(ctx, realmId, command.province)) return 'not-authorized';
      break;
    case 'courier':
      if (!ownsProvince(ctx, realmId, command.from) || !ownsProvince(ctx, realmId, command.to) ||
          (command.armyId >= 0 && !ownsArmy(world, realmId, command.armyId, true))) return 'not-authorized';
      break;
    case 'courierBundle':
      if (!ownsProvince(ctx, realmId, command.from) || !ownsProvince(ctx, realmId, command.to)) return 'not-authorized';
      for (const task of command.tasks) {
        if (task.kind === 'armyOrder' && !ownsArmy(world, realmId, task.armyId, true)) return 'not-authorized';
        if ((task.kind === 'migrateVillage' || task.kind === 'buildRoad') && !ownsProvince(ctx, realmId, task.to)) return 'not-authorized';
        if (task.kind === 'buildBridge' && !coordinateBelongsTo(ctx, realmId, task.x, task.z)) return 'not-authorized';
        if (task.kind === 'buildRoadAt' &&
            (!coordinateBelongsTo(ctx, realmId, task.ax, task.az) || !coordinateBelongsTo(ctx, realmId, task.bx, task.bz))) return 'not-authorized';
      }
      break;
    case 'migrateVillage': case 'buildRoad':
      if (!ownsProvince(ctx, realmId, command.from, true) || !ownsProvince(ctx, realmId, command.to, true)) return 'not-authorized';
      break;
    case 'buildRoadAt':
      if (!ownsProvince(ctx, realmId, command.province) ||
          !coordinateBelongsTo(ctx, realmId, command.ax, command.az) || !coordinateBelongsTo(ctx, realmId, command.bx, command.bz)) return 'not-authorized';
      break;
    case 'buildBridge':
      if (!ownsProvince(ctx, realmId, command.province) ||
          !coordinateBelongsTo(ctx, realmId, command.x, command.z)) return 'not-authorized';
      break;
    case 'invest':
      if (!ownsProvince(ctx, realmId, command.province)) return 'not-authorized';
      break;
    case 'sendTaxCaravan': case 'setDivanDirective': case 'edict':
      break;
    case 'diplomacy':
      // Realm slots and their public names are known; alive status is deliberately redacted from the
      // guest view, so do not make command authorization an oracle for an eliminated realm.
      if (command.target === realmId || !world.realms[command.target]) return 'not-authorized';
      if (command.terms && command.terms.provinces.some((province) => {
        const state = world.provinces[province];
        // Peace demands may only name an enemy province the guest can currently inspect and occupy.
        // Otherwise a proposal can use its acceptance result to query or transfer hidden territory.
        return !state || !provinceCurrentlyVisible(ctx, realmId, province) ||
          state.owner !== command.target || state.controller !== realmId;
      })) return 'not-authorized';
      break;
    case 'answerOffer': {
      const offer = world.diplomacy.offers.find((entry) => entry.id === command.id);
      if (!offer || offer.to !== realmId || offer.expires < world.tick) return 'not-authorized';
      break;
    }
    case 'councilOpen': {
      const army = world.armies.find((entry) => entry.id === command.armyId);
      if (!army || army.owner !== realmId) return 'not-authorized';
      if (command.context === 'siege') {
        const siege = world.sieges.find((entry) => entry.attacker === realmId && entry.armyIds.includes(army.id));
        if (!siege || command.targetId !== siege.province || !provinceCurrentlyVisible(ctx, realmId, siege.province)) return 'not-authorized';
      } else if (command.context === 'battle') {
        const battle = world.battles.find((entry) =>
          entry.attacker.armyIds.includes(army.id) || entry.defender.armyIds.includes(army.id));
        if (!battle || command.targetId !== -1 || !provinceCurrentlyVisible(ctx, realmId, battle.province)) return 'not-authorized';
      } else if (command.targetId !== -1 || army.battle >= 0 || army.siege >= 0) {
        return 'not-authorized';
      }
      // WarCouncil filters its own enemy inputs through current vision; rejecting hidden nearby forces
      // here would let the request result reveal whether such a force exists.
      break;
    }
    case 'councilChoose': {
      const session = world.councils[command.sessionId];
      if (!session || !ownsArmy(world, realmId, session.armyId, true) || !session.options.some((option) => option.doctrine === command.doctrine)) return 'not-authorized';
      break;
    }
    case 'siegeMode': {
      const siege = world.sieges.find((entry) => entry.id === command.id);
      if (!siege || siege.attacker !== realmId || !provinceCurrentlyVisible(ctx, realmId, siege.province)) return 'not-authorized';
      break;
    }
    default:
      // New commands must be explicitly reviewed and authorized before guest admission.
      return 'not-authorized';
  }
  return null;
}

/** Dispatches through the existing simulation handlers with only the authenticated actor context changed. */
export function applyGuestGameplayCommand(
  ctx: SimContext,
  realmId: number,
  command: GuestGameplayCommand,
  post: GuestCommandPost = () => undefined,
): GuestCommandApplicationError | null {
  const rejected = authorizeGuestGameplayCommand(ctx, realmId, command);
  if (rejected) return rejected;
  let dispatchCommand = command;
  if (command.type === 'summon' && command.ids.length === 0) {
    const lead = ctx.world.armies.find((army) => army.id === command.leadId)!;
    // The single-player "summon nearby" shorthand also includes allied realms. A guest's shorthand
    // is narrowed here to its own eligible armies so it cannot issue orders across a realm boundary.
    const ids = ctx.world.armies
      .filter((army) => army.owner === realmId && army.id !== lead.id && !army.isHero && army.battle < 0 &&
        Math.hypot(army.x - lead.x, army.z - lead.z) < 700)
      .sort((a, b) => Math.hypot(a.x - lead.x, a.z - lead.z) - Math.hypot(b.x - lead.x, b.z - lead.z))
      .slice(0, 64)
      .map((army) => army.id);
    // The empty-list form in summonArmies means "all friendly armies", so never pass it through:
    // zero eligible guest-owned armies is a safe no-op rather than a cross-realm command.
    if (ids.length === 0) return null;
    dispatchCommand = { ...command, ids };
  }
  const actorWorld = new Proxy(ctx.world, {
    get(target, property, receiver) {
      return property === 'playerRealm' ? realmId : Reflect.get(target, property, receiver) as unknown;
    },
    set(target, property, value, receiver) {
      if (property === 'playerRealm') return false;
      return Reflect.set(target, property, value, receiver);
    },
  });
  const actorContext: SimContext = { ...ctx, world: actorWorld, guestRealmId: realmId };
  handleCommand(actorContext, dispatchCommand, post, () => undefined);
  return null;
}
