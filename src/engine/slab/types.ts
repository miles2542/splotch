export type RgbTuple = [number, number, number];
export type ReadonlyRgbTuple = readonly [number, number, number];

export type SlabBackend = 'webgl2' | 'canvas2d' | 'headless';
export type SlabHandedness = 'right' | 'left';

export interface WebGLCapabilitiesInfo {
  readonly backend: SlabBackend;
  readonly webgl2Available: boolean;
  readonly renderer: string | null;
  readonly vendor: string | null;
  readonly halfFloatFbo: boolean;
  readonly halfFloatLinear: boolean;
  readonly activeHalfFloat: boolean;
  readonly contextLost: boolean;
  readonly contextEpoch: number;
  readonly simWidth: number;
  readonly simHeight: number;
}

export interface HandleToBladeOffset {
  /** Horizontal offset from fingertip handle anchor to steel blade tip for right-handed grip (negative = left). */
  readonly dx: number;
  /** Vertical offset from fingertip handle anchor to steel blade tip (negative = up). */
  readonly dy: number;
}

export interface KnifeAnchorPoint {
  readonly x: number;
  readonly y: number;
}

export interface KnifeOverlayGeometry {
  readonly handedness: SlabHandedness;
  /** Horizontal mirror scale applied to the sprite image (+1 right, -1 left). */
  readonly scaleX: 1 | -1;
  /** Handle grip anchor in rendered (post-mirror) sprite space (0..1). */
  readonly renderedHandleGrip: KnifeAnchorPoint;
  /** Blade tip anchor in rendered (post-mirror) sprite space (0..1). */
  readonly renderedBladeTip: KnifeAnchorPoint;
  /** Inner wrapper translation (%) placing renderedHandleGrip directly at (0, 0). */
  readonly translateXPct: number;
  readonly translateYPct: number;
  /** Handle-to-blade normalized offset (right-handed sign convention for resolveBladeTipFromHandle). */
  readonly offset: HandleToBladeOffset;
}

export interface KnifeSpriteProjection {
  readonly handlePixelX: number;
  readonly handlePixelY: number;
  readonly bladePixelX: number;
  readonly bladePixelY: number;
  readonly handleNormX: number;
  readonly handleNormY: number;
  readonly bladeNormX: number;
  readonly bladeNormY: number;
}

export interface SlabClearOptions {
  /** Whether to push a pre-clear snapshot onto the undo stack (default true when non-empty). */
  readonly recordSnapshot?: boolean;
  /** Whether to wipe the entire undo snapshot stack (e.g. starting a new round). */
  readonly clearHistory?: boolean;
}

export interface SlabRendererSnapshot {
  readonly backend: Exclude<SlabBackend, 'headless'>;
  readonly width: number;
  readonly height: number;
  readonly dispose: () => void;
}

export interface ResolvedBladePose {
  readonly bladeX: number;
  readonly bladeY: number;
  readonly handleX: number;
  readonly handleY: number;
}

export interface ColorHomogeneityStats {
  readonly sampleCount: number;
  readonly meanRgb: RgbTuple;
  readonly rmsSpread: number;
  readonly p98Spread: number;
  readonly maxSpread: number;
}

export interface PaintMassStats {
  readonly sampleCount: number;
  /** Fraction of the low-res sample grid occupied by opaque paint (0..1). */
  readonly coverage: number;
  /** Painted mass centroid in top-down normalized slab coordinates [0, 1]. */
  readonly centroidX: number;
  readonly centroidY: number;
  /** Painted bounding box in top-down normalized slab coordinates [0, 1]. */
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  /** Optimal longest-axis 50%-mass cut axis: 0 = vertical (X), 1 = horizontal (Y). */
  readonly cutAxis: 0 | 1;
  /** 50%-mass median coordinate along cutAxis in top-down [0, 1]. */
  readonly cutPos: number;
  /** -1 keeps coordinates <= cutPos (left/top); +1 keeps coordinates >= cutPos (right/bottom). */
  readonly keepSign: -1 | 1;
}

export interface TossHalfCutPlan {
  /** 0 = vertical cut along X (left/right), 1 = horizontal cut along Y (top/bottom). */
  readonly axis: 0 | 1;
  /** Cut coordinate in top-down normalized slab coordinates [0, 1]. */
  readonly pos: number;
  /** -1 keeps coordinates <= pos (left/top); +1 keeps coordinates >= pos (right/bottom). */
  readonly keepSign: -1 | 1;
  /** Deterministic seed for subtle organic blade-ridge edge wobble. */
  readonly seed?: number;
}

export interface SlabSampleStats {
  readonly homogeneity: ColorHomogeneityStats | null;
  readonly mass: PaintMassStats | null;
}

