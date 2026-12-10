/** Projects authoritative state into a fail-closed guest view before any packet can reach transport. */
import { DEFAULT_SANDBOX } from '../../shared/types/config';
import type { DiplomacyState } from '../../shared/types/diplomacy';
import type { Army } from '../../shared/types/entities';
import { WEATHER_GRID } from '../../shared/types/world';
import type { Character, ProvinceState, Realm, RegionWeather } from '../../shared/types/world';
import type { EventLogEntry, VictoryState } from '../../shared/types/events';
import type { GeometryPacket } from '../../shared/types/world';
import type { WorldState } from '../sim/WorldState';

const SAFE_AI: Realm['ai'] = { personality: 'defensive', nextThink: 0, targetRealm: -1, aggression: 0 };
const UNKNOWN_CHARACTER: Character = {
  id: -1,
  name: 'Unknown',
  role: 'king',
  age: 0,
  traits: [],
  loyalty: 0,
  authority: 0,
  martial: 0,
  stewardship: 0,
  diplomacy: 0,
  province: -1,
};

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function hiddenProvince(id: number, lastKnownOwner = -1): ProvinceState {
  return {
    id,
    owner: lastKnownOwner >= -1 ? lastKnownOwner : -1,
    controller: -1,
    population: 0,
    prosperity: 0,
    prosperityCap: 0,
    development: 0,
    loyalty: 0,
    unrest: 0,
    taxHeat: 0,
    heldTax: 0,
    buildings: { irrigation: 0, roads: 0, walls: 0, watchtower: 0, market: 0 },
    garrison: 0,
    governor: -1,
    siegeId: -1,
    devastation: 0,
    tradeFlow: 0,
    supply: 0,
    rebelTimer: 0,
  };
}

function projectRealm(realm: Realm, realmId: number): Realm {
  if (realm.id === realmId) {
    const own = copy(realm);
    own.isPlayer = true;
    own.ai = { ...SAFE_AI };
    return own;
  }

  return {
    id: realm.id,
    name: realm.name,
    dynasty: realm.dynasty,
    color: realm.color,
    emblem: realm.emblem,
    banner: copy(realm.banner),
    culture: realm.culture,
    capital: -1,
    isPlayer: false,
    alive: true,
    gold: 0,
    manpower: 0,
    manpowerMax: 0,
    supplies: 0,
    stability: 0,
    prestige: 0,
    warExhaustion: 0,
    ruler: { ...UNKNOWN_CHARACTER },
    heir: null,
    bailiffs: [],
    edicts: [],
    income: 0,
    manpowerRate: 0,
    score: 0,
    heroArmyId: -1,
    ai: { ...SAFE_AI },
    provinceCount: 0,
    vassalOf: -1,
    lastCollect: 0,
    taxCaravanTimer: 0,
    divan: {
      province: -1,
      vizier: null,
      focus: 'balanced',
      autoTax: false,
      autoBuild: false,
      autoRecruit: false,
      budgetReserve: 0,
    },
  };
}

function projectWeather(source: RegionWeather[]): RegionWeather[] {
  if (source.length !== WEATHER_GRID * WEATHER_GRID) throw new Error('weather-grid-mismatch');
  // Current conditions are public; the next-change tick is authoritative schedule state, not needed by the guest HUD.
  return source.map(({ kind }) => ({ kind, until: 0 }));
}

function projectVictory(source: VictoryState | null): VictoryState | null {
  if (!source || source.kind === 'defeat') return null;
  // A completed match result is public. Rebuild the exact public fields instead of forwarding host-local state.
  return { kind: source.kind, winner: source.winner, tick: source.tick };
}

