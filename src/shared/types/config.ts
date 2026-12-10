/** New game, settings, save slot and sandbox configuration. */
import type { BannerBorder, BannerDesign, BannerPattern, CultureId, ProvinceScale, WorldType } from './world';

export type VictoryKind = 'sovereignty' | 'conquest' | 'throne' | 'endless';
export const VICTORY_KINDS: readonly VictoryKind[] = ['sovereignty', 'conquest', 'throne', 'endless'];
export type VictoryTargetPreset = 'short' | 'standard' | 'long';
export const MULTIPLAYER_VICTORY_PRESETS: Readonly<Record<VictoryTargetPreset, number>> = {
  short: 50,
  standard: 80,
  long: 120,
};

export interface MultiplayerVictoryConfig {
  targetPreset: VictoryTargetPreset;
  preparationYears: number;
  targetScore: number;
  allianceCooldownYears: number;
}
export const DEFAULT_MULTIPLAYER_VICTORY: Readonly<MultiplayerVictoryConfig> = {
  targetPreset: 'standard',
  preparationYears: 10,
  targetScore: MULTIPLAYER_VICTORY_PRESETS.standard,
  allianceCooldownYears: 1,
};
export type Difficulty = 'easy' | 'normal' | 'hard' | 'brutal';
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'normal', 'hard', 'brutal'];
export const WORLD_TYPES: readonly WorldType[] = ['continent', 'pangaea', 'archipelago', 'twin', 'inland_sea', 'highlands'];
export const PROVINCE_SCALES: readonly ProvinceScale[] = ['small', 'standard', 'large', 'grand'];
export const BANNER_PATTERNS: readonly BannerPattern[] = ['solid', 'vertical', 'horizontal', 'quarterly', 'diagonal', 'cross', 'saltire', 'chevron', 'fimbriated'];
export const BANNER_BORDERS: readonly BannerBorder[] = ['none', 'plain', 'checkered', 'ornate'];

export interface NewGameConfig {
  kingdomName: string;
  dynastyName: string;
  rulerName: string;
  capitalName: string;
  bannerColor: number;
  emblem: number;
  banner: BannerDesign;
  culture: CultureId;
  seed: string;
  rivals: number;
  victory: VictoryKind;
  multiplayerVictory: MultiplayerVictoryConfig;
  difficulty: Difficulty;
  startingWealth: number;
  startingDevelopment: number;
  cityCount: number;
  villagesPerCity: number;
  provinceCount: number;
  provinceScale: ProvinceScale;
  worldType: WorldType;
  waterRatio: number;
  riverDensity: number;
  lakeDensity: number;
  sandbox: boolean;
}

export const BANNER_COLORS: readonly number[] = [
  0xc0392b, 0x2e6fd1, 0x2f9e5b, 0xd4a017,
  0x8e44ad, 0x16a0a0, 0xd9622b, 0xc2185b,
  0x1f2d3d, 0x7b241c, 0x145a32, 0x1b4f72,
  0xf1c40f, 0xe8e2d0, 0x4a235a, 0x5d4037,
];
export const EMBLEM_COLORS: readonly number[] = [0xf3e7c4, 0xf1c40f, 0xffffff, 0x1a140e, 0xc0392b, 0x2e6fd1];
export const EMBLEMS = ['lion', 'eagle', 'crescent', 'wolf', 'tower', 'star', 'wave', 'sun', 'crown', 'swords', 'dragon', 'tree'] as const;

export function randomBanner(rng: () => number = Math.random): BannerDesign {
  const primary = BANNER_COLORS[Math.floor(rng() * BANNER_COLORS.length)]!;
  let secondary = BANNER_COLORS[Math.floor(rng() * BANNER_COLORS.length)]!;
  if (secondary === primary) secondary = BANNER_COLORS[(BANNER_COLORS.indexOf(primary) + 3) % BANNER_COLORS.length]!;
  return {
    primary,
    secondary,
    emblemColor: EMBLEM_COLORS[Math.floor(rng() * 3)]!,
    pattern: BANNER_PATTERNS[Math.floor(rng() * BANNER_PATTERNS.length)]!,
    emblem: Math.floor(rng() * EMBLEMS.length),
    border: BANNER_BORDERS[Math.floor(rng() * BANNER_BORDERS.length)]!,
  };
}

export function defaultNewGame(): NewGameConfig {
  const banner: BannerDesign = {
    primary: BANNER_COLORS[0]!,
    secondary: BANNER_COLORS[3]!,
    emblemColor: 0xf3e7c4,
    pattern: 'solid',
    emblem: 0,
    border: 'plain',
  };
  return {
    kingdomName: 'Aldermark',
    dynastyName: 'Valerian',
    rulerName: 'Aldric',
    capitalName: 'Highgate',
    bannerColor: banner.primary,
    emblem: banner.emblem,
    banner,
    culture: 'feudal',
    seed: String(Math.floor(Math.random() * 900000 + 100000)),
    rivals: 5,
    victory: 'sovereignty',
    multiplayerVictory: { ...DEFAULT_MULTIPLAYER_VICTORY },
    difficulty: 'normal',
    startingWealth: 500,
    startingDevelopment: 3,
    cityCount: 24,
    villagesPerCity: 4,
    provinceCount: 360,
    provinceScale: 'standard',
    worldType: 'continent',
    waterRatio: 0.45,
    riverDensity: 1.0,
    lakeDensity: 1.0,
    sandbox: false,
  };
}

export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';
export const QUALITY_PRESETS: readonly QualityPreset[] = ['low', 'medium', 'high', 'ultra'];
export type LangCode = 'en' | 'tr';

export interface SettingsConfig {
  quality: QualityPreset;
  shadows: boolean;
  weatherDensity: number;
  clouds: boolean;
  terrainDetail: 1 | 2 | 3;
  fpsCap: 0 | 30 | 60;
  pixelRatio: number;
  master: number;
  ambient: number;
  sfx: number;
  mute: boolean;
  language: LangCode;
  uiScale: number;
  edgePan: boolean;
  camSensitivity: number;
}

export const DEFAULT_SETTINGS: SettingsConfig = {
  quality: 'high',
  shadows: true,
  weatherDensity: 0.7,
  clouds: true,
  terrainDetail: 2,
  fpsCap: 0,
  pixelRatio: 1,
  master: 0.7,
  ambient: 0.6,
  sfx: 0.8,
  mute: false,
  language: 'en',
  uiScale: 1,
  edgePan: true,
  camSensitivity: 1,
};

export interface SaveSlot {
  id: string;
  name: string;
  timestamp: number;
  kingdom: string;
  tick: number;
  seed: string;
}

export interface SandboxState {
  enabled: boolean;
  fogOfWar: boolean;
  taxMul: number;
  manpowerMul: number;
  speedMul: number;
  moraleMul: number;
}
export const DEFAULT_SANDBOX: SandboxState = {
  enabled: false,
  fogOfWar: true,
  taxMul: 1,
  manpowerMul: 1,
  speedMul: 1,
  moraleMul: 1,
};
