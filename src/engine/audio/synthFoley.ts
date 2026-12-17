import type { KnifeScrapeParams, RevealTier } from './types';

export const SCRAPE_DEADZONE_PX_PER_MS = 0.04;
export const SCRAPE_MAX_SPEED_PX_PER_MS = 2.5;
export const SILENT_GAIN = 0.0001;

const SCRAPE_ATTACK_TC = 0.018;
const SCRAPE_FREQ_TC = 0.028;
const SCRAPE_RELEASE_TC = 0.04;
const SCRAPE_MIN_UPDATE_INTERVAL_SEC = 0.012;
const SCRAPE_IDLE_TIMEOUT_MS = 110;

function disconnectOnEnd(
  source: AudioScheduledSourceNode,
  nodes: readonly AudioNode[],
): void {
  source.onended = () => {
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors after context teardown.
      }
    }
  };
}

// Warm pentatonic pitch offsets across pigment pots so repeated taps feel musical.
const DOLLOP_PITCH_LADDER = [0.92, 0.98, 1.04, 1.1, 1.18, 0.95, 1.01, 1.07, 1.14];

function jitter(amount: number): number {
  return 1 + (Math.random() * 2 - 1) * amount;
}

export function getRevealTier(scorePct: number): RevealTier {
  if (scorePct >= 98) return 'S';
  if (scorePct >= 90) return 'A';
  if (scorePct >= 75) return 'B';
  return 'C';
}

export function computeKnifeScrapeParams(
  speedPxPerMs: number,
  onPaint: boolean,
): KnifeScrapeParams {
  if (!Number.isFinite(speedPxPerMs) || speedPxPerMs < SCRAPE_DEADZONE_PX_PER_MS) {
    return {
      active: false,
      clampedSpeed: 0,
      masterGain: SILENT_GAIN,
      scrapeFreqHz: 520,
      scrapeGain: SILENT_GAIN,
      squelchFreqHz: 160,
      squelchLfoHz: 3,
      squelchLfoDepthHz: 0,
      squelchGain: SILENT_GAIN,
    };
  }

  const clampedSpeed = Math.min(Math.max(speedPxPerMs, 0), SCRAPE_MAX_SPEED_PX_PER_MS);
  const speedRatio = Math.min(clampedSpeed / 2.0, 1);
  const norm = Math.min(
    (clampedSpeed - SCRAPE_DEADZONE_PX_PER_MS) / (2.0 - SCRAPE_DEADZONE_PX_PER_MS),
    1,
  );
  const curved = Math.pow(norm, 0.72);

  // Warm ceramic palette-knife band (520-1850 Hz) avoids harsh 2.5-4 kHz phone-speaker hiss.
  const scrapeFreqHz = 520 + speedRatio * 1330;
  const squelchFreqHz = 160 + speedRatio * 380;
  const squelchLfoHz = 3 + speedRatio * 6.5;

  if (onPaint) {
    return {
      active: true,
      clampedSpeed,
      masterGain: Math.max(SILENT_GAIN, 0.05 + curved * 0.28),
      scrapeFreqHz,
      scrapeGain: 0.12 + norm * 0.14,
      squelchFreqHz,
      squelchLfoHz,
      squelchLfoDepthHz: 45 + norm * 110,
      squelchGain: 0.32 + norm * 0.28,
    };
  }

  return {
    active: true,
    clampedSpeed,
    masterGain: Math.max(SILENT_GAIN, 0.035 + curved * 0.18),
    scrapeFreqHz,
    scrapeGain: 0.2 + norm * 0.18,
    squelchFreqHz,
    squelchLfoHz,
    squelchLfoDepthHz: 12,
    squelchGain: 0.02,
  };
}

/**
 * Synthesize a seamless 3-second pink noise buffer via Paul Kellet's 7-tap filter,
 * cross-faded at the loop boundary to prevent click artifacts.
 */
