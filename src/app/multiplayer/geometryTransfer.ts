/** Compressed, bounded geometry transfer for read-only guest rendering. */
import type { GeometryPacket, ProvinceGeo } from '../../shared/types/world';
import { HF_N, RASTER_N, WORLD_SIZE } from '../../shared/types/world';
import type { GameSessionParseError, GameSessionParseResult } from '../../shared/types/session';
import {
  MAX_GAME_SESSION_GEOMETRY_CHARS,
  decodeGuestGeometryFrames,
  encodeGuestGeometryFrames,
} from '../../shared/types/session';

const MAX_GEOMETRY_JSON_BYTES = 64 * 1024 * 1024;
const MAX_GEOMETRY_PROVINCES = 4096;
const MAX_GEOMETRY_FEATURES = 20_000;
const MAX_GEOMETRY_POINTS = 1_000_000;
const BIOMES = new Set(['plains', 'forest', 'hills', 'mountain', 'steppe', 'marsh', 'coast']);
const SETTLEMENTS = new Set(['city', 'castle', 'village', 'none']);
const MOUTHS = new Set(['sea', 'lake', 'edge', 'river']);
const BRIDGE_KINDS = new Set(['stone', 'timber']);

class GeometryCodecFault extends Error {
  constructor(readonly code: GameSessionParseError) {
    super(code);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isInteger(value: unknown, min: number, max: number): value is number {
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
}

function isNumberArray(
  value: unknown,
  minLength: number,
  maxLength: number,
  valid: (entry: number) => boolean = Number.isFinite,
): value is number[] {
  return Array.isArray(value) && value.length >= minLength && value.length <= maxLength &&
    value.every((entry) => typeof entry === 'number' && valid(entry));
}

function isPointList(value: unknown, provinceCount: number): value is { x: number; z: number }[] {
  return Array.isArray(value) && value.length >= 2 && value.length <= MAX_GEOMETRY_POINTS &&
    value.every((point) => isRecord(point) && isFiniteNumber(point.x) && point.x >= 0 && point.x <= WORLD_SIZE &&
      isFiniteNumber(point.z) && point.z >= 0 && point.z <= WORLD_SIZE) && provinceCount > 0;
}

function isProvinceGeo(value: unknown, id: number, provinceCount: number): value is ProvinceGeo {
  if (!isRecord(value) || value.id !== id || typeof value.name !== 'string' || value.name.length > 128) return false;
  if (!isFiniteNumber(value.x) || value.x < 0 || value.x > WORLD_SIZE || !isFiniteNumber(value.z) || value.z < 0 || value.z > WORLD_SIZE) return false;
  if (!isNumberArray(value.polygon, 6, 1024, (entry) => Number.isFinite(entry) && entry >= 0 && entry <= WORLD_SIZE) || value.polygon.length % 2 !== 0) return false;
  if (!isNumberArray(value.neighbors, 0, provinceCount, (entry) => Number.isInteger(entry) && entry >= 0 && entry < provinceCount)) return false;
  if (!isFiniteNumber(value.area) || value.area < 0 || typeof value.biome !== 'string' || !BIOMES.has(value.biome)) return false;
  if (!isFiniteNumber(value.avgHeight) || !isFiniteNumber(value.maxHeight) || !isFiniteNumber(value.fertility) || value.fertility < 0 || value.fertility > 1) return false;
  if (!isFiniteNumber(value.forest) || value.forest < 0 || value.forest > 1 || typeof value.coastal !== 'boolean' || typeof value.riverAdj !== 'boolean') return false;
  return typeof value.settlement === 'string' && SETTLEMENTS.has(value.settlement) &&
    isInteger(value.hubCity, -1, provinceCount - 1) && isFiniteNumber(value.seatHeight);
}

function isGeometryCollections(value: Record<string, unknown>, provinceCount: number): boolean {
  if (!Array.isArray(value.rivers) || value.rivers.length > MAX_GEOMETRY_FEATURES ||
      !Array.isArray(value.lakes) || value.lakes.length > MAX_GEOMETRY_FEATURES ||
      !Array.isArray(value.roads) || value.roads.length > MAX_GEOMETRY_FEATURES ||
      !Array.isArray(value.bridges) || value.bridges.length > MAX_GEOMETRY_FEATURES) return false;
  let pointCount = 0;
  for (const river of value.rivers) {
    if (!isRecord(river) || !isInteger(river.id, 0, MAX_GEOMETRY_FEATURES) || !isFiniteNumber(river.flow) || river.flow < 0 ||
        typeof river.major !== 'boolean' || typeof river.mouth !== 'string' || !MOUTHS.has(river.mouth) || !Array.isArray(river.points) || river.points.length < 2) return false;
    pointCount += river.points.length;
    if (pointCount > MAX_GEOMETRY_POINTS || !river.points.every((point) => isRecord(point) && isFiniteNumber(point.x) && point.x >= 0 && point.x <= WORLD_SIZE &&
        isFiniteNumber(point.z) && point.z >= 0 && point.z <= WORLD_SIZE && isFiniteNumber(point.w) && point.w >= 0 && isFiniteNumber(point.h))) return false;
  }
  for (const lake of value.lakes) {
    if (!isRecord(lake) || !isInteger(lake.id, 0, MAX_GEOMETRY_FEATURES) || !isFiniteNumber(lake.x) || lake.x < 0 || lake.x > WORLD_SIZE ||
        !isFiniteNumber(lake.z) || lake.z < 0 || lake.z > WORLD_SIZE || !isFiniteNumber(lake.level) || !isFiniteNumber(lake.radius) || lake.radius < 0) return false;
  }
  for (const road of value.roads) {
    if (!isRecord(road) || !isInteger(road.id, 0, MAX_GEOMETRY_FEATURES) || !isInteger(road.a, 0, provinceCount - 1) ||
        !isInteger(road.b, 0, provinceCount - 1) || typeof road.major !== 'boolean' || !isPointList(road.points, provinceCount)) return false;
    pointCount += road.points.length;
    if (pointCount > MAX_GEOMETRY_POINTS) return false;
  }
  for (const bridge of value.bridges) {
    if (!isRecord(bridge) || !isInteger(bridge.id, 0, MAX_GEOMETRY_FEATURES) || !isFiniteNumber(bridge.x) || bridge.x < 0 || bridge.x > WORLD_SIZE ||
        !isFiniteNumber(bridge.z) || bridge.z < 0 || bridge.z > WORLD_SIZE || !isFiniteNumber(bridge.angle) || !isFiniteNumber(bridge.length) || bridge.length < 0 ||
        typeof bridge.kind !== 'string' || !BRIDGE_KINDS.has(bridge.kind) || !isInteger(bridge.roadId, -1, MAX_GEOMETRY_FEATURES)) return false;
  }
  return true;
}

function isSerializableGeometry(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value) || !isInteger(value.seed, 0, 0xffff_ffff) || !isInteger(value.checksum, -0x8000_0000, 0xffff_ffff)) return false;
  if (!isRecord(value.hf) || value.hf.n !== HF_N || value.hf.size !== WORLD_SIZE) return false;
  const heightCount = HF_N * HF_N;
  if (!isNumberArray(value.hf.heights, heightCount, heightCount) || !isNumberArray(value.hf.moisture, heightCount, heightCount) ||
      !isNumberArray(value.hf.forest, heightCount, heightCount) || !isNumberArray(value.hf.flowX, heightCount, heightCount) || !isNumberArray(value.hf.flowZ, heightCount, heightCount)) return false;
  if (!Array.isArray(value.hf.waterSurface) || value.hf.waterSurface.length !== heightCount ||
      !value.hf.waterSurface.every((entry) => entry === null || isFiniteNumber(entry))) return false;
  if (!Array.isArray(value.provinces)) return false;
  const provinces = value.provinces;
  const provinceCount = provinces.length;
  if (provinceCount < 1 || provinceCount > MAX_GEOMETRY_PROVINCES || !provinces.every((province, id) => isProvinceGeo(province, id, provinceCount))) return false;
  if (!isNumberArray(value.sites, provinceCount * 2, provinceCount * 2, (entry) => Number.isFinite(entry) && entry >= 0 && entry <= WORLD_SIZE)) return false;
  if (!isNumberArray(value.raster, RASTER_N * RASTER_N, RASTER_N * RASTER_N, (entry) => Number.isInteger(entry) && entry >= 0 && entry <= 0xffff)) return false;
  if (!isNumberArray(value.realmStarts, 0, 8, (entry) => Number.isInteger(entry) && entry >= 0 && entry < provinceCount) ||
      !isNumberArray(value.startOwners, provinceCount, provinceCount, (entry) => Number.isInteger(entry) && entry >= -1 && entry <= 7) ||
      !isInteger(value.throneProvince, -1, provinceCount - 1)) return false;
  return isGeometryCollections(value, provinceCount);
}

