import { hexToSRGB } from '../color/mix';
import { MIN_TOSS_VOLUME, VOLUME_EPSILON } from '../color/pigments';
import { Canvas2DSlabRenderer } from './canvas2dRenderer';
import {
  clamp,
  clampRgb,
  computeEffectiveBladeWidth,
  computeExpandAllowance,
  computeKnifeLoadCapacity,
  computeTossCutFromDabs,
  DEFAULT_HANDLE_TO_BLADE_OFFSET,
  perceptualRgbDistance,
  resolveBladeTipFromHandle,
} from './slabMath';
import type {
  BlendState,
  ColorHomogeneityStats,
  DabPlacement,
  HandleToBladeOffset,
  KnifeLoadState,
  KnifeStrokeParams,
  PaintMassStats,
  ReadonlyRgbTuple,
  ResolvedBladePose,
  RgbTuple,
  SlabBackend,
  SlabClearOptions,
  SlabHandedness,
  SlabMountOptions,
  SlabRenderer,
  SlabRendererSnapshot,
  SwirlChoreographyStyle,
  SwirlMixOptions,
  SwirlReplayFrame,
  TossHalfCutPlan,
  WebGLCapabilitiesInfo,
} from './types';
import { WebGLSlabRenderer } from './webglRenderer';

export const MAX_SLAB_DPR = 2;
export const DAB_BOUND_MIN = 0.14;
export const DAB_BOUND_MAX = 0.86;
export const DEFAULT_SWIRL_DURATION_MS = 2100;
export const AUTO_MIX_SWIRL_DURATION_MS = 680;
export const MAX_SLAB_SNAPSHOTS = 12;
export const SWIRL_CHOREOGRAPHY_STYLES: readonly SwirlChoreographyStyle[] = [
  'figure8',
  'crisscross',
  'gather_spiral',
  'ribbon_butter',
  'clover_whisk',
] as const;

const DEFAULT_SURFACE_HEX = '#EFECE6';
const TOSS_ANIM_MS = 240;
const FINISH_ANIM_MS = 220;
const HOMOGENEITY_THROTTLE_MS = 100;
const MAX_PENDING_STROKES_PER_FRAME = 4;

// True color-homogeneity blend thresholds
const CONTRAST_DAB_THRESHOLD = 0.035;
const MIN_DAB_SWEEP_FOR_BLENDED = 0.72;
const MAX_RMS_SPREAD_FOR_BLENDED = 0.065;
const MAX_P98_SPREAD_FOR_BLENDED = 0.16;
const MIN_PROGRESS_FOR_BLENDED = 0.82;

interface ActiveDab {
  x: number;
  y: number;
  radius: number;
  volume: number;
  rgb: RgbTuple;
  initialRgb: RgbTuple;
  seed: number;
  /** 0 = untouched fresh dab, 1 = thoroughly swept & folded by the knife. */
  mixedAmount: number;
  /** True when dropped with a perceptually distinct color vs existing slab paint. */
  isContrasting: boolean;
}

interface SlabSnapshot {
  readonly dabs: ActiveDab[];
  readonly totalVolume: number;
  readonly dabSequence: number;
  readonly targetRgb: RgbTuple | null;
  readonly knifeTipRgb: RgbTuple;
  readonly blendProgress: number;
  readonly blended: boolean;
  readonly hasUntouchedDab: boolean;
  readonly lastRmsSpread: number;
  readonly lastP98Spread: number;
  readonly lastGpuHomogeneity: ColorHomogeneityStats | null;
  readonly homogeneityDirty: boolean;
  rendererSnapshot: SlabRendererSnapshot | null;
}

interface SwirlAnimState {
  kind: 'swirl';
  style: SwirlChoreographyStyle;
  isLongDemo: boolean;
  startMs: number;
  durationMs: number;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  loops: number;
  direction: 1 | -1;
  phaseOffset: number;
  tiltOffset: number;
  wobbleSeed: number;
  lastX: number;
  lastY: number;
  lastT: number;
  lastMs: number;
  onFrame?: (frame: SwirlReplayFrame) => void;
  resolve: () => void;
}

const AUTO_MIX_HOMOG_START_T = 0.15;
const AUTO_MIX_HOMOG_END_T = 0.95;
const AUTO_MIX_HOMOG_END_TARGET = 0.996;

/**
 * Cumulative homogenization fraction C(t) in [0, 1] across an Auto-Mix knife swirl.
 * - [0, 0.15]: 0 (distinct pigments marbelize naturally under the initial cut)
 * - (0.15, 0.95]: smooth C2 quintic ramp to 0.996 (>99.5% converged before blade lift-off)
 * - (0.95, 1.0]: gentle final closure to 1.0 so t = 1.0 has zero visible snap.
 */
export function evaluateAutoMixHomogenizationCurve(t: number): number {
  if (!Number.isFinite(t) || t <= AUTO_MIX_HOMOG_START_T) return 0;
  if (t >= 1) return 1;
  if (t >= AUTO_MIX_HOMOG_END_T) {
    const tailU = (t - AUTO_MIX_HOMOG_END_T) / (1 - AUTO_MIX_HOMOG_END_T);
    return AUTO_MIX_HOMOG_END_TARGET + (1 - AUTO_MIX_HOMOG_END_TARGET) * tailU;
  }
  const u = (t - AUTO_MIX_HOMOG_START_T) / (AUTO_MIX_HOMOG_END_T - AUTO_MIX_HOMOG_START_T);
  const smoother = u * u * u * (u * (u * 6 - 15) + 10);
  return AUTO_MIX_HOMOG_END_TARGET * smoother;
}

/**
 * Frame-rate-independent per-frame blend step so telescoping `mix(c, target, step)`
 * from `prevT` to `currT` matches `evaluateAutoMixHomogenizationCurve(currT)` identically
 * across 60Hz, 120Hz ProMotion, and reduced-motion durations.
 */
export function computeAutoMixHomogenizationStep(prevT: number, currT: number): number {
  const cPrev = evaluateAutoMixHomogenizationCurve(prevT);
  const cCurr = evaluateAutoMixHomogenizationCurve(currT);
  if (cCurr <= cPrev) return 0;
  if (cCurr >= 1) return 1;
  const remPrev = 1 - cPrev;
  if (remPrev <= 1e-6) return 1;
  return clamp(1 - (1 - cCurr) / remPrev, 0, 1);
}

type ActiveAnim =
  | { kind: 'toss'; startMs: number; durationMs: number; cutPlan: TossHalfCutPlan }
  | { kind: 'finish'; startMs: number; durationMs: number }
  | SwirlAnimState;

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
 * Manages WebGL2 / Canvas2D / headless lifecycle, rAF-coalesced knife strokes,
 * true color-homogeneity blend detection, handle-to-blade grip offset,
 * programmatic swirl replay, and Kubelka-Munk target color convergence.
 */
export class SlabEngine {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: SlabRenderer | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lifecycleAttached = false;

  private surfaceHex = DEFAULT_SURFACE_HEX;
  private surfaceRgb: RgbTuple = hexToSRGB(DEFAULT_SURFACE_HEX);
  private targetRgb: RgbTuple | null = null;
  private knifeTipRgb: RgbTuple = [0, 0, 0];
  private knifeLoad: KnifeLoadState = { amount: 0, r: 0, g: 0, b: 0 };
  private handedness: SlabHandedness = 'right';

  private dabs: ActiveDab[] = [];
  private totalVolume = 0;
  private dabSequence = 0;

  private blendProgress = 0;
  private blended = false;
  private hasUntouchedDab = false;
  private lastRmsSpread = 0;
  private lastP98Spread = 0;
  private lastGpuHomogeneity: ColorHomogeneityStats | null = null;
  private lastPaintMass: PaintMassStats | null = null;
  private lastHomogeneityCheckMs = 0;
  private homogeneityDirty = false;
  private tossSequence = 0;