export function createPinkNoiseBuffer(
  ctx: AudioContext,
  durationSec = 3,
): AudioBuffer {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(512, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let peak = 0;

  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    data[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
  }

  const norm = peak > 0 ? 0.82 / peak : 1;
  for (let i = 0; i < length; i++) {
    data[i] *= norm;
  }

  // Seamless loop edge crossfade.
  const fadeSamples = Math.min(256, Math.floor(length / 8));
  for (let i = 0; i < fadeSamples; i++) {
    const t = i / fadeSamples;
    const tailIdx = length - fadeSamples + i;
    data[tailIdx] = data[tailIdx] * (1 - t) + data[i] * t;
  }

  return buffer;
}

function createSoftClipCurve(samples = 256): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * 1.25);
  }
  return curve;
}

/**
 * Continuous velocity-mapped palette-knife scrape + viscous paint squelch graph.
 * Uses setTargetAtTime exclusively for click-free, zipper-free mobile audio.
 */
export class KnifeScrapeSynth {
  private readonly ctx: AudioContext;
  private readonly noiseSource: AudioBufferSourceNode;
  private readonly scrapeFilter: BiquadFilterNode;
  private readonly scrapeGain: GainNode;
  private readonly squelchFilter: BiquadFilterNode;
  private readonly squelchShaper: WaveShaperNode;
  private readonly squelchGain: GainNode;
  private readonly warmthFilter: BiquadFilterNode;
  private readonly lfoOsc: OscillatorNode;
  private readonly lfoDepth: GainNode;
  private readonly masterMixGain: GainNode;
  private destroyed = false;
  private lastScheduledTime = -1;
  private lastActive = false;
  private lastOnPaint = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    ctx: AudioContext,
    destination: AudioNode,
    pinkNoiseBuffer: AudioBuffer,
  ) {
    this.ctx = ctx;

    this.noiseSource = ctx.createBufferSource();
    this.noiseSource.buffer = pinkNoiseBuffer;
    this.noiseSource.loop = true;

    // Layer A: soft steel-on-ceramic glide
    this.scrapeFilter = ctx.createBiquadFilter();
    this.scrapeFilter.type = 'bandpass';
    this.scrapeFilter.frequency.value = 520;
    this.scrapeFilter.Q.value = 2.2;

    this.scrapeGain = ctx.createGain();
    this.scrapeGain.gain.value = SILENT_GAIN;

    // Layer B: viscous wet-paint squelch
    this.squelchFilter = ctx.createBiquadFilter();
    this.squelchFilter.type = 'lowpass';
    this.squelchFilter.frequency.value = 160;
    this.squelchFilter.Q.value = 3.2;

    this.squelchShaper = ctx.createWaveShaper();
    this.squelchShaper.curve = createSoftClipCurve();
    this.squelchShaper.oversample = 'none';

    this.squelchGain = ctx.createGain();
    this.squelchGain.gain.value = SILENT_GAIN;

    // Warm ceramic rolloff to tame upper harmonics on mobile speakers
    this.warmthFilter = ctx.createBiquadFilter();
    this.warmthFilter.type = 'lowpass';
    this.warmthFilter.frequency.value = 2400;
    this.warmthFilter.Q.value = 0.7;

    this.lfoOsc = ctx.createOscillator();
    this.lfoOsc.type = 'sine';
    this.lfoOsc.frequency.value = 3;

    this.lfoDepth = ctx.createGain();
    this.lfoDepth.gain.value = 0;

    this.masterMixGain = ctx.createGain();
    this.masterMixGain.gain.value = SILENT_GAIN;

    // Wire graph
    this.noiseSource.connect(this.scrapeFilter);
    this.scrapeFilter.connect(this.scrapeGain);
    this.scrapeGain.connect(this.warmthFilter);

    this.noiseSource.connect(this.squelchFilter);
    this.squelchFilter.connect(this.squelchShaper);
    this.squelchShaper.connect(this.squelchGain);
    this.squelchGain.connect(this.warmthFilter);

    this.warmthFilter.connect(this.masterMixGain);

    this.lfoOsc.connect(this.lfoDepth);
    this.lfoDepth.connect(this.squelchFilter.frequency);

    this.masterMixGain.connect(destination);

    this.noiseSource.start();
    this.lfoOsc.start();
  }

  update(speedPxPerMs: number, onPaint: boolean): KnifeScrapeParams {
    const params = computeKnifeScrapeParams(speedPxPerMs, onPaint);
    if (this.destroyed) return params;

    const now = this.ctx.currentTime;
    const stateChanged =
      params.active !== this.lastActive || onPaint !== this.lastOnPaint;

    if (params.active) {
      this.armIdleDecay();
    } else {
      this.clearIdleDecay();
    }

    // Throttle redundant 120-240Hz AudioParam writes within the same ~12ms window
    // while always applying active/onPaint transitions immediately.
    if (
      !stateChanged &&
      this.lastScheduledTime >= 0 &&
      now - this.lastScheduledTime < SCRAPE_MIN_UPDATE_INTERVAL_SEC
    ) {
      return params;
    }

    this.lastScheduledTime = now;
    this.lastActive = params.active;
    this.lastOnPaint = onPaint;

    const gainTc = params.active ? SCRAPE_ATTACK_TC : SCRAPE_RELEASE_TC;

    this.masterMixGain.gain.setTargetAtTime(params.masterGain, now, gainTc);
    this.scrapeFilter.frequency.setTargetAtTime(params.scrapeFreqHz, now, SCRAPE_FREQ_TC);
    this.scrapeGain.gain.setTargetAtTime(params.scrapeGain, now, gainTc);
    this.squelchFilter.frequency.setTargetAtTime(params.squelchFreqHz, now, SCRAPE_FREQ_TC);
    this.squelchGain.gain.setTargetAtTime(params.squelchGain, now, gainTc);
    this.lfoOsc.frequency.setTargetAtTime(params.squelchLfoHz, now, SCRAPE_FREQ_TC);
    this.lfoDepth.gain.setTargetAtTime(params.squelchLfoDepthHz, now, SCRAPE_FREQ_TC);

    return params;
  }

  stop(): void {
    this.clearIdleDecay();
    if (this.destroyed) return;
    const now = this.ctx.currentTime;
    this.lastActive = false;
    this.lastScheduledTime = now;
    this.scrapeGain.gain.setTargetAtTime(SILENT_GAIN, now, SCRAPE_RELEASE_TC);
    this.squelchGain.gain.setTargetAtTime(SILENT_GAIN, now, SCRAPE_RELEASE_TC);
    this.lfoDepth.gain.setTargetAtTime(0, now, SCRAPE_RELEASE_TC);
    this.masterMixGain.gain.setTargetAtTime(SILENT_GAIN, now, SCRAPE_RELEASE_TC);
  }

  destroy(): void {
    this.clearIdleDecay();
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      this.noiseSource.stop();
    } catch {
      // Ignore already-stopped source
    }
    try {
      this.lfoOsc.stop();
    } catch {
      // Ignore already-stopped oscillator
    }
    this.noiseSource.disconnect();
    this.lfoOsc.disconnect();
    this.lfoDepth.disconnect();
    this.scrapeFilter.disconnect();
    this.scrapeGain.disconnect();
    this.squelchFilter.disconnect();
    this.squelchShaper.disconnect();
    this.squelchGain.disconnect();
    this.warmthFilter.disconnect();
    this.masterMixGain.disconnect();
  }

  private armIdleDecay(): void {
    this.clearIdleDecay();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.stop();
    }, SCRAPE_IDLE_TIMEOUT_MS);
  }

  private clearIdleDecay(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }
}

