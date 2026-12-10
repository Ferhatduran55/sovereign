/** Structural checks for full game snapshots before a guest mirror is allowed to apply them. */
const CULTURES = ['feudal', 'anatolian', 'steppe', 'maritime', 'nordic', 'desert', 'imperial', 'eastern'];
const BANNER_PATTERNS = ['solid', 'vertical', 'horizontal', 'quarterly', 'diagonal', 'cross', 'saltire', 'chevron', 'fimbriated'];
const BANNER_BORDERS = ['none', 'plain', 'checkered', 'ornate'];
const TRAITS = ['brave', 'cautious', 'greedy', 'just', 'cruel', 'wise', 'ambitious', 'loyal', 'schemer', 'pious'];
const UNIT_TYPES = ['spear', 'infantry', 'archer', 'cavalry', 'horseArcher', 'siege'];
const BATTLE_LINES = ['center', 'left', 'right', 'rear', 'vanguard'];
const STANCES = ['idle', 'march', 'camp', 'siege', 'ambush', 'patrol', 'rout', 'battle', 'defend', 'hunt', 'raid', 'escort'];
const ORDER_KINDS = ['none', 'patrol', 'defend', 'hunt', 'raid', 'besiege', 'escort'];
const BUILDINGS = ['irrigation', 'roads', 'walls', 'watchtower', 'market'];
const COURIER_PAYLOADS = ['order', 'report', 'gold', 'reinforce', 'tax'];
const ROUTE_MODES = ['fastest', 'safest'];
const DIVAN_FOCUSES = ['balanced', 'economy', 'military', 'defense', 'stability'];
const EDICTS = ['levy', 'drill', 'migration', 'granary', 'tariffs', 'minting', 'amnesty', 'martial'];
const DIPLOMACY_ACTIONS = ['declareWar', 'proposePeace', 'alliance', 'coalition', 'trade', 'nap', 'vassalize', 'breakTreaty', 'gift'];
const TREATY_KINDS = ['alliance', 'nap', 'trade', 'truce', 'vassal'];
const WEATHER_KINDS = ['clear', 'overcast', 'rain', 'storm', 'snow'];
const SETTLEMENTS = ['city', 'castle', 'village', 'none'];
const WORLD_TYPES = ['continent', 'pangaea', 'archipelago', 'twin', 'inland_sea', 'highlands'];
const PROVINCE_SCALES = ['small', 'standard', 'large', 'grand'];
const DIFFICULTIES = ['easy', 'normal', 'hard', 'brutal'];
const VICTORY_KINDS = ['sovereignty', 'conquest', 'throne', 'endless'];
const EVENT_KINDS = [
  'war', 'peace', 'siegeStart', 'siegeEnd', 'siegeLift', 'battle', 'rout', 'overrun', 'conquest', 'rebel', 'courier',
  'courierLost', 'caravanLost', 'invest', 'edict', 'treaty', 'succession', 'death', 'coalition', 'victory', 'defeat',
  'court', 'tax', 'taxSent', 'offer', 'recruit', 'unreachable', 'council', 'report', 'season', 'revolt', 'divan',
  'migration', 'build',
];
const MAX_ID = Number.MAX_SAFE_INTEGER;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasKeys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  return required.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
}

function isText(value: unknown, max = 512): value is string {
  return typeof value === 'string' && value.length <= max;
}