export interface BlendState {
  readonly blendProgress: number;
  readonly isBlended: boolean;
  readonly hasUntouchedDab: boolean;
  readonly rmsSpread: number;
  readonly p98Spread: number;
}

export type SwirlChoreographyStyle =
  | 'figure8'
  | 'crisscross'
  | 'gather_spiral'
  | 'ribbon_butter'
  | 'clover_whisk';

export interface SwirlMixOptions {
  /** Force a specific choreography style (e.g. Watch Optimal demo or deterministic tests). */
  readonly style?: SwirlChoreographyStyle;
}

export interface SwirlReplayFrame {
  readonly progress: number;
  readonly bladeX: number;
  readonly bladeY: number;
  readonly angle: number;
  readonly speed: number;
  readonly blendProgress: number;
  readonly isBlended: boolean;
  readonly knifeTipRgb: RgbTuple;
  readonly style?: SwirlChoreographyStyle;
}

export interface SlabMountOptions {
  /** Initial neutral mat hex color (default '#EFECE6' Warm Ceramic). */
  surfaceColor?: string;
  /** Override devicePixelRatio (always clamped to <= 2). */
  dpr?: number;
  /** Max simulation grid dimension along longest axis (default 512). */
  simMaxResolution?: number;
  /** Force a specific renderer backend (useful for testing/fallback checks). */
  preferredBackend?: 'webgl2' | 'canvas2d';
  /** Disable ResizeObserver auto-tracking (e.g. manual resize control). */
  autoResize?: boolean;
  /** Initial knife grip handedness (default 'right'). */
  handedness?: SlabHandedness;
  /** Optional callback fired when the WebGL2 context is lost. */
  onContextLost?: () => void;
  /** Optional callback fired after the WebGL2 context is restored and slab visuals are rebuilt. */
  onContextRestored?: () => void;
}

export interface DabPlacement {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly volume: number;
  readonly rgb: RgbTuple;
  readonly seed: number;
}

export interface KnifeLoadState {
  readonly amount: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface KnifeStrokeParams {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly speed: number;
  readonly angle: number;
  readonly bladeWidth: number;
  readonly targetRgb: ReadonlyRgbTuple | null;
  readonly pullStrength: number;
  readonly mixProgress: number;
  readonly pressure?: number;
  readonly knifeLoad?: number;
  readonly knifeLoadRgb?: ReadonlyRgbTuple;
  readonly expandAllowance?: number;
}

export interface SlabRenderer {
  readonly backend: Exclude<SlabBackend, 'headless'>;
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
  setSurfaceColor(rgb: ReadonlyRgbTuple): void;
  dropDab(dab: DabPlacement): void;
  strokeKnife(params: KnifeStrokeParams): void;
  /**
   * Renders a half-slab scoop/cut frame along the dynamic longest-axis 50%-mass cut plan.
   * `cutProgress` advances 0 -> 1 across the animation; `commit` true finalizes the cut into the sim buffer.
   */
  applyTossHalf(cutProgress: number, commit: boolean, cutPlan?: TossHalfCutPlan): void;
  /**
   * Smoothly homogenizes paint color toward `targetRgb` and optionally softens sharp knife spikes.
   * `blendStep` is in [0, 1]; `heightSmooth` (defaults to `blendStep`, pass `0` to preserve impasto ridges) is in [0, 1].
   */
  applyFinishBlend(targetRgb: ReadonlyRgbTuple, blendStep: number, heightSmooth?: number): void;
  /**
   * Throttled low-resolution (32x32) color variance probe across painted texels.
   * Must NEVER be invoked on every pointermove; call only on pointerup or throttled rAF.
   */
  sampleColorHomogeneity?(): ColorHomogeneityStats | null;
  /**
   * Fast low-resolution (32x32) painted mass distribution & longest-axis 50%-mass cut probe.
   */
  samplePaintMass?(): PaintMassStats | null;
  /**
   * Combined single-readback 32x32 probe returning both color homogeneity and paint mass stats.
   */
  sampleSlabStats?(): SlabSampleStats;
  /** Captures an immutable snapshot of the current painted slab buffers for instant undo. */
  captureSnapshot?(): SlabRendererSnapshot | null;
  /** Restores a previously captured slab buffer snapshot. Returns true on success. */
  restoreSnapshot?(snapshot: SlabRendererSnapshot): boolean;
  /** Hints whether the slab is currently empty so render() can fast-clear to transparent. */
  setEmptyHint?(empty: boolean): void;
  /** Toggles flat unlit rendering (raw pigment RGB without impasto shading/specular) for Flat Check. */
  setFlatCheck?(enabled: boolean): void;
  /** Returns WebGL2 / renderer diagnostic capabilities for bug reports. */
  getWebGLInfo?(): WebGLCapabilitiesInfo;
  clear(): void;
  render(): void;
  destroy(): void;
}
