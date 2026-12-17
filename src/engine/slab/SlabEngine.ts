import { hexToSRGB } from '../color/mix';
import { Canvas2DSlabRenderer } from './canvas2dRenderer';
import type {
  DabPlacement,
  ReadonlyRgbTuple,
  RgbTuple,
  SlabBackend,
  SlabMountOptions,
  SlabRenderer,
} from './types';
import { WebGLSlabRenderer } from './webglRenderer';

export const MAX_SLAB_DPR = 2;
export const DAB_BOUND_MIN = 0.14;
export const DAB_BOUND_MAX = 0.86;

const DEFAULT_SURFACE_HEX = '#EFECE6';
const DEFAULT_BLADE_WIDTH = 0.115;
const VOLUME_EPSILON = 1e-6;
const TOSS_ANIM_MS = 240;
const FINISH_ANIM_MS = 220;

interface ActiveDab {
  x: number;
  y: number;
  radius: number;
  volume: number;
  rgb: RgbTuple;
  seed: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function clampRgb(rgb: ReadonlyRgbTuple): RgbTuple {
  return [
    clamp(Math.round(rgb[0]), 0, 255),
    clamp(Math.round(rgb[1]), 0, 255),
    clamp(Math.round(rgb[2]), 0, 255),
  ];
}

function rgbDistanceNorm(a: ReadonlyRgbTuple, b: ReadonlyRgbTuple): number {
  const dr = (a[0] - b[0]) / 255;
  const dg = (a[1] - b[1]) / 255;
  const db = (a[2] - b[2]) / 255;
  return Math.sqrt(dr * dr + dg * dg + db * db) / Math.sqrt(3);
}

function lerpRgb(a: ReadonlyRgbTuple, b: ReadonlyRgbTuple, t: number): RgbTuple {
  const k = clamp(t, 0, 1);
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

function distPointToSegment(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return Math.hypot(px - x0, py - y0);
  const t = clamp(((px - x0) * dx + (py - y0) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

/**
 * Controller for the Splotch impasto paint-mixing slab.
 * Manages WebGL2 / Canvas2D / headless lifecycle, dab placement, palette-knife
 * stirring progress, Kubelka-Munk target color convergence, and Toss Half volume invariants.
 */
export class SlabEngine {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: SlabRenderer | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private surfaceHex = DEFAULT_SURFACE_HEX;
  private surfaceRgb: RgbTuple = hexToSRGB(DEFAULT_SURFACE_HEX);
  private targetRgb: RgbTuple | null = null;
  private knifeTipRgb: RgbTuple = [0, 0, 0];

  private dabs: ActiveDab[] = [];
  private totalVolume = 0;
  private mixProgress = 0;
  private dabSequence = 0;

  private cssWidth = 320;
  private cssHeight = 320;
  private dpr = 1;

  private rafId: number | null = null;
  private activeAnim:
    | { kind: 'toss'; startMs: number; durationMs: number }
    | { kind: 'finish'; startMs: number; durationMs: number }
    | null = null;
  private dirty = false;

  mount(canvas: HTMLCanvasElement, options: SlabMountOptions = {}): void {
    this.destroy();
    this.canvas = canvas;

    if (options.surfaceColor) {
      this.setSurfaceColor(options.surfaceColor);
    }

    const rawDpr =
      options.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    this.dpr = clamp(rawDpr, 1, MAX_SLAB_DPR);

    const rect =
      typeof canvas.getBoundingClientRect === 'function'
        ? canvas.getBoundingClientRect()
        : { width: canvas.width || 320, height: canvas.height || 320 };
    this.cssWidth = Math.max(1, Math.round(rect.width || canvas.width || 320));
    this.cssHeight = Math.max(1, Math.round(rect.height || canvas.height || 320));

    this.renderer = this.createRenderer(canvas, options);
    this.renderer?.resize(this.cssWidth, this.cssHeight, this.dpr);
    this.renderer?.setSurfaceColor(this.surfaceRgb);
    this.renderer?.render();

    if (options.autoResize !== false && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.max(1, Math.round(entry.contentRect.width));
        const h = Math.max(1, Math.round(entry.contentRect.height));
        const currentDpr =
          options.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
        this.resize(w, h, currentDpr);
      });
      this.resizeObserver.observe(canvas);
    }
  }

  private createRenderer(
    canvas: HTMLCanvasElement,
    options: SlabMountOptions,
  ): SlabRenderer | null {
    const simMaxRes = options.simMaxResolution ?? 512;

    if (options.preferredBackend !== 'canvas2d') {
      try {
        return new WebGLSlabRenderer(canvas, this.surfaceRgb, simMaxRes);
      } catch {
        // Fall through cleanly to Canvas2D
      }
    }

    try {
      return new Canvas2DSlabRenderer(canvas, this.surfaceRgb);
    } catch {
      // Headless / Node test environment without Canvas2D
      return null;
    }
  }

  resize(width?: number, height?: number, dpr?: number): void {
    if (width !== undefined) this.cssWidth = Math.max(1, Math.round(width));
    if (height !== undefined) this.cssHeight = Math.max(1, Math.round(height));
    if (dpr !== undefined) this.dpr = clamp(dpr, 1, MAX_SLAB_DPR);

    if (this.renderer) {
      this.renderer.resize(this.cssWidth, this.cssHeight, this.dpr);
      this.requestFrame();
    }
  }

  getRendererBackend(): SlabBackend {
    return this.renderer ? this.renderer.backend : 'headless';
  }

  getDpr(): number {
    return this.dpr;
  }

  setSurfaceColor(hex: string): void {
    const parsed = hexToSRGB(hex);
    this.surfaceHex = hex.trim().toUpperCase();
    this.surfaceRgb = clampRgb(parsed);
    if (this.renderer) {
      this.renderer.setSurfaceColor(this.surfaceRgb);
      this.requestFrame();
    }
  }

  getSurfaceColor(): string {
    return this.surfaceHex;
  }

  setTargetColor(rgb: ReadonlyRgbTuple | null): void {
    this.targetRgb = rgb ? clampRgb(rgb) : null;
  }

  getTargetColor(): RgbTuple | null {
    return this.targetRgb ? [...this.targetRgb] : null;
  }

  dropDab(
    rgb: ReadonlyRgbTuple,
    normalizedX?: number,
    normalizedY?: number,
  ): DabPlacement {
    this.finalizePendingAnimations();

    const safeRgb = clampRgb(rgb);
    const seq = this.dabSequence++;

    // Deterministic golden-angle cluster around slab center when coords are omitted
    const goldenAngle = seq * 2.399963229728653;
    const clusterR = seq === 0 ? 0.0 : Math.min(0.22, 0.075 + Math.sqrt(seq) * 0.048);
    const defaultX = 0.5 + Math.cos(goldenAngle) * clusterR;
    const defaultY = 0.5 + Math.sin(goldenAngle) * clusterR;

    const x = clamp(normalizedX ?? defaultX, DAB_BOUND_MIN, DAB_BOUND_MAX);
    const y = clamp(normalizedY ?? defaultY, DAB_BOUND_MIN, DAB_BOUND_MAX);
    const radius = 0.115;
    const dabVolume = 1.0;
    const seed = ((seq * 0.61803398875) % 1 + 1) % 1;

    const placement: DabPlacement = {
      x,
      y,
      radius,
      volume: dabVolume,
      rgb: safeRgb,
      seed,
    };

    const prevVol = this.totalVolume;
    const prevRefColor = this.targetRgb ?? (this.dabs.length > 0 ? this.dabs[this.dabs.length - 1].rgb : null);

    this.dabs.push({
      x,
      y,
      radius,
      volume: dabVolume,
      rgb: safeRgb,
      seed,
    });
    this.totalVolume += dabVolume;

    if (prevVol <= VOLUME_EPSILON) {
      // First pigment on an empty slab is already uniform by definition
      this.mixProgress = 1;
      this.knifeTipRgb = [...safeRgb];
    } else {
      const colorDelta = prevRefColor ? rgbDistanceNorm(safeRgb, prevRefColor) : 1;
      if (colorDelta > 0.015) {
        // Adding a distinct pigment introduces unmixed mass proportional to volume share & color contrast
        const addedFraction = dabVolume / this.totalVolume;
        const unmixPenalty = clamp(addedFraction * (0.65 + colorDelta * 0.85), 0.2, 0.92);
        this.mixProgress = clamp(this.mixProgress * (1 - unmixPenalty), 0, 0.85);
      }
      this.knifeTipRgb = lerpRgb(this.knifeTipRgb, safeRgb, 0.55);
    }

    if (this.renderer) {
      this.renderer.dropDab(placement);
      this.requestFrame();
    }

    return placement;
  }

  strokeKnife(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    speed?: number,
    angle?: number,
  ): void {
    this.finalizePendingAnimations();

    const cx0 = clamp(x0, 0, 1);
    const cy0 = clamp(y0, 0, 1);
    const cx1 = clamp(x1, 0, 1);
    const cy1 = clamp(y1, 0, 1);

    const dx = cx1 - cx0;
    const dy = cy1 - cy0;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-4) return;

    const resolvedAngle = angle ?? Math.atan2(dy, dx);
    const resolvedSpeed = Math.max(0.05, speed ?? dist * 6);

    // Measure contact with active paint dabs to compute physical stir work & knife-tip color
    let contactWeight = 0;
    let accumR = 0;
    let accumG = 0;
    let accumB = 0;
    const contactRadius = DEFAULT_BLADE_WIDTH * 1.35;

    for (const dab of this.dabs) {
      const d = distPointToSegment(dab.x, dab.y, cx0, cy0, cx1, cy1);
      const reach = dab.radius + contactRadius;
      if (d < reach) {
        const w = (1 - d / reach) * dab.volume;
        contactWeight += w;
        accumR += dab.rgb[0] * w;
        accumG += dab.rgb[1] * w;
        accumB += dab.rgb[2] * w;

        // Gently advect logical dab center along knife motion so repeated strokes keep contact coherent
        const pull = 0.08 * (1 - d / reach);
        dab.x = clamp(dab.x + dx * pull, DAB_BOUND_MIN, DAB_BOUND_MAX);
        dab.y = clamp(dab.y + dy * pull, DAB_BOUND_MIN, DAB_BOUND_MAX);
      }
    }

    if (this.totalVolume > VOLUME_EPSILON && contactWeight > 0) {
      const speedCurve = clamp(0.5 + resolvedSpeed * 0.45, 0.5, 1.6);
      const stirGain = dist * 0.58 * speedCurve * clamp(0.45 + contactWeight * 0.35, 0.45, 1.35);
      this.mixProgress = clamp(this.mixProgress + stirGain, 0, 1);

      const sampledLocal: RgbTuple = [
        accumR / contactWeight,
        accumG / contactWeight,
        accumB / contactWeight,
      ];
      const blended = this.targetRgb
        ? lerpRgb(sampledLocal, this.targetRgb, this.mixProgress)
        : clampRgb(sampledLocal);
      this.knifeTipRgb = lerpRgb(this.knifeTipRgb, blended, 0.55);
    }

    if (this.renderer) {
      const pullStrength = clamp(0.18 + resolvedSpeed * 0.12, 0.18, 0.55);
      this.renderer.strokeKnife({
        x0: cx0,
        y0: cy0,
        x1: cx1,
        y1: cy1,
        speed: resolvedSpeed,
        angle: resolvedAngle,
        bladeWidth: DEFAULT_BLADE_WIDTH,
        targetRgb: this.targetRgb,
        pullStrength,
        mixProgress: this.mixProgress,
      });
      this.requestFrame();
    }
  }

  tossHalf(): void {
    if (this.totalVolume <= VOLUME_EPSILON) return;

    this.finalizePendingAnimations();

    // Halve total volume cleanly (matching PigmentMix.tossHalf() invariant)
    this.totalVolume *= 0.5;
    if (this.totalVolume <= VOLUME_EPSILON) {
      this.clear();
      return;
    }

    // Halve each dab's volume and pull surviving dabs into the kept left half
    for (const dab of this.dabs) {
      dab.volume *= 0.5;
      if (dab.x > 0.48) {
        dab.x = clamp(0.5 - (dab.x - 0.5) * 0.65, DAB_BOUND_MIN, 0.46);
      }
    }

    if (!this.renderer || typeof requestAnimationFrame !== 'function') {
      this.renderer?.applyTossHalf(1, true);
      this.renderer?.render();
      return;
    }

    this.activeAnim = {
      kind: 'toss',
      startMs: this.nowMs(),
      durationMs: TOSS_ANIM_MS,
    };
    this.scheduleLoop();
  }

  smoothFinishBlend(): void {
    if (this.totalVolume <= VOLUME_EPSILON) return;

    this.finalizePendingAnimations();
    this.mixProgress = 1;

    const finalRgb = this.targetRgb ?? this.computeWeightedAverageRgb();
    if (finalRgb) {
      this.knifeTipRgb = [...finalRgb];
      for (const dab of this.dabs) {
        dab.rgb = [...finalRgb];
      }
    }

    if (!this.renderer || !finalRgb || typeof requestAnimationFrame !== 'function') {
      if (this.renderer && finalRgb) {
        this.renderer.applyFinishBlend(finalRgb, 1.0);
        this.renderer.render();
      }
      return;
    }

    this.activeAnim = {
      kind: 'finish',
      startMs: this.nowMs(),
      durationMs: FINISH_ANIM_MS,
    };
    this.scheduleLoop();
  }

  clear(): void {
    this.cancelLoop();
    this.activeAnim = null;
    this.dabs = [];
    this.totalVolume = 0;
    this.mixProgress = 0;
    this.dabSequence = 0;
    this.targetRgb = null;
    this.knifeTipRgb = [0, 0, 0];

    if (this.renderer) {
      this.renderer.clear();
      this.renderer.render();
    }
  }

  getMixProgress(): number {
    return this.mixProgress;
  }

  getKnifeTipColor(): RgbTuple {
    return [this.knifeTipRgb[0], this.knifeTipRgb[1], this.knifeTipRgb[2]];
  }

  getVolume(): number {
    return this.totalVolume;
  }

  getDabCount(): number {
    return this.dabs.length;
  }

  isEmpty(): boolean {
    return this.totalVolume <= VOLUME_EPSILON;
  }

  destroy(): void {
    this.cancelLoop();
    this.activeAnim = null;

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.renderer) {
      this.renderer.destroy();
      this.renderer = null;
    }

    this.canvas = null;
    this.dirty = false;
  }

  private computeWeightedAverageRgb(): RgbTuple | null {
    if (this.dabs.length === 0) return null;
    let wSum = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    for (const dab of this.dabs) {
      wSum += dab.volume;
      r += dab.rgb[0] * dab.volume;
      g += dab.rgb[1] * dab.volume;
      b += dab.rgb[2] * dab.volume;
    }
    if (wSum <= VOLUME_EPSILON) return null;
    return clampRgb([r / wSum, g / wSum, b / wSum]);
  }

  private finalizePendingAnimations(): void {
    if (!this.activeAnim || !this.renderer) {
      this.activeAnim = null;
      return;
    }
    if (this.activeAnim.kind === 'toss') {
      this.renderer.applyTossHalf(1, true);
    } else if (this.activeAnim.kind === 'finish') {
      const rgb = this.targetRgb ?? this.computeWeightedAverageRgb();
      if (rgb) this.renderer.applyFinishBlend(rgb, 1.0);
    }
    this.activeAnim = null;
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  private requestFrame(): void {
    if (!this.renderer) return;
    if (typeof requestAnimationFrame !== 'function') {
      this.renderer.render();
      return;
    }
    this.dirty = true;
    this.scheduleLoop();
  }

  private scheduleLoop(): void {
    if (this.rafId !== null || typeof requestAnimationFrame !== 'function') return;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private cancelLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  private readonly tick = (now: number): void => {
    this.rafId = null;
    if (!this.renderer || !this.canvas) return;

    let keepRunning = false;

    if (this.activeAnim) {
      const elapsed = Math.max(0, now - this.activeAnim.startMs);
      const rawT = clamp(elapsed / this.activeAnim.durationMs, 0, 1);
      // Cubic ease-out for crisp tactile blade snap
      const easedT = 1 - Math.pow(1 - rawT, 3);

      if (this.activeAnim.kind === 'toss') {
        const done = rawT >= 1;
        this.renderer.applyTossHalf(easedT, done);
        if (done) this.activeAnim = null;
        else keepRunning = true;
      } else if (this.activeAnim.kind === 'finish') {
        const done = rawT >= 1;
        const rgb = this.targetRgb ?? this.computeWeightedAverageRgb();
        if (rgb) {
          this.renderer.applyFinishBlend(rgb, done ? 1.0 : 0.24);
        }
        if (done) this.activeAnim = null;
        else keepRunning = true;
      }
      this.dirty = true;
    }

    if (this.dirty) {
      this.dirty = false;
      this.renderer.render();
    }

    if (keepRunning) {
      this.scheduleLoop();
    }
  };
}
