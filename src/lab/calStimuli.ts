import spectral from 'spectral.js';
import {
  PALETTE,
  PIGMENT_COLOR_LIST,
  PIGMENT_COUNT,
  PIGMENT_IDS,
  PIGMENT_KS,
  PIGMENT_WEIGHTS,
  SPECTRAL_BANDS,
  ciede2000,
  mixPigmentsToHex,
  scoreFromDeltaE,
  srgbToXYZ,
  xyzToLab,
  type PigmentAmounts,
} from '../engine/color';
import {
  clamp,
  clamp01,
  linearToSrgb,
  parseHexToLinearRgb,
  smoothstep,
  srgbToLinear,
  type SpriteLuminanceStats,
} from '../lib/pigmentTint';

export interface PairMetrics {
  readonly de00: number;
  readonly de00_211: number;
  readonly cam_n5: number;
  readonly cam_lt: number;
  readonly oklab: number;
  readonly dL: number;
  readonly dC: number;
}

export interface MetricTriplet {
  readonly id: string;
  readonly block: '2A_L_vs_CH' | '2B_dE00_vs_CAM16' | '2C_dE00_vs_Oklab' | '2D_Hue_vs_Chroma' | '2E_Surround_Check';
  readonly ground: 'n5' | 'ceramic';
  readonly target: string;
  readonly a: string;
  readonly b: string;
  readonly mA: PairMetrics;
  readonly mB: PairMetrics;
}

export interface ScoreCurvePair {
  readonly id: string;
  readonly target: string;
  readonly mix: string;
  readonly m: PairMetrics;
}

export interface ParityCheckItem {
  readonly id: string;
  readonly label: string;
  readonly hex: string;
  readonly compareType: 'webgl_vs_css' | 'png_vs_css';
}

export interface ImpastoTestCase {
  readonly id: string;
  readonly label: string;
  readonly hex: string;
}

export interface MixingChallenge {
  readonly id: string;
  readonly label: string;
  readonly targetHex: string;
  readonly startAmounts: Readonly<Partial<PigmentAmounts>>;
}

export const PARITY_CHECKS: readonly ParityCheckItem[] = [
  { id: 'P1_webgl_red', label: 'Vivid Red · WebGL vs CSS', hex: '#E23828', compareType: 'webgl_vs_css' },
  { id: 'P2_webgl_olive', label: 'Muted Olive · WebGL vs CSS', hex: '#646C52', compareType: 'webgl_vs_css' },
  { id: 'P3_png_cobalt', label: 'Ultramarine · PNG vs CSS', hex: '#1F3BA8', compareType: 'png_vs_css' },
];

