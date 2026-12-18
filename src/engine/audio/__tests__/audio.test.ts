import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AudioEngine,
  DEFAULT_MASTER_VOLUME,
  SCRAPE_DEADZONE_PX_PER_MS,
  SCRAPE_MAX_SPEED_PX_PER_MS,
  SILENT_GAIN,
  STUDIO_OUTPUT_BOOST,
  computeKnifeScrapeParams,
  getRevealTier,
} from '../index';
import type { AudioContextConstructor, StorageLike } from '../types';

class MockAudioParam {
  value = 0;
  readonly setTargetAtTime = vi.fn(
    (target: number, _startTime: number, _timeConstant: number) => {
      this.value = target;
    },
  );
  readonly setValueAtTime = vi.fn((value: number, _startTime: number) => {
    this.value = value;
  });
  readonly linearRampToValueAtTime = vi.fn((value: number, _endTime: number) => {
    this.value = value;
  });
  readonly exponentialRampToValueAtTime = vi.fn(
    (value: number, _endTime: number) => {
      this.value = value;
    },
  );
}

class MockAudioNode {
  readonly connect = vi.fn((dest: unknown) => dest);
  readonly disconnect = vi.fn();
}

class MockGainNode extends MockAudioNode {
  readonly gain = new MockAudioParam();
}

class MockBiquadFilterNode extends MockAudioNode {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new MockAudioParam();
  readonly Q = new MockAudioParam();
}

class MockWaveShaperNode extends MockAudioNode {
  curve: Float32Array | null = null;
  oversample: OverSampleType = 'none';
}

class MockDynamicsCompressorNode extends MockAudioNode {
  readonly threshold = new MockAudioParam();
  readonly knee = new MockAudioParam();
  readonly ratio = new MockAudioParam();
  readonly attack = new MockAudioParam();
  readonly release = new MockAudioParam();
}

class MockOscillatorNode extends MockAudioNode {
  type: OscillatorType = 'sine';
  readonly frequency = new MockAudioParam();
  readonly start = vi.fn();
  readonly stop = vi.fn();
  onended: (() => void) | null = null;
}

class MockBufferSourceNode extends MockAudioNode {
  buffer: AudioBuffer | null = null;
  loop = false;
  readonly playbackRate = new MockAudioParam();
  readonly start = vi.fn();
  readonly stop = vi.fn();
  onended: (() => void) | null = null;
}

class MockAudioContext {
  static instances: MockAudioContext[] = [];
  readonly options?: AudioContextOptions;
  state: string = 'suspended';
  currentTime = 1.0;
  sampleRate = 44100;
  readonly destination = new MockAudioNode();

  readonly gains: MockGainNode[] = [];
  readonly oscillators: MockOscillatorNode[] = [];
  readonly bufferSources: MockBufferSourceNode[] = [];
  readonly filters: MockBiquadFilterNode[] = [];
  readonly compressors: MockDynamicsCompressorNode[] = [];

  readonly resume = vi.fn(async () => {
    this.state = 'running';
  });
  readonly close = vi.fn(async () => {
    this.state = 'closed';
  });

  constructor(options?: AudioContextOptions) {
    this.options = options;
    MockAudioContext.instances.push(this);
  }

  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
    const channelData = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (ch: number) => channelData[ch],
    } as unknown as AudioBuffer;
  }

  createGain(): GainNode {
    const node = new MockGainNode();
    this.gains.push(node);
    return node as unknown as GainNode;
  }

  createBiquadFilter(): BiquadFilterNode {
    const node = new MockBiquadFilterNode();
    this.filters.push(node);
    return node as unknown as BiquadFilterNode;
  }

  createWaveShaper(): WaveShaperNode {
    return new MockWaveShaperNode() as unknown as WaveShaperNode;
  }

  createDynamicsCompressor(): DynamicsCompressorNode {
    const node = new MockDynamicsCompressorNode();
    this.compressors.push(node);
    return node as unknown as DynamicsCompressorNode;
  }

  createOscillator(): OscillatorNode {
    const node = new MockOscillatorNode();
    this.oscillators.push(node);
    return node as unknown as OscillatorNode;
  }

  createBufferSource(): AudioBufferSourceNode {
    const node = new MockBufferSourceNode();
    this.bufferSources.push(node);
    return node as unknown as AudioBufferSourceNode;
  }
}

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

