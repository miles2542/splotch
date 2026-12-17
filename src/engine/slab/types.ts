export type RgbTuple = [number, number, number];
export type ReadonlyRgbTuple = readonly [number, number, number];

export type SlabBackend = 'webgl2' | 'canvas2d' | 'headless';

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
}

export interface DabPlacement {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly volume: number;
  readonly rgb: RgbTuple;
  readonly seed: number;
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
}

export interface SlabRenderer {
  readonly backend: Exclude<SlabBackend, 'headless'>;
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
  setSurfaceColor(rgb: ReadonlyRgbTuple): void;
  dropDab(dab: DabPlacement): void;
  strokeKnife(params: KnifeStrokeParams): void;
  /**
   * Renders a half-slab scoop/cut frame.
   * `cutProgress` advances 0 -> 1 across the animation; `commit` true finalizes the cut into the sim buffer.
   */
  applyTossHalf(cutProgress: number, commit: boolean): void;
  /**
   * Smoothly homogenizes paint color toward `targetRgb` and softens sharp knife spikes.
   * `blendStep` is in (0, 1].
   */
  applyFinishBlend(targetRgb: ReadonlyRgbTuple, blendStep: number): void;
  clear(): void;
  render(): void;
  destroy(): void;
}