// 24 mathematically mined diagnostic triplets (Blocks 2A–2E)
export const METRIC_TRIPLETS: readonly MetricTriplet[] = [
  // Block 2A: CIEDE2000 (1:1:1) favors B, CIEDE2000 (2:1:1) favors A
  {
    id: '2A-olive', block: '2A_L_vs_CH', ground: 'n5', target: '#646C52', a: '#596047', b: '#656C48',
    mA: { de00: 4.367, de00_211: 2.215, cam_n5: 4.963, cam_lt: 5.128, oklab: 4.13, dL: -4.81, dC: -0.37 },
    mB: { de00: 3.293, de00_211: 3.292, cam_n5: 3.238, cam_lt: 3.08, oklab: 1.409, dL: -0.12, dC: 5.61 },
  },
  {
    id: '2A-terracotta', block: '2A_L_vs_CH', ground: 'n5', target: '#B56347', a: '#A8583D', b: '#AC694B',
    mA: { de00: 4.4, de00_211: 2.201, cam_n5: 4.562, cam_lt: 4.97, oklab: 3.817, dL: -4.42, dC: -0.16 },
    mB: { de00: 3.305, de00_211: 3.3, cam_n5: 4.279, cam_lt: 4.181, oklab: 1.956, dL: 0.21, dC: -6.21 },
  },
  {
    id: '2A-slate', block: '2A_L_vs_CH', ground: 'n5', target: '#5A6D7E', a: '#667889', b: '#586D86',
    mA: { de00: 4.394, de00_211: 2.22, cam_n5: 4.645, cam_lt: 4.968, oklab: 3.867, dL: 4.47, dC: -0.34 },
    mB: { de00: 3.316, de00_211: 3.313, cam_n5: 3.49, cam_lt: 3.342, oklab: 1.296, dL: 0.16, dC: 4.27 },
  },
  {
    id: '2A-pastel-sage', block: '2A_L_vs_CH', ground: 'n5', target: '#B8C4AF', a: '#A9B5A0', b: '#BDC2A9',
    mA: { de00: 4.015, de00_211: 2.011, cam_n5: 5.205, cam_lt: 6.275, oklab: 4.74, dL: -5.49, dC: 0.18 },
    mB: { de00: 3.01, de00_211: 3.004, cam_n5: 2.756, cam_lt: 2.808, oklab: 0.946, dL: -0.3, dC: 1.36 },
  },
  {
    id: '2A-ochre', block: '2A_L_vs_CH', ground: 'n5', target: '#C49342', a: '#D4A14F', b: '#BF963C',
    mA: { de00: 4.3, de00_211: 2.151, cam_n5: 5.246, cam_lt: 6.19, oklab: 4.62, dL: 5.35, dC: 0.27 },
    mB: { de00: 3.228, de00_211: 3.226, cam_n5: 3.231, cam_lt: 3.224, oklab: 1.361, dL: 0.18, dC: 2.09 },
  },
  {
    id: '2A-warm-gray', block: '2A_L_vs_CH', ground: 'n5', target: '#7E7872', a: '#736D68', b: '#81766A',
    mA: { de00: 4.371, de00_211: 2.236, cam_n5: 4.506, cam_lt: 4.873, oklab: 3.757, dL: -4.36, dC: -0.39 },
    mB: { de00: 3.334, de00_211: 3.306, cam_n5: 2.853, cam_lt: 2.744, oklab: 1.156, dL: -0.49, dC: 4.14 },
  },

  // Block 2B: CIEDE2000 (1:1:1) favors B, CAM16-UCS(N5) favors A
  {
    id: '2B-cobalt', block: '2B_dE00_vs_CAM16', ground: 'n5', target: '#26449E', a: '#252998', b: '#053875',
    mA: { de00: 8.372, de00_211: 6.836, cam_n5: 8.868, cam_lt: 8.01, oklab: 6.355, dL: -7.37, dC: 14.55 },
    mB: { de00: 7.111, de00_211: 5.021, cam_n5: 10.52, cam_lt: 10.007, oklab: 8.211, dL: -7.7, dC: -16.0 },
  },
  {
    id: '2B-charcoal', block: '2B_dE00_vs_CAM16', ground: 'n5', target: '#2E3235', a: '#213439', b: '#222222',
    mA: { de00: 6.443, de00_211: 6.442, cam_n5: 6.818, cam_lt: 5.923, oklab: 1.96, dL: -0.17, dC: 5.61 },
    mB: { de00: 5.587, de00_211: 3.652, cam_n5: 7.642, cam_lt: 6.205, oklab: 6.291, dL: -7.29, dC: -2.68 },
  },
  {
    id: '2B-crimson', block: '2B_dE00_vs_CAM16', ground: 'n5', target: '#C83B35', a: '#C83917', b: '#DE1831',
    mA: { de00: 6.911, de00_211: 6.897, cam_n5: 5.554, cam_lt: 5.381, oklab: 2.347, dL: -0.53, dC: 8.86 },
    mB: { de00: 4.311, de00_211: 4.232, cam_n5: 7.99, cam_lt: 8.005, oklab: 4.787, dL: 0.97, dC: 15.45 },
  },
  {
    id: '2B-mustard', block: '2B_dE00_vs_CAM16', ground: 'n5', target: '#C89E36', a: '#BEAC4E', b: '#E7AE30',
    mA: { de00: 7.634, de00_211: 7.375, cam_n5: 6.965, cam_lt: 7.127, oklab: 3.601, dL: 2.9, dC: -7.7 },
    mB: { de00: 6.565, de00_211: 4.495, cam_n5: 7.973, cam_lt: 9.365, oklab: 6.757, dL: 7.22, dC: 10.67 },
  },
  {
    id: '2B-forest', block: '2B_dE00_vs_CAM16', ground: 'n5', target: '#2E5942', a: '#3F5348', b: '#1A452C',
    mA: { de00: 7.718, de00_211: 7.695, cam_n5: 7.565, cam_lt: 7.058, oklab: 3.156, dL: -0.86, dC: -11.69 },
    mB: { de00: 6.681, de00_211: 3.504, cam_n5: 8.656, cam_lt: 7.978, oklab: 7.349, dL: -8.49, dC: 1.49 },
  },
  {
    id: '2B-plum', block: '2B_dE00_vs_CAM16', ground: 'n5', target: '#6B365E', a: '#693245', b: '#832568',
    mA: { de00: 7.793, de00_211: 7.662, cam_n5: 8.467, cam_lt: 7.798, oklab: 4.088, dL: -2.13, dC: -5.48 },
    mB: { de00: 6.474, de00_211: 6.41, cam_n5: 9.807, cam_lt: 9.441, oklab: 5.879, dL: 1.33, dC: 17.66 },
  },

  // Block 2C: CIEDE2000 favors B, Oklab favors A
  {
    id: '2C-muted-olive', block: '2C_dE00_vs_Oklab', ground: 'n5', target: '#646C52', a: '#6C6A47', b: '#5B624A',
    mA: { de00: 5.326, de00_211: 5.325, cam_n5: 4.423, cam_lt: 4.179, oklab: 1.699, dL: -0.13, dC: 4.86 },
    mB: { de00: 3.668, de00_211: 1.929, cam_n5: 4.114, cam_lt: 4.271, oklab: 3.401, dL: -3.96, dC: -1.0 },
  },
  {
    id: '2C-dusty-rose', block: '2C_dE00_vs_Oklab', ground: 'n5', target: '#9C7378', a: '#9E746D', b: '#A97B7E',
    mA: { de00: 5.215, de00_211: 5.212, cam_n5: 4.412, cam_lt: 4.28, oklab: 1.763, dL: 0.2, dC: 1.35 },
    mB: { de00: 3.744, de00_211: 2.276, cam_n5: 3.963, cam_lt: 4.413, oklab: 3.219, dL: 3.59, dC: 1.85 },
  },
  {
    id: '2C-warm-stone', block: '2C_dE00_vs_Oklab', ground: 'n5', target: '#8C8478', a: '#888570', b: '#948D84',
    mA: { de00: 5.374, de00_211: 5.37, cam_n5: 4.126, cam_lt: 4.02, oklab: 1.479, dL: -0.26, dC: 4.44 },
    mB: { de00: 3.486, de00_211: 2.144, cam_n5: 3.725, cam_lt: 4.149, oklab: 3.03, dL: 3.47, dC: -1.8 },
  },
  {
    id: '2C-deep-teal', block: '2C_dE00_vs_Oklab', ground: 'n5', target: '#275966', a: '#2E576B', b: '#165160',
    mA: { de00: 4.677, de00_211: 4.676, cam_n5: 4.446, cam_lt: 4.108, oklab: 1.382, dL: -0.15, dC: 0.08 },
    mB: { de00: 2.98, de00_211: 1.712, cam_n5: 3.799, cam_lt: 3.577, oklab: 3.105, dL: -3.5, dC: 1.54 },
  },

  // Block 2D: Equal dE00 (~3.0) — A is pure Hue error, B is pure Chroma error
  {
    id: '2D-sage-green', block: '2D_Hue_vs_Chroma', ground: 'n5', target: '#5E8A64', a: '#558C6B', b: '#548C5D',
    mA: { de00: 2.846, de00_211: 2.835, cam_n5: 3.235, cam_lt: 3.154, oklab: 1.194, dL: 0.29, dC: 0.44 },
    mB: { de00: 2.846, de00_211: 2.845, cam_n5: 3.392, cam_lt: 3.316, oklab: 1.785, dL: -0.05, dC: 6.8 },
  },
  {
    id: '2D-terracotta', block: '2D_Hue_vs_Chroma', ground: 'n5', target: '#C26A48', a: '#BF6D42', b: '#CD623B',
    mA: { de00: 3.18, de00_211: 3.177, cam_n5: 2.933, cam_lt: 2.874, oklab: 1.249, dL: 0.17, dC: 0.49 },
    mB: { de00: 3.18, de00_211: 3.174, cam_n5: 4.704, cam_lt: 4.642, oklab: 2.428, dL: -0.23, dC: 10.5 },
  },
  {
    id: '2D-cerulean', block: '2D_Hue_vs_Chroma', ground: 'n5', target: '#4B7FB5', a: '#3E81B4', b: '#5A7FA9',
    mA: { de00: 2.808, de00_211: 2.808, cam_n5: 3.141, cam_lt: 3.059, oklab: 1.26, dL: 0.01, dC: -0.2 },
    mB: { de00: 2.812, de00_211: 2.805, cam_n5: 3.772, cam_lt: 3.686, oklab: 2.355, dL: 0.23, dC: -7.33 },
  },
  {
    id: '2D-amber-gold', block: '2D_Hue_vs_Chroma', ground: 'n5', target: '#CCA03D', a: '#D29D40', b: '#C7A152',
    mA: { de00: 3.037, de00_211: 3.036, cam_n5: 2.977, cam_lt: 2.992, oklab: 1.292, dL: -0.1, dC: -0.53 },
    mB: { de00: 3.037, de00_211: 3.037, cam_n5: 3.579, cam_lt: 3.598, oklab: 1.793, dL: -0.06, dC: -9.99 },
  },

  // Block 2E: Surround Cross-Check — Repeat 4 key triplets on Light Warm Ceramic (#EFECE6)
  {
    id: '2E-olive-ceramic', block: '2E_Surround_Check', ground: 'ceramic', target: '#646C52', a: '#596047', b: '#656C48',
    mA: { de00: 4.367, de00_211: 2.215, cam_n5: 4.963, cam_lt: 5.128, oklab: 4.13, dL: -4.81, dC: -0.37 },
    mB: { de00: 3.293, de00_211: 3.292, cam_n5: 3.238, cam_lt: 3.08, oklab: 1.409, dL: -0.12, dC: 5.61 },
  },
  {
    id: '2E-terracotta-ceramic', block: '2E_Surround_Check', ground: 'ceramic', target: '#B56347', a: '#A8583D', b: '#AC694B',
    mA: { de00: 4.4, de00_211: 2.201, cam_n5: 4.562, cam_lt: 4.97, oklab: 3.817, dL: -4.42, dC: -0.16 },
    mB: { de00: 3.305, de00_211: 3.3, cam_n5: 4.279, cam_lt: 4.181, oklab: 1.956, dL: 0.21, dC: -6.21 },
  },
  {
    id: '2E-charcoal-ceramic', block: '2E_Surround_Check', ground: 'ceramic', target: '#2E3235', a: '#213439', b: '#222222',
    mA: { de00: 6.443, de00_211: 6.442, cam_n5: 6.818, cam_lt: 5.923, oklab: 1.96, dL: -0.17, dC: 5.61 },
    mB: { de00: 5.587, de00_211: 3.652, cam_n5: 7.642, cam_lt: 6.205, oklab: 6.291, dL: -7.29, dC: -2.68 },
  },
  {
    id: '2E-mustard-ceramic', block: '2E_Surround_Check', ground: 'ceramic', target: '#C89E36', a: '#BEAC4E', b: '#E7AE30',
    mA: { de00: 7.634, de00_211: 7.375, cam_n5: 6.965, cam_lt: 7.127, oklab: 3.601, dL: 2.9, dC: -7.7 },
    mB: { de00: 6.565, de00_211: 4.495, cam_n5: 7.973, cam_lt: 9.365, oklab: 6.757, dL: 7.22, dC: 10.67 },
  },
];

