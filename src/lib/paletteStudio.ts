import { colorToOKLCh, solveOptimalRecipe, type SolverResult } from '../engine/color';

export type GamutTier = 'easy' | 'close' | 'out_of_gamut';

export interface GamutCeilingReport {
  readonly targetHex: string;
  readonly closestHex: string;
  readonly maxScore: number;
  readonly deltaE: number;
  readonly tier: GamutTier;
  readonly summary: string;
  readonly solver: SolverResult;
}

export interface QuickPickSwatch {
  readonly name: string;
  readonly hex: string;
}

export const QUICK_PICK_SWATCHES: readonly QuickPickSwatch[] = [
  { name: 'Matcha Latte', hex: '#8FA368' },
  { name: 'Terracotta', hex: '#C46548' },
  { name: 'Dusty Rose', hex: '#C38A98' },
  { name: 'Klein Blue', hex: '#1D3DA6' },
  { name: 'Sage Mist', hex: '#9CB0A0' },
  { name: 'Buttercream', hex: '#F3E1B1' },
  { name: 'Lipstick Berry', hex: '#A82854' },
  { name: 'Espresso', hex: '#4C3327' },
] as const;

/**
 * Normalizes a user-typed hex string (with or without leading `#`, 3-digit or 6-digit).
 * Returns uppercase `#RRGGBB` or `null` when invalid.
 */
export function normalizeHexInput(raw: string): string | null {
  const clean = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const expanded = clean
      .split('')
      .map((ch) => ch + ch)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toUpperCase()}`;
  }
  return null;
}

/**
 * Computes the honest physical pigment reachability ceiling for any target hex
 * using the 9-pigment Kubelka-Munk studio solver.
 */
export function evaluateGamutCeiling(rawHex: string): GamutCeilingReport {
  const targetHex = normalizeHexInput(rawHex) ?? '#8FA368';
  const solver = solveOptimalRecipe(targetHex, { maxDabs: 10 });
  const maxScore = Math.round(solver.score * 10) / 10;
  const closestHex = solver.hex.toUpperCase();

  let tier: GamutTier;
  let summary: string;
  if (maxScore >= 98) {
    tier = 'easy';
    summary = `Easily mixable · up to ${maxScore.toFixed(1)}% match`;
  } else if (maxScore >= 92) {
    tier = 'close';
    summary = `Close mixable · up to ${maxScore.toFixed(1)}% match`;
  } else {
    tier = 'out_of_gamut';
    summary = `Out of paint gamut · closest physical mix: ${maxScore.toFixed(1)}%`;
  }

  return {
    targetHex,
    closestHex,
    maxScore,
    deltaE: solver.deltaE,
    tier,
    summary,
    solver,
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/**
 * Extracts `count` visually distinct dominant and accent hex colors from an RGBA image buffer.
 * Runs 100% client-side with quantized histogram bucketing + perceptual diversity selection.
 */
export function extractDominantPhotoColors(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  count = 5,
): string[] {
  if (width <= 0 || height <= 0 || rgba.length < 4) return [];

  const totalPixels = width * height;
  const stride = Math.max(1, Math.floor(Math.sqrt(totalPixels / 1800)));

  // 5-bit per channel quantization (32x32x32 buckets)
  const buckets = new Map<
    number,
    { count: number; rSum: number; gSum: number; bSum: number }
  >();

  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const idx = (y * width + x) * 4;
      const a = rgba[idx + 3];
      if (a < 180) continue;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const existing = buckets.get(key);
      if (existing) {
        existing.count += 1;
        existing.rSum += r;
        existing.gSum += g;
        existing.bSum += b;
      } else {
        buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
      }
    }
  }

  if (buckets.size === 0) return [];

  const candidates = Array.from(buckets.values())
    .map((bucket) => {
      const r = bucket.rSum / bucket.count;
      const g = bucket.gSum / bucket.count;
      const b = bucket.bSum / bucket.count;
      const hex = rgbToHex(r, g, b);
      const [L, C, H] = colorToOKLCh(hex);
      const hRad = (H * Math.PI) / 180;
      const okA = C * Math.cos(hRad);
      const okB = C * Math.sin(hRad);
      // Slight salience boost for mid-lightness chromatic accents so photos don't return 5 grays
      const salience = bucket.count * (1 + Math.min(C * 4.2, 0.95));
      return { hex, L, okA, okB, salience };
    })
    .sort((a, b) => b.salience - a.salience);

  const selected: typeof candidates = [];
  const minThresholds = [0.14, 0.09, 0.05, 0.0];

  for (const minDist of minThresholds) {
    for (const cand of candidates) {
      if (selected.length >= count) break;
      if (selected.some((s) => s.hex === cand.hex)) continue;
      const tooClose = selected.some((s) => {
        const dL = s.L - cand.L;
        const dA = s.okA - cand.okA;
        const dB = s.okB - cand.okB;
        return Math.hypot(dL, dA, dB) < minDist;
      });
      if (!tooClose) {
        selected.push(cand);
      }
    }
    if (selected.length >= count) break;
  }

  return selected.map((c) => c.hex);
}