function isEnum(value: unknown, values: readonly string[]): boolean {
  return typeof value === 'string' && values.includes(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isInteger(value: unknown, min = 0, max = MAX_ID): value is number {
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
}

function isArrayOf(value: unknown, limit: number, check: (entry: unknown) => boolean): boolean {
  return Array.isArray(value) && value.length <= limit && value.every(check);
}

function hasUniqueRecords(value: unknown, limit: number, check: (entry: unknown) => boolean, sequential = false): boolean {
  if (!Array.isArray(value) || value.length > limit) return false;
  const ids = new Set<number>();
  for (let index = 0; index < value.length; index++) {
    const entry = value[index];
    if (!isRecord(entry) || !isInteger(entry.id) || !check(entry)) return false;
    if ((sequential && entry.id !== index) || ids.has(entry.id)) return false;
    ids.add(entry.id);
  }
  return true;
}

function isIdList(value: unknown, limit: number, min = 0, max = MAX_ID): boolean {
  if (!Array.isArray(value) || value.length > limit) return false;
  const ids = new Set<number>();
  for (const id of value) {
    if (!isInteger(id, min, max) || ids.has(id)) return false;
    ids.add(id);
  }
  return true;
}

function isPoint(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['x', 'z']) && isNumber(value.x) && isNumber(value.z);
}

function isBanner(value: unknown): boolean {
  if (!isRecord(value) || !hasKeys(value, ['primary', 'secondary', 'emblemColor', 'pattern', 'emblem', 'border'])) return false;
  return isInteger(value.primary, 0, 0xffffff) && isInteger(value.secondary, 0, 0xffffff) &&
    isInteger(value.emblemColor, 0, 0xffffff) && isEnum(value.pattern, BANNER_PATTERNS) &&
    isInteger(value.emblem, 0, 255) && isEnum(value.border, BANNER_BORDERS);
}

function isCharacter(value: unknown): boolean {
  if (!isRecord(value) || !hasKeys(value, ['id', 'name', 'role', 'age', 'traits', 'loyalty', 'authority', 'martial', 'stewardship', 'diplomacy', 'province'])) return false;
  return isInteger(value.id, -1) && isText(value.name) && isEnum(value.role, ['king', 'heir', 'marshal', 'bailiff']) &&
    isNumber(value.age) && isArrayOf(value.traits, 10, (trait) => isEnum(trait, TRAITS)) &&
    isNumber(value.loyalty) && isNumber(value.authority) && isNumber(value.martial) &&
    isNumber(value.stewardship) && isNumber(value.diplomacy) && isInteger(value.province, -1, 4095);
}

function isAiState(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['personality', 'nextThink', 'targetRealm', 'aggression']) &&
    isEnum(value.personality, ['expansionist', 'defensive', 'merchant']) && isNumber(value.nextThink) &&
    isInteger(value.targetRealm, -1, 7) && isNumber(value.aggression);
}

function isEdict(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'since', 'until']) &&
    isEnum(value.id, EDICTS) && isInteger(value.since) && isInteger(value.until, -1);
}

function isDivan(value: unknown): boolean {
  if (!isRecord(value) || !hasKeys(value, ['province', 'vizier', 'focus', 'autoTax', 'autoBuild', 'autoRecruit', 'budgetReserve'], ['founding'])) return false;
  return isInteger(value.province, -1, 4095) && (value.founding === undefined || (isNumber(value.founding) && value.founding >= 0 && value.founding <= 1)) &&
    (value.vizier === null || isCharacter(value.vizier)) && isEnum(value.focus, DIVAN_FOCUSES) &&
    typeof value.autoTax === 'boolean' && typeof value.autoBuild === 'boolean' && typeof value.autoRecruit === 'boolean' && isNumber(value.budgetReserve);
}

