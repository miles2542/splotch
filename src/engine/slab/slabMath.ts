import type {
  ColorHomogeneityStats,
  HandleToBladeOffset,
  ReadonlyRgbTuple,
  ResolvedBladePose,
  RgbTuple,
  SlabHandedness,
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
  const nLen = Math.hypot(-gradX, -gradY, 1);
  const nx = -gradX / nLen;
  const ny = -gradY / nLen;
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
  const diffuseFactor = clamp(1 + slopeDelta * 0.54, 0.76, 1.22);

  const slopeMag = Math.hypot(gradX, gradY);
  const tGate = clamp((slopeMag - 0.025) / (0.18 - 0.025), 0, 1);
  const slopeGate = tGate * tGate * (3 - 2 * tGate);

  const dotNH = Math.max(0, nx * hx + ny * hy + nz * hz);
  const tightSpec = Math.max(0, Math.pow(dotNH, 52) - Math.pow(hz, 52));
  const broadSheen = Math.max(0, Math.pow(dotNH, 14) - Math.pow(hz, 14));
  const clampedWet = clamp(wet, 0, 1);
  const spec = (tightSpec * 0.38 + broadSheen * 0.09) * slopeGate * clampedWet;

  const tRim = clamp((rim - 0.08) / (0.45 - 0.08), 0, 1);
  const rimSmooth = tRim * tRim * (3 - 2 * tRim);
  const edgeAO = 1 - rimSmooth * 0.13;

  const out: RgbTuple = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const lin = srgbChannelToLinear(clamp(srgb[i] / 255, 0, 1));
    const lit = clamp(lin * (diffuseFactor * edgeAO) + spec, 0, 1);
    out[i] = clamp(Math.round(linearChannelToSrgb(lit) * 255), 0, 255);
  }
  return out;
}