afterEach(() => {
  MockAudioContext.instances.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AudioEngine headless & SSR safety', () => {
  it('operates safely with no AudioContext, storage, or navigator', () => {
    const engine = new AudioEngine({
      audioContextCtor: null,
      storage: null,
      vibrate: null,
    });

    expect(engine.unlock()).toBe(false);
    expect(engine.isUnlocked).toBe(false);
    expect(() => {
      engine.playDollopTap(2);
      engine.updateKnifeScrape(0.8, true);
      engine.stopKnifeScrape();
      engine.playTossHalf();
      engine.playUndo();
      engine.playClear();
      engine.playUiClick();
      engine.playSubmitStamp();
      engine.playErrorBonk();
      expect(engine.playReveal(99)).toBe('S');
      expect(engine.toggleMuted()).toBe(true);
      engine.destroy();
    }).not.toThrow();

    expect(engine.isDestroyed).toBe(true);
  });
});

describe('mute persistence & haptics', () => {
  it('loads and persists muted state via storage', () => {
    const storage = createMemoryStorage({ 'splotch:audio:muted': 'true' });
    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage,
      vibrate: null,
    });

    expect(engine.muted).toBe(true);
    expect(engine.toggleMuted()).toBe(false);
    expect(storage.getItem('splotch:audio:muted')).toBe('false');

    engine.setMuted(true);
    expect(storage.getItem('splotch:audio:muted')).toBe('true');
    engine.destroy();
  });

  it('survives storage SecurityError and respects mute for haptics', () => {
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
    };
    const vibrate = vi.fn(() => true);
    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage: throwingStorage,
      vibrate,
    });

    engine.playDollopTap(0);
    expect(vibrate).toHaveBeenCalledWith(12);

    vibrate.mockClear();
    engine.setMuted(true);
    engine.playDollopTap(1);
    expect(vibrate).not.toHaveBeenCalled();

    engine.destroy();
  });
});

describe('knife scrape deadzone & velocity mapping', () => {
  it('holds silence below the 0.04 px/ms deadzone', () => {
    const idle = computeKnifeScrapeParams(0, true);
    const jitter = computeKnifeScrapeParams(SCRAPE_DEADZONE_PX_PER_MS - 0.001, true);
    const invalid = computeKnifeScrapeParams(Number.NaN, true);

    expect(idle.active).toBe(false);
    expect(idle.masterGain).toBe(SILENT_GAIN);
    expect(jitter.active).toBe(false);
    expect(jitter.masterGain).toBe(SILENT_GAIN);
    expect(invalid.active).toBe(false);
  });

  it('maps velocity monotonically, clamps at 2.5 px/ms, and boosts squelch on paint', () => {
    const slow = computeKnifeScrapeParams(0.2, true);
    const fast = computeKnifeScrapeParams(1.6, true);
    const overMax = computeKnifeScrapeParams(10, true);
    const bareSlab = computeKnifeScrapeParams(1.0, false);
    const onPaint = computeKnifeScrapeParams(1.0, true);

    expect(slow.active).toBe(true);
    expect(fast.masterGain).toBeGreaterThan(slow.masterGain);
    expect(fast.scrapeFreqHz).toBeGreaterThan(slow.scrapeFreqHz);
    expect(fast.squelchFreqHz).toBeGreaterThan(slow.squelchFreqHz);
    expect(fast.squelchLfoHz).toBeGreaterThan(slow.squelchLfoHz);

    expect(overMax.clampedSpeed).toBe(SCRAPE_MAX_SPEED_PX_PER_MS);
    expect(overMax.scrapeFreqHz).toBeLessThanOrEqual(3200);
    expect(overMax.squelchFreqHz).toBeLessThanOrEqual(750);
    expect(overMax.squelchLfoHz).toBeLessThanOrEqual(11);

    expect(onPaint.squelchGain).toBeGreaterThan(bareSlab.squelchGain);
    expect(onPaint.squelchLfoDepthHz).toBeGreaterThan(bareSlab.squelchLfoDepthHz);
  });

  it('uses setTargetAtTime for anti-zipper updates and smooth stop fade-out', () => {
    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage: null,
      vibrate: null,
    });

    engine.unlock();
    const ctx = MockAudioContext.instances[0];
    engine.updateKnifeScrape(1.2, true);

    // Master mix gain is the 4th gain node created inside KnifeScrapeSynth
    const scrapeMasterGain = ctx.gains[ctx.gains.length - 1];
    expect(scrapeMasterGain.gain.setTargetAtTime).toHaveBeenCalled();
    const activeTarget = scrapeMasterGain.gain.setTargetAtTime.mock.calls.at(-1)?.[0];
    expect(activeTarget).toBeGreaterThan(SILENT_GAIN);

    engine.stopKnifeScrape();
    const stopCall = scrapeMasterGain.gain.setTargetAtTime.mock.calls.at(-1);
    expect(stopCall?.[0]).toBe(SILENT_GAIN);
    expect(stopCall?.[2]).toBe(0.04);

    engine.destroy();
  });
});

