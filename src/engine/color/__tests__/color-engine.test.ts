import { describe, expect, it } from 'vitest';
import spectral from 'spectral.js';
import {
  MAX_CLASSIC_VOLUME,
  PALETTE,
  PIGMENT_COUNT,
  PIGMENT_IDS,
  addDab,
  ciede2000,
  clear,
  colorToOKLCh,
  createEmptyAmounts,
  createPigmentMix,
  deltaE00,
  generateTargetBatch,
  generateTargetColor,
  getArtistCoaching,
  getNormalizedRatios,
  getScoreTier,
  isPerfectMatch,
  mixPigments,
  mixPigmentsFastXYZ,
  mixPigmentsToHex,
  scoreFromDeltaE,
  setRatio,
  solveRecipe,
  tossHalf,
  totalVolume,
  undo,
  type LabTuple,
} from '../index';

describe('Pigment palette & immutable PigmentMix state', () => {
  it('defines the 9 split-primary + earth pigments with compressed tinting strengths', () => {
    expect(PALETTE).toHaveLength(9);
    expect(PIGMENT_COUNT).toBe(9);
    for (const p of PALETTE) {
      expect(p.tintingStrength).toBeGreaterThanOrEqual(0.75);
      expect(p.tintingStrength).toBeLessThanOrEqual(1.85);
      expect(p.hex).toMatch(/^#[0-9A-F]{6}$/);
    }
  });

  it('enforces the 10-dab cap in classic mode while keeping immutable snapshots', () => {
    let mix = createPigmentMix('classic_10dab');
    const initial = mix;

    for (let i = 0; i < 12; i++) {
      mix = addDab(mix, 'titanium_white');
    }

    expect(totalVolume(initial)).toBe(0);
    expect(totalVolume(mix)).toBe(MAX_CLASSIC_VOLUME);
    expect(mix.amounts.titanium_white).toBe(10);
    expect(mix.history).toHaveLength(10);
  });

  it('preserves minority pigments in floating-point across tossHalf cycles', () => {
    let mix = createPigmentMix('classic_10dab');
    mix = addDab(mix, 'phthalo_blue', 1);
    mix = tossHalf(mix);

    expect(mix.amounts.phthalo_blue).toBeCloseTo(0.5, 10);
    expect(totalVolume(mix)).toBeCloseTo(0.5, 10);

    for (let i = 0; i < 9; i++) {
      mix = addDab(mix, 'titanium_white', 1);
    }

    expect(mix.amounts.phthalo_blue).toBeCloseTo(0.5, 10);
    expect(mix.amounts.titanium_white).toBeCloseTo(9.0, 10);
    expect(totalVolume(mix)).toBeCloseTo(9.5, 10);

    const ratios = getNormalizedRatios(mix);
    expect(ratios.titanium_white / ratios.phthalo_blue).toBeCloseTo(18, 6);
  });

  it('supports undo, clear, and studio precision continuous controls', () => {
    let mix = createPigmentMix('studio_precision');
    mix = addDab(mix, 'cadmium_red', 0.25);
    mix = addDab(mix, 'hansa_yellow', 0.75);
    expect(totalVolume(mix)).toBeCloseTo(1.0, 10);

    const beforeUndo = mix;
    mix = undo(mix);
    expect(mix.amounts.hansa_yellow).toBe(0);
    expect(mix.amounts.cadmium_red).toBeCloseTo(0.25, 10);
    expect(beforeUndo.amounts.hansa_yellow).toBeCloseTo(0.75, 10);

    mix = setRatio(mix, { ultramarine_blue: 0.3, quin_magenta: 0.7 });
    expect(mix.amounts.ultramarine_blue).toBeCloseTo(0.3, 10);
    expect(mix.amounts.cadmium_red).toBe(0);

    mix = clear(mix);
    expect(totalVolume(mix)).toBe(0);

    // Undo after clear restores the prior ratio cleanly
    mix = undo(mix);
    expect(mix.amounts.quin_magenta).toBeCloseTo(0.7, 10);
  });
});

describe('Kubelka-Munk pigment mixing & fast 38-band LUT', () => {
  it('mixes Phthalo Blue + Hansa Yellow into a vivid green (not muddy gray)', () => {
    const green = mixPigments({ phthalo_blue: 1, hansa_yellow: 4 });
    expect(green).not.toBeNull();

    const [L, C, H] = colorToOKLCh(green!);
    expect(L).toBeGreaterThan(0.45);
    expect(C).toBeGreaterThan(0.11); // vivid chroma
    expect(H).toBeGreaterThan(125); // green hue sector
    expect(H).toBeLessThan(175);
  });

  it('tints pigments monotonically lighter with Titanium White', () => {
    const base = mixPigments({ phthalo_blue: 1 })!;
    const mid = mixPigments({ phthalo_blue: 1, titanium_white: 3 })!;
    const pastel = mixPigments({ phthalo_blue: 1, titanium_white: 9 })!;

    const [L0] = colorToOKLCh(base);
    const [L1] = colorToOKLCh(mid);
    const [L2] = colorToOKLCh(pastel);

    expect(L1).toBeGreaterThan(L0 + 0.1);
    expect(L2).toBeGreaterThan(L1 + 0.1);
    expect(L2).toBeGreaterThan(0.75);
  });

  it('matches canonical spectral.mix() XYZ bit-for-bit on the fast 38-band K/S LUT', () => {
    const testRecipes = [
      { phthalo_blue: 1 },
      { phthalo_blue: 1, hansa_yellow: 3 },
      { cadmium_red: 2, titanium_white: 5, yellow_ochre: 1 },
      { ultramarine_blue: 0.5, quin_magenta: 1.5, burnt_umber: 0.25, titanium_white: 4.5 },
      { mars_black: 1, hansa_yellow: 2, cadmium_red: 2, phthalo_blue: 1, titanium_white: 4 },
    ];

    for (const recipe of testRecipes) {
      const canonical = mixPigments(recipe)!;
      const fastXYZ = mixPigmentsFastXYZ(recipe)!;
      expect(fastXYZ[0]).toBeCloseTo(canonical.XYZ[0], 10);
      expect(fastXYZ[1]).toBeCloseTo(canonical.XYZ[1], 10);
      expect(fastXYZ[2]).toBeCloseTo(canonical.XYZ[2], 10);
    }
  });

  it('returns null for an empty slab', () => {
    expect(mixPigments(createEmptyAmounts())).toBeNull();
    expect(mixPigmentsToHex(createEmptyAmounts())).toBeNull();
    expect(mixPigmentsFastXYZ(createEmptyAmounts())).toBeNull();
  });
});

describe('CIEDE2000 reference vectors, scoring curve & OKLCH coaching', () => {
  // Official Sharma, Wu, Dalal (2005) Table 1 reference test pairs
  const sharmaPairs: { name: string; lab1: LabTuple; lab2: LabTuple; expected: number }[] = [
    {
      name: 'Pair 1 (blue-axis)',
      lab1: [50.0, 2.6772, -79.7751],
      lab2: [50.0, 0.0, -82.7485],
      expected: 2.0425,
    },
    {
      name: 'Pair 2 (blue-axis)',
      lab1: [50.0, 3.1571, -77.2803],
      lab2: [50.0, 0.0, -82.7485],
      expected: 2.8615,
    },
    {
      name: 'Pair 3 (blue-axis)',
      lab1: [50.0, 2.8361, -74.02],
      lab2: [50.0, 0.0, -82.7485],
      expected: 3.4412,
    },
    {
      name: 'Pair 4 (unit JND)',
      lab1: [50.0, -1.3802, -84.2814],
      lab2: [50.0, 0.0, -82.7485],
      expected: 1.0,
    },
    {
      name: 'Pair 7 (achromatic C1*C2=0)',
      lab1: [50.0, 0.0, 0.0],
      lab2: [50.0, -1.0, 2.0],
      expected: 2.3669,
    },
    {
      name: 'Pair 17 (hue discontinuity > 180 deg)',
      lab1: [50.0, 2.5, 0.0],
      lab2: [73.0, 25.0, -18.0],
      expected: 27.1492,
    },
    {
      name: 'Pair 20 (green-yellow high chroma)',
      lab1: [60.2574, -34.0099, 36.2677],
      lab2: [60.4626, -34.1751, 39.4387],
      expected: 1.2644,
    },
    {
      name: 'Identical colors',
      lab1: [50.0, 0.0, 0.0],
      lab2: [50.0, 0.0, 0.0],
      expected: 0.0,
    },
  ];

  it('matches Sharma et al. (2005) CIEDE2000 reference test vectors to 1e-4', () => {
    for (const pair of sharmaPairs) {
      const dE = ciede2000(pair.lab1, pair.lab2);
      expect(dE, pair.name).toBeCloseTo(pair.expected, 4);
      expect(ciede2000(pair.lab2, pair.lab1), `${pair.name} symmetry`).toBeCloseTo(dE, 10);
    }
  });

  it('computes strictly monotonic JND-anchored scores matching the calibration table', () => {
    const calibration: [number, number][] = [
      [0.0, 100.0],
      [0.5, 99.2],
      [1.0, 97.7],
      [2.0, 93.9],
      [3.5, 86.8],
      [6.0, 73.5],
      [10.0, 52.4],
      [15.0, 31.2],
      [25.0, 8.7],
      [50.0, 0.1],
    ];

    let prev = Number.POSITIVE_INFINITY;
    for (const [dE, expectedPct] of calibration) {
      const s = scoreFromDeltaE(dE);
      expect(s).toBeLessThan(prev);
      expect(s).toBeCloseTo(expectedPct, 0);
      prev = s;
    }

    expect(isPerfectMatch(0.8)).toBe(true);
    expect(isPerfectMatch(1.2)).toBe(false);
    expect(getScoreTier(0.4)).toBe('Perfect');
    expect(getScoreTier(1.0)).toBe('Master Match');
    expect(getScoreTier(50.0)).toBe('Complete Miss');
  });

  it('suppresses noisy hue coaching on neutral grays (chroma gating)', () => {
    // Two near-neutral grays with tiny opposing warm/cool tints (C < 0.035)
    const warmGray = '#827E7A';
    const coolGray = '#767B80';
    const coaching = getArtistCoaching(warmGray, coolGray);

    expect(coaching.callouts.every((c) => c.axis !== 'hue')).toBe(true);
  });

  it('produces at most 2 ranked plain-language callouts and handles spot-on matches', () => {
    const target = '#3A8D5E';
    const spotOn = getArtistCoaching(target, target);
    expect(spotOn.isSpotOn).toBe(true);
    expect(spotOn.callouts).toHaveLength(0);
    expect(spotOn.summary).toContain('Spot on');

    // Dark, muted, warm mix vs bright vivid green target -> all 3 axes could fire, capped at 2
    const offMix = '#4A3832';
    const coaching = getArtistCoaching(offMix, target);
    expect(coaching.isSpotOn).toBe(false);
    expect(coaching.callouts.length).toBeGreaterThan(0);
    expect(coaching.callouts.length).toBeLessThanOrEqual(2);
    if (coaching.callouts.length === 2) {
      expect(coaching.callouts[0].magnitude).toBeGreaterThanOrEqual(coaching.callouts[1].magnitude);
    }
  });
});

describe('3-stage <=10-dab recipe solver & reachable target generator', () => {
  it('prefers the simplest reduced recipe via the simplicity tie-breaker', () => {
    const target = mixPigments({ phthalo_blue: 1, hansa_yellow: 1 })!;
    const res = solveRecipe(target);

    expect(res.deltaE).toBeLessThan(0.05);
    expect(res.totalDabs).toBe(2);
    expect(res.distinctPigments).toBe(2);
    expect(res.amounts.phthalo_blue).toBe(1);
    expect(res.amounts.hansa_yellow).toBe(1);
  });

  it('recovers reachable targets accurately and runs well under the 20ms budget', () => {
    // Warm up JIT with 2 solves before timing benchmark
    solveRecipe(generateTargetColor({ seed: 100 }).color);
    solveRecipe(generateTargetColor({ seed: 101 }).color);

    const targets = generateTargetBatch(20, { seed: 20261217, maxDabs: 8 });
    const timings: number[] = [];
    const deltaEs: number[] = [];

    for (const target of targets) {
      const result = solveRecipe(target.hex, { maxDabs: 10 });
      timings.push(result.elapsedMs);
      deltaEs.push(result.deltaE);

      expect(result.totalDabs).toBeLessThanOrEqual(10);
      expect(result.totalDabs).toBeGreaterThanOrEqual(1);
      expect(result.deltaE).toBeLessThan(2.0);
      expect(result.score).toBeGreaterThan(93);

      // Verify canonical spectral.mix() agreement
      const reMixed = mixPigments(result.amounts)!;
      expect(deltaE00(reMixed, new spectral.Color(target.hex))).toBeCloseTo(result.deltaE, 8);
    }

    timings.sort((a, b) => a - b);
    const meanMs = timings.reduce((a, b) => a + b, 0) / timings.length;
    const p95Ms = timings[Math.floor(timings.length * 0.95)];
    const maxDeltaE = Math.max(...deltaEs);

    console.info(
      `[Solver Benchmark] 20 targets | mean=${meanMs.toFixed(2)}ms | p95=${p95Ms.toFixed(2)}ms | max=${timings[timings.length - 1].toFixed(2)}ms | maxDeltaE=${maxDeltaE.toFixed(3)}`,
    );

    expect(meanMs).toBeLessThan(20);
    expect(p95Ms).toBeLessThan(20);
  });

  it('generates visually varied reachable target batches across hues and lightness', () => {
    const batch = generateTargetBatch(12, { seed: 424242, maxDabs: 8 });
    expect(batch).toHaveLength(12);

    const hueQuadrants = new Set<number>();
    let minL = 1;
    let maxL = 0;

    for (const item of batch) {
      expect(item.totalDabs).toBeLessThanOrEqual(8);
      expect(item.distinctPigments).toBeGreaterThanOrEqual(2);
      expect(item.hex).toMatch(/^#[0-9A-F]{6}$/);
      const [L, , H] = item.oklch;
      minL = Math.min(minL, L);
      maxL = Math.max(maxL, L);
      hueQuadrants.add(Math.floor(((H % 360) + 360) % 360 / 90));
    }

    expect(hueQuadrants.size).toBeGreaterThanOrEqual(3);
    expect(maxL - minL).toBeGreaterThan(0.25);
    expect(PIGMENT_IDS).toHaveLength(9);
  });
});