function projectArmyForGuest(army: Army, realmId: number): Army {
  const projected = copy(army);
  if (army.owner === realmId) return projected;
  // A visible enemy unit's location/composition is observable; its orders and future route are not.
  // Strip references that could expose off-screen units or their campaign/council decisions.
  projected.path = [];
  projected.routeMode = 'fastest';
  projected.order = { kind: 'none', province: -1, entity: -1, ax: 0, az: 0 };
  projected.corps = -1;
  projected.attachedTo = -1;
  projected.summonTo = -1;
  projected.locked = false;
  projected.routUntil = 0;
  projected.immuneUntil = 0;
  projected.retreatTarget = -1;
  projected.baggage = 0;
  projected.rebelProvince = -1;
  projected.doctrine = '';
  projected.doctrineUntil = 0;
  projected.patrolPhase = 0;
  projected.stuckTicks = 0;
  return projected;
}

function visibleEventParams(event: EventLogEntry): EventLogEntry['params'] {
  const take = (...keys: string[]): EventLogEntry['params'] => Object.fromEntries(
    keys.filter((key) => Object.prototype.hasOwnProperty.call(event.params, key)).map((key) => [key, event.params[key]!]),
  );
  switch (event.kind) {
    case 'battle': return take('a', 'd', 'province', 'phase', 'loss');
    case 'siegeStart': return take('province');
    case 'siegeEnd': return take('province', 'rebels');
    case 'siegeLift': return take('province', 'reason');
    case 'rebel': return take('province');
    case 'revolt': return take('name');
    case 'build': return take('kind', 'province');
    default: return {};
  }
}

/** Returns only events the guest is entitled to inspect; `null` means not in the guest log. */
function projectEventForGuest(event: EventLogEntry, realmId: number, current: Set<number>): EventLogEntry | null {
  const isActor = event.realm === realmId;
  const isOther = event.other === realmId;
  const isInvolved = isActor || isOther;
  const publicEvent = event.kind === 'victory' || event.kind === 'season';
  const visibleProvince = event.province >= 0 && current.has(event.province);
  const visibleSpatialEvent = visibleProvince && (
    event.kind === 'battle' || event.kind === 'siegeStart' || event.kind === 'siegeEnd' ||
    event.kind === 'siegeLift' || event.kind === 'rebel' || event.kind === 'revolt' || event.kind === 'build'
  );
  if (!isInvolved && !publicEvent && !visibleSpatialEvent) return null;

  const projected = copy(event);
  if (!isInvolved && visibleSpatialEvent) projected.params = visibleEventParams(event);
  switch (event.kind) {
    case 'battle':
      projected.severity = event.params.phase === 'start'
        ? (isActor || isOther ? 'warn' : 'info')
        : isActor ? 'good' : isOther ? 'bad' : 'info';
      break;
    case 'war':
      projected.severity = isOther && !isActor ? 'bad' : isActor && event.params.called === 1 ? 'warn' : 'info';
      break;
    case 'peace':
      projected.severity = isActor ? 'good' : isOther ? 'bad' : 'info';
      break;
    case 'siegeStart':
      projected.severity = isOther && !isActor ? 'bad' : 'info';
      break;
    case 'siegeEnd':
      projected.severity = isActor ? 'good' : isOther ? 'bad' : 'info';
      break;
    case 'siegeLift':
      projected.severity = isActor ? 'warn' : isOther ? 'good' : 'info';
      break;
    case 'rout': case 'overrun': case 'courierLost': case 'caravanLost':
      projected.severity = isActor ? 'bad' : isOther ? 'good' : 'info';
      // These loss events carry the intercepted/capturing realm in `other`, but no province whose
      // current visibility could justify revealing that identity. Keep the incident, redact the spy.
      if (isActor && event.other >= 0) projected.other = -1;
      break;
    case 'conquest': case 'rebel': case 'revolt': case 'defeat':
      projected.severity = isActor ? 'bad' : 'info';
      break;
    case 'victory':
      projected.severity = isActor ? 'good' : 'bad';
      break;
  }
  return projected;
}