describe('iOS Safari hardening, sample overrides & reveal tiers', () => {
  it('configures navigator.audioSession, interactive latency, and resumes interrupted contexts', () => {
    const audioSession = { type: 'ambient' };
    vi.stubGlobal('navigator', { audioSession });

    const listeners = new Map<string, Set<EventListener>>();
    const mockDocument = {
      visibilityState: 'visible',
      addEventListener: vi.fn((event: string, cb: EventListener) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(cb);
      }),
      removeEventListener: vi.fn((event: string, cb: EventListener) => {
        listeners.get(event)?.delete(cb);
      }),
    };
    vi.stubGlobal('document', mockDocument);

    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage: null,
      vibrate: null,
    });

    expect(engine.unlock()).toBe(true);
    expect(audioSession.type).toBe('playback');

    const ctx = MockAudioContext.instances[0];
    expect(ctx.options).toEqual({ latencyHint: 'interactive' });
    expect(ctx.resume).toHaveBeenCalledTimes(1);

    // Simulate iOS Safari interruption followed by returning to the tab.
    ctx.state = 'interrupted';
    for (const cb of listeners.get('visibilitychange') ?? []) {
      cb({} as Event);
    }
    expect(ctx.resume).toHaveBeenCalledTimes(2);

    // Simulate another interruption followed by next tap.
    ctx.state = 'interrupted';
    for (const cb of listeners.get('pointerdown') ?? []) {
      cb({} as Event);
    }
    expect(ctx.resume).toHaveBeenCalledTimes(3);

    engine.destroy();
    expect(mockDocument.removeEventListener).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function),
    );
    expect(mockDocument.removeEventListener).toHaveBeenCalledWith(
      'pointerdown',
      expect.any(Function),
    );
    expect(mockDocument.removeEventListener).toHaveBeenCalledWith(
      'touchstart',
      expect.any(Function),
    );
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('classifies reveal tiers accurately and supports sampled sprite overrides', () => {
    expect(getRevealTier(98)).toBe('S');
    expect(getRevealTier(90)).toBe('A');
    expect(getRevealTier(75)).toBe('B');
    expect(getRevealTier(74.9)).toBe('C');

    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage: null,
      vibrate: null,
    });
    engine.unlock();
    const ctx = MockAudioContext.instances[0];

    const fakeSprite = ctx.createBuffer(1, 44100, 44100);
    engine.registerSpriteManifest({
      buffer: fakeSprite,
      slices: {
        dollop_tap: { startSec: 0.25, durationSec: 0.14, gain: 0.9 },
      },
    });

    const oscCountBefore = ctx.oscillators.length;
    engine.playDollopTap(1);
    // Sample override played without spawning procedural oscillators
    expect(ctx.oscillators.length).toBe(oscCountBefore);
    const lastSource = ctx.bufferSources.at(-1)!;
    expect(lastSource.buffer).toBe(fakeSprite);
    expect(lastSource.start).toHaveBeenCalledWith(ctx.currentTime, 0.25, 0.14);

    // Unmapped events still use procedural synthesis seamlessly
    engine.playUndo();
    expect(ctx.oscillators.length).toBeGreaterThan(oscCountBefore);

    engine.destroy();
  });

  it('cleans up continuous synth nodes and ignores post-destroy calls', () => {
    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage: null,
      vibrate: null,
    });
    engine.unlock();
    const ctx = MockAudioContext.instances[0];

    engine.updateKnifeScrape(0.9, true);
    const scrapeNoise = ctx.bufferSources.at(-1)!;
    const scrapeLfo = ctx.oscillators.at(-1)!;

    engine.destroy();
    expect(engine.isDestroyed).toBe(true);
    expect(scrapeNoise.stop).toHaveBeenCalled();
    expect(scrapeNoise.disconnect).toHaveBeenCalled();
    expect(scrapeLfo.stop).toHaveBeenCalled();
    expect(scrapeLfo.disconnect).toHaveBeenCalled();
    expect(ctx.close).toHaveBeenCalledTimes(1);

    const oscCountAfterDestroy = ctx.oscillators.length;
    engine.playDollopTap();
    engine.updateKnifeScrape(1.5, true);
    engine.playReveal(99);
    expect(ctx.oscillators.length).toBe(oscCountAfterDestroy);
  });
});

