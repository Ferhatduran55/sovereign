/** Host-side authorization and application for the deliberately small guest army-command surface. */
import type { GuestGameplayCommand } from '../../shared/types/session';
import { WORLD_SIZE } from '../../shared/types/world';
import type { SimContext, WorldState } from '../sim/WorldState';
import { orderMove, orderStop, setOrder, setStance } from '../combat/ArmyManager';

export type GuestCommandApplicationError = 'not-authorized' | 'match-ended';

const GUEST_STANCES = new Set(['idle', 'camp', 'ambush']);
const GUEST_ORDERS = new Set(['none', 'patrol', 'defend', 'hunt', 'raid', 'besiege', 'escort']);

/** Validate every referenced actor and target against the current authoritative world. */
export function authorizeGuestGameplayCommand(
  world: WorldState,
  realmId: number,
  command: GuestGameplayCommand,
): GuestCommandApplicationError | null {
  const realm = world.realms[realmId];
  if (!realm || realm.id !== realmId || !realm.alive) return 'not-authorized';
  if (world.victory) return 'match-ended';
  if (!Array.isArray(command.ids) || command.ids.length < 1 || command.ids.length > 64 ||
      !command.ids.every((id) => Number.isSafeInteger(id) && id >= 0) || new Set(command.ids).size !== command.ids.length) return 'not-authorized';
  if (!command.ids.every((id) => world.armies.some((army) => army.id === id && army.owner === realmId && army.battle < 0))) return 'not-authorized';

  if (command.type === 'move') {
    if (!Number.isFinite(command.x) || command.x < 0 || command.x > WORLD_SIZE ||
        !Number.isFinite(command.z) || command.z < 0 || command.z > WORLD_SIZE) return 'not-authorized';
  } else if (command.type === 'stance') {
    if (!GUEST_STANCES.has(command.stance)) return 'not-authorized';
  } else if (command.type === 'order') {
    if (!GUEST_ORDERS.has(command.kind) || !Number.isSafeInteger(command.province) || command.province < -1 ||
        (command.province >= 0 && command.province >= world.provinces.length) || !Number.isSafeInteger(command.entity) || command.entity < -1) return 'not-authorized';
    if (command.kind === 'escort') {
      if (command.entity < 0 || !world.armies.some((army) => army.id === command.entity && army.owner === realmId)) return 'not-authorized';
    } else if (command.entity !== -1) return 'not-authorized';
  }
  return null;
}

/** Apply through owner-scoped simulation operations; never mutate the host's global playerRealm. */
export function applyGuestGameplayCommand(
  ctx: SimContext,
  realmId: number,
  command: GuestGameplayCommand,
): GuestCommandApplicationError | null {
  const rejected = authorizeGuestGameplayCommand(ctx.world, realmId, command);
  if (rejected) return rejected;
  switch (command.type) {
    case 'move': orderMove(ctx, realmId, [...command.ids], command.x, command.z, command.append, command.mode); break;
    case 'stop': orderStop(ctx, realmId, [...command.ids]); break;
    case 'stance': setStance(ctx, realmId, [...command.ids], command.stance); break;
    case 'order': setOrder(ctx, realmId, [...command.ids], command.kind, command.province, command.entity); break;
  }
  return null;
}