function projectDiplomacy(source: DiplomacyState, realmCount: number, realmId: number): DiplomacyState {
  const relations = new Array<number>(realmCount * realmCount).fill(0);
  for (let other = 0; other < realmCount; other++) {
    relations[realmId * realmCount + other] = source.relations[realmId * realmCount + other] ?? 0;
    relations[other * realmCount + realmId] = source.relations[other * realmCount + realmId] ?? 0;
  }
  const infamy = new Array<number>(realmCount).fill(0);
  infamy[realmId] = source.infamy[realmId] ?? 0;
  return {
    relations,
    treaties: copy(source.treaties.filter((treaty) => treaty.a === realmId || treaty.b === realmId)),
    wars: copy(source.wars.filter((war) => war.attackers.includes(realmId) || war.defenders.includes(realmId))),
    coalitions: copy(source.coalitions.filter((coalition) => coalition.members.includes(realmId))),
    offers: copy(source.offers.filter((offer) => offer.from === realmId || offer.to === realmId)),
    infamy,
    nextId: 1,
  };
}

/**
 * The guest receives its own live state plus authoritative current vision and last-known ownership.
 * Enemy entities and live province details are included only inside current vision; unseen provinces
 * expose only the last owner recorded by the host. Weather-change deadlines and host-local defeat
 * results are not guest-visible.
 */
export function projectWorldForGuest(source: WorldState, realmId: number): WorldState {
  if (!Number.isSafeInteger(realmId) || realmId < 0 || realmId >= source.realms.length || source.realms[realmId]?.id !== realmId) {
    throw new Error('guest-realm-unavailable');
  }
  if (source.realms.length > 8 || source.realms.some((realm, index) => realm.id !== index)) throw new Error('realm-index-mismatch');

  const ownRealm = source.realms[realmId]!;
  const memory = source.vision?.[realmId];
  const current = new Set<number>();
  const explored = new Set<number>();
  const provinces = source.provinces.map((province, index) => {
    if (province.id !== index) throw new Error('province-index-mismatch');
    if (memory?.current[index]) current.add(index);
    if (memory?.explored[index]) explored.add(index);
    if (province.owner === realmId && province.controller === realmId) return copy(province);
    if (memory?.current[index]) return copy(province);
    const knownOwner = memory?.explored[index] ? memory.lastKnownOwner[index] ?? -1 : -1;
    return hiddenProvince(province.id, knownOwner);
  });
  const config = copy(source.config);
  config.kingdomName = ownRealm.name;
  config.dynastyName = ownRealm.dynasty;
  config.rulerName = ownRealm.ruler.name;
  config.capitalName = '';
  config.bannerColor = ownRealm.color;
  config.emblem = ownRealm.emblem;
  config.banner = copy(ownRealm.banner);
  config.culture = ownRealm.culture;
  config.seed = '';
  config.sandbox = false;

  const throneState = source.provinces[source.throneProvince];
  const throneHolder = current.has(source.throneProvince)
    ? throneState && throneState.owner === throneState.controller ? throneState.owner : -1
    : memory?.explored[source.throneProvince] && (memory.lastKnownOwner[source.throneProvince] ?? -2) >= -1
      ? memory.lastKnownOwner[source.throneProvince]!
      : -1;

  return {
    version: source.version,
    config,
    seed: 0,
    rngState: 0,
    tick: source.tick,
    speed: source.speed,
    paused: source.paused,
    nextId: 1,
    councils: {},
    battleStartOrg: {},
    nextEventId: 1,
    playerRealm: realmId,
    multiplayer: source.multiplayer ? {
      // Rebuild this view from the public campaign fields instead of spreading host-save data.
      // That keeps credentials and any unrecognized private fields out of guest snapshots.
      sessionId: '',
      roster: [],
      rosterLocked: source.multiplayer.rosterLocked,
      matchStarted: source.multiplayer.matchStarted,
      startedTick: source.multiplayer.startedTick,
      preparationYears: source.multiplayer.preparationYears,
      targetScore: source.multiplayer.targetScore,
      allianceCooldownYears: source.multiplayer.allianceCooldownYears,
      objectiveProvinces: [...source.multiplayer.objectiveProvinces],
      scoredThroughTick: source.multiplayer.scoredThroughTick,
      scores: [...source.multiplayer.scores],
      battleScores: [...source.multiplayer.battleScores],
      // A rival's private alliance-cooldown deadline is not part of the public match view.
      allianceCooldownUntil: new Array<number>(source.multiplayer.allianceCooldownUntil.length).fill(0),
    } : null,
    realms: source.realms.map((realm) => projectRealm(realm, realmId)),
    vision: source.realms.map((_, index) => {
      const own = index === realmId ? memory : undefined;
      return {
        realmId: index,
        current: Array.from({ length: source.provinces.length }, (_, id) => own?.current[id] === true),
        explored: Array.from({ length: source.provinces.length }, (_, id) => own?.explored[id] === true),
        lastKnownOwner: Array.from({ length: source.provinces.length }, (_, id) => own?.explored[id] ? own.lastKnownOwner[id] ?? -1 : -2),
        lastSeenTick: Array.from({ length: source.provinces.length }, (_, id) => own?.explored[id] ? own.lastSeenTick[id] ?? -1 : -1),
      };
    }),
    provinces,
    armies: source.armies
      .filter((army) => army.owner === realmId || current.has(army.lastProvince))
      .map((army) => projectArmyForGuest(army, realmId)),
    corps: copy(source.corps.filter((corps) => corps.owner === realmId)),
    // Courier route/risk state is computed from authoritative hostile territory and army positions.
    // The guest sees the courier itself and its ETA, but not that hidden-state-derived intel.
    couriers: copy(source.couriers.filter((courier) => courier.owner === realmId).map((courier) => ({
      ...courier,
      path: [],
      risk: -1,
      reroutes: 0,
    }))),
    sieges: copy(source.sieges.filter((siege) => current.has(siege.province))),
    battles: copy(source.battles.filter((battle) => current.has(battle.province))),
    diplomacy: projectDiplomacy(source.diplomacy, source.realms.length, realmId),
    weather: projectWeather(source.weather),
    terrainMods: [],
    dynamicRoads: [],
    dynamicBridges: [],
    settlementChanges: copy(source.settlementChanges.filter((change) => {
      const province = source.provinces[change.id];
      return current.has(change.id) || (province?.owner === realmId && province.controller === realmId);
    })),
    log: source.log
      .map((event) => projectEventForGuest(event, realmId, current))
      .filter((event): event is EventLogEntry => event !== null),
    snapshots: [],
    sandbox: { ...DEFAULT_SANDBOX, enabled: false, fogOfWar: true },
    victory: projectVictory(source.victory),
    throneProvince: source.throneProvince,
    throneHolder,
    throneSince: 0,
    battlesWon: source.battlesWon.map((score, index) => index === realmId ? score : 0),
  };
}

