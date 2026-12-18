import type {
  ColorHomogeneityStats,
  HandleToBladeOffset,
  KnifeAnchorPoint,
  KnifeOverlayGeometry,
  KnifeSpriteProjection,
  PaintMassStats,
  ReadonlyRgbTuple,
  ResolvedBladePose,
  RgbTuple,
  SlabHandedness,
  TossHalfCutPlan,
} from './types';

export const DEFAULT_HANDLE_TO_BLADE_OFFSET: HandleToBladeOffset = {
  dx: -0.14,
  dy: -0.15,
};

const HISTOGRAM_BINS = 64;
const spreadHistogram = new Int32Array(HISTOGRAM_BINS);

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function clampRgb(rgb: ReadonlyRgbTuple): RgbTuple {
  return [
    clamp(Math.round(rgb[0]), 0, 255),
    clamp(Math.round(rgb[1]), 0, 255),
    clamp(Math.round(rgb[2]), 0, 255),
  ];
}

/**
 * Redmean perceptual RGB distance normalized to [0, 1].
 * Captures human luminance & red/green sensitivity without trig overhead.
 */
export function perceptualRgbDistance(a: ReadonlyRgbTuple, b: ReadonlyRgbTuple): number {
  const rMean = (a[0] + b[0]) * 0.5;
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  const wR = 2 + rMean / 256;
  const wG = 4;
  const wB = 2 + (255 - rMean) / 256;
  return clamp(Math.sqrt(wR * dr * dr + wG * dg * dg + wB * db * db) / 765, 0, 1);
}

/**
 * Maps a fingertip touch/drag position on the palette knife's wooden handle
 * to the steel blade tip position on the slab.
 * - Right-handed: blade tip operates up-and-left of the fingertip.
 * - Left-handed: blade tip mirrors horizontally to up-and-right of the fingertip.
 */
export function resolveBladeTipFromHandle(
  pointerX: number,
  pointerY: number,
  handedness: SlabHandedness = 'right',
  offset: HandleToBladeOffset = DEFAULT_HANDLE_TO_BLADE_OFFSET,
): ResolvedBladePose {
  const handleX = clamp(pointerX, 0, 1);
  const handleY = clamp(pointerY, 0, 1);
  const sign = handedness === 'left' ? -1 : 1;
  const bladeX = clamp(handleX + offset.dx * sign, 0.02, 0.98);
  const bladeY = clamp(handleY + offset.dy, 0.02, 0.98);
  return { bladeX, bladeY, handleX, handleY };
}

/**
 * Computes CSS overlay transform parameters and handle-to-blade offset for a palette knife sprite.
 * Mirroring the image (`scaleX(-1)` around its center) maps any normalized anchor `x` to `1 - x`.
 * Translating the wrapper by `-renderedHandleGrip * 100%` places the grip anchor directly at the
 * outer pivot `(0, 0)` (with `transform-origin: 0 0`), ensuring pixel-exact pointer alignment in
 * both right-handed and left-handed modes.
 */
export function computeKnifeOverlayGeometry(
  handleGrip: KnifeAnchorPoint,
  bladeTip: KnifeAnchorPoint,
  spriteWidth: number,
  spriteHeight: number,
  slabWidth: number,
  slabHeight: number,
  handedness: SlabHandedness = 'right',
): KnifeOverlayGeometry {
  const safeSlabW = Math.max(1, slabWidth);
  const safeSlabH = Math.max(1, slabHeight);
  const isLeft = handedness === 'left';

  const renderedHandleGrip: KnifeAnchorPoint = {
    x: isLeft ? 1 - handleGrip.x : handleGrip.x,
    y: handleGrip.y,
  };
  const renderedBladeTip: KnifeAnchorPoint = {
    x: isLeft ? 1 - bladeTip.x : bladeTip.x,
    y: bladeTip.y,
  };

  return {
    handedness,
    scaleX: isLeft ? -1 : 1,
    renderedHandleGrip,
    renderedBladeTip,
    translateXPct: -renderedHandleGrip.x * 100,
    translateYPct: -renderedHandleGrip.y * 100,
    offset: {
      dx: ((bladeTip.x - handleGrip.x) * spriteWidth) / safeSlabW,
      dy: ((bladeTip.y - handleGrip.y) * spriteHeight) / safeSlabH,
    },
  };
}

/**
 * Projects the rendered palette knife's handle grip and blade tip anchors into slab pixel &
 * normalized coordinates for a given pointer position `(pointerX, pointerY)` at zero tilt.
 */
