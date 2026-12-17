import spectral from 'spectral.js';
import {
  PALETTE,
  PIGMENT_COUNT,
  PIGMENT_IDS,
  VOLUME_EPSILON,
  type PigmentAmounts,
  type PigmentId,
  type PigmentMix,
} from './pigments';

export const SPECTRAL_BANDS = 38;

/** Pre-instantiated spectral.Color per pigment with calibrated tintingStrength. */
export const PIGMENT_COLORS: Readonly<Record<PigmentId, spectral.Color>> = Object.fromEntries(
  PALETTE.map((p) => {
    const c = new spectral.Color(p.hex);
    c.tintingStrength = p.tintingStrength;
    return [p.id, c];
  }),
) as Record<PigmentId, spectral.Color>;

export const PIGMENT_COLOR_LIST: readonly spectral.Color[] = PIGMENT_IDS.map(
  (id) => PIGMENT_COLORS[id],
);

/**
 * Flat 9 x 38 K/S lookup table extracted directly from spectral.js Color instances.
 * Row-major: index = pigmentIdx * SPECTRAL_BANDS + bandIdx.
 */
export const PIGMENT_KS = new Float64Array(PIGMENT_COUNT * SPECTRAL_BANDS);

/**
 * Effective quadratic mixing weight per pigment matching spectral.js v3.0.0:
 * concentration = factor^2 * tintingStrength^2 * luminance.
 */
export const PIGMENT_WEIGHTS = new Float64Array(PIGMENT_COUNT);

for (let p = 0; p < PIGMENT_COUNT; p++) {
  const color = PIGMENT_COLOR_LIST[p];
  PIGMENT_WEIGHTS[p] = color.tintingStrength * color.tintingStrength * color.luminance;
  const ks = color.KS;
  const offset = p * SPECTRAL_BANDS;
  for (let i = 0; i < SPECTRAL_BANDS; i++) {
    PIGMENT_KS[offset + i] = ks[i];
  }
}

/**
 * Extract spectral.js's exact 3x38 CIE CMF matrix at startup by probing the 38
 * unit reflectance basis vectors, guaranteeing bit-for-bit XYZ equivalence.
 */
export const CMF_X = new Float64Array(SPECTRAL_BANDS);
export const CMF_Y = new Float64Array(SPECTRAL_BANDS);
export const CMF_Z = new Float64Array(SPECTRAL_BANDS);

{
  const basis = new Array<number>(SPECTRAL_BANDS).fill(0);
  for (let i = 0; i < SPECTRAL_BANDS; i++) {
    basis[i] = 1;
    const xyz = new spectral.Color(basis).XYZ;
    CMF_X[i] = xyz[0];
    CMF_Y[i] = xyz[1];
    CMF_Z[i] = xyz[2];
    basis[i] = 0;
  }
}

function resolveAmounts(
  input: PigmentMix | Partial<PigmentAmounts>,
): Partial<PigmentAmounts> {
  if ('amounts' in input && input.amounts && typeof input.amounts === 'object') {
    return (input as PigmentMix).amounts;
  }
  return input as Partial<PigmentAmounts>;
}

/**
 * Canonical Kubelka-Munk pigment mix via spectral.js.
 * Returns null when total volume <= VOLUME_EPSILON (consistent with isEmptyMix).
 */
export function mixPigments(
  input: PigmentMix | Partial<PigmentAmounts>,
): spectral.Color | null {
  const amounts = resolveAmounts(input);
  let total = 0;
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    const amt = amounts[PIGMENT_IDS[i]] ?? 0;
    if (Number.isFinite(amt) && amt > 0) total += amt;
  }
  if (total <= VOLUME_EPSILON) return null;

  const minAmt = total * 1e-12;
  const entries: [spectral.Color, number][] = [];
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    const id = PIGMENT_IDS[i];
    const amt = amounts[id] ?? 0;
    if (Number.isFinite(amt) && amt > minAmt) {
      entries.push([PIGMENT_COLOR_LIST[i], amt]);
    }
  }
  if (entries.length === 0) return null;
  if (entries.length === 1) {
    // Preserve exact spectral.mix([c, amt]) reflectance behavior.
    return spectral.mix(entries[0]);
  }
  return spectral.mix(...entries);
}

