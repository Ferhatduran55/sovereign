/** Projects authoritative state into a fail-closed guest view before any packet can reach transport. */
import { DEFAULT_SANDBOX } from '../../shared/types/config';
import type { DiplomacyState } from '../../shared/types/diplomacy';
import { WEATHER_GRID } from '../../shared/types/world';
import type { Character, ProvinceState, Realm, RegionWeather } from '../../shared/types/world';
import type { VictoryState } from '../../shared/types/events';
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

function hiddenProvince(id: number, ownUncontrolled = false, realmId = -1): ProvinceState {
  return {
    id,
    owner: ownUncontrolled ? realmId : -1,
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
 * Phase 4.1 deliberately fails closed: the guest receives its own live state plus public realm
 * identity and current weather, while all unscoped enemy state is replaced with inert placeholders.
 * Weather-change deadlines and host-local defeat results are not guest-visible. The later authoritative
 * visibility model can widen this policy without changing the transport boundary.
 */
export function projectWorldForGuest(source: WorldState, realmId: number): WorldState {
  if (!Number.isSafeInteger(realmId) || realmId < 0 || realmId >= source.realms.length || source.realms[realmId]?.id !== realmId) {
    throw new Error('guest-realm-unavailable');
  }
  if (source.realms.length > 8 || source.realms.some((realm, index) => realm.id !== index)) throw new Error('realm-index-mismatch');

  const ownRealm = source.realms[realmId]!;
  const provinces = source.provinces.map((province, index) => {
    if (province.id !== index) throw new Error('province-index-mismatch');
    if (province.owner === realmId && province.controller === realmId) return copy(province);
    return hiddenProvince(province.id, province.owner === realmId, realmId);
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
    realms: source.realms.map((realm) => projectRealm(realm, realmId)),
    provinces,
    armies: copy(source.armies.filter((army) => army.owner === realmId)),
    corps: copy(source.corps.filter((corps) => corps.owner === realmId)),
    couriers: copy(source.couriers.filter((courier) => courier.owner === realmId)),
    sieges: [],
    battles: [],
    diplomacy: projectDiplomacy(source.diplomacy, source.realms.length, realmId),
    weather: projectWeather(source.weather),
    terrainMods: [],
    dynamicRoads: [],
    dynamicBridges: [],
    settlementChanges: copy(source.settlementChanges.filter((change) => {
      const province = source.provinces[change.id];
      return province?.owner === realmId && province.controller === realmId;
    })),
    log: [],
    snapshots: [],
    sandbox: { ...DEFAULT_SANDBOX, enabled: false, fogOfWar: true },
    victory: projectVictory(source.victory),
    throneProvince: source.throneProvince,
    throneHolder: -1,
    throneSince: 0,
    battlesWon: new Array<number>(source.realms.length).fill(0),
  };
}

/** Geometry is public, but the map's original ownership and simulation seed are not. */
export function projectGeometryForGuest(
  source: GeometryPacket,
  guestOwners: readonly number[],
  guestThroneProvince: number,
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
    realmStarts: [],
    startOwners: owners,
    throneProvince: guestThroneProvince,
  };
}