export function projectKnifeSpriteToSlab(
  pointerX: number,
  pointerY: number,
  handleGrip: KnifeAnchorPoint,
  bladeTip: KnifeAnchorPoint,
  spriteWidth: number,
  spriteHeight: number,
  slabWidth: number,
  slabHeight: number,
  handedness: SlabHandedness = 'right',
): KnifeSpriteProjection {
  const safeSlabW = Math.max(1, slabWidth);
  const safeSlabH = Math.max(1, slabHeight);
  const geom = computeKnifeOverlayGeometry(
    handleGrip,
    bladeTip,
    spriteWidth,
    spriteHeight,
    safeSlabW,
    safeSlabH,
    handedness,
  );
  const pivotPxX = clamp(pointerX, 0, 1) * safeSlabW;
  const pivotPxY = clamp(pointerY, 0, 1) * safeSlabH;
  const offsetPxX = (geom.translateXPct / 100) * spriteWidth;
  const offsetPxY = (geom.translateYPct / 100) * spriteHeight;

  const handlePixelX = pivotPxX + offsetPxX + geom.renderedHandleGrip.x * spriteWidth;
  const handlePixelY = pivotPxY + offsetPxY + geom.renderedHandleGrip.y * spriteHeight;
  const bladePixelX = pivotPxX + offsetPxX + geom.renderedBladeTip.x * spriteWidth;
  const bladePixelY = pivotPxY + offsetPxY + geom.renderedBladeTip.y * spriteHeight;

  return {
    handlePixelX,
    handlePixelY,
    bladePixelX,
    bladePixelY,
    handleNormX: handlePixelX / safeSlabW,
    handleNormY: handlePixelY / safeSlabH,
    bladeNormX: bladePixelX / safeSlabW,
    bladeNormY: bladePixelY / safeSlabH,
  };
}

/**
 * Computes perceptual color variance across opaque paint texels in a low-res RGBA buffer.
 * Zero heap allocations per call beyond the small return object.
 */
export function computeHomogeneityFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  minAlpha = 160,
): ColorHomogeneityStats | null {
  const len = rgba.length;
  let count = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  for (let i = 0; i < len; i += 4) {
    if (rgba[i + 3] >= minAlpha) {
      count++;
      sumR += rgba[i];
      sumG += rgba[i + 1];
      sumB += rgba[i + 2];
    }
  }

  if (count < 4) return null;

  const meanR = sumR / count;
  const meanG = sumG / count;
  const meanB = sumB / count;
  const meanRgb: RgbTuple = [Math.round(meanR), Math.round(meanG), Math.round(meanB)];

  spreadHistogram.fill(0);
  let sqDistSum = 0;
  let maxSpread = 0;

  for (let i = 0; i < len; i += 4) {
    if (rgba[i + 3] < minAlpha) continue;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const rMean = (r + meanR) * 0.5;
    const dr = r - meanR;
    const dg = g - meanG;
    const db = b - meanB;
    const wR = 2 + rMean / 256;
    const wB = 2 + (255 - rMean) / 256;
    const dist = Math.min(1, Math.sqrt(wR * dr * dr + 4 * dg * dg + wB * db * db) / 765);

    sqDistSum += dist * dist;
    if (dist > maxSpread) maxSpread = dist;

    const bin = Math.min(HISTOGRAM_BINS - 1, Math.floor(dist * HISTOGRAM_BINS));
    spreadHistogram[bin]++;
  }

  const rmsSpread = Math.sqrt(sqDistSum / count);

  // 98th percentile spread ignores 1-2 isolated antialiased border texels while catching any unmixed dab
  const targetRank = Math.max(1, Math.ceil(count * 0.98));
  let cumulative = 0;
  let p98Spread = maxSpread;
  for (let b = 0; b < HISTOGRAM_BINS; b++) {
    cumulative += spreadHistogram[b];
    if (cumulative >= targetRank) {
      p98Spread = Math.min(maxSpread, (b + 0.5) / HISTOGRAM_BINS);
      break;
    }
  }

  return {
    sampleCount: count,
    meanRgb,
    rmsSpread,
    p98Spread,
    maxSpread,
  };
}

/**
 * Computes the physical slab coverage budget (fraction of slab area) proportional to
 * paint volume: ~2.7% at 0.25 dabs, ~7.4% at 1.0 dab, ~12.2% at 2.0 dabs, ~36.8% at 10 dabs.
 */
export function computeVolumeAreaBudget(volume: number): number {
  const effVol = Math.max(0.25, Number.isFinite(volume) ? volume : 0.25);
  return clamp((0.075 * Math.pow(effVol, 0.74)) / (1 + 0.012 * effVol), 0.022, 0.38);
}

/**
 * Smoothly gates outward paint expansion onto bare ceramic as painted coverage approaches
 * the volume area budget: 1.0 below 85% of budget, smooth hermite rolloff to 0.0 at 115%.
 * Interior mixing inside existing paint always runs at 100% regardless of this gate.
 */