function isRealm(value: unknown): boolean {
  const fields = [
    'id', 'name', 'dynasty', 'color', 'emblem', 'banner', 'culture', 'capital', 'isPlayer', 'alive', 'gold', 'manpower',
    'manpowerMax', 'supplies', 'stability', 'prestige', 'warExhaustion', 'ruler', 'heir', 'bailiffs', 'edicts', 'income',
    'manpowerRate', 'score', 'heroArmyId', 'ai', 'provinceCount', 'vassalOf', 'lastCollect', 'taxCaravanTimer', 'divan',
  ];
  if (!isRecord(value) || !hasKeys(value, fields, ['lastWarTick'])) return false;
  return isInteger(value.id, 0, 7) && isText(value.name) && isText(value.dynasty) &&
    isInteger(value.color, 0, 0xffffff) && isInteger(value.emblem, 0, 255) && isBanner(value.banner) &&
    isEnum(value.culture, CULTURES) && isInteger(value.capital, -1, 4095) && typeof value.isPlayer === 'boolean' &&
    typeof value.alive === 'boolean' && isNumber(value.gold) && isNumber(value.manpower) && isNumber(value.manpowerMax) &&
    isNumber(value.supplies) && isNumber(value.stability) && isNumber(value.prestige) && isNumber(value.warExhaustion) &&
    isCharacter(value.ruler) && (value.heir === null || isCharacter(value.heir)) && isArrayOf(value.bailiffs, 256, isCharacter) &&
    isArrayOf(value.edicts, 64, isEdict) && isNumber(value.income) && isNumber(value.manpowerRate) && isNumber(value.score) &&
    isInteger(value.heroArmyId, -1) && isAiState(value.ai) && isInteger(value.provinceCount, 0, 4096) &&
    isInteger(value.vassalOf, -1, 7) && isNumber(value.lastCollect) && isNumber(value.taxCaravanTimer) && isDivan(value.divan) &&
    (value.lastWarTick === undefined || isInteger(value.lastWarTick, -1));
}

function isProvince(value: unknown): boolean {
  const fields = [
    'id', 'owner', 'controller', 'population', 'prosperity', 'prosperityCap', 'development', 'loyalty', 'unrest', 'taxHeat',
    'heldTax', 'buildings', 'garrison', 'governor', 'siegeId', 'devastation', 'tradeFlow', 'supply', 'rebelTimer',
  ];
  if (!isRecord(value) || !hasKeys(value, fields) || !isRecord(value.buildings) || !hasKeys(value.buildings, BUILDINGS)) return false;
  const buildings = value.buildings;
  return isInteger(value.id, 0, 4095) && isInteger(value.owner, -1, 7) && isInteger(value.controller, -1, 7) &&
    isNumber(value.population) && isNumber(value.prosperity) && isNumber(value.prosperityCap) && isNumber(value.development) &&
    isNumber(value.loyalty) && isNumber(value.unrest) && isNumber(value.taxHeat) && isNumber(value.heldTax) &&
    BUILDINGS.every((building) => isInteger(buildings[building], 0, 3)) && isNumber(value.garrison) &&
    isInteger(value.governor, -1) && isInteger(value.siegeId, -1) && isNumber(value.devastation) &&
    isNumber(value.tradeFlow) && isNumber(value.supply) && isNumber(value.rebelTimer);
}

function isCommander(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['name', 'title', 'skill']) && isText(value.name) &&
    isEnum(value.title, ['king', 'heir', 'marshal', 'bailiff']) && isNumber(value.skill);
}

function isUnitSlot(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'type', 'count', 'maxCount', 'line', 'xp']) &&
    isInteger(value.id) && isEnum(value.type, UNIT_TYPES) && isNumber(value.count) && isNumber(value.maxCount) &&
    isEnum(value.line, BATTLE_LINES) && isNumber(value.xp);
}

function isArmyOrder(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['kind', 'province', 'entity', 'ax', 'az']) &&
    isEnum(value.kind, ORDER_KINDS) && isInteger(value.province, -1, 4095) && isInteger(value.entity, -1) &&
    isNumber(value.ax) && isNumber(value.az);
}