/**
 * Plump, creamy wet-paint plop + soft damped studio thud.
 */
export function synthDollopTap(
  ctx: AudioContext,
  destination: AudioNode,
  pinkNoiseBuffer: AudioBuffer,
  variantIndex?: number,
): void {
  const now = ctx.currentTime;
  const ladderPitch =
    variantIndex !== undefined && Number.isFinite(variantIndex)
      ? DOLLOP_PITCH_LADDER[
          ((Math.trunc(variantIndex) % DOLLOP_PITCH_LADDER.length) +
            DOLLOP_PITCH_LADDER.length) %
            DOLLOP_PITCH_LADDER.length
        ]
      : 1;
  const pitch = ladderPitch * jitter(0.03);

  // Layer 1: creamy liquid plop bubble
  const plopOsc = ctx.createOscillator();
  plopOsc.type = 'sine';
  plopOsc.frequency.setValueAtTime(170 * pitch, now);
  plopOsc.frequency.exponentialRampToValueAtTime(345 * pitch, now + 0.055);
  plopOsc.frequency.exponentialRampToValueAtTime(240 * pitch, now + 0.12);

  const plopFilter = ctx.createBiquadFilter();
  plopFilter.type = 'lowpass';
  plopFilter.frequency.setValueAtTime(1350, now);

  const plopGain = ctx.createGain();
  plopGain.gain.setValueAtTime(SILENT_GAIN, now);
  plopGain.gain.linearRampToValueAtTime(0.24, now + 0.01);
  plopGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.125);

  plopOsc.connect(plopFilter);
  plopFilter.connect(plopGain);
  plopGain.connect(destination);
  disconnectOnEnd(plopOsc, [plopOsc, plopFilter, plopGain]);
  plopOsc.start(now);
  plopOsc.stop(now + 0.135);

  // Layer 2: soft damped studio thud
  const thudOsc = ctx.createOscillator();
  thudOsc.type = 'triangle';
  thudOsc.frequency.setValueAtTime(128 * pitch, now);
  thudOsc.frequency.exponentialRampToValueAtTime(56 * pitch, now + 0.075);

  const thudGain = ctx.createGain();
  thudGain.gain.setValueAtTime(SILENT_GAIN, now);
  thudGain.gain.linearRampToValueAtTime(0.2, now + 0.005);
  thudGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.095);

  thudOsc.connect(thudGain);
  thudGain.connect(destination);
  disconnectOnEnd(thudOsc, [thudOsc, thudGain]);
  thudOsc.start(now);
  thudOsc.stop(now + 0.105);

  // Layer 3: wet surface kiss
  const wetNoise = ctx.createBufferSource();
  wetNoise.buffer = pinkNoiseBuffer;
  const wetFilter = ctx.createBiquadFilter();
  wetFilter.type = 'bandpass';
  wetFilter.frequency.setValueAtTime(680 * pitch, now);
  wetFilter.Q.setValueAtTime(3.0, now);

  const wetGain = ctx.createGain();
  wetGain.gain.setValueAtTime(SILENT_GAIN, now);
  wetGain.gain.linearRampToValueAtTime(0.1, now + 0.008);
  wetGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.055);

  wetNoise.connect(wetFilter);
  wetFilter.connect(wetGain);
  wetGain.connect(destination);
  disconnectOnEnd(wetNoise, [wetNoise, wetFilter, wetGain]);
  wetNoise.start(now, Math.random() * 1.5, 0.065);
}

