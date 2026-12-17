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
const DEFAULT_MASTER_VOLUME = 0.85;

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
  private readonly storage: StorageLike | null;
  private readonly audioContextCtor: AudioContextConstructor | null;
  private readonly vibrateFn: ((pattern: HapticPattern) => boolean) | null;
  private readonly hapticsEnabled: boolean;
  private readonly masterVolume: number;

  private _muted: boolean;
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
    this.storage =
      options.storage === undefined ? getDefaultStorage() : options.storage;
    this.audioContextCtor =
      options.audioContextCtor === undefined
        ? getDefaultAudioContextCtor()
        : options.audioContextCtor;
    this.vibrateFn =
      options.vibrate === undefined ? getDefaultVibrate() : options.vibrate;
    this.hapticsEnabled = options.hapticsEnabled ?? true;
    this.masterVolume = Math.min(
      Math.max(options.masterVolume ?? DEFAULT_MASTER_VOLUME, 0),
      1,
    );

    const persistedMuted = this.readPersistedMuted();
    this._muted = persistedMuted ?? options.initialMuted ?? false;
  }

  get muted(): boolean {
    return this._muted;
  }

  get isUnlocked(): boolean {
    return !this._destroyed && this.ctx !== null;
  }

  get isDestroyed(): boolean {
    return this._destroyed;
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    this.writePersistedMuted(muted);

    if (this._destroyed) return;
    if (muted) {
      this.knifeScrape?.stop();
    }
    if (this.ctx && this.masterGain) {
      const target = muted ? SILENT_GAIN : this.masterVolume;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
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
      } catch {
        return false;
      }

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this._muted ? SILENT_GAIN : this.masterVolume;

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.12;

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);

      this.pinkNoiseBuffer = createPinkNoiseBuffer(this.ctx, 3);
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
      void Promise.resolve(this.ctx.resume()).catch(() => {});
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

  private triggerHaptic(pattern: HapticPattern): void {
    if (!this.hapticsEnabled || this._muted || !this.vibrateFn) return;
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
  }

  private detachLifecycleListeners(): void {
    if (!this.lifecycleAttached || typeof document === 'undefined') return;
    this.lifecycleAttached = false;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    document.removeEventListener('pointerdown', this.onUserGesture);
    document.removeEventListener('touchstart', this.onUserGesture);
  }

  private readPersistedMuted(): boolean | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (raw === 'true' || raw === '1') return true;
      if (raw === 'false' || raw === '0') return false;
      return null;
    } catch {
      return null;
    }
  }

  private writePersistedMuted(muted: boolean): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.storageKey, muted ? 'true' : 'false');
    } catch {
      // Ignore storage quota / private-mode SecurityError.
    }
  }
}
