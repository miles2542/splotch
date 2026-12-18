import { computeHomogeneityFromRgba, computePaintMassFromRgba } from './slabMath';
import type {
  ColorHomogeneityStats,
  DabPlacement,
  KnifeStrokeParams,
  PaintMassStats,
  ReadonlyRgbTuple,
  SlabRenderer,
  SlabRendererSnapshot,
  SlabSampleStats,
  TossHalfCutPlan,
} from './types';

interface Canvas2DSnapshot extends SlabRendererSnapshot {
  readonly backend: 'canvas2d';
  canvas: HTMLCanvasElement | null;
}

const SAMPLE_SIZE = 32;

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function rgbCss(rgb: ReadonlyRgbTuple, alpha = 1): string {
  const r = clampByte(rgb[0]);
  const g = clampByte(rgb[1]);
  const b = clampByte(rgb[2]);
  return alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(4)})`;
}

/**
 * Canvas2D fallback impasto renderer implementing the exact SlabRenderer contract.
 * Uses smooth organic paint mounds, creamy ribbon strokes (zero comb striations),
 * strictly neutral studio highlights, and a reusable 32x32 homogeneity sampler.
 */
export class Canvas2DSlabRenderer implements SlabRenderer {
  readonly backend = 'canvas2d' as const;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private paintCanvas: HTMLCanvasElement | null = null;
  private paintCtx: CanvasRenderingContext2D | null = null;
  private sampleCanvas: HTMLCanvasElement | null = null;
  private sampleCtx: CanvasRenderingContext2D | null = null;

  private width = 300;
  private height = 300;
  private dpr = 1;
  private surfaceRgb: [number, number, number] = [239, 236, 230];
  private activeCutProgress: number | null = null;
  private activeCutPlan: TossHalfCutPlan = { axis: 0, pos: 0.5, keepSign: -1 };

  constructor(canvas: HTMLCanvasElement, initialSurfaceRgb: ReadonlyRgbTuple) {
    const ctx =
      (canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' }) as CanvasRenderingContext2D | null) ??
      canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas2D context unavailable');
    }
    this.canvas = canvas;
    this.ctx = ctx;
    this.surfaceRgb = [initialSurfaceRgb[0], initialSurfaceRgb[1], initialSurfaceRgb[2]];
    this.initBackingBuffers();
  }

  private initBackingBuffers(): void {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const offscreen = document.createElement('canvas');
      const offCtx =
        (offscreen.getContext('2d', { colorSpace: 'srgb' }) as CanvasRenderingContext2D | null) ??
        offscreen.getContext('2d');
      if (offCtx) {
        this.paintCanvas = offscreen;
        this.paintCtx = offCtx;
      }

      const sampler = document.createElement('canvas');
      sampler.width = SAMPLE_SIZE;
      sampler.height = SAMPLE_SIZE;
      const sCtx =
        (sampler.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' }) as CanvasRenderingContext2D | null) ??
        sampler.getContext('2d');
      if (sCtx) {
        this.sampleCanvas = sampler;
        this.sampleCtx = sCtx;
      }
    }
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    const safeDpr = Math.max(1, Math.min(dpr, 2));
    const pixelW = Math.max(1, Math.round(cssWidth * safeDpr));
    const pixelH = Math.max(1, Math.round(cssHeight * safeDpr));
    this.dpr = safeDpr;

    if (this.width === pixelW && this.height === pixelH) return;

    let snapshot: HTMLCanvasElement | null = null;
    if (this.paintCanvas && this.paintCtx && this.width > 0 && this.height > 0) {
      if (typeof document !== 'undefined') {
        snapshot = document.createElement('canvas');
        snapshot.width = this.paintCanvas.width;
        snapshot.height = this.paintCanvas.height;
        const snapCtx = snapshot.getContext('2d');
        snapCtx?.drawImage(this.paintCanvas, 0, 0);
      }
    }

    this.width = pixelW;
    this.height = pixelH;
    this.canvas.width = pixelW;
    this.canvas.height = pixelH;

    if (this.paintCanvas && this.paintCtx) {
      this.paintCanvas.width = pixelW;
      this.paintCanvas.height = pixelH;
      if (snapshot && snapshot.width > 0 && snapshot.height > 0) {
        this.paintCtx.drawImage(snapshot, 0, 0, pixelW, pixelH);
      }
    }
  }

  setSurfaceColor(rgb: ReadonlyRgbTuple): void {
    this.surfaceRgb = [rgb[0], rgb[1], rgb[2]];
  }

  dropDab(dab: DabPlacement): void {
    const target = this.paintCtx ?? this.ctx;
    const minDim = Math.min(this.width, this.height);
    const cx = dab.x * this.width;
    const cy = dab.y * this.height;
    const r = dab.radius * minDim;

    target.save();

    // Soft organic ruffled acrylic mound silhouette (no rigid polygon corners)
    target.beginPath();
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * Math.PI * 2;
      const wobble =
        1 +
        0.055 * Math.sin(theta * 2 + dab.seed * 6.28) +
        0.035 * Math.cos(theta * 3 - dab.seed * 11.3) +
        0.02 * Math.sin(theta * 4 + dab.seed * 19.7);
      const px = cx + Math.cos(theta) * r * wobble;
      const py = cy + Math.sin(theta) * r * wobble;
      if (i === 0) target.moveTo(px, py);
      else target.lineTo(px, py);
    }
    target.closePath();

    target.fillStyle = rgbCss(dab.rgb);
    target.fill();

    // Neutral achromatic perimeter shadow & glossy wet-paint crown highlight
    target.clip();
    const shadowGrad = target.createRadialGradient(
      cx - r * 0.22,
      cy - r * 0.22,
      r * 0.18,
      cx,
      cy,
      r * 1.12,
    );
    shadowGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
    shadowGrad.addColorStop(0.76, 'rgba(0, 0, 0, 0)');
    shadowGrad.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
    target.fillStyle = shadowGrad;
    target.fillRect(cx - r * 1.2, cy - r * 1.2, r * 2.4, r * 2.4);

    target.beginPath();
    target.arc(cx - r * 0.2, cy - r * 0.22, r * 0.46, Math.PI * 0.98, Math.PI * 1.58);
    target.strokeStyle = 'rgba(255, 255, 255, 0.30)';
    target.lineWidth = Math.max(2, r * 0.13);
    target.lineCap = 'round';
    target.stroke();

    target.restore();
  }

  strokeKnife(params: KnifeStrokeParams): void {
    const target = this.paintCtx ?? this.ctx;
    const minDim = Math.min(this.width, this.height);
    const x0 = params.x0 * this.width;
    const y0 = params.y0 * this.height;
    const x1 = params.x1 * this.width;
    const y1 = params.y1 * this.height;
    const bladePx = Math.max(8, params.bladeWidth * minDim * (params.pressure ?? 1));

    const dx = x1 - x0;
    const dy = y1 - y0;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.5) return;

    const nx = -dy / dist;
    const ny = dx / dist;

    const expandAllowance = Math.max(0, Math.min(1, params.expandAllowance ?? 1));
    const paintRgb = params.targetRgb ?? params.knifeLoadRgb;

    target.save();
    // Gate bare-ceramic expansion strictly on volume-budget allowance (0 => source-atop only)
    target.globalCompositeOperation = expandAllowance > 0.02 ? 'source-over' : 'source-atop';

    if (paintRgb) {
      const pullAlpha = Math.max(
        0.08,
        Math.min(0.68, params.pullStrength * (0.3 + params.mixProgress * 0.7)),
      );
      target.beginPath();
      target.moveTo(x0, y0);
      target.lineTo(x1, y1);
      target.strokeStyle = rgbCss(
        paintRgb,
        expandAllowance > 0.02 ? pullAlpha * Math.min(1, 0.35 + expandAllowance * 0.65) : pullAlpha,
      );
      target.lineWidth = bladePx;
      target.lineCap = 'round';
      target.stroke();
    }

    // Soft twin raised lateral impasto ridges along the rounded trowel blade edges
    target.globalCompositeOperation = 'source-atop';
    const edgeOffset = bladePx * 0.42;
    for (const side of [-1, 1]) {
      const ox = nx * edgeOffset * side;
      const oy = ny * edgeOffset * side;

      target.beginPath();
      target.moveTo(x0 + ox, y0 + oy);
      target.lineTo(x1 + ox, y1 + oy);
      target.strokeStyle = side < 0 ? 'rgba(255, 255, 255, 0.22)' : 'rgba(0, 0, 0, 0.12)';
      target.lineWidth = Math.max(1.5, 2.2 * this.dpr);
      target.lineCap = 'round';
      target.stroke();
    }

    target.restore();
  }

  applyTossHalf(cutProgress: number, commit: boolean, cutPlan?: TossHalfCutPlan): void {
    const p = Math.max(0, Math.min(1, cutProgress));
    const plan: TossHalfCutPlan = cutPlan ?? { axis: 0, pos: 0.5, keepSign: -1 };
    this.activeCutPlan = plan;
    this.activeCutProgress = commit ? null : p;

    if (commit && this.paintCtx) {
      if (plan.axis === 0) {
        const cutX = Math.floor(this.width * Math.max(0.06, Math.min(0.94, plan.pos)));
        if (plan.keepSign < 0) {
          this.paintCtx.clearRect(cutX, 0, this.width - cutX, this.height);
        } else {
          this.paintCtx.clearRect(0, 0, cutX, this.height);
        }
      } else {
        const cutY = Math.floor(this.height * Math.max(0.06, Math.min(0.94, plan.pos)));
        if (plan.keepSign < 0) {
          this.paintCtx.clearRect(0, cutY, this.width, this.height - cutY);
        } else {
          this.paintCtx.clearRect(0, 0, this.width, cutY);
        }
      }
    }
  }

  applyFinishBlend(targetRgb: ReadonlyRgbTuple, blendStep: number, _heightSmooth?: number): void {
    if (!this.paintCtx) return;
    const alpha = Math.max(0, Math.min(1, blendStep));
    if (alpha <= 0) return;
    this.paintCtx.save();
    this.paintCtx.globalCompositeOperation = 'source-atop';
    this.paintCtx.fillStyle = rgbCss(targetRgb, alpha);
    this.paintCtx.fillRect(0, 0, this.width, this.height);
    this.paintCtx.restore();
  }

  private readSampleData(): Uint8ClampedArray | null {
    if (!this.paintCanvas || !this.sampleCanvas || !this.sampleCtx) return null;
    if (typeof this.sampleCtx.getImageData !== 'function') return null;

    this.sampleCtx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    this.sampleCtx.drawImage(this.paintCanvas, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    return this.sampleCtx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  }

  sampleColorHomogeneity(): ColorHomogeneityStats | null {
    const data = this.readSampleData();
    if (!data) return null;
    return computeHomogeneityFromRgba(data, 160);
  }

  samplePaintMass(): PaintMassStats | null {
    const data = this.readSampleData();
    if (!data) return null;
    return computePaintMassFromRgba(data, SAMPLE_SIZE, SAMPLE_SIZE, { minAlpha: 112, flipY: false });
  }

  sampleSlabStats(): SlabSampleStats {
    const data = this.readSampleData();
    if (!data) return { homogeneity: null, mass: null };
    return {
      homogeneity: computeHomogeneityFromRgba(data, 160),
      mass: computePaintMassFromRgba(data, SAMPLE_SIZE, SAMPLE_SIZE, { minAlpha: 112, flipY: false }),
    };
  }

  captureSnapshot(): SlabRendererSnapshot | null {
    if (!this.paintCanvas || this.width <= 0 || this.height <= 0) return null;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return null;
    }
    const copy = document.createElement('canvas');
    copy.width = this.paintCanvas.width;
    copy.height = this.paintCanvas.height;
    const copyCtx = copy.getContext('2d');
    if (!copyCtx) return null;
    copyCtx.drawImage(this.paintCanvas, 0, 0);

    const snap: Canvas2DSnapshot = {
      backend: 'canvas2d',
      width: copy.width,
      height: copy.height,
      canvas: copy,
      dispose: () => {
        if (snap.canvas) {
          snap.canvas.width = 0;
          snap.canvas.height = 0;
          snap.canvas = null;
        }
      },
    };
    return snap;
  }

  restoreSnapshot(snapshot: SlabRendererSnapshot): boolean {
    if (snapshot.backend !== 'canvas2d' || !this.paintCtx || !this.paintCanvas) return false;
    const snap = snapshot as Canvas2DSnapshot;
    if (!snap.canvas) return false;

    this.activeCutProgress = null;
    this.paintCtx.clearRect(0, 0, this.width, this.height);
    this.paintCtx.drawImage(snap.canvas, 0, 0, this.width, this.height);
    return true;
  }

  clear(): void {
    this.activeCutProgress = null;
    if (this.paintCtx) {
      this.paintCtx.clearRect(0, 0, this.width, this.height);
    }
  }

  render(): void {
    this.ctx.fillStyle = rgbCss(this.surfaceRgb);
    this.ctx.fillRect(0, 0, this.width, this.height);

    if (!this.paintCanvas) return;

    if (this.activeCutProgress !== null) {
      const plan = this.activeCutPlan;
      const clampedPos = Math.max(0.06, Math.min(0.94, plan.pos));
      const fade = Math.max(0, 1 - this.activeCutProgress * 1.15);

      if (plan.axis === 0) {
        const cutX = Math.floor(this.width * clampedPos);
        const discardSign = -plan.keepSign;
        const slideOffset = this.activeCutProgress * this.width * 0.55 * discardSign;

        this.ctx.save();
        this.ctx.beginPath();
        if (plan.keepSign < 0) {
          this.ctx.rect(0, 0, cutX, this.height);
        } else {
          this.ctx.rect(cutX, 0, this.width - cutX, this.height);
        }
        this.ctx.clip();
        this.ctx.drawImage(this.paintCanvas, 0, 0);
        this.ctx.restore();

        this.ctx.save();
        this.ctx.globalAlpha = fade;
        this.ctx.beginPath();
        if (plan.keepSign < 0) {
          this.ctx.rect(cutX + slideOffset, 0, this.width - cutX, this.height);
        } else {
          this.ctx.rect(slideOffset, 0, cutX, this.height);
        }
        this.ctx.clip();
        this.ctx.drawImage(this.paintCanvas, slideOffset, -Math.abs(slideOffset) * 0.08);
        this.ctx.restore();
      } else {
        const cutY = Math.floor(this.height * clampedPos);
        const discardSign = -plan.keepSign;
        const slideOffset = this.activeCutProgress * this.height * 0.55 * discardSign;

        this.ctx.save();
        this.ctx.beginPath();
        if (plan.keepSign < 0) {
          this.ctx.rect(0, 0, this.width, cutY);
        } else {
          this.ctx.rect(0, cutY, this.width, this.height - cutY);
        }
        this.ctx.clip();
        this.ctx.drawImage(this.paintCanvas, 0, 0);
        this.ctx.restore();

        this.ctx.save();
        this.ctx.globalAlpha = fade;
        this.ctx.beginPath();
        if (plan.keepSign < 0) {
          this.ctx.rect(0, cutY + slideOffset, this.width, this.height - cutY);
        } else {
          this.ctx.rect(0, slideOffset, this.width, cutY);
        }
        this.ctx.clip();
        this.ctx.drawImage(this.paintCanvas, Math.abs(slideOffset) * 0.08, slideOffset);
        this.ctx.restore();
      }
    } else {
      this.ctx.drawImage(this.paintCanvas, 0, 0);
    }
  }

  destroy(): void {
    if (this.paintCanvas) {
      this.paintCanvas.width = 0;
      this.paintCanvas.height = 0;
      this.paintCanvas = null;
      this.paintCtx = null;
    }
    if (this.sampleCanvas) {
      this.sampleCanvas.width = 0;
      this.sampleCanvas.height = 0;
      this.sampleCanvas = null;
      this.sampleCtx = null;
    }
  }
}