/**
 * Crisp steel-blade scoop + wet slide.
 */
export function synthTossHalf(
  ctx: AudioContext,
  destination: AudioNode,
  pinkNoiseBuffer: AudioBuffer,
): void {
  const now = ctx.currentTime;
  const pitch = jitter(0.03);

  // Layer 1: crisp flexible steel trowel scoop
  const bladeNoise = ctx.createBufferSource();
  bladeNoise.buffer = pinkNoiseBuffer;
  const bladeFilter = ctx.createBiquadFilter();
  bladeFilter.type = 'bandpass';
  bladeFilter.Q.setValueAtTime(3.2, now);
  bladeFilter.frequency.setValueAtTime(1200 * pitch, now);
  bladeFilter.frequency.exponentialRampToValueAtTime(2200 * pitch, now + 0.085);

  const bladeGain = ctx.createGain();
  bladeGain.gain.setValueAtTime(SILENT_GAIN, now);
  bladeGain.gain.linearRampToValueAtTime(0.18, now + 0.012);
  bladeGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.1);

  bladeNoise.connect(bladeFilter);
  bladeFilter.connect(bladeGain);
  bladeGain.connect(destination);
  disconnectOnEnd(bladeNoise, [bladeNoise, bladeFilter, bladeGain]);
  bladeNoise.start(now, Math.random() * 1.2, 0.11);

  // Layer 2: wet paint slide off the blade
  const slideNoise = ctx.createBufferSource();
  slideNoise.buffer = pinkNoiseBuffer;
  const slideFilter = ctx.createBiquadFilter();
  slideFilter.type = 'bandpass';
  slideFilter.Q.setValueAtTime(2.6, now);
  slideFilter.frequency.setValueAtTime(520 * pitch, now + 0.03);
  slideFilter.frequency.exponentialRampToValueAtTime(1050 * pitch, now + 0.09);
  slideFilter.frequency.exponentialRampToValueAtTime(310 * pitch, now + 0.185);

  const slideGain = ctx.createGain();
  slideGain.gain.setValueAtTime(SILENT_GAIN, now);
  slideGain.gain.setValueAtTime(SILENT_GAIN, now + 0.025);
  slideGain.gain.linearRampToValueAtTime(0.2, now + 0.065);
  slideGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.195);

  slideNoise.connect(slideFilter);
  slideFilter.connect(slideGain);
  slideGain.connect(destination);
  disconnectOnEnd(slideNoise, [slideNoise, slideFilter, slideGain]);
  slideNoise.start(now + 0.02, Math.random() * 1.2, 0.19);

  // Layer 3: soft downward liquid flick
  const flickOsc = ctx.createOscillator();
  flickOsc.type = 'sine';
  flickOsc.frequency.setValueAtTime(410 * pitch, now + 0.035);
  flickOsc.frequency.exponentialRampToValueAtTime(142 * pitch, now + 0.18);

  const flickGain = ctx.createGain();
  flickGain.gain.setValueAtTime(SILENT_GAIN, now);
  flickGain.gain.setValueAtTime(SILENT_GAIN, now + 0.035);
  flickGain.gain.linearRampToValueAtTime(0.12, now + 0.055);
  flickGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.19);

  flickOsc.connect(flickGain);
  flickGain.connect(destination);
  disconnectOnEnd(flickOsc, [flickOsc, flickGain]);
  flickOsc.start(now + 0.035);
  flickOsc.stop(now + 0.2);
}

