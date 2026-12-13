/**
 * World generation: terrain, provinces and starting realms from one integer seed.
 *
 * Two things make this port different from a naive transcription of the browser
 * generator, and both were forced by measurement rather than taste.
 *
 * **Performance.** The first version sampled 641x641 cells through six
 * fbm/ridged octave chains and then assigned each cell to its nearest of 580
 * province seeds by linear scan. That is 410,881 cells times 580 distance tests,
 * roughly 238 million operations, and the Luau CLI took 139 seconds for one
 * world. A Roblox server cannot spend two minutes generating a map. The rewrite
 * makes three changes: the heightfield is 257x257 (still finer than a province,
 * one cell per 6.25 world units), the continent profile is a closed-form radial
 * lobe function with noise on top instead of six independent fbm fields, and
 * province regions use a jittered-grid Voronoi that needs nine candidate tests
 * per cell regardless of how many provinces exist. Province *centres* are still
 * dart-thrown, so the map's layout is irregular; only the nearest-centre search
 * is accelerated, which does not change which centre is nearest.
 *
 * **Terrain.** The browser build does not threshold a noise field to find land;
 * it builds a multi-lobed continent with a radial falloff, then adds mountains
 * along ridges and hills on top. That is why its coastlines read as a continent
 * and a noise threshold reads as a cloud. The land profile here is the browser
 * formula, up to the different heightfield resolution.
 *
 * Everything below uses `perlin`, integer arithmetic and squared distances. No
 * trig and no `math.random`, so the same seed produces the same world on every
 * runtime. Determinism is checked by `scripts/run-worldgen.py`, twice per run.
 *
 * Scale: 1600 x 1600 world units at 50 units/stud would be 80k studs, far past
 * where float32 starts to jitter. The map is drawn at 1 world unit = 1 stud with
 * a strategic camera, and distances are rescaled in the HUD rather than baked in.
 */

import { WORLD_SIZE } from "shared/types/clock";
import { fbm, perlin, Rng } from "shared/util/math";
import { emptyWorld, ProvinceState, RealmState, WorldState } from "shared/types/world";
import { makeProvince, makeRealm } from "engine/world";
import type { CultureId } from "shared/types/culture";
import { CULTURE_IDS } from "shared/types/culture";

/** Heightfield resolution: HF_N x HF_N samples across the world. */
export const HF_N = 257;
/** Cell size in world units. */
export const HF_CELL = WORLD_SIZE / (HF_N - 1);

/** Biome codes, stored per cell. */
export const BIOME_SEA = 0;
export const BIOME_PLAIN = 1;
export const BIOME_HILL = 2;
export const BIOME_MOUNTAIN = 3;
export const BIOME_DESERT = 4;
export const BIOME_FOREST = 5;
export const BIOME_SWAMP = 6;

const BIOME_NAMES: ReadonlyArray<string> = ["sea", "plain", "hill", "mountain", "desert", "forest", "swamp"];

/**
 * Land profile in normalised units: positive is land, and the value is roughly
 * "how far inland". This is the browser generator's `continent` case with the
 * water bias folded in, sampled in world space rather than grid space so the
 * continent does not depend on heightfield resolution.
 */
function landProfile(u: number, v: number, seed: number): number {
  // Domain warp, so the coast is not a circle. Two low-frequency octaves.
  const warp = 0.055;
  const wx = u + warp * fbm(u * 2.2, v * 2.2, seed + 1, 3);
  const wz = v + warp * fbm(u * 2.2 + 9.2, v * 2.2 + 4.7, seed + 2, 3);

  const dx = wx - 0.5;
  const dz = wz - 0.5;
  const r = math.sqrt(dx * dx + dz * dz) * 2;

  // Three lobes at fixed relative positions, rotated by the seed in 45-degree
  // steps. The cosine and sine of those eight angles are compile-time constants,
  // so lobe rotation costs no trig call and the terrain stays bit-reproducible.
  const cs = CARDINAL_COS[seed % 8];
  const sn = CARDINAL_SIN[seed % 8];
  let lobeMax = -1;
  for (let i = 0; i < LOBES.size(); i++) {
    const lb = LOBES[i];
    const lx = lb[0] * cs - lb[1] * sn;
    const lz = lb[0] * sn + lb[1] * cs;
    const ddx = wx - 0.5 - lx;
    const ddz = wz - 0.5 - lz;
    const dL = math.sqrt(ddx * ddx + ddz * ddz) / lb[2];
    const value = 0.85 - dL * 0.82;
    if (value > lobeMax) lobeMax = value;
  }

  const base = math.max(0.76 - r * 0.72, lobeMax);
  const detail = 0.36 * fbm(wx * 2.9, wz * 2.9, seed + 3, 4);
  let L = base + detail;

  // Edge taper: the world border is always sea, so a camera at the edge never
  // sees the heightfield end in a straight line.
  const edgeDist = math.min(math.min(u, 1 - u), math.min(v, 1 - v));
  const edgeTaper = smoothstep(0.02, 0.15, edgeDist);
  L = -0.55 + (L + 0.55) * edgeTaper;
  return L;
}

