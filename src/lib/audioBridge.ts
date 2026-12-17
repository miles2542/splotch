import { AudioEngine, DEFAULT_MASTER_VOLUME, type AudioEngineOptions } from '../engine/audio';

export interface AudioCallbacks {
  unlock?(): void;
  setMuted?(muted: boolean): void;
  isMuted?(): boolean;
  setVolume?(volume: number): void;
  getVolume?(): number;
  setVibrationEnabled?(enabled: boolean): void;
  isVibrationEnabled?(): boolean;
  onDab?(pigmentIndex?: number, totalVolume?: number): void;
  onKnifeStart?(): void;
  onKnifeMove?(speed: number, hasPaint: boolean): void;
  onKnifeEnd?(): void;
  onTossHalf?(): void;
  onUndo?(): void;
  onClear?(): void;
  onFinishBlend?(): void;
  onReveal?(score: number): void;
  onButtonTap?(): void;
  onHapticTick?(pattern?: number | number[]): void;
  onErrorBonk?(): void;
}

let mutedState = false;
let volumeState = DEFAULT_MASTER_VOLUME;
let vibrationState = true;
let activeCallbacks: AudioCallbacks = {};
let singletonEngine: AudioEngine | null = null;

export function registerAudioCallbacks(callbacks: AudioCallbacks): void {
  activeCallbacks = callbacks;
  activeCallbacks.setMuted?.(mutedState);
  activeCallbacks.setVolume?.(volumeState);
  activeCallbacks.setVibrationEnabled?.(vibrationState);
}

/**
 * Mounts and wires the singleton AudioEngine into audioBridge.
 * Returns a cleanup callback that stops active loops, unregisters callbacks,
 * and destroys the Web Audio graph cleanly on unmount.
 */
export function mountAudioEngine(options: AudioEngineOptions = {}): () => void {
  if (singletonEngine && !singletonEngine.isDestroyed) {
    singletonEngine.destroy();
  }

  const engine = new AudioEngine(options);
  singletonEngine = engine;
  mutedState = options.initialMuted ?? engine.muted;
  volumeState = options.initialVolume ?? engine.getVolume();
  vibrationState = options.initialVibrationEnabled ?? engine.isVibrationEnabled();

  registerAudioCallbacks({
    unlock: () => {
      engine.unlock();
    },
    setMuted: (muted: boolean) => {
      engine.setMuted(muted);
    },
    isMuted: () => engine.muted,
    setVolume: (volume: number) => {
      engine.setVolume(volume);
    },
    getVolume: () => engine.getVolume(),
    setVibrationEnabled: (enabled: boolean) => {
      engine.setVibrationEnabled(enabled);
    },
    isVibrationEnabled: () => engine.isVibrationEnabled(),
    onDab: (pigmentIndex?: number) => {
      engine.playDollopTap(pigmentIndex);
    },
    onKnifeStart: () => {
      engine.unlock();
    },
    onKnifeMove: (speed: number, hasPaint: boolean) => {
      engine.updateKnifeScrape(speed, hasPaint);
    },
    onKnifeEnd: () => {
      engine.stopKnifeScrape();
    },
    onTossHalf: () => {
      engine.playTossHalf();
    },
    onUndo: () => {
      engine.playUndo();
    },
    onClear: () => {
      engine.playClear();
    },
    onFinishBlend: () => {
      engine.playSubmitStamp();
    },
    onReveal: (score: number) => {
      engine.playReveal(score);
    },
    onButtonTap: () => {
      engine.playUiClick();
    },
    onHapticTick: (pattern?: number | number[]) => {
      engine.playHapticTick(pattern);
    },
    onErrorBonk: () => {
      engine.playErrorBonk();
    },
  });

  return () => {
    engine.stopKnifeScrape();
    engine.destroy();
    if (singletonEngine === engine) {
      singletonEngine = null;
      activeCallbacks = {};
    }
  };
}

export const audioBridge: Required<AudioCallbacks> = {
  unlock() {
    activeCallbacks.unlock?.();
  },
  setMuted(muted: boolean) {
    mutedState = muted;
    activeCallbacks.setMuted?.(muted);
  },
  isMuted() {
    return activeCallbacks.isMuted ? activeCallbacks.isMuted() : mutedState;
  },
  setVolume(volume: number) {
    const clamped = Number.isFinite(volume) ? Math.min(Math.max(volume, 0), 1) : DEFAULT_MASTER_VOLUME;
    volumeState = clamped;
    activeCallbacks.setVolume?.(clamped);
  },
  getVolume() {
    return activeCallbacks.getVolume ? activeCallbacks.getVolume() : volumeState;
  },
  setVibrationEnabled(enabled: boolean) {
    vibrationState = Boolean(enabled);
    activeCallbacks.setVibrationEnabled?.(vibrationState);
  },
  isVibrationEnabled() {
    return activeCallbacks.isVibrationEnabled ? activeCallbacks.isVibrationEnabled() : vibrationState;
  },
  onDab(pigmentIndex = 0, totalVolume = 1) {
    if (mutedState) return;
    activeCallbacks.onDab?.(pigmentIndex, totalVolume);
  },
  onKnifeStart() {
    if (mutedState) return;
    activeCallbacks.onKnifeStart?.();
  },
  onKnifeMove(speed: number, hasPaint: boolean) {
    if (mutedState) return;
    activeCallbacks.onKnifeMove?.(speed, hasPaint);
  },
  onKnifeEnd() {
    activeCallbacks.onKnifeEnd?.();
  },
  onTossHalf() {
    if (mutedState) return;
    activeCallbacks.onTossHalf?.();
  },
  onUndo() {
    if (mutedState) return;
    activeCallbacks.onUndo?.();
  },
  onClear() {
    if (mutedState) return;
    activeCallbacks.onClear?.();
  },
  onFinishBlend() {
    if (mutedState) return;
    activeCallbacks.onFinishBlend?.();
  },
  onReveal(score: number) {
    if (mutedState) return;
    activeCallbacks.onReveal?.(score);
  },
  onButtonTap() {
    if (mutedState) return;
    activeCallbacks.onButtonTap?.();
  },
  onHapticTick(pattern?: number | number[]) {
    if (mutedState) return;
    activeCallbacks.onHapticTick?.(pattern);
  },
  onErrorBonk() {
    if (mutedState) return;
    activeCallbacks.onErrorBonk?.();
  },
};