export const SCORE_CURVE_PAIRS: readonly ScoreCurvePair[] = [
  { id: 'S01', target: '#646C52', mix: '#656C52', m: { de00: 0.432, de00_211: 0.427, cam_n5: 0.4, cam_lt: 0.38, oklab: 0.149, dL: 0.08, dC: -0.1 } },
  { id: 'S02', target: '#B56347', mix: '#B66147', m: { de00: 0.971, de00_211: 0.936, cam_n5: 1.065, cam_lt: 1.037, oklab: 0.492, dL: -0.3, dC: 0.83 } },
  { id: 'S03', target: '#4E6E8E', mix: '#496A8A', m: { de00: 1.572, de00_211: 0.806, cam_n5: 1.746, cam_lt: 1.827, oklab: 1.445, dL: -1.66, dC: 0.22 } },
  { id: 'S04', target: '#C49A45', mix: '#C4984E', m: { de00: 2.259, de00_211: 2.24, cam_n5: 2.466, cam_lt: 2.487, oklab: 1.139, dL: -0.42, dC: -4.49 } },
  { id: 'S05', target: '#646C52', mix: '#68705D', m: { de00: 3.156, de00_211: 2.797, cam_n5: 3.172, cam_lt: 3.101, oklab: 1.889, dL: 1.78, dC: -4.06 } },
  { id: 'S06', target: '#9C6B78', mix: '#976177', m: { de00: 4.355, de00_211: 3.473, cam_n5: 4.615, cam_lt: 4.64, oklab: 2.88, dL: -3.04, dC: 3.86 } },
  { id: 'S07', target: '#3D7A5B', mix: '#266C45', m: { de00: 6.202, de00_211: 3.899, cam_n5: 7.079, cam_lt: 7.121, oklab: 5.512, dL: -6.01, dC: 5.62 } },
  { id: 'S08', target: '#8A847A', mix: '#7D7B5F', m: { de00: 9.174, de00_211: 8.432, cam_n5: 8.435, cam_lt: 8.487, oklab: 4.7, dL: -4.29, dC: 9.97 } },
  { id: 'S09', target: '#384E8A', mix: '#454555', m: { de00: 14.492, de00_211: 14.176, cam_n5: 16.446, cam_lt: 15.561, oklab: 8.746, dL: -4.38, dC: -27.4 } },
  { id: 'S10', target: '#B85A3A', mix: '#7C4350', m: { de00: 21.989, de00_211: 19.224, cam_n5: 21.204, cam_lt: 21.513, oklab: 14.232, dL: -13.51, dC: -24.06 } },
];