/**
 * Soft muted reverse-pop / cork blip for Undo.
 */
export function synthUndo(ctx: AudioContext, destination: AudioNode): void {
  const now = ctx.currentTime;
  const pitch = jitter(0.035);

  const popOsc = ctx.createOscillator();
  popOsc.type = 'sine';
  popOsc.frequency.setValueAtTime(235 * pitch, now);
  popOsc.frequency.exponentialRampToValueAtTime(425 * pitch, now + 0.055);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1150, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(SILENT_GAIN, now);
  gain.gain.linearRampToValueAtTime(0.22, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.082);

  popOsc.connect(filter);
  filter.connect(gain);
  gain.connect(destination);
  disconnectOnEnd(popOsc, [popOsc, filter, gain]);
  popOsc.start(now);
  popOsc.stop(now + 0.09);
}

/**
 * Gentle damp-cloth wipe across the slab for Clear.
 */
export function synthClear(
  ctx: AudioContext,
  destination: AudioNode,
  pinkNoiseBuffer: AudioBuffer,
): void {
  const now = ctx.currentTime;

  const noise = ctx.createBufferSource();
  noise.buffer = pinkNoiseBuffer;

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = 'bandpass';
  bandpass.Q.setValueAtTime(1.35, now);
  bandpass.frequency.setValueAtTime(460, now);
  bandpass.frequency.exponentialRampToValueAtTime(1320, now + 0.095);
  bandpass.frequency.exponentialRampToValueAtTime(580, now + 0.225);

  const mellow = ctx.createBiquadFilter();
  mellow.type = 'lowpass';
  mellow.frequency.setValueAtTime(2100, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(SILENT_GAIN, now);
  gain.gain.linearRampToValueAtTime(0.24, now + 0.04);
  gain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.235);

  noise.connect(bandpass);
  bandpass.connect(mellow);
  mellow.connect(gain);
  gain.connect(destination);
  disconnectOnEnd(noise, [noise, bandpass, mellow, gain]);
  noise.start(now, Math.random() * 1.4, 0.25);
}