  private cssWidth = 320;
  private cssHeight = 320;
  private dpr = 1;

  private rafId: number | null = null;
  private activeAnim: ActiveAnim | null = null;
  private pendingStrokes: KnifeStrokeParams[] = [];
  private pendingManualConverge = 0;
  private flatCheckActive = false;
  private dirty = false;
  private snapshots: SlabSnapshot[] = [];
  private swirlInvocation = 0;
  private lastAutoMixStyle: SwirlChoreographyStyle | null = null;
  private swirlStyleBag: SwirlChoreographyStyle[] = [];

  mount(canvas: HTMLCanvasElement, options: SlabMountOptions = {}): void {
    this.destroy();
    this.canvas = canvas;

    if (options.surfaceColor) {
      this.setSurfaceColor(options.surfaceColor);
    }
    if (options.handedness) {
      this.handedness = options.handedness;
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
    this.renderer?.setFlatCheck?.(this.flatCheckActive);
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

    this.attachVisibilityListeners();
  }

  private readonly handleVisibilityRestore = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (!this.renderer || !this.canvas) return;
    this.requestFrame();
  };

  private readonly handlePageShow = (ev: PageTransitionEvent): void => {
    if (!ev.persisted || !this.renderer || !this.canvas) return;
    this.requestFrame();
  };