export function mixPigmentsToHex(
  input: PigmentMix | Partial<PigmentAmounts>,
): string | null {
  const mixed = mixPigments(input);
  return mixed ? mixed.toString({ format: 'hex', method: 'map' }) : null;
}

// Reusable scratch buffers for zero-allocation hot-loop solver calls.
const _conc = new Float64Array(PIGMENT_COUNT);

/**
 * Fast precomputed 38-band K/S LUT mixer returning exact D65 XYZ matching spectral.mix().
 * `factors` is indexed in PALETTE order (length 9).
 */
export function mixFactorsFastXYZ(
  factors: ArrayLike<number>,
  outXYZ?: [number, number, number],
): [number, number, number] | null {
  let totalFactor = 0;
  for (let p = 0; p < PIGMENT_COUNT; p++) {
    const f = factors[p];
    if (Number.isFinite(f) && f > 0) totalFactor += f;
  }
  if (totalFactor <= VOLUME_EPSILON) return null;

  const minFactor = totalFactor * 1e-12;
  let totalConc = 0;
  let activeCount = 0;

  for (let p = 0; p < PIGMENT_COUNT; p++) {
    const f = factors[p];
    if (Number.isFinite(f) && f > minFactor) {
      const c = f * f * PIGMENT_WEIGHTS[p];
      _conc[p] = c;
      totalConc += c;
      activeCount++;
    } else {
      _conc[p] = 0;
    }
  }

  if (activeCount === 0 || totalConc <= 0) return null;

  const invTotal = 1 / totalConc;
  let X = 0;
  let Y = 0;
  let Z = 0;

  for (let i = 0; i < SPECTRAL_BANDS; i++) {
    let ksMix = 0;
    for (let p = 0; p < PIGMENT_COUNT; p++) {
      const c = _conc[p];
      if (c > 0) {
        ksMix += PIGMENT_KS[p * SPECTRAL_BANDS + i] * c;
      }
    }
    const ks = ksMix * invTotal;
    const r = 1 + ks - Math.sqrt(ks * ks + 2 * ks);
    X += CMF_X[i] * r;
    Y += CMF_Y[i] * r;
    Z += CMF_Z[i] * r;
  }

  if (outXYZ) {
    outXYZ[0] = X;
    outXYZ[1] = Y;
    outXYZ[2] = Z;
    return outXYZ;
  }
  return [X, Y, Z];
}

export function mixPigmentsFastXYZ(
  input: PigmentMix | Partial<PigmentAmounts>,
  outXYZ?: [number, number, number],
): [number, number, number] | null {
  const amounts = resolveAmounts(input);
  const factors = new Float64Array(PIGMENT_COUNT);
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    factors[i] = amounts[PIGMENT_IDS[i]] ?? 0;
  }
  return mixFactorsFastXYZ(factors, outXYZ);
}

const HEX_3_RE = /^[0-9a-fA-F]{3}$/;
const HEX_6_RE = /^[0-9a-fA-F]{6}$/;

export function isValidHexColor(hex: unknown): hex is string {
  if (typeof hex !== 'string') return false;
  const trimmed = hex.trim();
  const clean = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  return HEX_3_RE.test(clean) || HEX_6_RE.test(clean);
}

export function hexToSRGB(hex: string): [number, number, number] {
  if (typeof hex !== 'string') {
    throw new Error(`Invalid hex color: "${String(hex)}"`);
  }
  const trimmed = hex.trim();
  const clean = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (HEX_3_RE.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (HEX_6_RE.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  throw new Error(`Invalid hex color: "${hex}"`);
}

export function srgbToHex(rgb: readonly [number, number, number]): string {
  const clampByte = (v: number) =>
    Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round(v))) : 0;
  return (
    '#' +
    [clampByte(rgb[0]), clampByte(rgb[1]), clampByte(rgb[2])]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function colorToSpectral(input: string | spectral.Color): spectral.Color {
  return typeof input === 'string' ? new spectral.Color(input) : input;
}