export const IMPASTO_CASES: readonly ImpastoTestCase[] = [
  { id: 'I1_mossy', label: 'Mossy Olive', hex: '#646C52' },
  { id: 'I2_charcoal', label: 'Deep Charcoal', hex: '#2B2F2F' },
  { id: 'I3_cobalt', label: 'Ultramarine Blue', hex: '#1F3BA8' },
  { id: 'I4_ochre', label: 'Warm Ochre', hex: '#C9963B' },
];

export const MIXING_CHALLENGES: readonly MixingChallenge[] = [
  {
    id: 'M1_olive',
    label: 'Dial in Mossy Olive',
    targetHex: '#646C52',
    startAmounts: { mars_black: 2, hansa_yellow: 2, ultramarine_blue: 1, titanium_white: 1 },
  },
  {
    id: 'M2_terracotta',
    label: 'Dial in Dusty Terracotta',
    targetHex: '#B56347',
    startAmounts: { cadmium_red: 2, yellow_ochre: 2, titanium_white: 1, burnt_umber: 1 },
  },
];

/**
 * Controlled linear-in-volume 38-band Kubelka-Munk mixer (same 1:1 pigment weights
 * as current spectral.js, replacing `f * f` with linear `f` for blind physics A/B).
 */
export function mixPigmentsLinearToHex(amounts: Readonly<Partial<PigmentAmounts>>): string | null {
  let totalConc = 0;
  const concs = new Float64Array(PIGMENT_COUNT);
  for (let p = 0; p < PIGMENT_COUNT; p++) {
    const f = amounts[PIGMENT_IDS[p]] ?? 0;
    if (Number.isFinite(f) && f > 1e-6) {
      const c = f * PIGMENT_WEIGHTS[p];
      concs[p] = c;
      totalConc += c;
    }
  }
  if (totalConc <= 0) return null;

  const invTotal = 1 / totalConc;
  const R = new Array<number>(SPECTRAL_BANDS);
  for (let i = 0; i < SPECTRAL_BANDS; i++) {
    let ksMix = 0;
    for (let p = 0; p < PIGMENT_COUNT; p++) {
      const c = concs[p];
      if (c > 0) ksMix += PIGMENT_KS[p * SPECTRAL_BANDS + i] * c;
    }
    const ks = ksMix * invTotal;
    R[i] = 1 + ks - Math.sqrt(ks * ks + 2 * ks);
  }
  return new spectral.Color(R).toString({ format: 'hex', method: 'map' }).toUpperCase();
}