function assertSourceGeometry(packet: GeometryPacket): void {
  const heightCount = HF_N * HF_N;
  if (!Number.isSafeInteger(packet.seed) || !Number.isSafeInteger(packet.checksum) || packet.hf.n !== HF_N || packet.hf.size !== WORLD_SIZE ||
      packet.hf.heights.length !== heightCount || packet.hf.moisture.length !== heightCount || packet.hf.forest.length !== heightCount ||
      packet.hf.waterSurface.length !== heightCount || packet.hf.flowX.length !== heightCount || packet.hf.flowZ.length !== heightCount ||
      packet.raster.length !== RASTER_N * RASTER_N || packet.provinces.length < 1 || packet.provinces.length > MAX_GEOMETRY_PROVINCES) {
    throw new GeometryCodecFault('geometry-invalid');
  }
}

function serializeGeometry(packet: GeometryPacket): Uint8Array {
  assertSourceGeometry(packet);
  const serializable = {
    seed: packet.seed,
    checksum: packet.checksum,
    hf: {
      n: packet.hf.n,
      size: packet.hf.size,
      heights: Array.from(packet.hf.heights),
      moisture: Array.from(packet.hf.moisture),
      forest: Array.from(packet.hf.forest),
      waterSurface: Array.from(packet.hf.waterSurface, (height) => Number.isNaN(height) ? null : height),
      flowX: Array.from(packet.hf.flowX),
      flowZ: Array.from(packet.hf.flowZ),
    },
    provinces: packet.provinces,
    sites: packet.sites,
    rivers: packet.rivers,
    lakes: packet.lakes,
    roads: packet.roads,
    bridges: packet.bridges,
    raster: Array.from(packet.raster),
    realmStarts: packet.realmStarts,
    startOwners: packet.startOwners,
    throneProvince: packet.throneProvince,
  };
  const json = JSON.stringify(serializable);
  const bytes = new TextEncoder().encode(json);
  if (bytes.length > MAX_GEOMETRY_JSON_BYTES) throw new GeometryCodecFault('geometry-too-large');
  return bytes;
}