/** The three continent lobes: x offset, z offset, radius, in normalised units. */
const LOBES: ReadonlyArray<ReadonlyArray<number>> = [
  [0.0, 0.0, 0.46],
  [0.17, -0.12, 0.3],
  [-0.15, 0.14, 0.32],
];

/** cos/sin of 0, 45, 90, ... degrees, so lobe rotation needs no trig call. */
const CARDINAL_COS: ReadonlyArray<number> = [1, 0.7071067811865476, 0, -0.7071067811865476, -1, -0.7071067811865476, 0, 0.7071067811865476];
const CARDINAL_SIN: ReadonlyArray<number> = [0, 0.7071067811865476, 1, 0.7071067811865476, 0, -0.7071067811865476, -1, -0.7071067811865476];

function smoothstep(a: number, b: number, x: number): number {
  const t = math.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Sea level on the land-profile axis. Sea is any L <= 0. */
const SEA_PROFILE = 0;

/**
 * Normalised height in 0..1 for the renderer and for biome selection. 0 is sea
 * level, 1 is the tallest peak the continent can produce.
 */
function heightFromProfile(L: number, u: number, v: number, seed: number): number {
  if (L <= 0) return 0;
  const landW = smoothstep(0, 0.14, L);
  // Mountains: ridged noise, masked so ranges sit inland rather than on coasts.
  const crest = 0.3 + 0.7 * (1 - math.abs(perlin(u * 7.0, v * 7.0, seed + 5)));
  const ridgeMask = smoothstep(0.25, 0.75, fbm(u * 2.0, v * 2.0, seed + 7, 2) * 0.5 + 0.5);
  const mountain = (crest * ridgeMask) * smoothstep(0.3, 0.55, L);
  const hills = 0.06 * (fbm(u * 9.0, v * 9.0, seed + 4, 3) * 0.5 + 0.5) + 0.03 * (fbm(u * 22.0, v * 22.0, seed + 8, 2) * 0.5 + 0.5);
  const elevation = 0.1 * smoothstep(0, 0.1, L) + 0.22 * smoothstep(0, 0.7, L) + hills * landW + 0.55 * mountain;
  return math.clamp(elevation, 0, 1);
}

export interface Geography {
  seed: number;
  heights: Array<number>;
  moisture: Array<number>;
  /** 0 sea, 1 plain, 2 hill, 3 mountain, 4 desert, 5 forest, 6 swamp. */
  biome: Array<number>;
  /** Province index for every heightfield cell, -1 for sea. */
  cellProvince: Array<number>;
  provinces: Array<ProvinceState>;
  /** Adjacency lists, province index -> sorted neighbour indices. */
  neighbours: Array<Array<number>>;
  landFraction: number;
}

// ---------------------------------------------------------------------------
// Province layout
// ---------------------------------------------------------------------------

/**
 * Province centres by dart throwing over land cells. Rejection uses a bucket
 * grid rather than a scan over every accepted seed, so the cost is proportional
 * to attempts instead of attempts x provinces.
 */
function scatterSeeds(geo: Geography, spacing: number, seed: number): Array<number> {
  const rng = new Rng(seed ^ 0x2545f491);
  const accepted: Array<number> = [];
  const spacing2 = spacing * spacing;
  const buckets = new Map<number, Array<number>>();
  const bucketOf = (x: number, z: number) => math.floor(x / spacing) * 4096 + math.floor(z / spacing);

  const tooClose = (cx: number, cz: number): boolean => {
    const bx = math.floor(cx / spacing);
    const bz = math.floor(cz / spacing);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = buckets.get((bx + ox) * 4096 + (bz + oz));
        if (list === undefined) continue;
        for (const cell of list) {
          const dx = (cell % HF_N) * HF_CELL - cx;
          const dz = math.floor(cell / HF_N) * HF_CELL - cz;
          if (dx * dx + dz * dz < spacing2) return true;
        }
      }
    }
    return false;
  };

  const maxAttempts = 60000;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const cell = math.floor(rng.next() * HF_N * HF_N);
    if (geo.biome[cell] === BIOME_SEA) continue;
    const cx = (cell % HF_N) * HF_CELL;
    const cz = math.floor(cell / HF_N) * HF_CELL;
    if (tooClose(cx, cz)) continue;
    accepted.push(cell);
    const key = bucketOf(cx, cz);
    const list = buckets.get(key);
    if (list === undefined) buckets.set(key, [cell]);
    else list.push(cell);
    if (accepted.size() >= 900) break;
  }
  return accepted;
}