describe('mobile 120-240Hz scrape hardening, idle decay, vibrate guard & node teardown', () => {
  it('throttles 240Hz scrape updates, keeps warm frequency bounds, and leaks zero nodes', () => {
    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage: null,
      vibrate: null,
    });
    engine.unlock();
    const ctx = MockAudioContext.instances[0];

    // Simulate 1 second of 240Hz pointermove updates (~4.17ms per step)
    for (let i = 0; i < 240; i++) {
      ctx.currentTime = 1.0 + i * (1 / 240);
      const speed = 0.3 + (i % 15) * 0.14;
      const params = computeKnifeScrapeParams(speed, true);
      expect(params.scrapeFreqHz).toBeLessThanOrEqual(1850);
      expect(params.squelchFreqHz - params.squelchLfoDepthHz).toBeGreaterThan(0);
      engine.updateKnifeScrape(speed, true);
    }

    // Only 1 noise buffer source (+1 silent unlock pulse) and 1 LFO oscillator created
    expect(ctx.bufferSources.length).toBe(2);
    expect(ctx.oscillators.length).toBe(1);

    const scrapeMasterGain = ctx.gains[ctx.gains.length - 1];
    // Throttled well below raw 240 calls while remaining responsive (~80-85 Hz max)
    expect(scrapeMasterGain.gain.setTargetAtTime.mock.calls.length).toBeLessThan(100);
    expect(scrapeMasterGain.gain.setTargetAtTime.mock.calls.length).toBeGreaterThan(50);

    engine.destroy();
  });

  it('auto-fades scrape to silence when pointer pauses mid-drag (idle decay) and on tab hide', () => {
    vi.useFakeTimers();
    try {
      const listeners = new Map<string, Set<EventListener>>();
      const mockDocument = {
        visibilityState: 'visible',
        addEventListener: vi.fn((event: string, cb: EventListener) => {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event)!.add(cb);
        }),
        removeEventListener: vi.fn((event: string, cb: EventListener) => {
          listeners.get(event)?.delete(cb);
        }),
      };
      vi.stubGlobal('document', mockDocument);

      const engine = new AudioEngine({
        audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
        storage: null,
        vibrate: null,
      });
      engine.unlock();
      const ctx = MockAudioContext.instances[0];

      engine.updateKnifeScrape(1.2, true);
      const scrapeMasterGain = ctx.gains[ctx.gains.length - 1];
      expect(scrapeMasterGain.gain.setTargetAtTime.mock.calls.at(-1)?.[0]).toBeGreaterThan(
        SILENT_GAIN,
      );

      // Finger pauses stationary without pointerup -> idle decay fires
      vi.advanceTimersByTime(120);
      expect(scrapeMasterGain.gain.setTargetAtTime.mock.calls.at(-1)?.[0]).toBe(SILENT_GAIN);

      // Resume scraping, then hide tab -> immediately stops
      ctx.currentTime += 0.2;
      engine.updateKnifeScrape(1.0, true);
      expect(scrapeMasterGain.gain.setTargetAtTime.mock.calls.at(-1)?.[0]).toBeGreaterThan(
        SILENT_GAIN,
      );
      mockDocument.visibilityState = 'hidden';
      for (const cb of listeners.get('visibilitychange') ?? []) {
        cb({} as Event);
      }
      expect(scrapeMasterGain.gain.setTargetAtTime.mock.calls.at(-1)?.[0]).toBe(SILENT_GAIN);

      engine.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('guards navigator.vibrate before userActivation and disconnects one-shot nodes on end', () => {
    const nativeVibrate = vi.fn(() => true);
    const userActivation = { hasBeenActive: false };
    vi.stubGlobal('navigator', {
      vibrate: nativeVibrate,
      userActivation,
    });

    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage: null,
    });

    // Before first user gesture, default vibrate must not trigger Chrome intervention warning
    engine.playDollopTap(0);
    expect(nativeVibrate).not.toHaveBeenCalled();

    // After user gesture, vibration proceeds normally
    userActivation.hasBeenActive = true;
    engine.playDollopTap(1);
    expect(nativeVibrate).toHaveBeenCalledWith(12);

    // One-shot oscillators disconnect cleanly when onended fires
    const ctx = MockAudioContext.instances[0];
    const osc = ctx.oscillators[0];
    expect(typeof osc.onended).toBe('function');
    osc.onended?.();
    expect(osc.disconnect).toHaveBeenCalled();

    // Closed AudioContext is safely ignored without throwing
    ctx.state = 'closed';
    const oscBefore = ctx.oscillators.length;
    expect(() => engine.playUndo()).not.toThrow();
    expect(ctx.oscillators.length).toBe(oscBefore);

    engine.destroy();
  });

  it('falls back safely when a sample override slice is out of bounds', () => {
    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage: null,
      vibrate: null,
    });
    engine.unlock();
    const ctx = MockAudioContext.instances[0];

    const shortBuf = ctx.createBuffer(1, 4410, 44100); // 0.1s
    engine.registerSampleOverride('undo', shortBuf, { startSec: 5.0, durationSec: 0.2 });

    const oscBefore = ctx.oscillators.length;
    expect(() => engine.playUndo()).not.toThrow();
    // Fell back to procedural synthUndo
    expect(ctx.oscillators.length).toBeGreaterThan(oscBefore);

    engine.destroy();
  });
});