function isArmy(value: unknown): boolean {
  const fields = [
    'id', 'name', 'owner', 'commander', 'x', 'z', 'heading', 'slots', 'organization', 'morale', 'supplies', 'stance', 'order',
    'path', 'routeMode', 'corps', 'attachedTo', 'summonTo', 'battle', 'siege', 'isHero', 'isRebel', 'rebelProvince', 'locked',
    'routUntil', 'immuneUntil', 'retreatTarget', 'baggage', 'lastProvince', 'doctrine', 'doctrineUntil', 'patrolPhase', 'stuckTicks',
  ];
  if (!isRecord(value) || !hasKeys(value, fields)) return false;
  return isInteger(value.id) && isText(value.name) && isInteger(value.owner, -1, 7) && isCommander(value.commander) &&
    isNumber(value.x) && isNumber(value.z) && isNumber(value.heading) && isArrayOf(value.slots, 256, isUnitSlot) &&
    isNumber(value.organization) && isNumber(value.morale) && isNumber(value.supplies) && isEnum(value.stance, STANCES) &&
    isArmyOrder(value.order) && isArrayOf(value.path, 20_000, isPoint) && isEnum(value.routeMode, ROUTE_MODES) &&
    isInteger(value.corps, -1) && isInteger(value.attachedTo, -1) && isInteger(value.summonTo, -1) &&
    isInteger(value.battle, -1) && isInteger(value.siege, -1) && typeof value.isHero === 'boolean' &&
    typeof value.isRebel === 'boolean' && isInteger(value.rebelProvince, -1, 4095) && typeof value.locked === 'boolean' &&
    isNumber(value.routUntil) && isNumber(value.immuneUntil) && isInteger(value.retreatTarget, -1, 4095) &&
    isNumber(value.baggage) && isInteger(value.lastProvince, -1, 4095) && isText(value.doctrine, 128) &&
    isNumber(value.doctrineUntil) && isNumber(value.patrolPhase) && isNumber(value.stuckTicks);
}

function isCourierTask(value: unknown): boolean {
  if (!isRecord(value) || typeof value.kind !== 'string') return false;
  switch (value.kind) {
    case 'collectTax':
    case 'holdCourt':
    case 'governor':
    case 'raiseArmy':
    case 'moveDivan':
      return hasKeys(value, ['kind']);
    case 'invest':
      return hasKeys(value, ['kind', 'building']) && isEnum(value.building, BUILDINGS);
    case 'recruit':
      return hasKeys(value, ['kind', 'unit', 'count']) && isEnum(value.unit, UNIT_TYPES) && isInteger(value.count, 1, 100_000);
    case 'armyOrder':
      return hasKeys(value, ['kind', 'armyId', 'order']) && isInteger(value.armyId) && isEnum(value.order, ORDER_KINDS);
    case 'divanDirective':
      return hasKeys(value, ['kind', 'focus', 'autoTax', 'autoBuild', 'autoRecruit', 'budgetReserve']) &&
        isEnum(value.focus, DIVAN_FOCUSES) && typeof value.autoTax === 'boolean' && typeof value.autoBuild === 'boolean' &&
        typeof value.autoRecruit === 'boolean' && isNumber(value.budgetReserve);
    case 'migrateVillage':
    case 'buildRoad':
      return hasKeys(value, ['kind', 'to']) && isInteger(value.to, 0, 4095);
    case 'buildBridge':
      return hasKeys(value, ['kind', 'x', 'z']) && isNumber(value.x) && isNumber(value.z);
    case 'buildRoadAt':
      return hasKeys(value, ['kind', 'ax', 'az', 'bx', 'bz']) && isNumber(value.ax) && isNumber(value.az) && isNumber(value.bx) && isNumber(value.bz);
    default:
      return false;
  }
}