export function computeExpandAllowance(currentCoverage: number, totalVolume: number): number {
  const budget = computeVolumeAreaBudget(totalVolume);
  if (!Number.isFinite(currentCoverage) || currentCoverage <= 0 || budget <= 1e-6) {
    return 1;
  }
  const ratio = currentCoverage / budget;
  const t = clamp((ratio - 0.85) / (1.15 - 0.85), 0, 1);
  const smooth = t * t * (3 - 2 * t);
  return clamp(1 - smooth, 0, 1);
}

/**
 * Scales the effective palette-knife blade width smoothly with active paint volume:
 * compact narrower tip footprint for 0.25-0.5 dabs, fuller broadside ribbon for 2-10 dabs.
 */
export function computeEffectiveBladeWidth(volume: number, pressure = 1.0): number {
  const effVol = clamp(Number.isFinite(volume) ? volume : 0.25, 0.25, 10);
  const t = clamp((Math.sqrt(effVol) - 0.5) / (Math.sqrt(10) - 0.5), 0, 1);
  const baseWidth = 0.088 + 0.080 * t;
  const safePressure = clamp(pressure, 0.4, 1.6);
  return baseWidth * (0.85 + 0.15 * safePressure);
}

/**
 * Caps the finite knife paint reservoir capacity smoothly by active paint volume so a tiny
 * 0.25-dab puddle loads only a tiny amount while a lush 4-dab pile loads a generous stroke.
 */
export function computeKnifeLoadCapacity(volume: number): number {
  if (!Number.isFinite(volume) || volume <= 1e-6) return 0;
  const effVol = clamp(volume, 0.25, 10);
  return clamp(0.06 + 0.30 * Math.sqrt(effVol) + 0.01 * effVol, 0.18, 1.0);
}

/**
 * Computes painted mass centroid, bounding box, coverage, and exact longest-axis 50%-mass
 * split coordinate from a low-res RGBA grid (32x32).
 * Set `flipY: true` for WebGL2 `gl.readPixels` (bottom-to-top rows) and `false` for Canvas2D.
 */
export function computePaintMassFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options?: { minAlpha?: number; flipY?: boolean },
): PaintMassStats | null {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return null;
  const minAlpha = options?.minAlpha ?? 128;
  const flipY = options?.flipY ?? false;

  const colMass = new Float64Array(width);
  const rowMass = new Float64Array(height);

  let sampleCount = 0;
  let totalMass = 0;
  let sumX = 0;
  let sumY = 0;
  let minCol = width;
  let maxCol = -1;
  let minRow = height;
  let maxRow = -1;

  for (let row = 0; row < height; row++) {
    const topDownRow = flipY ? height - 1 - row : row;
    const ny = (topDownRow + 0.5) / height;
    const rowOffset = row * width * 4;

    for (let col = 0; col < width; col++) {
      const a = rgba[rowOffset + col * 4 + 3];
      if (a < minAlpha) continue;

      const w = a / 255;
      const nx = (col + 0.5) / width;

      sampleCount++;
      totalMass += w;
      sumX += nx * w;
      sumY += ny * w;
      colMass[col] += w;
      rowMass[topDownRow] += w;

      if (col < minCol) minCol = col;
      if (col > maxCol) maxCol = col;
      if (topDownRow < minRow) minRow = topDownRow;
      if (topDownRow > maxRow) maxRow = topDownRow;
    }
  }

  if (sampleCount === 0 || totalMass <= 1e-6) return null;

  const centroidX = clamp(sumX / totalMass, 0, 1);
  const centroidY = clamp(sumY / totalMass, 0, 1);
  const minX = minCol / width;
  const maxX = (maxCol + 1) / width;
  const minY = minRow / height;
  const maxY = (maxRow + 1) / height;

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const cutAxis: 0 | 1 = spanX >= spanY ? 0 : 1;
  const bins = cutAxis === 0 ? colMass : rowMass;
  const binCount = cutAxis === 0 ? width : height;

  const halfMass = totalMass * 0.5;
  let acc = 0;
  let cutPos = cutAxis === 0 ? centroidX : centroidY;
  for (let i = 0; i < binCount; i++) {
    const binW = bins[i];
    if (acc + binW >= halfMass && binW > 0) {
      const frac = (halfMass - acc) / binW;
      cutPos = (i + clamp(frac, 0, 1)) / binCount;
      break;
    }
    acc += binW;
  }
  cutPos = clamp(cutPos, 0.06, 0.94);

  // Keep the half closer to slab center (0.5); when centered, keep left/top (-1)
  const keepSign: -1 | 1 = cutPos >= 0.495 ? -1 : 1;

  return {
    sampleCount,
    coverage: sampleCount / (width * height),
    centroidX,
    centroidY,
    minX,
    maxX,
    minY,
    maxY,
    cutAxis,
    cutPos,
    keepSign,
  };
}