async function readLimited(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    length += result.value.length;
    if (length > limit) {
      await reader.cancel();
      throw new GeometryCodecFault('geometry-too-large');
    }
    chunks.push(result.value);
  }
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

async function transformGzip(bytes: Uint8Array, mode: 'compress' | 'decompress'): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined') {
    throw new GeometryCodecFault('geometry-unsupported');
  }
  const input = new Blob([bytes.slice().buffer as ArrayBuffer]).stream();
  const transform = mode === 'compress' ? new CompressionStream('gzip') : new DecompressionStream('gzip');
  return readLimited(input.pipeThrough(transform), mode === 'compress' ? MAX_GAME_SESSION_GEOMETRY_CHARS : MAX_GEOMETRY_JSON_BYTES);
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa !== 'function') throw new GeometryCodecFault('geometry-unsupported');
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(value: string): Uint8Array {
  if (typeof atob !== 'function') throw new GeometryCodecFault('geometry-unsupported');
  if (value.length === 0 || value.length > MAX_GAME_SESSION_GEOMETRY_CHARS || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new GeometryCodecFault('geometry-invalid');
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function decodeGeometryObject(value: unknown): GeometryPacket | null {
  if (!isSerializableGeometry(value) || !isRecord(value.hf)) return null;
  const hf = value.hf;
  const waterSurface = (hf.waterSurface as (number | null)[]).map((height) => height === null ? Number.NaN : height);
  return {
    seed: value.seed as number,
    checksum: value.checksum as number,
    hf: {
      n: HF_N,
      size: WORLD_SIZE,
      heights: Float32Array.from(hf.heights as number[]),
      moisture: Float32Array.from(hf.moisture as number[]),
      forest: Float32Array.from(hf.forest as number[]),
      waterSurface: Float32Array.from(waterSurface),
      flowX: Float32Array.from(hf.flowX as number[]),
      flowZ: Float32Array.from(hf.flowZ as number[]),
    },
    provinces: value.provinces as ProvinceGeo[],
    sites: value.sites as number[],
    rivers: value.rivers as GeometryPacket['rivers'],
    lakes: value.lakes as GeometryPacket['lakes'],
    roads: value.roads as GeometryPacket['roads'],
    bridges: value.bridges as GeometryPacket['bridges'],
    raster: Uint16Array.from(value.raster as number[]),
    realmStarts: value.realmStarts as number[],
    startOwners: value.startOwners as number[],
    throneProvince: value.throneProvince as number,
  };
}

export async function encodeGuestGeometryPacket(
  identity: { sessionId: string; peerId: string },
  packet: GeometryPacket,
): Promise<GameSessionParseResult<string[]>> {
  try {
    const jsonBytes = serializeGeometry(packet);
    const compressed = await transformGzip(jsonBytes, 'compress');
    const payload = bytesToBase64(compressed);
    return encodeGuestGeometryFrames(identity, payload);
  } catch (error) {
    return { ok: false, error: error instanceof GeometryCodecFault ? error.code : 'geometry-invalid' };
  }
}

export async function decodeGuestGeometryPacket(
  frames: readonly unknown[],
  expected: { sessionId: string; peerId: string },
): Promise<GameSessionParseResult<GeometryPacket>> {
  const transfer = decodeGuestGeometryFrames(frames, expected);
  if (!transfer.ok) return transfer;
  try {
    const compressed = base64ToBytes(transfer.value);
    const decompressed = await transformGzip(compressed, 'decompress');
    const json = new TextDecoder('utf-8', { fatal: true }).decode(decompressed);
    const value: unknown = JSON.parse(json);
    const packet = decodeGeometryObject(value);
    return packet ? { ok: true, value: packet } : { ok: false, error: 'geometry-invalid' };
  } catch (error) {
    return { ok: false, error: error instanceof GeometryCodecFault ? error.code : 'geometry-invalid' };
  }
}