/**
 * Warm subtle ceramic/wood tap for HUD controls.
 */
export function synthUiClick(
  ctx: AudioContext,
  destination: AudioNode,
  pinkNoiseBuffer: AudioBuffer,
): void {
  const now = ctx.currentTime;
  const pitch = jitter(0.04);

  const bodyOsc = ctx.createOscillator();
  bodyOsc.type = 'triangle';
  bodyOsc.frequency.setValueAtTime(510 * pitch, now);
  bodyOsc.frequency.exponentialRampToValueAtTime(295 * pitch, now + 0.035);

  const bodyFilter = ctx.createBiquadFilter();
  bodyFilter.type = 'lowpass';
  bodyFilter.frequency.setValueAtTime(1400, now);

  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(SILENT_GAIN, now);
  bodyGain.gain.linearRampToValueAtTime(0.13, now + 0.003);
  bodyGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.045);

  bodyOsc.connect(bodyFilter);
  bodyFilter.connect(bodyGain);
  bodyGain.connect(destination);
  disconnectOnEnd(bodyOsc, [bodyOsc, bodyFilter, bodyGain]);
  bodyOsc.start(now);
  bodyOsc.stop(now + 0.052);

  const tickNoise = ctx.createBufferSource();
  tickNoise.buffer = pinkNoiseBuffer;
  const tickFilter = ctx.createBiquadFilter();
  tickFilter.type = 'bandpass';
  tickFilter.frequency.setValueAtTime(1500 * pitch, now);
  tickFilter.Q.setValueAtTime(3.2, now);

  const tickGain = ctx.createGain();
  tickGain.gain.setValueAtTime(SILENT_GAIN, now);
  tickGain.gain.linearRampToValueAtTime(0.06, now + 0.002);
  tickGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.02);

  tickNoise.connect(tickFilter);
  tickFilter.connect(tickGain);
  tickGain.connect(destination);
  disconnectOnEnd(tickNoise, [tickNoise, tickFilter, tickGain]);
  tickNoise.start(now, Math.random() * 1.5, 0.025);
}

/**
 * Chunky rubber-stamp / wood-block studio thud for locking in a mix.
 */
export function synthSubmitStamp(
  ctx: AudioContext,
  destination: AudioNode,
  pinkNoiseBuffer: AudioBuffer,
): void {
  const now = ctx.currentTime;

  const thud = ctx.createOscillator();
  thud.type = 'triangle';
  thud.frequency.setValueAtTime(155, now);
  thud.frequency.exponentialRampToValueAtTime(52, now + 0.11);

  const thudGain = ctx.createGain();
  thudGain.gain.setValueAtTime(SILENT_GAIN, now);
  thudGain.gain.linearRampToValueAtTime(0.3, now + 0.006);
  thudGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.15);

  thud.connect(thudGain);
  thudGain.connect(destination);
  disconnectOnEnd(thud, [thud, thudGain]);
  thud.start(now);
  thud.stop(now + 0.16);

  const snap = ctx.createBufferSource();
  snap.buffer = pinkNoiseBuffer;
  const snapFilter = ctx.createBiquadFilter();
  snapFilter.type = 'lowpass';
  snapFilter.frequency.setValueAtTime(950, now);

  const snapGain = ctx.createGain();
  snapGain.gain.setValueAtTime(SILENT_GAIN, now);
  snapGain.gain.linearRampToValueAtTime(0.14, now + 0.004);
  snapGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.045);

  snap.connect(snapFilter);
  snapFilter.connect(snapGain);
  snapGain.connect(destination);
  disconnectOnEnd(snap, [snap, snapFilter, snapGain]);
  snap.start(now, Math.random() * 1.4, 0.055);
}

/**
 * Gentle hollow wood knock for disabled / max-dab actions.
 */