describe('volume slider, studio output boost & vibration toggle', () => {
  it('boosts base master gain through the DynamicsCompressorNode limiter and persists volume', () => {
    const storage = createMemoryStorage();
    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage,
      vibrate: null,
    });

    expect(engine.getVolume()).toBe(DEFAULT_MASTER_VOLUME);
    expect(engine.volume).toBe(0.85);
    expect(STUDIO_OUTPUT_BOOST).toBeGreaterThanOrEqual(2.2);
    expect(STUDIO_OUTPUT_BOOST).toBeLessThanOrEqual(2.6);

    engine.unlock();
    const ctx = MockAudioContext.instances[0];
    const masterGain = ctx.gains[0];
    const compressor = ctx.compressors[0];

    expect(masterGain.gain.value).toBeCloseTo(0.85 * STUDIO_OUTPUT_BOOST, 6);
    expect(masterGain.connect).toHaveBeenCalledWith(compressor);
    expect(compressor.connect).toHaveBeenCalledWith(ctx.destination);
    expect(compressor.ratio.value).toBeGreaterThanOrEqual(6);

    // Clamping & persistence
    engine.setVolume(1.5);
    expect(engine.getVolume()).toBe(1);
    expect(storage.getItem('splotch:audio:volume')).toBe('1');
    expect(masterGain.gain.setTargetAtTime.mock.calls.at(-1)?.[0]).toBeCloseTo(
      STUDIO_OUTPUT_BOOST,
      6,
    );

    engine.setVolume(0);
    expect(engine.getVolume()).toBe(0);
    expect(masterGain.gain.setTargetAtTime.mock.calls.at(-1)?.[0]).toBe(SILENT_GAIN);

    engine.setVolume(Number.NaN);
    expect(engine.getVolume()).toBe(0);

    engine.setVolume(0.5);
    expect(storage.getItem('splotch:audio:volume')).toBe('0.5');
    engine.destroy();

    // Restores persisted volume in a fresh instance
    const reloaded = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage,
      vibrate: null,
    });
    expect(reloaded.getVolume()).toBe(0.5);
    reloaded.destroy();
  });

  it('persists vibrationEnabled and gates all navigator.vibrate calls independently of sound', () => {
    const storage = createMemoryStorage();
    const nativeVibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', {
      vibrate: nativeVibrate,
      userActivation: { hasBeenActive: true },
    });

    const engine = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage,
    });

    expect(engine.isVibrationEnabled()).toBe(true);
    expect(engine.vibrationEnabled).toBe(true);

    engine.playDollopTap(0);
    expect(nativeVibrate).toHaveBeenCalledTimes(1);

    // Turning vibration off suppresses all haptics while audio remains unmuted
    nativeVibrate.mockClear();
    engine.setVibrationEnabled(false);
    expect(engine.isVibrationEnabled()).toBe(false);
    expect(storage.getItem('splotch:audio:vibration')).toBe('false');

    engine.playDollopTap(1);
    engine.playTossHalf();
    engine.playSubmitStamp();
    engine.playReveal(100);
    expect(nativeVibrate).not.toHaveBeenCalled();

    engine.destroy();

    // Restores persisted vibration setting on reload
    const reloaded = new AudioEngine({
      audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
      storage,
    });
    expect(reloaded.isVibrationEnabled()).toBe(false);
    reloaded.playDollopTap(2);
    expect(nativeVibrate).not.toHaveBeenCalled();

    reloaded.setVibrationEnabled(true);
    reloaded.playDollopTap(2);
    expect(nativeVibrate).toHaveBeenCalledWith(12);
    reloaded.destroy();
  });

  it('recovers safely from iOS interrupted AudioContext on touchend/pageshow and never throws when resume or graph init fails', () => {
    const docListeners = new Map<string, Set<EventListener>>();
    const winListeners = new Map<string, Set<EventListener>>();
    vi.stubGlobal('document', {
      visibilityState: 'visible',
      addEventListener: vi.fn((ev: string, fn: EventListener) => {
        if (!docListeners.has(ev)) docListeners.set(ev, new Set());
        docListeners.get(ev)!.add(fn);
      }),
      removeEventListener: vi.fn((ev: string, fn: EventListener) => {
        docListeners.get(ev)?.delete(fn);
      }),
    });
    vi.stubGlobal('window', {
      addEventListener: vi.fn((ev: string, fn: EventListener) => {
        if (!winListeners.has(ev)) winListeners.set(ev, new Set());
        winListeners.get(ev)!.add(fn);
      }),
      removeEventListener: vi.fn((ev: string, fn: EventListener) => {
        winListeners.get(ev)?.delete(fn);
      }),
    });

    try {
      const engine = new AudioEngine({
        audioContextCtor: MockAudioContext as unknown as AudioContextConstructor,
        storage: null,
        vibrate: null,
      });
      expect(engine.unlock()).toBe(true);
      const ctx = MockAudioContext.instances.at(-1)!;
      ctx.resume.mockClear();

      // Simulate iOS Safari Control Center / phone call interruption
      ctx.state = 'interrupted';
      for (const fn of docListeners.get('touchend') ?? []) fn({} as Event);
      expect(ctx.resume).toHaveBeenCalledTimes(1);

      // Simulate iOS BFCache pageshow while still interrupted + synchronous throw from resume()
      ctx.state = 'interrupted';
      ctx.resume.mockImplementationOnce(() => {
        throw new Error('NotAllowedError');
      });
      expect(() => {
        for (const fn of winListeners.get('pageshow') ?? []) fn({} as Event);
      }).not.toThrow();

      engine.destroy();
      expect(docListeners.get('touchend')?.size ?? 0).toBe(0);
      expect(winListeners.get('pageshow')?.size ?? 0).toBe(0);

      // AudioContext whose createGain throws must fail cleanly without leaving half-initialized state
      class BrokenGraphAudioContext {
        state = 'suspended';
        createGain() {
          throw new Error('InvalidStateError');
        }
      }
      const brokenEngine = new AudioEngine({
        audioContextCtor: BrokenGraphAudioContext as unknown as AudioContextConstructor,
        storage: null,
        vibrate: null,
      });
      expect(() => brokenEngine.unlock()).not.toThrow();
      expect(brokenEngine.unlock()).toBe(false);
      brokenEngine.destroy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
