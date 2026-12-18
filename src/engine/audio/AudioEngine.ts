import {
  KnifeScrapeSynth,
  SILENT_GAIN,
  createPinkNoiseBuffer,
  getRevealTier,
  synthClear,
  synthDollopTap,
  synthErrorBonk,
  synthReveal,
  synthSubmitStamp,
  synthTossHalf,
  synthUiClick,
  synthUndo,
} from './synthFoley';
import type {
  AudioContextConstructor,
  AudioEngineOptions,
  AudioSpriteManifest,
  DiscreteSoundId,
  HapticPattern,
  RevealTier,
  SampleOverrideEntry,
  SpriteSlice,
  StorageLike,
} from './types';

const DEFAULT_STORAGE_KEY = 'splotch:audio:muted';
const DEFAULT_VOLUME_STORAGE_KEY = 'splotch:audio:volume';
const DEFAULT_VIBRATION_STORAGE_KEY = 'splotch:audio:vibration';
export const DEFAULT_MASTER_VOLUME = 0.85;
// +7.6 dB studio output boost so mobile speaker playback at 50% device volume is crisp and audible,
// while the master DynamicsCompressorNode soft-limits peaks cleanly even at volume = 1.0.
export const STUDIO_OUTPUT_BOOST = 2.4;

function getDefaultAudioContextCtor(): AudioContextConstructor | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as typeof globalThis & {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof globalThis === 'undefined') return null;
  try {
    const s = (globalThis as { localStorage?: StorageLike }).localStorage;
    return s && typeof s.getItem === 'function' && typeof s.setItem === 'function'
      ? s
      : null;
  } catch {
    return null;
  }
}

function getDefaultVibrate(): ((pattern: HapticPattern) => boolean) | null {
  if (typeof navigator === 'undefined') return null;
  if (typeof navigator.vibrate !== 'function') return null;
  return (pattern: HapticPattern) => {
    const nav = navigator as Navigator & {
      userActivation?: { hasBeenActive?: boolean };
    };
    if (nav.userActivation && nav.userActivation.hasBeenActive === false) {
      return false;
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return false;
    }
    return navigator.vibrate(pattern);
  };
}

function configureIosAudioSession(): void {
  if (typeof navigator === 'undefined' || !('audioSession' in navigator)) return;
  const nav = navigator as Navigator & { audioSession?: { type?: string } };
  if (nav.audioSession && typeof nav.audioSession === 'object') {
    try {
      nav.audioSession.type = 'playback';
    } catch {
      // Ignore unsupported or read-only audioSession implementations.
    }
  }
}

export class AudioEngine {
  private readonly storageKey: string;
  private readonly volumeStorageKey: string;
  private readonly vibrationStorageKey: string;
  private readonly storage: StorageLike | null;
  private readonly audioContextCtor: AudioContextConstructor | null;
  private readonly vibrateFn: ((pattern: HapticPattern) => boolean) | null;

  private _muted: boolean;
  private _volume: number;
  private _vibrationEnabled: boolean;
  private _destroyed = false;

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private knifeScrape: KnifeScrapeSynth | null = null;

  private spriteManifest: AudioSpriteManifest | null = null;
  private readonly sampleOverrides = new Map<DiscreteSoundId, SampleOverrideEntry>();