function isCourier(value: unknown): boolean {
  const fields = [
    'id', 'type', 'owner', 'payload', 'x', 'z', 'heading', 'path', 'origin', 'dest', 'gold', 'manpower', 'invest',
    'armyId', 'mode', 'speed', 'eta', 'risk', 'escort', 'reroutes', 'trade', 'tradePartner', 'startTick', 'tasks',
  ];
  if (!isRecord(value) || !hasKeys(value, fields, ['taxFrom'])) return false;
  return isInteger(value.id) && isEnum(value.type, ['courier', 'caravan']) && isInteger(value.owner, -1, 7) &&
    isEnum(value.payload, COURIER_PAYLOADS) && isNumber(value.x) && isNumber(value.z) && isNumber(value.heading) &&
    isArrayOf(value.path, 20_000, isPoint) && isInteger(value.origin, -1, 4095) && isInteger(value.dest, -1, 4095) &&
    isNumber(value.gold) && (value.taxFrom === undefined || isIdList(value.taxFrom, 4096, 0, 4095)) &&
    isNumber(value.manpower) && isText(value.invest, 128) && isInteger(value.armyId, -1) && isEnum(value.mode, ROUTE_MODES) &&
    isNumber(value.speed) && isNumber(value.eta) && isNumber(value.risk) && value.risk >= -1 && value.risk <= 1 && isInteger(value.escort, -1) &&
    isInteger(value.reroutes, 0) && typeof value.trade === 'boolean' && isInteger(value.tradePartner, -1, 7) &&
    isInteger(value.startTick) && isArrayOf(value.tasks, 128, isCourierTask);
}

function isSiege(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'province', 'attacker', 'armyIds', 'progress', 'wallHP', 'startTick', 'mode', 'breached', 'graceUntil']) &&
    isInteger(value.id) && isInteger(value.province, 0, 4095) && isInteger(value.attacker, -1, 7) &&
    isIdList(value.armyIds, 20_000) && isNumber(value.progress) && isNumber(value.wallHP) && isInteger(value.startTick) &&
    isEnum(value.mode, ['starve', 'assault']) && typeof value.breached === 'boolean' && isInteger(value.graceUntil);
}

function isBattleSide(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['armyIds', 'strength', 'startStrength', 'sectors', 'casualties']) &&
    isIdList(value.armyIds, 20_000) && isNumber(value.strength) && isNumber(value.startStrength) &&
    isArrayOf(value.sectors, 8, isNumber) && isNumber(value.casualties);
}

function isBattle(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'x', 'z', 'province', 'attacker', 'defender', 'round', 'momentum', 'startTick', 'terrainMod', 'weatherMod', 'siegeProvince']) &&
    isInteger(value.id) && isNumber(value.x) && isNumber(value.z) && isInteger(value.province, 0, 4095) &&
    isBattleSide(value.attacker) && isBattleSide(value.defender) && isInteger(value.round) && isNumber(value.momentum) &&
    isInteger(value.startTick) && isNumber(value.terrainMod) && isNumber(value.weatherMod) && isInteger(value.siegeProvince, -1, 4095);
}

function isCorps(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'owner', 'name', 'key', 'armyIds', 'order']) &&
    isInteger(value.id) && isInteger(value.owner, -1, 7) && isText(value.name) && isInteger(value.key, 0, 9) &&
    isIdList(value.armyIds, 20_000) && isArmyOrder(value.order);
}

function isPeaceTerms(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['provinces', 'tribute', 'vassalize']) &&
    isIdList(value.provinces, 4096, 0, 4095) && isNumber(value.tribute) && typeof value.vassalize === 'boolean';
}

function isTreaty(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'kind', 'a', 'b', 'since', 'until']) && isInteger(value.id) &&
    isEnum(value.kind, TREATY_KINDS) && isInteger(value.a, 0, 7) && isInteger(value.b, 0, 7) &&
    isInteger(value.since) && isInteger(value.until, -1);
}

function isWar(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'attackers', 'defenders', 'started', 'warscore', 'battleScore', 'leaderA', 'leaderD']) &&
    isInteger(value.id) && isIdList(value.attackers, 8, 0, 7) && isIdList(value.defenders, 8, 0, 7) &&
    isInteger(value.started) && isNumber(value.warscore) && isNumber(value.battleScore) &&
    isInteger(value.leaderA, -1, 7) && isInteger(value.leaderD, -1, 7);
}