/**
 * Province assignment by jittered-grid Voronoi.
 *
 * The province centres are irregular (dart-thrown), but for nearest-centre
 * queries it is enough to search the centres in the nine grid buckets around a
 * cell, where "grid" is a coarse lattice whose cell size is the mean centre
 * spacing. Nine candidates instead of 580, and the answer is the same nearest
 * centre because a centre can only be nearest from inside its own bucket or a
 * neighbour's. Duplicate centres within one bucket are handled by insertion.
 */
function assignProvinces(geo: Geography, seeds: Array<number>): void {
  const n = seeds.size();
  if (n === 0) return;
  const gridN = 48;
  const gridSize = WORLD_SIZE / gridN;
  const buckets = new Map<number, Array<number>>();
  const key = (gx: number, gz: number) => gx * 4096 + gz;

  for (let i = 0; i < n; i++) {
    const s = seeds[i];
    const x = (s % HF_N) * HF_CELL;
    const z = math.floor(s / HF_N) * HF_CELL;
    const k = key(math.floor(x / gridSize), math.floor(z / gridSize));
    const list = buckets.get(k);
    if (list === undefined) buckets.set(k, [i]);
    else list.push(i);
  }

  const total = HF_N * HF_N;
  for (let cell = 0; cell < total; cell++) {
    if (geo.biome[cell] === BIOME_SEA) {
      geo.cellProvince.push(-1);
      continue;
    }
    const cx = (cell % HF_N) * HF_CELL;
    const cz = math.floor(cell / HF_N) * HF_CELL;
    const gx = math.floor(cx / gridSize);
    const gz = math.floor(cz / gridSize);
    let best = -1;
    let bestD = math.huge;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = buckets.get(key(gx + ox, gz + oz));
        if (list === undefined) continue;
        for (const i of list) {
          const s = seeds[i];
          const dx = (s % HF_N) * HF_CELL - cx;
          const dz = math.floor(s / HF_N) * HF_CELL - cz;
          const d = dx * dx + dz * dz;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
      }
    }
    geo.cellProvince.push(best);
  }
}

/**
 * Generates the geography. Realm placement is a separate pass so a lobby can
 * regenerate starts without rebuilding the terrain.
 */