/** Geometry is public, but the map's original ownership and simulation seed are not. */
export function projectGeometryForGuest(
  source: GeometryPacket,
  guestOwners: readonly number[],
  guestThroneProvince: number,
  baseline?: Pick<GeometryPacket, 'provinces' | 'roads' | 'bridges'>,
): GeometryPacket {
  if (guestOwners.length !== source.provinces.length || !Number.isSafeInteger(source.checksum)) throw new Error('geometry-projection-mismatch');
  if (!Number.isSafeInteger(guestThroneProvince) || guestThroneProvince < -1 || guestThroneProvince >= source.provinces.length) {
    throw new Error('geometry-projection-mismatch');
  }
  const owners = guestOwners.map((owner) => {
    if (!Number.isSafeInteger(owner) || owner < -1 || owner > 7) throw new Error('geometry-owner-invalid');
    return owner;
  });
  return {
    ...source,
    seed: source.checksum >>> 0,
    // Dynamic settlement/road/bridge changes are carried separately in the guest's filtered state;
    // never forward the host renderer's already-mutated geometry as a static public map.
    provinces: baseline?.provinces ?? source.provinces,
    roads: baseline?.roads ?? source.roads,
    bridges: baseline?.bridges ?? source.bridges,
    realmStarts: [],
    startOwners: owners,
    throneProvince: guestThroneProvince,
  };
}