export function mixWithEngine(
  engine: 'quad_current' | 'linear_km',
  amounts: Readonly<Partial<PigmentAmounts>>,
): string | null {
  if (engine === 'quad_current') {
    const entries: [spectral.Color, number][] = [];
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      const amt = amounts[PIGMENT_IDS[i]] ?? 0;
      if (Number.isFinite(amt) && amt > 1e-6) {
        entries.push([PIGMENT_COLOR_LIST[i], amt]);
      }
    }
    if (entries.length === 0) return null;
    const mixed = entries.length === 1 ? spectral.mix(entries[0]) : spectral.mix(...entries);
    return mixed.toString({ format: 'hex', method: 'map' }).toUpperCase();
  }
  return mixPigmentsToHex(amounts)?.toUpperCase() ?? null;
}

export function evaluateHexPair(hexA: string, hexB: string): { deltaE: number; score: number } {
  const labA = xyzToLab(srgbToXYZ(parseHex255(hexA)));
  const labB = xyzToLab(srgbToXYZ(parseHex255(hexB)));
  const deltaE = ciede2000(labA, labB);
  return { deltaE, score: scoreFromDeltaE(deltaE) };
}

export function parseHex255(hex: string): [number, number, number] {
  const h = hex.trim().replace(/^#/, '');
  return [
    parseInt(h.slice(0, 2), 16) || 0,
    parseInt(h.slice(2, 4), 16) || 0,
    parseInt(h.slice(4, 6), 16) || 0,
  ];
}

/**
 * Proposed zero-mean, luminance-scaled sprite tinting for Test 4 blind A/B.
 * Computes exact mean shade across opaque pixels and re-normalizes so
 * mean linear RGB of the tinted sprite stays within ~0.2 dE00 of `hex`.
 */
export function tintSpriteProposedRgba(
  src: Uint8ClampedArray,
  hex: string,
  stats: SpriteLuminanceStats,
): Uint8ClampedArray {
  const targetLin = parseHexToLinearRgb(hex);
  const targetY = 0.2126 * targetLin[0] + 0.7152 * targetLin[1] + 0.0722 * targetLin[2];
  // Scale specular smoothly with luminance so dark/muted colors never wash gray
  const specStrength = 0.045 * (0.28 + 0.72 * smoothstep(0.02, 0.35, targetY));
  const shadowFloor = 0.84;
  const hiCap = 1.12;
  const specHi = Math.min(1.0, Math.max(stats.specLum + 0.04, stats.maxLum));

  // Pass 1: measure mean shade & mean specular over opaque interior
  let sumShade = 0;
  let sumSpec = 0;
  let count = 0;
  for (let i = 0; i < src.length; i += 4) {
    if (src[i + 3] < 192) continue;
    const lum =
      0.2126 * srgbToLinear(src[i] / 255) +
      0.7152 * srgbToLinear(src[i + 1] / 255) +
      0.0722 * srgbToLinear(src[i + 2] / 255);
    sumShade += clamp(lum / Math.max(0.05, stats.medianLum), shadowFloor, hiCap);
    sumSpec += smoothstep(stats.specLum, specHi, lum) * specStrength;
    count++;
  }
  const meanShade = count > 0 ? sumShade / count : 1.0;
  const meanSpec = count > 0 ? sumSpec / count : 0.0;
  // Compensate diffuse scale so mean(targetLin * shade * gain + spec) ≈ targetLin
  const specFrac = targetY > 0.01 ? Math.min(0.15, meanSpec / targetY) : 0;
  const gain = (1 - specFrac) / Math.max(0.5, meanShade);

  const out = new Uint8ClampedArray(src.length);
  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3];
    if (a === 0) continue;
    const lum =
      0.2126 * srgbToLinear(src[i] / 255) +
      0.7152 * srgbToLinear(src[i + 1] / 255) +
      0.0722 * srgbToLinear(src[i + 2] / 255);
    const shade = clamp(lum / Math.max(0.05, stats.medianLum), shadowFloor, hiCap) * gain;
    const specAdd = smoothstep(stats.specLum, specHi, lum) * specStrength;
    out[i] = Math.round(linearToSrgb(clamp01(targetLin[0] * shade + specAdd)) * 255);
    out[i + 1] = Math.round(linearToSrgb(clamp01(targetLin[1] * shade + specAdd)) * 255);
    out[i + 2] = Math.round(linearToSrgb(clamp01(targetLin[2] * shade + specAdd)) * 255);
    out[i + 3] = a;
  }
  return out;
}