function isCoalition(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'target', 'members', 'formed']) && isInteger(value.id) &&
    isInteger(value.target, 0, 7) && isIdList(value.members, 8, 0, 7) && isInteger(value.formed);
}

function isOffer(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'from', 'to', 'action', 'terms', 'expires']) && isInteger(value.id) &&
    isInteger(value.from, 0, 7) && isInteger(value.to, 0, 7) && isEnum(value.action, DIPLOMACY_ACTIONS) &&
    (value.terms === null || isPeaceTerms(value.terms)) && isInteger(value.expires);
}

function isDiplomacy(value: unknown, realmCount: number): boolean {
  return isRecord(value) && hasKeys(value, ['relations', 'treaties', 'wars', 'coalitions', 'offers', 'infamy', 'nextId']) &&
    Array.isArray(value.relations) && value.relations.length === realmCount * realmCount && value.relations.every(isNumber) &&
    isArrayOf(value.treaties, 512, isTreaty) && isArrayOf(value.wars, 256, isWar) &&
    isArrayOf(value.coalitions, 64, isCoalition) && isArrayOf(value.offers, 512, isOffer) &&
    Array.isArray(value.infamy) && value.infamy.length === realmCount && value.infamy.every(isNumber) && isInteger(value.nextId);
}

function isEvent(value: unknown): boolean {
  if (!isRecord(value) || !hasKeys(value, ['id', 'tick', 'kind', 'realm', 'other', 'province', 'severity', 'params'])) return false;
  if (!isRecord(value.params) || Object.keys(value.params).length > 128) return false;
  return isInteger(value.id) && isInteger(value.tick) && isEnum(value.kind, EVENT_KINDS) &&
    isInteger(value.realm, -1, 7) && isInteger(value.other, -1, 7) && isInteger(value.province, -1, 4095) &&
    isEnum(value.severity, ['info', 'good', 'warn', 'bad']) &&
    Object.values(value.params).every((entry) => isText(entry, 2048) || isNumber(entry));
}

function isVictory(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['kind', 'winner', 'tick'], ['participants']) &&
    isEnum(value.kind, [...VICTORY_KINDS, 'defeat', 'score', 'draw']) && isInteger(value.winner, -1, 7) && isInteger(value.tick) &&
    (value.participants === undefined || isIdList(value.participants, 8, 0, 7));
}

function isMatch(value: unknown): boolean {
  if (!isRecord(value) || !hasKeys(value, ['enabled', 'started', 'startedTick', 'preparationYears', 'targetScore', 'allianceCooldownYears', 'scores', 'battleScores']) ||
      typeof value.enabled !== 'boolean' || typeof value.started !== 'boolean' || !isInteger(value.startedTick, -1) ||
      !isInteger(value.preparationYears, 0, 100) || !isNumber(value.targetScore) || value.targetScore < 0 ||
      !isNumber(value.allianceCooldownYears) || value.allianceCooldownYears < 0 ||
      !isArrayOf(value.scores, 8, isNumber) || !isArrayOf(value.battleScores, 8, isNumber)) return false;
  const scores = value.scores as number[];
  const battleScores = value.battleScores as number[];
  if (!value.enabled) return !value.started && value.startedTick === -1 && scores.length === 0 && battleScores.length === 0;
  return scores.length > 0 && scores.length === battleScores.length &&
    scores.every((score) => score >= 0) && battleScores.every((score) => score >= 0);
}

function isSandbox(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['enabled', 'fogOfWar', 'taxMul', 'manpowerMul', 'speedMul', 'moraleMul']) &&
    typeof value.enabled === 'boolean' && typeof value.fogOfWar === 'boolean' && isNumber(value.taxMul) &&
    isNumber(value.manpowerMul) && isNumber(value.speedMul) && isNumber(value.moraleMul);
}