  private lifecycleAttached = false;
  private readonly onVisibilityChange = (): void => {
    if (this._destroyed || !this.ctx) return;
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'visible') {
      this.resumeIfNeeded();
    } else {
      this.knifeScrape?.stop();
    }
  };
  private readonly onUserGesture = (): void => {
    if (this._destroyed) return;
    if (!this.ctx) {
      this.unlock();
    } else {
      this.resumeIfNeeded();
    }
  };

  constructor(options: AudioEngineOptions = {}) {
    this.storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
    this.volumeStorageKey = options.volumeStorageKey ?? DEFAULT_VOLUME_STORAGE_KEY;
    this.vibrationStorageKey = options.vibrationStorageKey ?? DEFAULT_VIBRATION_STORAGE_KEY;
    this.storage =
      options.storage === undefined ? getDefaultStorage() : options.storage;
    this.audioContextCtor =
      options.audioContextCtor === undefined
        ? getDefaultAudioContextCtor()
        : options.audioContextCtor;
    this.vibrateFn =
      options.vibrate === undefined ? getDefaultVibrate() : options.vibrate;

    const persistedMuted = this.readPersistedBoolean(this.storageKey);
    this._muted = persistedMuted ?? options.initialMuted ?? false;

    const persistedVolume = this.readPersistedVolume();
    const rawVolume =
      persistedVolume ?? options.initialVolume ?? options.masterVolume ?? DEFAULT_MASTER_VOLUME;
    this._volume = Number.isFinite(rawVolume) ? Math.min(Math.max(rawVolume, 0), 1) : DEFAULT_MASTER_VOLUME;

    const persistedVibration = this.readPersistedBoolean(this.vibrationStorageKey);
    this._vibrationEnabled =
      persistedVibration ?? options.initialVibrationEnabled ?? options.hapticsEnabled ?? true;
  }

  get muted(): boolean {
    return this._muted;
  }

  get volume(): number {
    return this._volume;
  }

  get vibrationEnabled(): boolean {
    return this._vibrationEnabled;
  }

  get isUnlocked(): boolean {
    return !this._destroyed && this.ctx !== null;
  }

  get isDestroyed(): boolean {
    return this._destroyed;
  }

  getVolume(): number {
    return this._volume;
  }

  setVolume(v: number): void {
    if (!Number.isFinite(v)) return;
    const clamped = Math.min(Math.max(v, 0), 1);
    this._volume = clamped;
    this.writePersistedVolume(clamped);

    if (this._destroyed) return;
    if (clamped <= 0) {
      this.knifeScrape?.stop();
    }
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.computeEffectiveMasterGain(),
        this.ctx.currentTime,
        0.02,
      );
    }
  }

  isVibrationEnabled(): boolean {
    return this._vibrationEnabled;
  }

  setVibrationEnabled(enabled: boolean): void {
    this._vibrationEnabled = Boolean(enabled);
    this.writePersistedBoolean(this.vibrationStorageKey, this._vibrationEnabled);
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    this.writePersistedBoolean(this.storageKey, muted);

    if (this._destroyed) return;
    if (muted) {
      this.knifeScrape?.stop();
    }
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.computeEffectiveMasterGain(),
        this.ctx.currentTime,
        0.02,
      );
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this._muted);
    return this._muted;
  }

  /**
   * Synchronously initialize and unlock Web Audio inside a user gesture handler.
   * Safe to call repeatedly or in headless/SSR environments.
   */
  unlock(): boolean {
    if (this._destroyed) return false;
    configureIosAudioSession();

    if (!this.ctx) {
      if (!this.audioContextCtor) return false;
      try {
        this.ctx = new this.audioContextCtor({ latencyHint: 'interactive' });
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.computeEffectiveMasterGain();

        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -6;
        this.compressor.knee.value = 10;
        this.compressor.ratio.value = 8;
        this.compressor.attack.value = 0.002;
        this.compressor.release.value = 0.1;

        this.masterGain.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);

        this.pinkNoiseBuffer = createPinkNoiseBuffer(this.ctx, 3);
      } catch {
        this.ctx = null;
        this.masterGain = null;
        this.compressor = null;
        this.pinkNoiseBuffer = null;
        return false;
      }

      this.attachLifecycleListeners();
      this.triggerSilentUnlockPulse(this.ctx);
    }

    this.resumeIfNeeded();
    return true;
  }

  /**
   * Register a decoded audio sprite map to override discrete procedural foley.
   */
  registerSpriteManifest(manifest: AudioSpriteManifest): void {
    if (this._destroyed) return;
    this.spriteManifest = manifest;
  }

  /**
   * Override an individual discrete event with a decoded AudioBuffer.
   */
  registerSampleOverride(
    eventId: DiscreteSoundId,
    buffer: AudioBuffer,
    slice?: Partial<SpriteSlice>,
  ): void {
    if (this._destroyed) return;
    this.sampleOverrides.set(eventId, {
      buffer,
      startSec: slice?.startSec ?? 0,
      durationSec: slice?.durationSec,
      gain: slice?.gain ?? 1,
    });
  }

  clearSampleOverrides(): void {
    this.spriteManifest = null;
    this.sampleOverrides.clear();
  }

  playDollopTap(variantIndex?: number): void {
    if (this._destroyed || this._muted) return;
    this.triggerHaptic(12);
    if (!this.ensureReady()) return;

    const pitchRate =
      variantIndex !== undefined && Number.isFinite(variantIndex)
        ? 0.94 + (((Math.trunc(variantIndex) % 7) + 7) % 7) * 0.02
        : 0.97 + Math.random() * 0.06;

    if (this.tryPlaySample('dollop_tap', pitchRate)) return;
    synthDollopTap(this.ctx!, this.masterGain!, this.pinkNoiseBuffer!, variantIndex);
  }

  updateKnifeScrape(speedPxPerMs: number, onPaint: boolean): void {
    if (this._destroyed || this._muted) {
      this.knifeScrape?.stop();
      return;
    }
    if (!this.ensureReady()) return;

    if (!this.knifeScrape) {
      this.knifeScrape = new KnifeScrapeSynth(
        this.ctx!,
        this.masterGain!,
        this.pinkNoiseBuffer!,
      );
    }
    this.knifeScrape.update(speedPxPerMs, onPaint);
  }

  stopKnifeScrape(): void {
    if (this._destroyed) return;
    this.knifeScrape?.stop();
  }

  playTossHalf(): void {
    if (this._destroyed || this._muted) return;
    this.triggerHaptic([10, 22, 14]);
    if (!this.ensureReady()) return;

    if (this.tryPlaySample('toss_half', 0.97 + Math.random() * 0.06)) return;
    synthTossHalf(this.ctx!, this.masterGain!, this.pinkNoiseBuffer!);
  }

  playUndo(): void {
    if (this._destroyed || this._muted) return;
    this.triggerHaptic(8);
    if (!this.ensureReady()) return;

    if (this.tryPlaySample('undo', 0.98 + Math.random() * 0.06)) return;
    synthUndo(this.ctx!, this.masterGain!);
  }

  playClear(): void {
    if (this._destroyed || this._muted) return;
    this.triggerHaptic(16);
    if (!this.ensureReady()) return;

    if (this.tryPlaySample('clear')) return;
    synthClear(this.ctx!, this.masterGain!, this.pinkNoiseBuffer!);
  }

  playUiClick(): void {
    if (this._destroyed || this._muted) return;
    this.triggerHaptic(6);
    if (!this.ensureReady()) return;

    if (this.tryPlaySample('ui_click', 0.96 + Math.random() * 0.08)) return;
    synthUiClick(this.ctx!, this.masterGain!, this.pinkNoiseBuffer!);
  }

  playHapticTick(pattern: HapticPattern = 8): void {
    if (this._destroyed) return;
    this.triggerHaptic(pattern);
  }

  playSubmitStamp(): void {
    if (this._destroyed || this._muted) return;
    this.triggerHaptic(18);
    if (!this.ensureReady()) return;

    if (this.tryPlaySample('submit_stamp')) return;
    synthSubmitStamp(this.ctx!, this.masterGain!, this.pinkNoiseBuffer!);
  }

  playErrorBonk(): void {
    if (this._destroyed || this._muted) return;
    this.triggerHaptic([10, 30, 10]);
    if (!this.ensureReady()) return;

    if (this.tryPlaySample('error_bonk')) return;
    synthErrorBonk(this.ctx!, this.masterGain!);
  }

  playReveal(scorePct: number): RevealTier {
    const tier = getRevealTier(scorePct);
    if (this._destroyed || this._muted) return tier;

    const hapticByTier: Record<RevealTier, HapticPattern> = {
      S: [18, 25, 22],
      A: [14, 24],
      B: 12,
      C: 8,
    };
    this.triggerHaptic(hapticByTier[tier]);

    if (!this.ensureReady()) return tier;

    const sampleId: DiscreteSoundId =
      tier === 'S'
        ? 'reveal_s'
        : tier === 'A'
          ? 'reveal_a'
          : tier === 'B'
            ? 'reveal_b'
            : 'reveal_c';

    if (this.tryPlaySample(sampleId)) return tier;
    return synthReveal(this.ctx!, this.masterGain!, scorePct);
  }

  destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;

    this.detachLifecycleListeners();
    this.knifeScrape?.destroy();
    this.knifeScrape = null;

    this.masterGain?.disconnect();
    this.compressor?.disconnect();
    this.masterGain = null;
    this.compressor = null;
    this.pinkNoiseBuffer = null;
    this.clearSampleOverrides();

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      if (typeof ctx.close === 'function' && ctx.state !== 'closed') {
        void Promise.resolve(ctx.close()).catch(() => {});
      }
    }
  }

  private ensureReady(): boolean {
    if (this._destroyed) return false;
    if (!this.ctx) {
      return this.unlock();
    }
    if ((this.ctx.state as string) === 'closed') return false;
    this.resumeIfNeeded();
    return this.masterGain !== null && this.pinkNoiseBuffer !== null;
  }

  private resumeIfNeeded(): void {
    if (!this.ctx) return;
    // Covers both standard 'suspended' and iOS Safari's non-standard 'interrupted' state.
    const state = this.ctx.state as string;
    if (state !== 'running' && state !== 'closed' && typeof this.ctx.resume === 'function') {
      try {
        void Promise.resolve(this.ctx.resume()).catch(() => {});
      } catch {
        // Ignore synchronous resume errors on restricted iOS Safari contexts.
      }
    }
  }

  private triggerSilentUnlockPulse(ctx: AudioContext): void {
    try {
      const silentBuffer = ctx.createBuffer(1, 1, ctx.sampleRate || 44100);
      const source = ctx.createBufferSource();
      source.buffer = silentBuffer;
      source.connect(ctx.destination);
      source.onended = () => {
        try {
          source.disconnect();
        } catch {
          // Ignore disconnect errors on closed contexts.
        }
      };
      source.start(0);
    } catch {
      // Ignore in restricted environments
    }
  }

  private tryPlaySample(
    eventId: DiscreteSoundId,
    playbackRate = 1,
  ): boolean {
    if (!this.ctx || !this.masterGain) return false;

    const direct = this.sampleOverrides.get(eventId);
    let buffer: AudioBuffer | null = null;
    let startSec = 0;
    let durationSec: number | undefined;
    let gainScale = 1;

    if (direct) {
      buffer = direct.buffer;
      startSec = direct.startSec;
      durationSec = direct.durationSec;
      gainScale = direct.gain;
    } else if (this.spriteManifest?.slices[eventId]) {
      const slice = this.spriteManifest.slices[eventId]!;
      buffer = this.spriteManifest.buffer;
      startSec = slice.startSec;
      durationSec = slice.durationSec;
      gainScale = slice.gain ?? 1;
    }

    if (!buffer || buffer.duration <= 0) return false;

    const safeStart = Math.max(0, startSec);
    if (safeStart >= buffer.duration) return false;
    const safeDuration =
      durationSec !== undefined
        ? Math.max(0, Math.min(durationSec, buffer.duration - safeStart))
        : undefined;
    if (safeDuration !== undefined && safeDuration <= 0) return false;

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;

    const gainNode = this.ctx.createGain();
    gainNode.gain.value = Number.isFinite(gainScale) ? Math.max(0, gainScale) : 1;

    source.connect(gainNode);
    gainNode.connect(this.masterGain);
    source.onended = () => {
      try {
        source.disconnect();
        gainNode.disconnect();
      } catch {
        // Ignore disconnect errors after destroy.
      }
    };

    const now = this.ctx.currentTime;
    if (safeDuration !== undefined) {
      source.start(now, safeStart, safeDuration);
    } else {
      source.start(now, safeStart);
    }
    return true;
  }

  private computeEffectiveMasterGain(): number {
    if (this._muted || this._volume <= 0) return SILENT_GAIN;
    return this._volume * STUDIO_OUTPUT_BOOST;
  }

  private triggerHaptic(pattern: HapticPattern): void {
    if (!this._vibrationEnabled || this._muted || !this.vibrateFn) return;
    try {
      this.vibrateFn(pattern);
    } catch {
      // Safely ignore blocked or unsupported vibration calls.
    }
  }

  private attachLifecycleListeners(): void {
    if (this.lifecycleAttached || typeof document === 'undefined') return;
    this.lifecycleAttached = true;
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    document.addEventListener('pointerdown', this.onUserGesture, { passive: true });
    document.addEventListener('touchstart', this.onUserGesture, { passive: true });
    document.addEventListener('touchend', this.onUserGesture, { passive: true });
    if (typeof window !== 'undefined') {
      window.addEventListener('pageshow', this.onUserGesture);
    }
  }

  private detachLifecycleListeners(): void {
    if (!this.lifecycleAttached || typeof document === 'undefined') return;
    this.lifecycleAttached = false;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    document.removeEventListener('pointerdown', this.onUserGesture);
    document.removeEventListener('touchstart', this.onUserGesture);
    document.removeEventListener('touchend', this.onUserGesture);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pageshow', this.onUserGesture);
    }
  }

  private readPersistedBoolean(key: string): boolean | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(key);
      if (raw === 'true' || raw === '1') return true;
      if (raw === 'false' || raw === '0') return false;
      return null;
    } catch {
      return null;
    }
  }

  private writePersistedBoolean(key: string, value: boolean): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(key, value ? 'true' : 'false');
    } catch {
      // Ignore storage quota / private-mode SecurityError.
    }
  }

  private readPersistedVolume(): number | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(this.volumeStorageKey);
      if (raw === null || raw.trim() === '') return null;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) return null;
      return Math.min(Math.max(parsed, 0), 1);
    } catch {
      return null;
    }
  }

  private writePersistedVolume(volume: number): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.volumeStorageKey, String(volume));
    } catch {
      // Ignore storage quota / private-mode SecurityError.
    }
  }
}