/**
 * Renders a procedural ridged impasto swatch on a WebGL2 canvas using either
 * Splotch's CURRENT lighting equation or the PROPOSED zero-mean luminance-scaled equation.
 */
export function renderImpastoPatchWebGL(
  canvas: HTMLCanvasElement,
  hex: string,
  mode: 'flat' | 'current' | 'proposed',
): boolean {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) return false;
  if ('drawingBufferColorSpace' in gl) {
    try {
      (gl as WebGL2RenderingContext & { drawingBufferColorSpace: string }).drawingBufferColorSpace = 'srgb';
    } catch {
      // ignore
    }
  }

  const vertSrc = `#version 300 es
  precision highp float;
  out vec2 vUv;
  void main() {
    float x = float((gl_VertexID & 1) << 2) - 1.0;
    float y = float((gl_VertexID & 2) << 1) - 1.0;
    vUv = vec2(x, y) * 0.5 + 0.5;
    gl_Position = vec4(x, y, 0.0, 1.0);
  }`;

  const fragSrc = `#version 300 es
  precision highp float;
  in vec2 vUv;
  uniform vec3 uColor;
  uniform int uMode; // 0=flat, 1=current, 2=proposed
  out vec4 fragColor;

  vec3 srgbToLinear(vec3 c) {
    vec3 safeC = clamp(c, 0.0, 1.0);
    return mix(safeC / 12.92, pow(max((safeC + 0.055) / 1.055, vec3(1e-6)), vec3(2.4)), step(vec3(0.04045), safeC));
  }
  vec3 linearToSrgb(vec3 c) {
    vec3 safeC = clamp(c, 0.0, 1.0);
    return mix(safeC * 12.92, 1.055 * pow(max(safeC, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), safeC));
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1,0)), u.x), mix(hash21(i + vec2(0,1)), hash21(i + vec2(1,1)), u.x), u.y);
  }

  float heightFn(vec2 uv) {
    // Organic diagonal NE-SW impasto knife ridges matching real gameplay strokes
    float diag = (uv.x * 0.72 + uv.y * 0.69);
    float across = (-uv.x * 0.69 + uv.y * 0.72);
    float ridge = sin(across * 34.0 + vnoise(uv * 5.0) * 1.4) * 0.11;
    float fine = (vnoise(vec2(across * 22.0, diag * 6.0)) - 0.5) * 0.05;
    vec2 c = (uv - 0.5) * 2.0;
    float r = length(c);
    float mound = max(0.0, 1.0 - r * r * 0.7) * 0.7;
    return mound + ridge + fine;
  }

  void main() {
    if (uMode == 0) {
      fragColor = vec4(uColor, 1.0);
      return;
    }

    // Organic paint smear mask
    vec2 p = (vUv - 0.5) * 2.0;
    float ang = atan(p.y, p.x);
    float edge = 0.84 + 0.07 * sin(ang * 3.0 + 0.8) + 0.05 * cos(ang * 5.0 - 0.4) + (vnoise(vUv * 7.0) - 0.5) * 0.08;
    float r = length(p);
    float alpha = 1.0 - smoothstep(edge - 0.04, edge, r);
    if (alpha <= 0.001) {
      fragColor = vec4(0.0);
      return;
    }

    vec2 t = vec2(1.0 / 180.0);
    float tl = heightFn(vUv + vec2(-t.x,  t.y));
    float tc = heightFn(vUv + vec2( 0.0,  t.y));
    float tr = heightFn(vUv + vec2( t.x,  t.y));
    float ml = heightFn(vUv + vec2(-t.x,  0.0));
    float mr = heightFn(vUv + vec2( t.x,  0.0));
    float bl = heightFn(vUv + vec2(-t.x, -t.y));
    float bc = heightFn(vUv + vec2( 0.0, -t.y));
    float br = heightFn(vUv + vec2( t.x, -t.y));
    float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
    float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);

    vec2 rawGrad = vec2(gx, gy) * 1.85;
    vec2 grad = rawGrad / (1.0 + length(rawGrad) * 0.85);
    vec3 N = normalize(vec3(-grad.x, -grad.y, 1.0));

    vec3 linBase = srgbToLinear(uColor);
    float baseY = dot(linBase, vec3(0.2126, 0.7152, 0.0722));

    if (uMode == 1) {
      // Exact CURRENT Splotch DISPLAY_FRAG shader
      const vec3 L = normalize(vec3(-0.38, 0.48, 0.79));
      const vec3 V = vec3(0.0, 0.0, 1.0);
      const vec3 H = normalize(L + V);
      float slopeDelta = dot(N, L) - L.z;
      float diffuseFactor = clamp(1.0 + slopeDelta * 0.50, 0.76, 1.07);
      float slopeGate = smoothstep(0.06, 0.24, length(grad));
      float ndh = max(dot(N, H), 1e-5);
      float hz = max(H.z, 1e-5);
      float crispSpec = max(0.0, pow(ndh, 52.0) - pow(hz, 52.0));
      float spec = crispSpec * 0.115 * slopeGate;
      vec3 litLin = linBase * diffuseFactor + vec3(spec);
      vec3 litSrgb = linearToSrgb(litLin);
      fragColor = vec4(litSrgb * alpha, alpha);
    } else {
      // PROPOSED: Zero-mean symmetric diffuse + luminance-scaled tight specular
      const vec3 L = normalize(vec3(-0.34, 0.44, 0.83));
      const vec3 V = vec3(0.0, 0.0, 1.0);
      const vec3 H = normalize(L + V);
      // Use tangent-plane directional derivative (strictly zero-mean on symmetric ridges!)
      float dirSlope = dot(N.xy, L.xy);
      float diffuseFactor = clamp(1.0 + dirSlope * 0.34, 0.87, 1.13);
      float slopeGate = smoothstep(0.10, 0.28, length(grad));
      float ndh = max(dot(N, H), 1e-5);
      float hz = max(H.z, 1e-5);
      float crispSpec = max(0.0, pow(ndh, 64.0) - pow(hz, 64.0));
      // Scale specular smoothly with luminance so dark & vivid mixes keep true value/chroma
      float specScale = 0.048 * (0.24 + 0.76 * smoothstep(0.02, 0.35, baseY));
      float spec = crispSpec * specScale * slopeGate;
      // Slight diffuse energy balance (~2% pull-back on crests) keeps linear mean <= 0.3 dE00
      vec3 litLin = linBase * (diffuseFactor * 0.992) + vec3(spec);
      vec3 litSrgb = linearToSrgb(litLin);
      fragColor = vec4(litSrgb * alpha, alpha);
    }
  }`;

  const compile = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      gl.deleteShader(s);
      return null;
    }
    return s;
  };
  const vs = compile(gl.VERTEX_SHADER, vertSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) return false;
  const prog = gl.createProgram();
  if (!prog) return false;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return false;
  }

  const [r, g, b] = parseHex255(hex);
  const vao = gl.createVertexArray();
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.disable(gl.BLEND);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(prog);
  gl.uniform3f(gl.getUniformLocation(prog, 'uColor'), r / 255, g / 255, b / 255);
  gl.uniform1i(
    gl.getUniformLocation(prog, 'uMode'),
    mode === 'flat' ? 0 : mode === 'current' ? 1 : 2,
  );
  gl.bindVertexArray(vao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
  gl.deleteVertexArray(vao);
  gl.deleteProgram(prog);
  return true;
}

export { PALETTE };