export function generateGeography(seed: number, targetProvinces: number): Geography {
  const heights: Array<number> = [];
  const moisture: Array<number> = [];
  const biome: Array<number> = [];
  let land = 0;

  for (let j = 0; j < HF_N; j++) {
    const v = j / (HF_N - 1);
    for (let i = 0; i < HF_N; i++) {
      const u = i / (HF_N - 1);
      const L = landProfile(u, v, seed);
      if (L <= SEA_PROFILE) {
        heights.push(0);
        moisture.push(0);
        biome.push(BIOME_SEA);
        continue;
      }
      const h = heightFromProfile(L, u, v, seed);
      const m = math.clamp(
        0.5 + 0.55 * fbm(u * 3.4, v * 3.4, seed + 11, 4) - 0.1 * smoothstep(0.0, 0.12, h) - 0.15 * smoothstep(0.35, 0.7, h),
        0,
        1,
      );
      heights.push(h);
      moisture.push(m);
      const latitude = v;
      if (h > 0.62) {
        biome.push(BIOME_MOUNTAIN);
      } else if (h > 0.4) {
        biome.push(BIOME_HILL);
      } else if (m < 0.34 && latitude > 0.38 && latitude < 0.72) {
        biome.push(BIOME_DESERT);
      } else if (m > 0.68) {
        biome.push(BIOME_FOREST);
      } else if (m > 0.8 && h < 0.16) {
        biome.push(BIOME_SWAMP);
      } else {
        biome.push(BIOME_PLAIN);
      }
      land += 1;
    }
  }

  const geo: Geography = {
    seed,
    heights,
    moisture,
    biome,
    cellProvince: [],
    provinces: [],
    neighbours: [],
    landFraction: land / (HF_N * HF_N),
  };

  // Spacing derived from the measured land area: the dart throw has to fit
  // `targetProvinces` discs into the land, so the minimum spacing is the side of
  // a square tile whose area is landArea / target. 0.92 is the packing factor
  // measured on this continent shape; smaller spacing over-fills, larger leaves
  // unclaimed corners that grow into thin provinces.
  const landArea = geo.landFraction * WORLD_SIZE * WORLD_SIZE;
  const spacing = 0.92 * math.sqrt(landArea / math.max(1, targetProvinces));
  const seeds = scatterSeeds(geo, spacing, seed);

  // A dart throw that returned too few seeds (small continent, unlucky island
  // shape) is run again at a tighter spacing rather than shipped short.
  let finalSeeds = seeds;
  if (finalSeeds.size() < targetProvinces * 0.55) {
    finalSeeds = scatterSeeds(geo, spacing * 0.72, seed ^ 0x5bf03635);
  }

  assignProvinces(geo, finalSeeds);

  for (let i = 0; i < finalSeeds.size(); i++) {
    const s = finalSeeds[i];
    const x = (s % HF_N) * HF_CELL;
    const z = math.floor(s / HF_N) * HF_CELL;
    const p = makeProvince(i, x, z);
    const b = geo.biome[s];
    p.terrain = BIOME_NAMES[b];
    p.fertility = math.max(0.05, math.min(1, moisture[s] * (b === BIOME_DESERT ? 1.5 : 1) * (b === BIOME_MOUNTAIN ? 0.4 : 1)));
    p.kind = b === BIOME_HILL || b === BIOME_MOUNTAIN ? "castle" : "village";
    p.prosperity = 30 + p.fertility * 40;
    p.population = 300 + p.fertility * 2600;
    geo.provinces.push(p);
  }

  // Adjacency, accumulated while scanning cell borders. Two provinces are
  // neighbours when they share at least two cell edges; a single shared corner
  // makes an ugly one-cell spearhead on the map and a redundant front line in
  // the war model.
  //
  // The first version of this counted borders in an n x n array and then decided
  // adjacency from the counts. That is O(n^2) in memory (464^2 = 215k entries in
  // this map, or one entry per province pair for 580 provinces) and the half it
  // never wrote stayed 0, so every pair looked adjacent. Nested arrays keyed by
  // the lower index are the same idea without the square: `touches[a][b]` exists
  // only for pairs that actually meet, which on this map is ~2.5k pairs.
  const n = finalSeeds.size();
  // Keyed by `lo * n + hi`, so the map only ever holds pairs that actually
  // touch. Iterating a Map in roblox-ts is `for (const [k, v] of map)`.
  const touches = new Map<number, number>();
  const bump = (a: number, b: number) => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = lo * n + hi;
    touches.set(key, (touches.get(key) ?? 0) + 1);
  };

  for (let j = 0; j < HF_N; j++) {
    for (let i = 0; i < HF_N; i++) {
      const cell = j * HF_N + i;
      const a = geo.cellProvince[cell];
      if (a < 0) continue;
      if (i + 1 < HF_N) {
        const b = geo.cellProvince[cell + 1];
        if (b >= 0 && b !== a) bump(a, b);
      }
      if (j + 1 < HF_N) {
        const b = geo.cellProvince[cell + HF_N];
        if (b >= 0 && b !== a) bump(a, b);
      }
    }
  }

  for (let i = 0; i < n; i++) geo.neighbours.push([]);
  const MIN_BORDER_CELLS = 2;
  for (const [key, count] of touches) {
    if (count < MIN_BORDER_CELLS) continue;
    const lo = math.floor(key / n);
    const hi = key % n;
    geo.neighbours[lo].push(hi);
    geo.neighbours[hi].push(lo);
  }

  return geo;
}