  private attachVisibilityListeners(): void {
    if (this.lifecycleAttached) return;
    this.lifecycleAttached = true;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityRestore);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pageshow', this.handlePageShow);
    }
  }

  private detachVisibilityListeners(): void {
    if (!this.lifecycleAttached) return;
    this.lifecycleAttached = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityRestore);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pageshow', this.handlePageShow);
    }
  }

  private createRenderer(
    canvas: HTMLCanvasElement,
    options: SlabMountOptions,
  ): SlabRenderer | null {
    const simMaxRes = options.simMaxResolution ?? 512;

    if (options.preferredBackend !== 'canvas2d') {
      try {
        return new WebGLSlabRenderer(canvas, this.surfaceRgb, simMaxRes, {
          onContextLost: () => {
            options.onContextLost?.();
          },
          onContextRestored: () => {
            this.invalidateGpuSnapshots();
            this.reconstructVisuals();
            options.onContextRestored?.();
          },
        });
      } catch {
        // Fall through cleanly to Canvas2D
      }
    }

    try {
      return new Canvas2DSlabRenderer(canvas, this.surfaceRgb);
    } catch {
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

  getWebGLInfo(): WebGLCapabilitiesInfo {
    if (this.renderer?.getWebGLInfo) {
      return this.renderer.getWebGLInfo();
    }
    return {
      backend: this.getRendererBackend(),
      webgl2Available: false,
      renderer: null,
      vendor: null,
      halfFloatFbo: false,
      halfFloatLinear: false,
      activeHalfFloat: false,
      contextLost: false,
      contextEpoch: 0,
      simWidth: 0,
      simHeight: 0,
    };
  }

  getDpr(): number {
    return this.dpr;
  }

  setHandedness(handedness: SlabHandedness): void {
    this.handedness = handedness;
  }

  getHandedness(): SlabHandedness {
    return this.handedness;
  }

  resolveBladeTip(
    pointerX: number,
    pointerY: number,
    handedness: SlabHandedness = this.handedness,
    offset: HandleToBladeOffset = DEFAULT_HANDLE_TO_BLADE_OFFSET,
  ): ResolvedBladePose {
    return resolveBladeTipFromHandle(pointerX, pointerY, handedness, offset);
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
    this.flushPendingStrokes();
    this.pushSnapshot();

    const safeRgb = clampRgb(rgb);
    const seq = this.dabSequence++;
    const prevVol = this.totalVolume;
    const isFirst = prevVol <= VOLUME_EPSILON;

    // Centroid-aware placement: anchor new dollops around the existing painted puddle's centroid
    // (clamped safely within [0.24, 0.76]) so drops after Toss Half or dragging always land on/next to paint.
    let anchorX = 0.5;
    let anchorY = 0.5;
    if (!isFirst && (normalizedX === undefined || normalizedY === undefined)) {
      const centroid = this.getPuddleCentroid();
      anchorX = clamp(centroid.x, 0.24, 0.76);
      anchorY = clamp(centroid.y, 0.24, 0.76);
    }

    const goldenAngle = seq * 2.399963229728653;
    const clusterR = isFirst
      ? 0.0
      : Math.min(0.11, 0.045 + Math.sqrt(Math.max(1, this.dabs.length)) * 0.022);
    const defaultX = anchorX + Math.cos(goldenAngle) * clusterR;
    const defaultY = anchorY + Math.sin(goldenAngle) * clusterR;

    const x = clamp(normalizedX ?? defaultX, DAB_BOUND_MIN, DAB_BOUND_MAX);
    const y = clamp(normalizedY ?? defaultY, DAB_BOUND_MIN, DAB_BOUND_MAX);
    const radius = 0.115;
    const dabVolume = 1.0;
    const seed = (((seq * 0.61803398875) % 1) + 1) % 1;

    const placement: DabPlacement = {
      x,
      y,
      radius,
      volume: dabVolume,
      rgb: safeRgb,
      seed,
    };

    const existingMean = this.computeWeightedAverageRgb();
    const colorDelta = existingMean ? perceptualRgbDistance(safeRgb, existingMean) : 0;
    const isContrasting = !isFirst && colorDelta > CONTRAST_DAB_THRESHOLD;

    this.dabs.push({
      x,
      y,
      radius,
      volume: dabVolume,
      rgb: [...safeRgb],
      initialRgb: [...safeRgb],
      seed,
      mixedAmount: isContrasting ? 0 : 1,
      isContrasting,
    });
    this.totalVolume += dabVolume;

    if (isFirst) {
      this.knifeTipRgb = [...safeRgb];
    } else {
      this.knifeTipRgb = lerpRgb(this.knifeTipRgb, safeRgb, 0.55);
    }

    // Invalidate stale GPU homogeneity & mass snapshots immediately when a fresh dab lands
    this.lastGpuHomogeneity = null;
    this.lastPaintMass = null;
    this.homogeneityDirty = true;
    this.recomputeBlendState();

    if (this.renderer) {
      this.renderer.setEmptyHint?.(false);
      this.renderer.dropDab(placement);
      this.requestFrame();
    }

    return placement;
  }

  /**
   * Executes a knife stroke driven by a fingertip holding the wooden handle.
   * Translates handle coordinates to the visible steel blade tip via handedness offset.
   */
  strokeFromHandle(
    handleX0: number,
    handleY0: number,
    handleX1: number,
    handleY1: number,
    handedness: SlabHandedness = this.handedness,
    speed?: number,
    pressure = 1.0,
  ): ResolvedBladePose {
    const p0 = this.resolveBladeTip(handleX0, handleY0, handedness);
    const p1 = this.resolveBladeTip(handleX1, handleY1, handedness);
    const angle = Math.atan2(p1.bladeY - p0.bladeY, p1.bladeX - p0.bladeX);
    this.strokeKnife(p0.bladeX, p0.bladeY, p1.bladeX, p1.bladeY, speed, angle, pressure);
    return p1;
  }

  /**
   * Programmatic stroke segment API (used by Watch Optimal Mix replay or automated tests).
   */
  strokeSegment(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    pressure = 1.0,
  ): void {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const speed = clamp(dist * 7.5, 0.4, 2.2);
    const angle = Math.atan2(y1 - y0, x1 - x0);
    this.strokeKnife(x0, y0, x1, y1, speed, angle, pressure);
  }

  strokeKnife(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    speed?: number,
    angle?: number,
    pressure = 1.0,
  ): void {
    if (this.activeAnim && this.activeAnim.kind !== 'swirl') {
      this.finalizePendingAnimations();
    }

    const cx0 = clamp(x0, 0, 1);
    const cy0 = clamp(y0, 0, 1);
    const cx1 = clamp(x1, 0, 1);
    const cy1 = clamp(y1, 0, 1);

    const dx = cx1 - cx0;
    const dy = cy1 - cy0;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-4) return;

    const safePressure = clamp(pressure, 0.4, 1.6);
    const resolvedAngle = angle ?? Math.atan2(dy, dx);
    const resolvedSpeed = Math.max(0.05, speed ?? dist * 6);
    const bladeWidth = computeEffectiveBladeWidth(this.totalVolume, safePressure);

    // Track per-dab physical sweep & fold so untouched contrasting dabs cannot falsely report Blended
    let contactWeight = 0;
    let accumR = 0;
    let accumG = 0;
    let accumB = 0;
    const contactRadius = bladeWidth * 0.95;
    const speedCurve = clamp(0.6 + resolvedSpeed * 0.38, 0.6, 1.55);

    for (const dab of this.dabs) {
      const d = distPointToSegment(dab.x, dab.y, cx0, cy0, cx1, cy1);
      const reach = dab.radius + contactRadius;
      if (d < reach) {
        const proximity = 1 - d / reach;
        const w = proximity * dab.volume;
        contactWeight += w;
        accumR += dab.rgb[0] * w;
        accumG += dab.rgb[1] * w;
        accumB += dab.rgb[2] * w;

        // Advance this specific dab's physical fold/mix amount proportional to blade overlap & travel
        const dabGain = dist * 0.92 * speedCurve * (0.35 + 0.65 * proximity) * safePressure;
        dab.mixedAmount = clamp(dab.mixedAmount + dabGain, 0, 1);

        // Converge the dab's logical pigment toward the analytical Kubelka-Munk target as it folds in
        const convergeColor = this.targetRgb ?? this.computeWeightedAverageRgb();
        if (convergeColor) {
          dab.rgb = lerpRgb(dab.rgb, convergeColor, clamp(dabGain * 0.72, 0, 0.85));
        }

        // Gently advect logical dab center along knife motion so repeated strokes stay coherent
        const pull = 0.085 * proximity;
        dab.x = clamp(dab.x + dx * pull, DAB_BOUND_MIN, DAB_BOUND_MAX);
        dab.y = clamp(dab.y + dy * pull, DAB_BOUND_MIN, DAB_BOUND_MAX);
      }
    }

    const loadCap = computeKnifeLoadCapacity(this.totalVolume);
    const midX = (cx0 + cx1) * 0.5;
    const midY = (cy0 + cy1) * 0.5;
    const inMassBounds =
      this.lastPaintMass !== null &&
      this.lastPaintMass.sampleCount >= 4 &&
      midX >= this.lastPaintMass.minX - bladeWidth * 0.35 &&
      midX <= this.lastPaintMass.maxX + bladeWidth * 0.35 &&
      midY >= this.lastPaintMass.minY - bladeWidth * 0.35 &&
      midY <= this.lastPaintMass.maxY + bladeWidth * 0.35;

    if (this.totalVolume > VOLUME_EPSILON && (contactWeight > 0 || inMassBounds)) {
      this.homogeneityDirty = true;
      this.recomputeBlendState();
      const sampledLocal: RgbTuple =
        contactWeight > 0
          ? [accumR / contactWeight, accumG / contactWeight, accumB / contactWeight]
          : this.targetRgb ?? this.knifeTipRgb;
      const blendedTip = this.targetRgb
        ? lerpRgb(sampledLocal, this.targetRgb, this.blendProgress)
        : clampRgb(sampledLocal);
      this.knifeTipRgb = lerpRgb(this.knifeTipRgb, blendedTip, 0.55);
      const prevAmt = this.knifeLoad.amount;
      const nextAmt = clamp(prevAmt + dist * 2.8 + 0.22 * loadCap, 0, loadCap);
      const nextLoadRgb =
        prevAmt <= 0.01
          ? blendedTip
          : lerpRgb([this.knifeLoad.r, this.knifeLoad.g, this.knifeLoad.b], blendedTip, 0.65);
      this.knifeLoad = {
        amount: nextAmt,
        r: nextLoadRgb[0],
        g: nextLoadRgb[1],
        b: nextLoadRgb[2],
      };
    } else if (this.knifeLoad.amount > 0) {
      this.knifeLoad = {
        ...this.knifeLoad,
        amount: Math.max(0, this.knifeLoad.amount - dist * 1.45),
      };
    }

    if (this.renderer) {
      const isSwirl = this.activeAnim?.kind === 'swirl';
      const pullStrength = isSwirl
        ? clamp((0.30 + resolvedSpeed * 0.14) * safePressure, 0.30, 0.68)
        : clamp((0.24 + resolvedSpeed * 0.13) * safePressure, 0.24, 0.64);
      const strokeParams: KnifeStrokeParams = {
        x0: cx0,
        y0: cy0,
        x1: cx1,
        y1: cy1,
        speed: resolvedSpeed,
        angle: resolvedAngle,
        bladeWidth,
        targetRgb: this.targetRgb,
        pullStrength,
        mixProgress: this.blendProgress,
        pressure: safePressure,
        knifeLoad: clamp(this.knifeLoad.amount, 0, 1),
        knifeLoadRgb: [this.knifeLoad.r, this.knifeLoad.g, this.knifeLoad.b],
        expandAllowance: this.getCurrentExpandAllowance(),
      };

      // Once every contrasting dab has been swept by the blade, fold the whole puddle smoothly
      // toward the analytical K-M target (heightSmooth = 0 preserves carved impasto ridges).
      let manualGlobalStep = 0;
      if (!isSwirl && this.targetRgb && (contactWeight > 0 || inMassBounds)) {
        let minContrastingSweep = 1;
        for (const dab of this.dabs) {
          if (dab.isContrasting && dab.mixedAmount < minContrastingSweep) {
            minContrastingSweep = dab.mixedAmount;
          }
        }
        if (minContrastingSweep >= 0.32) {
          manualGlobalStep = clamp(dist * 0.58 * minContrastingSweep * safePressure, 0, 0.24);
        }
      }

      if (typeof requestAnimationFrame === 'function') {
        this.enqueueStroke(strokeParams);
        if (manualGlobalStep > 0) {
          this.pendingManualConverge = Math.min(
            0.55,
            1 - (1 - this.pendingManualConverge) * (1 - manualGlobalStep),
          );
        }
        this.requestFrame();
      } else {
        this.renderer.strokeKnife(strokeParams);
        if (manualGlobalStep > 0 && this.targetRgb) {
          this.renderer.applyFinishBlend(this.targetRgb, manualGlobalStep, 0);
        }
        this.renderer.render();
      }
    }
  }

  /**
   * Called on pointerup to flush any queued strokes, enforce volume-coupled area cohesion,
   * and run an immediate low-res homogeneity check (never blocking pointermove).
   */
  endStroke(): BlendState {
    this.flushPendingStrokes();
    this.resetKnifeLoad();
    if (this.renderer && this.totalVolume > VOLUME_EPSILON) {
      this.runSlabStatsSample(this.nowMs());
    }
    this.recomputeBlendState();
    // If manual stirring reached blended homogeneity, seal residual perimeter streaks
    // into exact analytical K-M color without smoothing carved impasto ridges.
    if (this.renderer && this.blended && this.targetRgb) {
      this.renderer.applyFinishBlend(this.targetRgb, 0.92, 0);
      this.dirty = true;
    }
    if (this.renderer && this.dirty) {
      this.dirty = false;
      this.renderer.render();
    }
    return this.getBlendState();
  }

  /**
   * Programmatically animates the palette knife along organic mixing choreography
   * across the active dab cluster, visibly marbling and blending into the target color.
   * Short Auto-Mix runs cycle across 5 non-repeating knife styles; long Watch Optimal
   * runs (>1200ms) preserve the full multi-pass figure-8 demonstration.
   */
  animateSwirlMix(
    durationMs = DEFAULT_SWIRL_DURATION_MS,
    onFrame?: (frame: SwirlReplayFrame) => void,
    options?: SwirlMixOptions,
  ): Promise<void> {
    this.cancelSwirlMix();
    this.resetKnifeLoad();
    if (this.totalVolume <= VOLUME_EPSILON) {
      return Promise.resolve();
    }

    this.finalizePendingAnimations();

    // Compute centroid and span covering actual painted mass (falling back to logical dabs)
    const liveMass = this.renderer?.samplePaintMass?.() ?? this.lastPaintMass;
    let cx = 0.5;
    let cy = 0.5;
    let rx = 0.18;
    let ry = 0.16;
    if (liveMass && liveMass.sampleCount >= 4) {
      this.lastPaintMass = liveMass;
      cx = clamp(liveMass.centroidX, 0.22, 0.78);
      cy = clamp(liveMass.centroidY, 0.22, 0.78);
      rx = clamp(Math.max(0.14, (liveMass.maxX - liveMass.minX) * 0.56 + 0.05), 0.14, 0.34);
      ry = clamp(Math.max(0.13, (liveMass.maxY - liveMass.minY) * 0.56 + 0.05), 0.13, 0.32);
    } else {
      let sumX = 0;
      let sumY = 0;
      let minX = 1;
      let maxX = 0;
      let minY = 1;
      let maxY = 0;
      for (const dab of this.dabs) {
        sumX += dab.x;
        sumY += dab.y;
        if (dab.x < minX) minX = dab.x;
        if (dab.x > maxX) maxX = dab.x;
        if (dab.y < minY) minY = dab.y;
        if (dab.y > maxY) maxY = dab.y;
      }
      const count = Math.max(1, this.dabs.length);
      cx = clamp(sumX / count, 0.25, 0.75);
      cy = clamp(sumY / count, 0.25, 0.75);
      rx = clamp(Math.max(0.16, (maxX - minX) * 0.72 + 0.09), 0.16, 0.34);
      ry = clamp(Math.max(0.14, (maxY - minY) * 0.72 + 0.08), 0.14, 0.32);
    }

    const startMs = this.nowMs();
    const safeDuration = Math.max(180, durationMs);
    const isLongDemo = safeDuration > 1200;
    const inv = this.swirlInvocation++;
    const style: SwirlChoreographyStyle =
      options?.style ?? (isLongDemo ? 'figure8' : this.pickNextAutoMixStyle());
    const handSign: 1 | -1 = this.handedness === 'left' ? -1 : 1;
    const direction: 1 | -1 = inv % 2 === 0 ? handSign : (handSign === 1 ? -1 : 1);
    const phaseOffset = (inv * 1.18 + (handSign < 0 ? 0.52 : 0)) % (Math.PI * 2);
    const tiltOffset = isLongDemo
      ? ((inv % 5) - 2) * 0.19
      : handSign * 0.18 + ((inv % 5) - 2) * 0.17;
    const loops = isLongDemo ? 3.25 : 2.15 + (inv % 3) * 0.14;
    const wobbleSeed = isLongDemo ? 0 : ((inv * 2.17 + 0.63) % (Math.PI * 2));

    const startPt = this.evalSwirlPoint(
      0,
      cx,
      cy,
      rx,
      ry,
      style,
      isLongDemo,
      loops,
      direction,
      phaseOffset,
      tiltOffset,
      wobbleSeed,
    );

    // Deterministic synchronous execution in headless/Node environments
    if (typeof requestAnimationFrame !== 'function') {
      const steps = 44;
      let prevX = startPt.x;
      let prevY = startPt.y;
      let prevT = 0;
      const stepDtSec = safeDuration / 1000 / steps;
      const finalRgb = this.targetRgb ?? this.computeWeightedAverageRgb();
      for (let i = 1; i <= steps; i++) {
        const rawT = i / steps;
        const pathT = this.easeSwirlPath(rawT, style);
        const pt = this.evalSwirlPoint(
          pathT,
          cx,
          cy,
          rx,
          ry,
          style,
          isLongDemo,
          loops,
          direction,
          phaseOffset,
          tiltOffset,
          wobbleSeed,
        );
        const dx = pt.x - prevX;
        const dy = pt.y - prevY;
        const dist = Math.hypot(dx, dy);
        const angle = dist > 1e-5 ? Math.atan2(dy, dx) : 0;
        const speed = clamp((dist / Math.max(0.008, stepDtSec)) * 0.85, 0.08, 1.45);
        const pressure = this.evalSwirlPressure(rawT, style);
        this.strokeSegment(prevX, prevY, pt.x, pt.y, pressure);
        const homogStep = computeAutoMixHomogenizationStep(prevT, rawT);
        if (finalRgb && homogStep > 0) {
          this.renderer?.applyFinishBlend(finalRgb, homogStep, 0);
          for (const dab of this.dabs) {
            dab.rgb = lerpRgb(dab.rgb, finalRgb, homogStep);
            dab.mixedAmount = Math.max(dab.mixedAmount, evaluateAutoMixHomogenizationCurve(rawT));
          }
          this.knifeTipRgb = lerpRgb(this.knifeTipRgb, finalRgb, homogStep);
        }
        onFrame?.({
          progress: rawT,
          bladeX: pt.x,
          bladeY: pt.y,
          angle,
          speed,
          blendProgress: this.blendProgress,
          isBlended: this.blended,
          knifeTipRgb: this.getKnifeTipColor(),
          style,
        });
        prevX = pt.x;
        prevY = pt.y;
        prevT = rawT;
      }
      this.smoothFinishBlend();
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.activeAnim = {
        kind: 'swirl',
        style,
        isLongDemo,
        startMs,
        durationMs: safeDuration,
        cx,
        cy,
        rx,
        ry,
        loops,
        direction,
        phaseOffset,
        tiltOffset,
        wobbleSeed,
        lastX: startPt.x,
        lastY: startPt.y,
        lastT: 0,
        lastMs: startMs,
        onFrame,
        resolve,
      };
      this.scheduleLoop();
    });
  }

  getLastSwirlStyle(): SwirlChoreographyStyle | null {
    return this.lastAutoMixStyle;
  }

  cancelSwirlMix(): void {
    if (this.activeAnim?.kind === 'swirl') {
      const resolve = this.activeAnim.resolve;
      this.activeAnim = null;
      resolve();
    }
  }

  tossHalf(): void {
    if (this.totalVolume < MIN_TOSS_VOLUME * 2 - VOLUME_EPSILON) return;
    this.resetKnifeLoad();

    this.finalizePendingAnimations();
    this.flushPendingStrokes();
    this.pushSnapshot();

    const cutSeed = (((++this.tossSequence * 0.61803398875) % 1) + 1) % 1;
    const liveMass = this.renderer?.samplePaintMass?.() ?? null;
    const cutPlan: TossHalfCutPlan =
      liveMass && liveMass.sampleCount >= 4
        ? {
            axis: liveMass.cutAxis,
            pos: liveMass.cutPos,
            keepSign: liveMass.keepSign,
            seed: cutSeed,
          }
        : computeTossCutFromDabs(this.dabs, cutSeed);

    this.totalVolume *= 0.5;
    if (this.totalVolume <= VOLUME_EPSILON) {
      this.clear({ recordSnapshot: false });
      return;
    }

    // Project logical dabs onto the kept half along the dynamic cut axis so centroid & fallback state stay aligned
    for (const dab of this.dabs) {
      dab.volume *= 0.5;
      dab.radius = Math.max(0.055, dab.radius * 0.84);
      if (cutPlan.axis === 0) {
        const signed = (dab.x - cutPlan.pos) * cutPlan.keepSign;
        if (signed < 0) {
          dab.x = clamp(cutPlan.pos + cutPlan.keepSign * Math.min(0.08, Math.abs(signed) * 0.5), DAB_BOUND_MIN, DAB_BOUND_MAX);
        }
      } else {
        const signed = (dab.y - cutPlan.pos) * cutPlan.keepSign;
        if (signed < 0) {
          dab.y = clamp(cutPlan.pos + cutPlan.keepSign * Math.min(0.08, Math.abs(signed) * 0.5), DAB_BOUND_MIN, DAB_BOUND_MAX);
        }
      }
    }

    this.lastPaintMass = null;
    this.homogeneityDirty = true;

    if (!this.renderer || typeof requestAnimationFrame !== 'function') {
      this.renderer?.applyTossHalf(1, true, cutPlan);
      this.renderer?.render();
      this.recomputeBlendState();
      return;
    }

    this.activeAnim = {
      kind: 'toss',
      startMs: this.nowMs(),
      durationMs: TOSS_ANIM_MS,
      cutPlan,
    };
    this.scheduleLoop();
  }

  smoothFinishBlend(): void {
    if (this.totalVolume <= VOLUME_EPSILON) return;

    this.finalizePendingAnimations();
    this.flushPendingStrokes();

    const finalRgb = this.targetRgb ?? this.computeWeightedAverageRgb();
    if (finalRgb) {
      this.knifeTipRgb = [...finalRgb];
      for (const dab of this.dabs) {
        dab.rgb = [...finalRgb];
        dab.mixedAmount = 1;
        dab.isContrasting = false;
      }
    }

    this.lastGpuHomogeneity = null;
    this.homogeneityDirty = false;
    this.blendProgress = 1;
    this.blended = true;
    this.hasUntouchedDab = false;
    this.lastRmsSpread = 0;
    this.lastP98Spread = 0;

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

  clear(options: SlabClearOptions = {}): void {
    const shouldRecord = options.recordSnapshot !== false && !options.clearHistory && !this.isEmpty();
    if (shouldRecord) {
      this.finalizePendingAnimations();
      this.flushPendingStrokes();
      this.pushSnapshot();
    }

    this.cancelSwirlMix();
    this.cancelLoop();
    this.activeAnim = null;
    this.pendingStrokes.length = 0;
    this.pendingManualConverge = 0;
    this.dabs = [];
    this.totalVolume = 0;
    this.dabSequence = 0;
    this.targetRgb = null;
    this.knifeTipRgb = [0, 0, 0];
    this.resetKnifeLoad();
    this.blendProgress = 0;
    this.blended = false;
    this.hasUntouchedDab = false;
    this.lastRmsSpread = 0;
    this.lastP98Spread = 0;
    this.lastGpuHomogeneity = null;
    this.lastPaintMass = null;
    this.homogeneityDirty = false;

    if (options.clearHistory) {
      this.clearHistory();
    }

    if (this.renderer) {
      this.renderer.setEmptyHint?.(true);
      this.renderer.clear();
      this.renderer.render();
    }
  }

  /**
   * Reconstructs the visual paint puddle directly from logical dab/blend state
   * without mutating the undo stack. Used on WebGL2 context restore and as a
   * safe fallback when undoing past the GPU snapshot cap.
   */
  reconstructVisuals(): void {
    if (!this.renderer) return;

    if (this.totalVolume <= VOLUME_EPSILON || this.dabs.length === 0) {
      this.renderer.setEmptyHint?.(true);
      this.renderer.clear();
      this.renderer.render();
      return;
    }

    this.renderer.clear();
    this.renderer.setEmptyHint?.(false);
    for (const dab of this.dabs) {
      this.renderer.dropDab({
        x: dab.x,
        y: dab.y,
        radius: dab.radius,
        volume: dab.volume,
        rgb: [...dab.rgb],
        seed: dab.seed,
      });
    }

    if (this.blended) {
      const finalRgb = this.targetRgb ?? this.computeWeightedAverageRgb();
      if (finalRgb) {
        this.renderer.applyFinishBlend(finalRgb, 1.0);
      }
    }

    this.renderer.render();
  }

  /**
   * Restores the most recent slab snapshot (captured before dropDab, tossHalf, or clear),
   * staying in strict 1-to-1 LIFO lockstep with PigmentMix.history. When a GPU snapshot
   * is unavailable (past MAX_SLAB_SNAPSHOTS or after context restore), cleanly reconstructs
   * the puddle from logical state instead of leaving stale or black pixels.
   */
  undo(): boolean {
    const snap = this.snapshots.pop();
    if (!snap) return false;

    this.cancelSwirlMix();
    this.cancelLoop();
    this.activeAnim = null;
    this.pendingStrokes.length = 0;
    this.pendingManualConverge = 0;

    this.dabs = snap.dabs.map((d) => ({
      ...d,
      rgb: [...d.rgb],
      initialRgb: [...d.initialRgb],
    }));
    this.totalVolume = snap.totalVolume;
    this.dabSequence = snap.dabSequence;
    this.targetRgb = snap.targetRgb ? [...snap.targetRgb] : null;
    this.knifeTipRgb = [...snap.knifeTipRgb];
    this.resetKnifeLoad();
    this.blendProgress = snap.blendProgress;
    this.blended = snap.blended;
    this.hasUntouchedDab = snap.hasUntouchedDab;
    this.lastRmsSpread = snap.lastRmsSpread;
    this.lastP98Spread = snap.lastP98Spread;
    this.lastGpuHomogeneity = snap.lastGpuHomogeneity
      ? {
          ...snap.lastGpuHomogeneity,
          meanRgb: [...snap.lastGpuHomogeneity.meanRgb],
        }
      : null;
    this.lastPaintMass = null;
    this.homogeneityDirty = snap.homogeneityDirty;

    const rendererSnap = snap.rendererSnapshot;
    snap.rendererSnapshot = null;

    if (this.renderer) {
      if (this.totalVolume <= VOLUME_EPSILON) {
        rendererSnap?.dispose();
        this.renderer.setEmptyHint?.(true);
        this.renderer.clear();
        this.renderer.render();
      } else {
        let restored = false;
        if (rendererSnap) {
          restored = this.renderer.restoreSnapshot?.(rendererSnap) ?? false;
          rendererSnap.dispose();
        }
        if (restored) {
          this.renderer.setEmptyHint?.(false);
          this.renderer.render();
        } else {
          this.reconstructVisuals();
        }
      }
    } else if (rendererSnap) {
      rendererSnap.dispose();
    }

    return true;
  }

  canUndo(): boolean {
    return this.snapshots.length > 0;
  }

  getSnapshotCount(): number {
    return this.snapshots.length;
  }

  getGpuSnapshotCount(): number {
    let count = 0;
    for (const snap of this.snapshots) {
      if (snap.rendererSnapshot) count += 1;
    }
    return count;
  }

  private invalidateGpuSnapshots(): void {
    for (const snap of this.snapshots) {
      if (snap.rendererSnapshot) {
        snap.rendererSnapshot.dispose();
        snap.rendererSnapshot = null;
      }
    }
  }

  clearHistory(): void {
    while (this.snapshots.length > 0) {
      const snap = this.snapshots.pop();
      snap?.rendererSnapshot?.dispose();
    }
  }

  getBlendProgress(): number {
    return this.blendProgress;
  }

  /** Backwards-compatible alias for getBlendProgress(). */
  getMixProgress(): number {
    return this.blendProgress;
  }

  isBlended(): boolean {
    return this.blended;
  }

  setFlatCheck(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.flatCheckActive === next) return;
    this.flatCheckActive = next;
    this.renderer?.setFlatCheck?.(next);
    if (this.renderer) {
      this.renderer.render();
    }
  }

  isFlatCheckActive(): boolean {
    return this.flatCheckActive;
  }

  getBlendState(): BlendState {
    return {
      blendProgress: this.blendProgress,
      isBlended: this.blended,
      hasUntouchedDab: this.hasUntouchedDab,
      rmsSpread: this.lastRmsSpread,
      p98Spread: this.lastP98Spread,
    };
  }

  getKnifeTipColor(): RgbTuple {
    return [this.knifeTipRgb[0], this.knifeTipRgb[1], this.knifeTipRgb[2]];
  }

  getKnifeLoad(): KnifeLoadState {
    return { ...this.knifeLoad };
  }

  private resetKnifeLoad(): void {
    this.knifeLoad = { amount: 0, r: 0, g: 0, b: 0 };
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
    this.clearHistory();
    this.cancelSwirlMix();
    this.cancelLoop();
    this.activeAnim = null;
    this.pendingStrokes.length = 0;
    this.resetKnifeLoad();

    this.detachVisibilityListeners();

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

  private pushSnapshot(): void {
    const rendererSnapshot = this.renderer?.captureSnapshot?.() ?? null;
    const snap: SlabSnapshot = {
      dabs: this.dabs.map((d) => ({
        ...d,
        rgb: [...d.rgb],
        initialRgb: [...d.initialRgb],
      })),
      totalVolume: this.totalVolume,
      dabSequence: this.dabSequence,
      targetRgb: this.targetRgb ? [...this.targetRgb] : null,
      knifeTipRgb: [...this.knifeTipRgb],
      blendProgress: this.blendProgress,
      blended: this.blended,
      hasUntouchedDab: this.hasUntouchedDab,
      lastRmsSpread: this.lastRmsSpread,
      lastP98Spread: this.lastP98Spread,
      lastGpuHomogeneity: this.lastGpuHomogeneity
        ? {
            ...this.lastGpuHomogeneity,
            meanRgb: [...this.lastGpuHomogeneity.meanRgb],
          }
        : null,
      homogeneityDirty: this.homogeneityDirty,
      rendererSnapshot,
    };

    this.snapshots.push(snap);
    // Cap GPU texture snapshots at MAX_SLAB_SNAPSHOTS to protect mobile VRAM
    // while keeping logical SlabSnapshot entries 1-to-1 with PigmentMix.history.
    let gpuCount = this.getGpuSnapshotCount();
    for (let i = 0; i < this.snapshots.length && gpuCount > MAX_SLAB_SNAPSHOTS; i++) {
      const candidate = this.snapshots[i];
      if (candidate.rendererSnapshot) {
        candidate.rendererSnapshot.dispose();
        candidate.rendererSnapshot = null;
        gpuCount -= 1;
      }
    }
  }

  private pickNextAutoMixStyle(): SwirlChoreographyStyle {
    if (this.swirlStyleBag.length === 0) {
      const bag = [...SWIRL_CHOREOGRAPHY_STYLES];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = bag[i];
        bag[i] = bag[j];
        bag[j] = tmp;
      }
      if (this.lastAutoMixStyle !== null && bag[bag.length - 1] === this.lastAutoMixStyle) {
        const swapIdx = 0;
        const tmp = bag[bag.length - 1];
        bag[bag.length - 1] = bag[swapIdx];
        bag[swapIdx] = tmp;
      }
      this.swirlStyleBag = bag;
    }
    const next = this.swirlStyleBag.pop()!;
    this.lastAutoMixStyle = next;
    return next;
  }

  private easeSwirlPath(rawT: number, style: SwirlChoreographyStyle = 'figure8'): number {
    const t = clamp(rawT, 0, 1);
    const smooth = t * t * (3 - 2 * t);
    switch (style) {
      case 'crisscross':
        return 0.30 * t + 0.70 * smooth;
      case 'gather_spiral':
        return 0.45 * Math.pow(t, 0.86) + 0.55 * smooth;
      case 'ribbon_butter':
        return 0.28 * t + 0.72 * smooth;
      case 'clover_whisk': {
        const base = 0.24 * t + 0.76 * smooth;
        const burst = 0.022 * Math.sin(t * Math.PI * 6) * Math.sin(t * Math.PI);
        return clamp(base + burst, 0, 1);
      }
      case 'figure8':
      default:
        // Gentle blade touch-down -> brisk sweeping mid-fold -> feathered lift-off
        return 0.22 * t + 0.78 * smooth;
    }
  }

  private evalSwirlPressure(rawT: number, style: SwirlChoreographyStyle): number {
    const t = clamp(rawT, 0, 1);
    const arch = Math.sin(t * Math.PI);
    switch (style) {
      case 'crisscross':
        return 0.82 + 0.44 * arch;
      case 'gather_spiral':
        return 0.78 + 0.42 * Math.pow(1 - t, 0.45) * arch;
      case 'ribbon_butter':
        return 0.84 + 0.38 * arch;
      case 'clover_whisk':
        return 0.74 + 0.44 * arch + 0.08 * Math.abs(Math.sin(t * Math.PI * 3));
      case 'figure8':
      default:
        return 0.72 + 0.46 * arch;
    }
  }

  private evalCatmullRom2D(
    pts: readonly (readonly [number, number])[],
    u: number,
  ): { x: number; y: number } {
    const n = pts.length - 1;
    const scaled = clamp(u, 0, 1) * n;
    const i = Math.min(n - 1, Math.floor(scaled));
    const s = scaled - i;
    const s2 = s * s;
    const s3 = s2 * s;

    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(n, i + 2)];

    const x =
      0.5 *
      (2 * p1[0] +
        (-p0[0] + p2[0]) * s +
        (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * s2 +
        (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * s3);
    const y =
      0.5 *
      (2 * p1[1] +
        (-p0[1] + p2[1]) * s +
        (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * s2 +
        (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * s3);
    return { x, y };
  }

  private evalSwirlPoint(
    t: number,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    style: SwirlChoreographyStyle = 'figure8',
    isLongDemo = false,
    loops = 3.25,
    direction: 1 | -1 = 1,
    phaseOffset = 0,
    tiltOffset = 0,
    wobbleSeed = 0,
  ): { x: number; y: number } {
    let rawX = 0;
    let rawY = 0;
    let rotAngle = tiltOffset;

    switch (style) {
      case 'crisscross': {
        // 3 brisk diagonal/cross-axis knife-edge folds finishing with a smoothing crescent sweep
        const waypoints: readonly (readonly [number, number])[] = [
          [-0.95 * direction, -0.82],
          [0.0, 0.0],
          [0.95 * direction, 0.80],
          [0.88 * direction, -0.82],
          [0.0, 0.0],
          [-0.92 * direction, 0.80],
          [-0.90 * direction, -0.06],
          [0.86 * direction, 0.06],
          [0.48 * direction, -0.52],
          [-0.36 * direction, -0.44],
          [-0.32 * direction, 0.24],
          [0.04 * direction, 0.02],
        ];
        const pt = this.evalCatmullRom2D(waypoints, t);
        rawX = pt.x * rx;
        rawY = pt.y * ry;
        rotAngle = tiltOffset * 0.7;
        break;
      }

      case 'gather_spiral': {
        // Broad outer rim sweep gathering paint inward toward the middle like scraping a palette clean
        const turns = 2.65;
        const theta = phaseOffset + direction * t * Math.PI * 2 * turns;
        const radial = 1.12 * Math.pow(1 - 0.88 * t, 0.82);
        const scoop = 1 + 0.1 * Math.sin(theta * 2) * (1 - t);
        rawX = Math.cos(theta) * rx * radial * scoop;
        rawY = Math.sin(theta) * ry * radial * scoop;
        rotAngle = tiltOffset;
        break;
      }

      case 'ribbon_butter': {
        // Serpentine back-and-forth spreading strokes ending with a continuous soft circular finish
        const split = 0.76;
        if (t <= split) {
          const u = t / split;
          rawX = Math.sin(u * Math.PI * 4) * rx * 1.04 * direction;
          rawY = (-0.86 + 1.66 * u + 0.14 * Math.sin(u * Math.PI * 8)) * ry;
        } else {
          const v = (t - split) / (1 - split);
          const smoothV = v * v * (3 - 2 * v);
          const finishAngle = Math.PI * 0.5 - direction * v * Math.PI * 1.45;
          const finishR = 0.80 * (1 - 0.84 * smoothV);
          rawX = Math.cos(finishAngle) * rx * finishR;
          rawY = Math.sin(finishAngle) * ry * finishR;
        }
        rotAngle = tiltOffset * 0.85;
        break;
      }

      case 'clover_whisk': {
        // Playful 3-petal rosette fold with crisp feathered center lift
        const theta = phaseOffset + direction * t * Math.PI * 3.0;
        const petalWave = Math.cos(3 * (theta - phaseOffset));
        const rBase = 0.36 + 0.72 * petalWave;
        const liftFade = t > 0.80 ? 1 - Math.pow((t - 0.80) / 0.20, 1.5) * 0.92 : 1.0;
        rawX = Math.cos(theta) * rx * rBase * liftFade;
        rawY = Math.sin(theta) * ry * rBase * liftFade;
        rotAngle = tiltOffset + direction * t * Math.PI * 0.28;
        break;
      }

      case 'figure8':
      default: {
        // Multi-pass precessing figure-8 transitioning smoothly into a tightening inward spiral fold
        const theta = phaseOffset + direction * t * Math.PI * 2 * loops;
        rotAngle = tiltOffset + direction * t * Math.PI * (isLongDemo ? 0.85 : 0.72);
        const foldBlend = t * t * (3 - 2 * t);
        const envelope = 1.0 - 0.62 * Math.pow(t, 1.6);

        const fig8X = Math.sin(theta) * rx;
        const fig8Y = Math.sin(theta * 2) * ry * 0.92;
        const spiralX = Math.cos(theta) * rx * 0.92;
        const spiralY = Math.sin(theta) * ry * 0.92;

        rawX = (fig8X * (1 - foldBlend * 0.68) + spiralX * (foldBlend * 0.68)) * envelope;
        rawY = (fig8Y * (1 - foldBlend * 0.68) + spiralY * (foldBlend * 0.68)) * envelope;
        break;
      }
    }

    const cosP = Math.cos(rotAngle);
    const sinP = Math.sin(rotAngle);

    // Subtle organic wrist micro-wobble (fades to 0 at start & end; disabled for Watch Optimal)
    const wobbleEnv = isLongDemo ? 0 : Math.sin(t * Math.PI);
    const wobbleX = Math.sin(t * 21.5 + wobbleSeed) * 0.010 * wobbleEnv;
    const wobbleY = Math.cos(t * 17.3 + wobbleSeed * 1.37) * 0.010 * wobbleEnv;

    const x = clamp(cx + rawX * cosP - rawY * sinP + wobbleX, 0.08, 0.92);
    const y = clamp(cy + rawX * sinP + rawY * cosP + wobbleY, 0.08, 0.92);
    return { x, y };
  }

  private enqueueStroke(params: KnifeStrokeParams): void {
    if (this.pendingStrokes.length >= MAX_PENDING_STROKES_PER_FRAME) {
      // Coalesce the tail segment to cap GPU passes per vsync on 120-240Hz touch digitizers
      const prev = this.pendingStrokes[this.pendingStrokes.length - 1];
      this.pendingStrokes[this.pendingStrokes.length - 1] = {
        ...params,
        x0: prev.x0,
        y0: prev.y0,
      };
    } else {
      this.pendingStrokes.push(params);
    }
  }

  private flushPendingStrokes(): void {
    if (!this.renderer || (this.pendingStrokes.length === 0 && this.pendingManualConverge <= 0)) {
      return;
    }
    for (let i = 0; i < this.pendingStrokes.length; i++) {
      this.renderer.strokeKnife(this.pendingStrokes[i]);
    }
    this.pendingStrokes.length = 0;
    if (this.pendingManualConverge > 1e-4 && this.targetRgb) {
      this.renderer.applyFinishBlend(this.targetRgb, this.pendingManualConverge, 0);
      this.pendingManualConverge = 0;
    }
    this.dirty = true;
  }

  getPuddleCentroid(): { x: number; y: number } {
    if (this.totalVolume <= VOLUME_EPSILON) {
      return { x: 0.5, y: 0.5 };
    }
    const liveMass = this.renderer?.samplePaintMass?.() ?? this.lastPaintMass;
    if (liveMass && liveMass.sampleCount >= 4) {
      this.lastPaintMass = liveMass;
      return { x: liveMass.centroidX, y: liveMass.centroidY };
    }
    let wSum = 0;
    let sumX = 0;
    let sumY = 0;
    for (const dab of this.dabs) {
      const w = Math.max(1e-4, dab.volume);
      wSum += w;
      sumX += dab.x * w;
      sumY += dab.y * w;
    }
    if (wSum <= VOLUME_EPSILON) return { x: 0.5, y: 0.5 };
    return { x: clamp(sumX / wSum, 0, 1), y: clamp(sumY / wSum, 0, 1) };
  }

  private estimateDabCoverage(): number {
    let area = 0;
    for (const dab of this.dabs) {
      area += Math.PI * dab.radius * dab.radius;
    }
    return clamp(area * 0.82, 0, 1);
  }

  private getCurrentExpandAllowance(): number {
    if (this.totalVolume <= VOLUME_EPSILON) return 0;
    const coverage = this.lastPaintMass?.coverage ?? this.estimateDabCoverage();
    return computeExpandAllowance(coverage, this.totalVolume);
  }

  private runSlabStatsSample(now: number): void {
    if (!this.renderer) return;
    this.lastHomogeneityCheckMs = now;
    this.homogeneityDirty = false;

    let homogeneity: ColorHomogeneityStats | null = null;
    let mass: PaintMassStats | null = null;

    if (this.renderer.sampleSlabStats) {
      const sampled = this.renderer.sampleSlabStats();
      homogeneity = sampled.homogeneity;
      mass = sampled.mass;
    } else {
      homogeneity = this.renderer.sampleColorHomogeneity?.() ?? null;
      mass = this.renderer.samplePaintMass?.() ?? null;
    }

    if (homogeneity && homogeneity.sampleCount >= 4) {
      this.lastGpuHomogeneity = homogeneity;
    }
    if (mass && mass.sampleCount >= 4) {
      this.lastPaintMass = mass;
    }
  }

  private recomputeBlendState(): void {
    if (this.totalVolume <= VOLUME_EPSILON || this.dabs.length === 0) {
      this.blendProgress = 0;
      this.blended = false;
      this.hasUntouchedDab = false;
      this.lastRmsSpread = 0;
      this.lastP98Spread = 0;
      return;
    }

    const meanRgb = this.computeWeightedAverageRgb();
    let hasContrasting = false;
    let minSweep = 1;
    let weightedSweep = 0;
    let sqSpreadSum = 0;
    let maxAnalyticalSpread = 0;
    let volSum = 0;

    for (const dab of this.dabs) {
      volSum += dab.volume;
      weightedSweep += dab.mixedAmount * dab.volume;
      if (dab.isContrasting) {
        hasContrasting = true;
        if (dab.mixedAmount < minSweep) minSweep = dab.mixedAmount;
      }
      if (meanRgb) {
        const rawDist = perceptualRgbDistance(dab.rgb, meanRgb);
        // Unmixed dab carries full color disparity; swept dab relaxes toward slab mean
        const effectiveDist = rawDist * (1 - dab.mixedAmount * 0.85);
        sqSpreadSum += effectiveDist * effectiveDist * dab.volume;
        if (effectiveDist > maxAnalyticalSpread) maxAnalyticalSpread = effectiveDist;
      }
    }

    if (!hasContrasting) {
      this.blendProgress = 1;
      this.blended = true;
      this.hasUntouchedDab = false;
      this.lastRmsSpread = 0;
      this.lastP98Spread = 0;
      return;
    }

    const avgSweep = volSum > VOLUME_EPSILON ? weightedSweep / volSum : 0;
    const analyticalRms = volSum > VOLUME_EPSILON ? Math.sqrt(sqSpreadSum / volSum) : 0;

    // Combine throttled GPU texel variance (when available) with analytical dab spread
    const gpu = this.lastGpuHomogeneity;
    const rmsSpread = gpu ? Math.max(gpu.rmsSpread, analyticalRms * 0.5) : analyticalRms;
    const p98Spread = gpu ? Math.max(gpu.p98Spread, maxAnalyticalSpread * 0.5) : maxAnalyticalSpread;

    this.lastRmsSpread = rmsSpread;
    this.lastP98Spread = p98Spread;
    this.hasUntouchedDab = minSweep < MIN_DAB_SWEEP_FOR_BLENDED;

    const rmsUniformity = 1 - clamp(rmsSpread / 0.22, 0, 1);
    const p98Uniformity = 1 - clamp(p98Spread / 0.38, 0, 1);
    const colorUniformity = rmsUniformity * 0.6 + p98Uniformity * 0.4;
    const sweepFactor = minSweep * 0.55 + avgSweep * 0.45;

    let progress = clamp(sweepFactor * 0.58 + colorUniformity * 0.42, 0, 1);

    // Never allow progress to appear nearly done while a contrasting fresh dab sits untouched
    if (this.hasUntouchedDab) {
      progress = Math.min(progress, 0.58 * colorUniformity + 0.14 * minSweep);
    }

    const meetsHomogeneity =
      !this.hasUntouchedDab &&
      rmsSpread <= MAX_RMS_SPREAD_FOR_BLENDED &&
      p98Spread <= MAX_P98_SPREAD_FOR_BLENDED &&
      progress >= MIN_PROGRESS_FOR_BLENDED;

    if (meetsHomogeneity && minSweep >= 0.95 && rmsSpread <= 0.03) {
      progress = 1;
    }

    this.blendProgress = clamp(progress, 0, 1);
    this.blended = meetsHomogeneity;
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
    if (!this.activeAnim) return;
    const anim = this.activeAnim;
    this.activeAnim = null;

    if (anim.kind === 'swirl') {
      anim.resolve();
      return;
    }
    if (!this.renderer) return;

    if (anim.kind === 'toss') {
      this.renderer.applyTossHalf(1, true, anim.cutPlan);
    } else if (anim.kind === 'finish') {
      const rgb = this.targetRgb ?? this.computeWeightedAverageRgb();
      if (rgb) this.renderer.applyFinishBlend(rgb, 1.0);
    }
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  private requestFrame(): void {
    if (!this.renderer) return;
    if (typeof requestAnimationFrame !== 'function') {
      this.flushPendingStrokes();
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
      const anim = this.activeAnim;
      const elapsed = Math.max(0, now - anim.startMs);
      const rawT = clamp(elapsed / anim.durationMs, 0, 1);

      if (anim.kind === 'swirl') {
        const pathT = this.easeSwirlPath(rawT, anim.style);
        const pt = this.evalSwirlPoint(
          pathT,
          anim.cx,
          anim.cy,
          anim.rx,
          anim.ry,
          anim.style,
          anim.isLongDemo,
          anim.loops,
          anim.direction,
          anim.phaseOffset,
          anim.tiltOffset,
          anim.wobbleSeed,
        );
        const dx = pt.x - anim.lastX;
        const dy = pt.y - anim.lastY;
        const dist = Math.hypot(dx, dy);
        const dtSec = Math.max(0.008, (now - anim.lastMs) / 1000);
        const speed = clamp((dist / dtSec) * 0.85, 0.08, 1.45);
        const angle = dist > 1e-5 ? Math.atan2(dy, dx) : 0;
        const pressure = this.evalSwirlPressure(rawT, anim.style);
        this.strokeSegment(anim.lastX, anim.lastY, pt.x, pt.y, pressure);
        this.flushPendingStrokes();

        // Smooth progressive homogenization preserves oil impasto ridges/normals while
        // eliminating any color snap when the swirl finishes at t = 1.0.
        const finalRgb = this.targetRgb ?? this.computeWeightedAverageRgb();
        const homogStep = computeAutoMixHomogenizationStep(anim.lastT, rawT);
        if (finalRgb && homogStep > 0) {
          this.renderer.applyFinishBlend(finalRgb, homogStep, 0);
          const cumHomog = evaluateAutoMixHomogenizationCurve(rawT);
          for (const dab of this.dabs) {
            dab.rgb = lerpRgb(dab.rgb, finalRgb, homogStep);
            dab.mixedAmount = Math.max(dab.mixedAmount, cumHomog);
          }
          this.knifeTipRgb = lerpRgb(this.knifeTipRgb, finalRgb, homogStep);
        }

        anim.lastX = pt.x;
        anim.lastY = pt.y;
        anim.lastT = rawT;
        anim.lastMs = now;

        anim.onFrame?.({
          progress: rawT,
          bladeX: pt.x,
          bladeY: pt.y,
          angle,
          speed,
          blendProgress: this.blendProgress,
          isBlended: this.blended,
          knifeTipRgb: this.getKnifeTipColor(),
          style: anim.style,
        });

        if (rawT >= 1) {
          this.activeAnim = null;
          this.flushPendingStrokes();
          if (finalRgb) {
            this.renderer.applyFinishBlend(finalRgb, 1.0, 0);
          }
          for (const dab of this.dabs) {
            if (finalRgb) dab.rgb = [...finalRgb];
            dab.mixedAmount = 1;
            dab.isContrasting = false;
          }
          this.blendProgress = 1;
          this.blended = true;
          this.hasUntouchedDab = false;
          this.lastRmsSpread = 0;
          this.lastP98Spread = 0;
          this.lastGpuHomogeneity = null;
          this.homogeneityDirty = false;
          this.resetKnifeLoad();
          this.renderer.render();
          this.dirty = false;
          anim.resolve();
        } else {
          keepRunning = true;
          this.dirty = true;
        }
      } else {
        const easedT = 1 - Math.pow(1 - rawT, 3);
        if (anim.kind === 'toss') {
          const done = rawT >= 1;
          this.renderer.applyTossHalf(easedT, done, anim.cutPlan);
          if (done) {
            this.activeAnim = null;
            this.lastPaintMass = null;
            this.runSlabStatsSample(now);
          } else {
            keepRunning = true;
          }
        } else if (anim.kind === 'finish') {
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
    }

    this.flushPendingStrokes();

    // Throttled 32x32 color-homogeneity & mass-cohesion probe (at most every 250ms, never inside pointermove)
    if (
      this.homogeneityDirty &&
      (this.renderer.sampleSlabStats || this.renderer.sampleColorHomogeneity) &&
      now - this.lastHomogeneityCheckMs >= HOMOGENEITY_THROTTLE_MS
    ) {
      this.runSlabStatsSample(now);
      this.recomputeBlendState();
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
