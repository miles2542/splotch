import { describe, expect, it } from 'vitest';
import {
  COACHING_QUIPS,
  ENDLESS_DIFFICULTIES,
  MAX_CLASSIC_VOLUME,
  MIN_TOSS_VOLUME,
  PALETTE,
  PIGMENT_COUNT,
  PIGMENT_IDS,
  STUDIO_VIBES,
  addDab,
  buildOptimalPlaySteps,
  canTossHalf,
  ciede2000,
  clear,
  colorToOKLCh,
  createEmptyAmounts,
  createPigmentMix,
  deltaE00,
  formatDabCount,
  generateTargetBatch,
  generateTargetColor,
  getArtistCoaching,
  getCoachingQuip,
  getCoachingQuipTier,
  getNormalizedRatios,
  getScoreTier,
  hexToSRGB,
  isEmptyMix,
  isPerfectMatch,
  isPlayableFractionalCounts,
  isPlayableRecipe,
  isValidHexColor,
  mixPigments,
  mixPigmentsFastXYZ,
  mixPigmentsToHex,
  scoreFromDeltaE,
  setRatio,
  solveOptimalRecipe,
  solveRecipe,
  srgbToHex,
  tossHalf,
  totalVolume,
  undo,
  type EndlessDifficulty,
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
    expect(L2).toBeGreaterThan(L1 + 0.08);
    expect(L2).toBeGreaterThan(0.75);
  });

  it('scales pigment concentration linearly by volume (physical diminishing marginal steps & preserved 0.25-dab nudges)', () => {
    // 1:1 two-pigment mix stays identical when both factors are equal
    const fiftyFifty = mixPigmentsToHex({ titanium_white: 1, mars_black: 1 })!;
    expect(mixPigmentsToHex({ titanium_white: 3, mars_black: 3 })).toBe(fiftyFifty);

    // Adding a 3rd dab of an existing pigment must shift LESS than adding the 2nd dab (linear physical mass, not f^2)
    const base = mixPigments({ mars_black: 1, hansa_yellow: 1, ultramarine_blue: 1, titanium_white: 1 })!;
    const plus1 = mixPigments({ mars_black: 1, hansa_yellow: 1, ultramarine_blue: 1, titanium_white: 2 })!;
    const plus2 = mixPigments({ mars_black: 1, hansa_yellow: 1, ultramarine_blue: 1, titanium_white: 3 })!;
    const jump1 = deltaE00(base, plus1);
    const jump2 = deltaE00(plus1, plus2);
    expect(jump2).toBeLessThan(jump1);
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

  it('produces at most 2 ranked plain-language callouts and handles spot-on matches with witty studio quips', () => {
    const target = '#3A8D5E';
    const spotOn = getArtistCoaching(target, target);
    expect(spotOn.isSpotOn).toBe(true);
    expect(spotOn.callouts).toHaveLength(0);
    expect(spotOn.summary).toBeTruthy();
    expect(COACHING_QUIPS.perfect).toContain(spotOn.summary);
    expect(spotOn.summary).not.toContain('indistinguishable to most eyes');

    // Deterministic for same target + score (never flickers on re-render)
    expect(getArtistCoaching(target, target).summary).toBe(spotOn.summary);

    // Varied across different target hexes
    const quips = new Set(
      ['#3A8D5E', '#1C3B47', '#D4A373', '#B81D65', '#E23828', '#5A2C6B', '#F7E225', '#0B4C8C'].map(
        (hex) => getArtistCoaching(hex, hex).summary,
      ),
    );
    expect(quips.size).toBeGreaterThanOrEqual(4);

    // All 5 tiers have 10-12 distinct lines
    for (const tier of ['perfect', 'master', 'close', 'solid', 'wild'] as const) {
      expect(COACHING_QUIPS[tier].length).toBeGreaterThanOrEqual(10);
      expect(new Set(COACHING_QUIPS[tier]).size).toBe(COACHING_QUIPS[tier].length);
    }
    expect(getCoachingQuipTier(99.5)).toBe('perfect');
    expect(getCoachingQuipTier(97.0)).toBe('master');
    expect(getCoachingQuipTier(90.0)).toBe('close');
    expect(getCoachingQuipTier(78.0)).toBe('solid');
    expect(getCoachingQuipTier(42.0)).toBe('wild');
    expect(COACHING_QUIPS.wild).toContain(getCoachingQuip('#123456', 12.3));

    // Dark, muted, warm mix vs bright vivid green target -> all 3 axes could fire, capped at 2
    const offMix = '#4A3832';
    const coaching = getArtistCoaching(offMix, target);
    expect(coaching.isSpotOn).toBe(false);
    expect(coaching.summary).toBeTruthy();
    expect(coaching.callouts.length).toBeGreaterThan(0);
    expect(coaching.callouts.length).toBeLessThanOrEqual(2);
    if (coaching.callouts.length === 2) {
      expect(coaching.callouts[0].magnitude).toBeGreaterThanOrEqual(coaching.callouts[1].magnitude);
    }

    // Muted olive near-misses (dE00 ~3.1-3.4) must never return silent empty callouts
    const muted1 = getArtistCoaching('#5E6E4F', '#646C52');
    const muted2 = getArtistCoaching('#5A674B', '#646C52');
    expect(muted1.deltaE).toBeGreaterThan(1.5);
    expect(muted1.callouts.length).toBeGreaterThan(0);
    expect(muted2.deltaE).toBeGreaterThan(1.5);
    expect(muted2.callouts.length).toBeGreaterThan(0);
    expect(muted2.callouts[0].axis).toBe('lightness');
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
    solveRecipe(generateTargetColor({ seed: 100 }).hex);
    solveRecipe(generateTargetColor({ seed: 101 }).hex);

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

      // Verify canonical player-scoring parity (exact === deltaE and score)
      const reMixedHex = mixPigmentsToHex(result.amounts)!;
      const playerCoaching = getArtistCoaching(reMixedHex, target.hex);
      expect(playerCoaching.deltaE).toBe(result.deltaE);
      expect(playerCoaching.score).toBe(result.score);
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

describe('Adversarial edge cases: multi-tossHalf, hex validation, determinism & 60+ solver stress', () => {
  it('enforces post-toss MIN_TOSS_VOLUME = 0.25 floor (1.0 -> 0.5 -> 0.25, blocked at 0.25) and formats fractional dabs honestly', () => {
    expect(MIN_TOSS_VOLUME).toBe(0.25);

    // 1-dab mix: 1.0 -> 0.5 -> 0.25 -> blocked no-op at 0.25 (never drops to 0.125)
    let mix = createPigmentMix('classic_10dab');
    mix = addDab(mix, 'mars_black', 1);

    expect(canTossHalf(mix)).toBe(true);
    mix = tossHalf(mix); // 0.5
    expect(totalVolume(mix)).toBeCloseTo(0.5, 10);
    expect(canTossHalf(mix)).toBe(true);

    mix = tossHalf(mix); // 0.25
    expect(totalVolume(mix)).toBeCloseTo(0.25, 10);
    expect(mix.amounts.mars_black).toBeCloseTo(0.25, 10);
    expect(canTossHalf(mix)).toBe(false);

    // Further tossHalf calls are strict no-ops (no history entry, never drops below 0.25)
    const beforeBlocked = mix;
    mix = tossHalf(mix);
    expect(mix).toBe(beforeBlocked);
    expect(totalVolume(mix)).toBeCloseTo(0.25, 10);
    expect(isEmptyMix(mix)).toBe(false);
    expect(mixPigments(mix)).not.toBeNull();
    expect(mixPigmentsFastXYZ(mix)).not.toBeNull();

    // Undoing the 0.25 tossHalf restores 0.5 cleanly
    const restored = undo(mix);
    expect(totalVolume(restored)).toBeCloseTo(0.5, 10);
    expect(canTossHalf(restored)).toBe(true);

    // Multi-round workflow: 1 Black + 1 Red -> tossHalf (0.5+0.5) -> +1 White -> tossHalf (0.25+0.25+0.5)
    let multi = createPigmentMix('classic_10dab');
    multi = addDab(multi, 'mars_black', 1);
    multi = addDab(multi, 'cadmium_red', 1);
    multi = tossHalf(multi);
    expect(multi.amounts.mars_black).toBeCloseTo(0.5, 10);
    expect(multi.amounts.cadmium_red).toBeCloseTo(0.5, 10);
    multi = addDab(multi, 'titanium_white', 1);
    expect(canTossHalf(multi)).toBe(true);
    multi = tossHalf(multi);
    expect(multi.amounts.mars_black).toBeCloseTo(0.25, 10);
    expect(multi.amounts.cadmium_red).toBeCloseTo(0.25, 10);
    expect(multi.amounts.titanium_white).toBeCloseTo(0.5, 10);

    // formatDabCount never formats any non-zero pigment amount as "0" or "0.0"
    expect(formatDabCount(0)).toBe('0');
    expect(formatDabCount(-1)).toBe('0');
    expect(formatDabCount(Number.NaN)).toBe('0');
    expect(formatDabCount(0.001)).toBe('<0.1');
    expect(formatDabCount(0.06)).toBe('<0.1');
    expect(formatDabCount(0.09)).toBe('<0.1');
    expect(formatDabCount(0.125)).toBe('0.13');
    expect(formatDabCount(0.25)).toBe('0.25');
    expect(formatDabCount(0.5)).toBe('0.5');
    expect(formatDabCount(0.75)).toBe('0.75');
    expect(formatDabCount(1)).toBe('1');
    expect(formatDabCount(1.25)).toBe('1.25');
    expect(formatDabCount(1.5)).toBe('1.5');
    expect(formatDabCount(3.0)).toBe('3');
  });

  it('guarantees bit-for-bit === score and deltaE parity between player mix and solveRecipe (Inkwell regression)', () => {
    const inkwellRecipe = { mars_black: 3, phthalo_blue: 2, cadmium_red: 1 };
    const inkwellHex = mixPigmentsToHex(inkwellRecipe)!;

    const optimal = solveRecipe(inkwellHex, { maxDabs: 10 });
    const playerMixHex = mixPigmentsToHex(optimal.amounts)!;
    const playerCoaching = getArtistCoaching(playerMixHex, inkwellHex);

    expect(optimal.deltaE).toBe(playerCoaching.deltaE);
    expect(optimal.score).toBe(playerCoaching.score);
    expect(optimal.score).toBe(100);
    expect(optimal.deltaE).toBe(0);

    // Also verify spectral.Color target overload stays in exact === parity
    const spectralTarget = mixPigments(inkwellRecipe)!;
    const optimalSpectral = solveRecipe(spectralTarget, { maxDabs: 10 });
    const reMixedSpectral = mixPigments(optimalSpectral.amounts)!;
    expect(deltaE00(reMixedSpectral, spectralTarget)).toBe(optimalSpectral.deltaE);
    expect(scoreFromDeltaE(deltaE00(reMixedSpectral, spectralTarget))).toBe(optimalSpectral.score);
  });

  it('keeps isEmptyMix, mixPigments, and mixPigmentsFastXYZ consistent on small multi-pigment volumes', () => {
    // Each pigment is 0.4e-6 (< VOLUME_EPSILON), but total is 1.6e-6 (> VOLUME_EPSILON)
    const smallMix = {
      titanium_white: 0.4e-6,
      hansa_yellow: 0.4e-6,
      cadmium_red: 0.4e-6,
      phthalo_blue: 0.4e-6,
    };
    expect(isEmptyMix(smallMix)).toBe(false);
    const canonical = mixPigments(smallMix);
    const fast = mixPigmentsFastXYZ(smallMix);
    expect(canonical).not.toBeNull();
    expect(fast).not.toBeNull();
    expect(fast![0]).toBeCloseTo(canonical!.XYZ[0], 10);

    // Non-finite values are safely ignored
    expect(totalVolume({ titanium_white: Number.NaN, mars_black: Number.POSITIVE_INFINITY })).toBe(0);
    expect(scoreFromDeltaE(Number.NaN)).toBe(0);
    expect(scoreFromDeltaE(-1)).toBe(100);
  });

  it('validates and rejects malformed hex strings while clamping srgbToHex safely', () => {
    const valid = ['#fff', 'FFF', ' #a1B2c3 ', '000000'];
    for (const hex of valid) {
      expect(isValidHexColor(hex), hex).toBe(true);
      expect(() => hexToSRGB(hex)).not.toThrow();
    }
    expect(hexToSRGB('#0f8')).toEqual([0, 255, 136]);

    const invalid = ['#ZZZZZZ', '12345g', '##1122', '#-1-2-3', '', '#12345', '#1234567', 'rgb(0,0,0)'];
    for (const bad of invalid) {
      expect(isValidHexColor(bad), bad).toBe(false);
      expect(() => hexToSRGB(bad), bad).toThrow();
    }
    expect(isValidHexColor(null)).toBe(false);
    expect(isValidHexColor(undefined)).toBe(false);

    expect(srgbToHex([Number.NaN, 300, -10])).toBe('#00FF00');
  });

  it('is strictly deterministic across boundary seeds and handles empty batches', () => {
    const boundarySeeds = [0, 1, -1, 20261218, 0x7fffffff, 0xffffffff];
    for (const seed of boundarySeeds) {
      const a = generateTargetColor({ seed });
      const b = generateTargetColor({ seed });
      expect(a.hex).toBe(b.hex);
      expect(a.recipe).toEqual(b.recipe);
    }

    expect(generateTargetBatch(0, { seed: 42 })).toEqual([]);
    const batchA = generateTargetBatch(5, { seed: 20261218 });
    const batchB = generateTargetBatch(5, { seed: 20261218 });
    expect(batchA.map((t) => t.hex)).toEqual(batchB.map((t) => t.hex));
  });

  it('stress-tests solveRecipe across 50 generated targets + 12 extreme/curated targets (<20ms mean, >=95% accuracy)', () => {
    // Warm up JIT
    solveRecipe('#4A7C59');
    solveRecipe('#D4A373');

    const generated = generateTargetBatch(50, { seed: 20261218, maxDabs: 8 });
    const timings: number[] = [];
    const scores: number[] = [];
    const deltaEs: number[] = [];
    let fractionalTargets = 0;
    let integerTargets = 0;

    for (const target of generated) {
      if (target.isFractional) fractionalTargets++;
      else integerTargets++;

      const res = solveRecipe(target.hex, { maxDabs: 10 });
      timings.push(res.elapsedMs);
      scores.push(res.score);
      deltaEs.push(res.deltaE);
      expect(res.totalDabs).toBeLessThanOrEqual(10);
      expect(res.totalDabs).toBeGreaterThanOrEqual(0.25);

      // Verify exact Watch Optimal replayability via buildOptimalPlaySteps + exact === score parity
      const steps = buildOptimalPlaySteps(res.amounts);
      let sim = createPigmentMix('classic_10dab');
      for (const step of steps) {
        if (step.type === 'ADD_DAB') sim = addDab(sim, step.pigmentId, step.delta);
        else if (step.type === 'TOSS_HALF') sim = tossHalf(sim);
      }
      const replayedHex = mixPigmentsToHex(sim)!;
      expect(replayedHex).toBe(res.hex);
      const playerCoaching = getArtistCoaching(replayedHex, target.hex);
      expect(playerCoaching.deltaE).toBe(res.deltaE);
      expect(playerCoaching.score).toBe(res.score);
    }

    // Both integer and fractional toss-half targets should be well represented (~35-40% fractional)
    expect(fractionalTargets).toBeGreaterThanOrEqual(12);
    expect(fractionalTargets).toBeLessThanOrEqual(28);
    expect(integerTargets).toBeGreaterThanOrEqual(22);

    // Curated adversarial targets: high-ratio near-white, very dark, muted earth, saturated primaries/secondaries
    const highRatioIceBlue = mixPigmentsToHex({ titanium_white: 9, phthalo_blue: 1 })!;
    const highRatioCharcoalRed = mixPigmentsToHex({ mars_black: 9, cadmium_red: 1 })!;
    const curatedTargets = [
      { name: '9:1 Ice Blue', hex: highRatioIceBlue, minScore: 98 },
      { name: '9:1 Charcoal Red', hex: highRatioCharcoalRed, minScore: 98 },
      { name: 'Near-White Warm', hex: '#F1ECE4', minScore: 90 },
      { name: 'Very Dark Espresso', hex: '#281F1B', minScore: 85 },
      { name: 'Muted Sage', hex: '#7A8B76', minScore: 90 },
      { name: 'Terracotta Clay', hex: '#B85D43', minScore: 90 },
      { name: 'Dusty Rose', hex: '#C28A96', minScore: 90 },
      { name: 'Deep Teal', hex: '#185A68', minScore: 90 },
      { name: 'Mustard Ochre', hex: '#C6922E', minScore: 90 },
      { name: 'Royal Plum', hex: '#5A2C6B', minScore: 90 },
      { name: 'Vivid Orange', hex: '#EA7A26', minScore: 90 },
      { name: 'Forest Olive', hex: '#4B5B32', minScore: 90 },
    ];

    const curatedScores: number[] = [];
    for (const item of curatedTargets) {
      const res = solveRecipe(item.hex, { maxDabs: 10 });
      timings.push(res.elapsedMs);
      curatedScores.push(res.score);
      expect(res.score, `${item.name} (${item.hex})`).toBeGreaterThanOrEqual(item.minScore);
    }

    timings.sort((a, b) => a - b);
    const meanMs = timings.reduce((a, b) => a + b, 0) / timings.length;
    const p95Ms = timings[Math.floor(timings.length * 0.95)];
    const maxMs = timings[timings.length - 1];
    const meanGenScore = scores.reduce((a, b) => a + b, 0) / scores.length;
    const minGenScore = Math.min(...scores);
    const pass95Count = scores.filter((s) => s >= 95).length;
    const maxDeltaE = Math.max(...deltaEs);

    console.info(
      `[Solver Stress 62 Targets] mean=${meanMs.toFixed(2)}ms | p95=${p95Ms.toFixed(2)}ms | max=${maxMs.toFixed(2)}ms | genMeanScore=${meanGenScore.toFixed(2)}% | genMinScore=${minGenScore.toFixed(2)}% | >=95%: ${pass95Count}/50 | maxDeltaE=${maxDeltaE.toFixed(3)} | curatedMin=${Math.min(...curatedScores).toFixed(2)}%`,
    );

    expect(meanMs).toBeLessThan(20);
    expect(meanGenScore).toBeGreaterThanOrEqual(98);
    expect(minGenScore).toBeGreaterThanOrEqual(95);
    expect(pass95Count).toBe(50);
  });

  it('generates distinct, reachable (>=94% solver match), deterministic targets for all 9 StudioVibe values quickly', () => {
    expect(STUDIO_VIBES).toHaveLength(9);

    for (const vibeDef of STUDIO_VIBES) {
      const seenHexes = new Set<string>();
      const startMs = performance.now();

      for (let i = 0; i < 6; i++) {
        const seed = 9001 + i * 1337;
        const t1 = generateTargetColor(seed, 8, vibeDef.id);
        const t2 = generateTargetColor({ seed, maxDabs: 8, vibe: vibeDef.id });

        // Deterministic across positional and options overloads
        expect(t1.hex).toBe(t2.hex);
        expect(t1.vibe).toBe(vibeDef.id);
        expect(t1.totalDabs).toBeLessThanOrEqual(8);
        expect(t1.distinctPigments).toBeGreaterThanOrEqual(2);
        seenHexes.add(t1.hex);

        const solved = solveOptimalRecipe(t1.hex, { maxDabs: 10 });
        expect(
          solved.score,
          `vibe=${vibeDef.id} seed=${seed} hex=${t1.hex}`,
        ).toBeGreaterThanOrEqual(94);
      }

      const avgGenMs = (performance.now() - startMs) / 6;
      expect(avgGenMs, `vibe=${vibeDef.id} generation latency`).toBeLessThan(15);
      expect(seenHexes.size, `vibe=${vibeDef.id} distinctness`).toBeGreaterThanOrEqual(4);
    }

    // Pastels vibe should be markedly lighter on average than Nocturne vibe
    let pastelSumL = 0;
    let nocturneSumL = 0;
    for (let i = 0; i < 8; i++) {
      pastelSumL += generateTargetColor(700 + i * 97, 8, 'pastels').oklch[0];
      nocturneSumL += generateTargetColor(700 + i * 97, 8, 'nocturne').oklch[0];
    }
    expect(pastelSumL / 8).toBeGreaterThan(0.72);
    expect(nocturneSumL / 8).toBeLessThan(0.5);
  });

  it('enforces 0.5 pre-toss guard in isPlayableFractionalCounts & isPlayableRecipe and guarantees 100.0% optimal with knownRecipe', () => {
    // 0.25 single pigment is playable: 1 dab -> tossHalf (0.5 >= 0.5) -> tossHalf (0.25)
    const validQuarter = new Float64Array(PIGMENT_COUNT);
    validQuarter[0] = 0.25;
    expect(isPlayableFractionalCounts(validQuarter, MAX_CLASSIC_VOLUME)).toBe(true);

    // 0.125 is NOT playable (would require tossing at 0.25 < 0.5 pre-toss floor)
    const invalidEighth = new Float64Array(PIGMENT_COUNT);
    invalidEighth[0] = 0.125;
    expect(isPlayableFractionalCounts(invalidEighth, MAX_CLASSIC_VOLUME)).toBe(false);

    // > maxDabs is rejected
    const overflow = new Float64Array(PIGMENT_COUNT);
    overflow[0] = 9;
    overflow[1] = 1.5;
    expect(isPlayableFractionalCounts(overflow, MAX_CLASSIC_VOLUME)).toBe(false);

    // Complex 4-pigment fractional recipe with knownRecipe guarantees 100.0% (deltaE = 0.00)
    const trickyRecipe = {
      ...createEmptyAmounts(),
      titanium_white: 5,
      phthalo_blue: 0.25,
      cadmium_red: 0.75,
      yellow_ochre: 0.5,
    };
    expect(isPlayableRecipe(trickyRecipe, MAX_CLASSIC_VOLUME).playable).toBe(true);
    const trickyHex = mixPigmentsToHex(trickyRecipe)!;

    const solvedWithKnown = solveRecipe(trickyHex, {
      maxDabs: 10,
      knownRecipe: trickyRecipe,
    });
    expect(solvedWithKnown.score).toBe(100);
    expect(solvedWithKnown.deltaE).toBe(0);
    expect(isPlayableRecipe(solvedWithKnown.amounts, MAX_CLASSIC_VOLUME).playable).toBe(true);

    // Unplayable knownRecipe (0.125) is safely ignored
    const badKnown = {
      ...createEmptyAmounts(),
      titanium_white: 5,
      mars_black: 0.125,
    };
    expect(isPlayableRecipe(badKnown, MAX_CLASSIC_VOLUME).playable).toBe(false);
    const solvedIgnoringBad = solveRecipe(mixPigmentsToHex(badKnown)!, {
      maxDabs: 10,
      knownRecipe: badKnown,
    });
    expect(isPlayableRecipe(solvedIgnoringBad.amounts, MAX_CLASSIC_VOLUME).playable).toBe(true);
  });

  it('generates 100% playable Endless targets across all 3 tiers x 9 vibes with difficulty separation and <15ms avg latency', () => {
    expect(ENDLESS_DIFFICULTIES.map((d) => d.id)).toEqual(['standard', 'hard', 'impossible']);

    // Warm up lazy 2-pigment LUT before latency measurement
    generateTargetColor({ seed: 1, vibe: 'all', difficulty: 'hard' });

    const tiers: EndlessDifficulty[] = ['standard', 'hard', 'impossible'];
    const samplesPerVibe = 6;
    const avgMsByTier: Record<EndlessDifficulty, number> = { standard: 0, hard: 0, impossible: 0 };
    const meanInt6ScoreByTier: Record<EndlessDifficulty, number> = {
      standard: 0,
      hard: 0,
      impossible: 0,
    };

    for (const tier of tiers) {
      let totalMs = 0;
      let totalCount = 0;
      let int6ScoreSum = 0;

      for (const vibeDef of STUDIO_VIBES) {
        for (let i = 0; i < samplesPerVibe; i++) {
          const seed = 41001 + i * 271 + vibeDef.id.length * 37;
          const t0 = performance.now();
          const generated = generateTargetColor({
            seed,
            vibe: vibeDef.id,
            difficulty: tier,
            maxDabs: tier === 'standard' ? 8 : 10,
          });
          totalMs += performance.now() - t0;
          totalCount++;

          // 100% playability under exact 0.5 pre-toss / 0.25 post-toss engine rules
          const play = isPlayableRecipe(generated.recipe, MAX_CLASSIC_VOLUME);
          expect(play.playable, `tier=${tier} vibe=${vibeDef.id} seed=${seed}`).toBe(true);
          expect(generated.hex).toMatch(/^#[0-9A-F]{6}$/);
          if (tier !== 'standard') {
            expect(generated.difficulty).toBe(tier);
            expect(generated.distinctPigments).toBeGreaterThanOrEqual(3);
          }
          if (tier === 'impossible') {
            expect(generated.isFractional).toBe(true);
            expect(generated.tossCount ?? 0).toBeGreaterThanOrEqual(1);
          }

          // Passing knownRecipe guarantees 100.0% Optimal
          if (i === 0) {
            const opt = solveRecipe(generated.hex, {
              maxDabs: 10,
              knownRecipe: generated.recipe,
            });
            expect(opt.score).toBe(100);
            expect(opt.deltaE).toBe(0);
          }

          // Measure 6-dab integer solver ceiling to verify real difficulty separation
          const int6 = solveRecipe(generated.hex, { maxDabs: 6, beamWidth: 8 });
          int6ScoreSum += int6.score;
        }
      }

      avgMsByTier[tier] = totalMs / totalCount;
      meanInt6ScoreByTier[tier] = int6ScoreSum / totalCount;
      expect(avgMsByTier[tier], `${tier} avg generation latency`).toBeLessThan(15);
    }

    // Difficulty separation: Standard easiest to approximate in 6 dabs, Hard harder, Impossible hardest
    expect(meanInt6ScoreByTier.hard).toBeLessThan(meanInt6ScoreByTier.standard);
    expect(meanInt6ScoreByTier.impossible).toBeLessThan(meanInt6ScoreByTier.hard);

    // Impossible 'all' must span dark, mid, and light targets instead of clustering in pastels
    const impAllL = Array.from({ length: 18 }, (_, idx) =>
      generateTargetColor({ seed: 91001 + idx * 197, vibe: 'all', difficulty: 'impossible' }).oklch[0],
    );
    expect(impAllL.some((L) => L < 0.52)).toBe(true);
    expect(impAllL.some((L) => L >= 0.5 && L <= 0.71)).toBe(true);
    expect(impAllL.some((L) => L > 0.69)).toBe(true);

    console.info(
      `[Difficulty Benchmark] 3 tiers x 9 vibes (${samplesPerVibe}/vibe) | ` +
        `avgMs: std=${avgMsByTier.standard.toFixed(2)} hard=${avgMsByTier.hard.toFixed(2)} imp=${avgMsByTier.impossible.toFixed(2)} | ` +
        `int6MeanScore: std=${meanInt6ScoreByTier.standard.toFixed(1)}% hard=${meanInt6ScoreByTier.hard.toFixed(1)}% imp=${meanInt6ScoreByTier.impossible.toFixed(1)}%`,
    );
  });
});