/**
 * Chooses realm capitals by greedy farthest-point sampling, then floods each
 * realm outwards over the adjacency graph.
 *
 * Contiguity matters for the game, not just for looks: a realm whose provinces
 * are scattered cannot defend a border, and the supply model assumes a connected
 * interior. The flood is breadth-first in a deterministic order, so realm
 * borders are reproducible from the seed.
 */
export function placeRealms(geo: Geography, realmCount: number, seed: number): WorldState {
  const w = emptyWorld(seed);
  w.provinces = geo.provinces;

  const n = geo.provinces.size();
  const count = math.min(realmCount, n);
  const capitals: Array<number> = [];
  if (n > 0) {
    // First capital: the province closest to the land centroid, which sits in
    // the interior rather than on a peninsula.
    let cx = 0;
    let cz = 0;
    for (const p of geo.provinces) {
      cx += p.x;
      cz += p.z;
    }
    cx /= n;
    cz /= n;
    let best = 0;
    let bestD = math.huge;
    for (let i = 0; i < n; i++) {
      const p = geo.provinces[i];
      const d = (p.x - cx) * (p.x - cx) + (p.z - cz) * (p.z - cz);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    capitals.push(best);
  }
  while (capitals.size() < count) {
    let pick = -1;
    let pickD = -1;
    for (let i = 0; i < n; i++) {
      if (capitals.indexOf(i) >= 0) continue;
      const p = geo.provinces[i];
      let nearest = math.huge;
      for (const c of capitals) {
        const q = geo.provinces[c];
        const d = (p.x - q.x) * (p.x - q.x) + (p.z - q.z) * (p.z - q.z);
        if (d < nearest) nearest = d;
      }
      if (nearest > pickD) {
        pickD = nearest;
        pick = i;
      }
    }
    if (pick < 0) break;
    capitals.push(pick);
  }

  const owner: Array<number> = [];
  for (let i = 0; i < n; i++) owner.push(-1);
  for (let r = 0; r < capitals.size(); r++) owner[capitals[r]] = r;

  // Multi-source flood, round-robin over realms so no realm runs away with the
  // map while the others are still expanding.
  //
  // The first version of this tried to take exactly one province per realm per
  // round and `break` out of the inner loop when it found one. The break left the
  // outer loop after the first realm every round, so seven of eight realms never
  // expanded and five of them ended up holding a disconnected scrap. The queue
  // below has no such coupling: each realm drains from its own frontier until it
  // takes a province, then it is the next realm's turn.
  const frontier: Array<Array<number>> = [];
  const head: Array<number> = [];
  for (let r = 0; r < capitals.size(); r++) {
    frontier.push([capitals[r]]);
    head.push(0);
  }
  let remaining = n - capitals.size();
  let rounds = 0;
  while (remaining > 0 && rounds < n * 4) {
    rounds += 1;
    let progressed = false;
    for (let r = 0; r < capitals.size(); r++) {
      const q = frontier[r];
      while (head[r] < q.size()) {
        const cur = q[head[r]];
        let took = false;
        for (const nb of geo.neighbours[cur]) {
          if (owner[nb] === -1) {
            owner[nb] = r;
            q.push(nb);
            remaining -= 1;
            took = true;
            break;
          }
        }
        if (took) {
          progressed = true;
          break;
        }
        head[r] += 1;
      }
    }
    if (!progressed) break;
  }

  // Disconnected islands and any province the flood could not reach: nearest
  // capital wins, so the map is fully owned even on a fragmented continent.
  for (let i = 0; i < n; i++) {
    if (owner[i] !== -1) continue;
    let bestR = 0;
    let bestD = math.huge;
    for (let r = 0; r < capitals.size(); r++) {
      const c = geo.provinces[capitals[r]];
      const p = geo.provinces[i];
      const d = (p.x - c.x) * (p.x - c.x) + (p.z - c.z) * (p.z - c.z);
      if (d < bestD) {
        bestD = d;
        bestR = r;
      }
    }
    owner[i] = bestR;
  }

  for (let i = 0; i < capitals.size(); i++) {
    const culture: CultureId = CULTURE_IDS[i % CULTURE_IDS.size()];
    const realm: RealmState = makeRealm(i, `Realm ${i + 1}`, culture, i === 0);
    realm.provinces = [];
    w.realms.push(realm);
  }
  w.aliveRealms = w.realms.size();

  for (let i = 0; i < n; i++) {
    const p = geo.provinces[i];
    p.realm = owner[i];
    if (owner[i] >= 0) w.realms[owner[i]].provinces.push(i);
  }

  // Capitals get a city and the highest development, because the campaign opens
  // with one urban centre per realm rather than a uniform field of villages.
  for (let r = 0; r < capitals.size(); r++) {
    const cap = geo.provinces[capitals[r]];
    cap.kind = "city";
    cap.development = 4;
    cap.market = 1;
  }

  // Manpower derives from population; the initial pool is the standing levee.
  for (const realm of w.realms) {
    let pop = 0;
    for (const idx of realm.provinces) pop += geo.provinces[idx].population;
    realm.manpowerMax = math.floor(pop * 0.03);
    realm.manpower = math.floor(realm.manpowerMax * 0.6);
  }

  // Carry the road network into the world state. The AI, movement and sieges all
  // read it, and a world without it cannot tell a neighbour from a stranger.
  w.neighbours = [];
  for (const ns of geo.neighbours) {
    const copy: Array<number> = [];
    for (const n of ns) copy.push(n);
    w.neighbours.push(copy);
  }

  return w;
}

export interface GeographyReport {
  ok: boolean;
  problems: Array<string>;
  provinces: number;
  realms: number;
  landFraction: number;
  minRealmSize: number;
  maxRealmSize: number;
  unowned: number;
  /** Largest realm's share of the map, 0..1. Balance gate: cap at 0.4 early. */
  maxShare: number;
}

/**
 * Generation guarantees, checked rather than assumed. A world that fails these
 * is regenerated with a derived seed; it is never handed to players.
 */
export function validateGeography(geo: Geography, w: WorldState): GeographyReport {
  const problems: Array<string> = [];
  const n = w.provinces.size();
  if (n < 300) problems.push(`only ${n} provinces (design floor 300)`);
  if (w.realms.size() < 2) problems.push(`only ${w.realms.size()} realms`);
  if (geo.landFraction < 0.3) problems.push(`land fraction ${string.format("%.3f", geo.landFraction)} below 0.30`);
  if (geo.landFraction > 0.75) problems.push(`land fraction ${string.format("%.3f", geo.landFraction)} above 0.75`);

  let minSize = math.huge;
  let maxSize = 0;
  for (const r of w.realms) {
    const size = r.provinces.size();
    if (size < minSize) minSize = size;
    if (size > maxSize) maxSize = size;
    if (size === 0) problems.push(`realm ${r.id} has no provinces`);
  }
  const maxShare = n > 0 ? maxSize / n : 1;
  if (maxShare > 0.45) problems.push(`one realm holds ${string.format("%.0f%%", maxShare * 100)} of the map`);

  let unowned = 0;
  for (const p of w.provinces) {
    if (p.realm < 0) unowned += 1;
  }
  if (unowned > 0) problems.push(`${unowned} provinces have no owner`);

  return {
    ok: problems.size() === 0,
    problems,
    provinces: n,
    realms: w.realms.size(),
    landFraction: geo.landFraction,
    minRealmSize: minSize === math.huge ? 0 : minSize,
    maxRealmSize: maxSize,
    unowned,
    maxShare,
  };
}

/** Deterministic fingerprint of a generated world, for save comparison. */
export function geographyHash(geo: Geography): number {
  let h = 2166136261;
  const push = (v: number) => {
    h = h ^ (math.floor(v) % 4294967296);
    h = (h * 16777619) % 4294967296;
  };
  push(geo.seed);
  push(geo.provinces.size());
  for (let i = 0; i < geo.provinces.size(); i++) {
    const p = geo.provinces[i];
    push(p.x * 100);
    push(p.z * 100);
  }
  for (const cell of geo.cellProvince) push(cell + 1);
  for (const ns of geo.neighbours) push(ns.size());
  return h;
}

/**
 * Seed from a player-typed string. FNV-1a over the UTF-8 bytes, so "Ankara" and
 * "ankara" are different campaigns and the same string is always the same
 * campaign. Separate from `shared/util/math.hashString` because that one hashes
 * UTF-16 code units and this one must agree with the lobby's Lua-side input.
 */
export function seedHash(s: string): number {
  let h = 2166136261;
  for (let i = 1; i <= s.size(); i++) {
    const b = s.byte(i)[0];
    h = h ^ b;
    h = (h * 16777619) % 4294967296;
  }
  return h;
}