export function synthErrorBonk(ctx: AudioContext, destination: AudioNode): void {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(215, now);
  osc.frequency.exponentialRampToValueAtTime(138, now + 0.065);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(850, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(SILENT_GAIN, now);
  gain.gain.linearRampToValueAtTime(0.2, now + 0.005);
  gain.gain.exponentialRampToValueAtTime(SILENT_GAIN, now + 0.072);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(destination);
  disconnectOnEnd(osc, [osc, filter, gain]);
  osc.start(now);
  osc.stop(now + 0.08);
}

function scheduleMalletNote(
  ctx: AudioContext,
  destination: AudioNode,
  freqHz: number,
  startTime: number,
  durationSec: number,
  peakGain: number,
  cutoffHz: number,
  shimmerRatio = 0.2,
): void {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoffHz, startTime);

  const noteGain = ctx.createGain();
  noteGain.gain.value = SILENT_GAIN;
  noteGain.gain.setValueAtTime(SILENT_GAIN, startTime);
  noteGain.gain.linearRampToValueAtTime(peakGain, startTime + 0.007);
  noteGain.gain.exponentialRampToValueAtTime(SILENT_GAIN, startTime + durationSec);

  const fundamental = ctx.createOscillator();
  fundamental.type = 'sine';
  fundamental.frequency.setValueAtTime(freqHz, startTime);

  const overtone = ctx.createOscillator();
  overtone.type = 'triangle';
  // Slight acoustic detune (+2.5 cents) for organic marimba/celesta warmth
  overtone.frequency.setValueAtTime(freqHz * 2 * 1.0014, startTime);

  const overtoneGain = ctx.createGain();
  overtoneGain.gain.setValueAtTime(peakGain * shimmerRatio, startTime);
  overtoneGain.gain.exponentialRampToValueAtTime(
    SILENT_GAIN,
    startTime + durationSec * 0.55,
  );

  fundamental.connect(filter);
  overtone.connect(overtoneGain);
  overtoneGain.connect(filter);
  filter.connect(noteGain);
  noteGain.connect(destination);

  disconnectOnEnd(fundamental, [fundamental, overtone, overtoneGain, filter, noteGain]);
  fundamental.start(startTime);
  fundamental.stop(startTime + durationSec + 0.02);
  overtone.start(startTime);
  overtone.stop(startTime + durationSec + 0.02);
}

/**
 * Warm harmonic marimba/celesta chord tiered by accuracy score.
 */
export function synthReveal(
  ctx: AudioContext,
  destination: AudioNode,
  scorePct: number,
): RevealTier {
  const tier = getRevealTier(scorePct);
  const now = ctx.currentTime;

  switch (tier) {
    case 'S': {
      // Radiant major-9th ascending arpeggio (C5, E5, G5, B5, D6)
      const notes = [523.25, 659.25, 783.99, 987.77, 1174.66];
      notes.forEach((hz, i) => {
        scheduleMalletNote(
          ctx,
          destination,
          hz,
          now + i * 0.072,
          0.72 + i * 0.05,
          0.14,
          2600,
          0.22,
        );
      });
      break;
    }
    case 'A': {
      // Warm major triad (C5, E5, G5)
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((hz, i) => {
        scheduleMalletNote(
          ctx,
          destination,
          hz,
          now + i * 0.08,
          0.62,
          0.15,
          2300,
          0.18,
        );
      });
      break;
    }
    case 'B': {
      // Gentle warm fifth interval (C5, G5)
      const notes = [523.25, 783.99];
      notes.forEach((hz, i) => {
        scheduleMalletNote(
          ctx,
          destination,
          hz,
          now + i * 0.095,
          0.52,
          0.16,
          1850,
          0.14,
        );
      });
      break;
    }
    case 'C': {
      // Soft encouraging muted chord (A4, C5, E5)
      const notes = [440.0, 523.25, 659.25];
      notes.forEach((hz, i) => {
        scheduleMalletNote(
          ctx,
          destination,
          hz,
          now + i * 0.065,
          0.45,
          0.12,
          1250,
          0.08,
        );
      });
      break;
    }
  }

  return tier;
}