function isMultiplayerVictoryConfig(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['targetPreset', 'preparationYears', 'targetScore', 'allianceCooldownYears']) &&
    isEnum(value.targetPreset, ['short', 'standard', 'long']) && isInteger(value.preparationYears, 0, 100) &&
    isNumber(value.targetScore) && value.targetScore >= 1 && value.targetScore <= 1_000_000 &&
    isNumber(value.allianceCooldownYears) && value.allianceCooldownYears >= 0 && value.allianceCooldownYears <= 100;
}

function isConfig(value: unknown): boolean {
  const fields = [
    'kingdomName', 'dynastyName', 'rulerName', 'capitalName', 'bannerColor', 'emblem', 'banner', 'culture', 'seed', 'rivals',
    'victory', 'multiplayerVictory', 'difficulty', 'startingWealth', 'startingDevelopment', 'cityCount', 'villagesPerCity', 'provinceCount',
    'provinceScale', 'worldType', 'waterRatio', 'riverDensity', 'lakeDensity', 'sandbox',
  ];
  if (!isRecord(value) || !hasKeys(value, fields)) return false;
  return isText(value.kingdomName) && isText(value.dynastyName) && isText(value.rulerName) && isText(value.capitalName) &&
    isInteger(value.bannerColor, 0, 0xffffff) && isInteger(value.emblem, 0, 255) && isBanner(value.banner) &&
    isEnum(value.culture, CULTURES) && isText(value.seed, 128) && isInteger(value.rivals, 0, 7) &&
    isEnum(value.victory, VICTORY_KINDS) && isMultiplayerVictoryConfig(value.multiplayerVictory) && isEnum(value.difficulty, DIFFICULTIES) && isNumber(value.startingWealth) &&
    isNumber(value.startingDevelopment) && isInteger(value.cityCount, 0, 4096) && isInteger(value.villagesPerCity, 0, 4096) &&
    isInteger(value.provinceCount, 1, 4096) && isEnum(value.provinceScale, PROVINCE_SCALES) && isEnum(value.worldType, WORLD_TYPES) &&
    isNumber(value.waterRatio) && isNumber(value.riverDensity) && isNumber(value.lakeDensity) && typeof value.sandbox === 'boolean';
}

function isWeather(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['kind', 'until']) && isEnum(value.kind, WEATHER_KINDS) && isInteger(value.until);
}

function isTimelapse(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['tick', 'owners']) && isInteger(value.tick) && isText(value.owners, 4096);
}

function isRoad(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'a', 'b', 'points', 'major']) && isInteger(value.id) &&
    isInteger(value.a, 0, 4095) && isInteger(value.b, 0, 4095) && isArrayOf(value.points, 20_000, isPoint) && typeof value.major === 'boolean';
}

function isBridge(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'x', 'z', 'angle', 'length', 'kind', 'roadId']) && isInteger(value.id) &&
    isNumber(value.x) && isNumber(value.z) && isNumber(value.angle) && isNumber(value.length) &&
    isEnum(value.kind, ['stone', 'timber']) && isInteger(value.roadId, -1);
}

function isSettlementChange(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['id', 'settlement', 'x', 'z'], ['name']) && isInteger(value.id, 0, 4095) &&
    isEnum(value.settlement, SETTLEMENTS) && isNumber(value.x) && isNumber(value.z) &&
    (value.name === undefined || isText(value.name));
}

export const sessionPacketValidators = {
  isRecord,
  hasKeys,
  isInteger,
  isNumber,
  isArrayOf,
  hasUniqueRecords,
  isIdList,
  isRealm,
  isProvince,
  isArmy,
  isCourier,
  isSiege,
  isBattle,
  isCorps,
  isWeather,
  isDiplomacy,
  isEvent,
  isTimelapse,
  isVictory,
  isMatch,
  isSandbox,
  isConfig,
  isRoad,
  isBridge,
  isSettlementChange,
};