/**
 * Fallback longest-axis 50%-mass cut plan from logical dabs (used in headless environments
 * when GPU/Canvas2D pixel readback is unavailable).
 */
export function computeTossCutFromDabs(
  dabs: readonly { x: number; y: number; volume: number; radius: number }[],
  seed = 0,
): TossHalfCutPlan {
  if (dabs.length === 0) {
    return { axis: 0, pos: 0.5, keepSign: -1, seed };
  }
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  let totalVol = 0;
  for (const d of dabs) {
    const r = Math.max(0.02, d.radius);
    if (d.x - r < minX) minX = d.x - r;
    if (d.x + r > maxX) maxX = d.x + r;
    if (d.y - r < minY) minY = d.y - r;
    if (d.y + r > maxY) maxY = d.y + r;
    totalVol += Math.max(1e-4, d.volume);
  }
  const axis: 0 | 1 = maxX - minX >= maxY - minY ? 0 : 1;
  const sorted = [...dabs].sort((a, b) => (axis === 0 ? a.x - b.x : a.y - b.y));
  const halfVol = totalVol * 0.5;
  let acc = 0;
  let pos = 0.5;
  for (const d of sorted) {
    const w = Math.max(1e-4, d.volume);
    acc += w;
    if (acc >= halfVol) {
      pos = axis === 0 ? d.x : d.y;
      break;
    }
  }
  pos = clamp(pos, 0.06, 0.94);
  const keepSign: -1 | 1 = pos >= 0.495 ? -1 : 1;
  return { axis, pos, keepSign, seed };
}

function srgbChannelToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearChannelToSrgb(c: number): number {
  const safe = Math.max(0, c);
  return safe <= 0.0031308 ? safe * 12.92 : 1.055 * Math.pow(safe, 1 / 2.4) - 0.055;
}

/**
 * Exact CPU parity model of the WebGL neutral white studio lighting shader.
 * Guarantees flat puddles (grad = 0, rim = 0) preserve input sRGB with zero color shift.
 */
export function evaluateNeutralStudioLighting(
  srgb: ReadonlyRgbTuple,
  gradX = 0,
  gradY = 0,
  wet = 1,
  rim = 0,
): RgbTuple {
  // Smooth C1 gradient compression preserves tactile heavy-body ridges without glassy spikes
  const rawGradLen = Math.hypot(gradX, gradY);
  const gradCompression = 1 / (1 + rawGradLen * 0.85);
  const gx = gradX * gradCompression;
  const gy = gradY * gradCompression;

  const nLen = Math.hypot(-gx, -gy, 1);
  const nx = -gx / nLen;
  const ny = -gy / nLen;
  const nz = 1 / nLen;

  const lLen = Math.hypot(-0.38, 0.48, 0.79);
  const lx = -0.38 / lLen;
  const ly = 0.48 / lLen;
  const lz = 0.79 / lLen;

  const hxRaw = lx;
  const hyRaw = ly;
  const hzRaw = lz + 1;
  const hLen = Math.hypot(hxRaw, hyRaw, hzRaw);
  const hx = hxRaw / hLen;
  const hy = hyRaw / hLen;
  const hz = hzRaw / hLen;

  const dotNL = nx * lx + ny * ly + nz * lz;
  const slopeDelta = dotNL - lz;
  const diffuseFactor = clamp(1 + slopeDelta * 0.5, 0.76, 1.07);

  const slopeMag = Math.hypot(gx, gy);
  const tGate = clamp((slopeMag - 0.06) / (0.24 - 0.06), 0, 1);
  const slopeGate = tGate * tGate * (3 - 2 * tGate);

  const dotNH = Math.max(0, nx * hx + ny * hy + nz * hz);
  const crispSpec = Math.max(0, Math.pow(dotNH, 52) - Math.pow(hz, 52));
  const clampedWet = clamp(wet, 0, 1);
  const spec = crispSpec * 0.115 * slopeGate * clampedWet;

  const tRim = clamp((rim - 0.08) / (0.45 - 0.08), 0, 1);
  const rimSmooth = tRim * tRim * (3 - 2 * tRim);
  const edgeAO = 1 - rimSmooth * 0.12;

  const out: RgbTuple = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const lin = srgbChannelToLinear(clamp(srgb[i] / 255, 0, 1));
    const lit = clamp(lin * (diffuseFactor * edgeAO) + spec, 0, 1);
    out[i] = clamp(Math.round(linearChannelToSrgb(lit) * 255), 0, 255);
  }
  return out;
}
