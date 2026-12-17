export type DiscreteSoundId =
  | 'dollop_tap'
  | 'toss_half'
  | 'undo'
  | 'clear'
  | 'ui_click'
  | 'submit_stamp'
  | 'error_bonk'
  | 'reveal_s'
  | 'reveal_a'
  | 'reveal_b'
  | 'reveal_c';

export type RevealTier = 'S' | 'A' | 'B' | 'C';

export interface SpriteSlice {
  startSec: number;
  durationSec: number;
  /** Optional per-slice gain multiplier (defaults to 1). */
  gain?: number;
}

export interface AudioSpriteManifest {
  buffer: AudioBuffer;
  slices: Partial<Record<DiscreteSoundId, SpriteSlice>>;
}

export interface SampleOverrideEntry {
  buffer: AudioBuffer;
  startSec: number;
  durationSec?: number;
  gain: number;
}

export interface KnifeScrapeParams {
  active: boolean;
  clampedSpeed: number;
  masterGain: number;
  scrapeFreqHz: number;
  scrapeGain: number;
  squelchFreqHz: number;
  squelchLfoHz: number;
  squelchLfoDepthHz: number;
  squelchGain: number;
}

export type HapticPattern = number | number[];

export type AudioContextConstructor = new (
  options?: AudioContextOptions,
) => AudioContext;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface AudioEngineOptions {
  storageKey?: string;
  volumeStorageKey?: string;
  vibrationStorageKey?: string;
  initialMuted?: boolean;
  initialVolume?: number;
  initialVibrationEnabled?: boolean;
  hapticsEnabled?: boolean;
  masterVolume?: number;
  audioContextCtor?: AudioContextConstructor | null;
  storage?: StorageLike | null;
  vibrate?: ((pattern: HapticPattern) => boolean) | null;
}
