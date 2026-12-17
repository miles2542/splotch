import type spectral from 'spectral.js';
import {
  MAX_CLASSIC_VOLUME,
  PIGMENT_COUNT,
  PIGMENT_IDS,
  arrayToAmounts,
  type PigmentAmounts,
} from './pigments';
import {
  PIGMENT_KS,
  PIGMENT_WEIGHTS,
  SPECTRAL_BANDS,
  colorToSpectral,
  mixFactorsFastXYZ,
  mixPigments,
} from './mix';
import {
  ciede2000,
  colorToOKLCh,
  scoreFromDeltaE,
  xyzToLab,
  type LabTuple,
  type OKLChTuple,
} from './perceptual';

export interface SolverOptions {
  readonly maxDabs?: number;
  readonly beamWidth?: number;
  readonly simplicityToleranceDeltaE?: number;
}

export interface SolverResult {
  readonly amounts: PigmentAmounts;
  readonly counts: readonly number[];
  readonly totalDabs: number;
  readonly distinctPigments: number;
  readonly hex: string;
  readonly deltaE: number;
  readonly score: number;
  readonly elapsedMs: number;
  readonly color: spectral.Color;
}

// Precompute 9x9 Gram matrix G = K * K^T and Lipschitz constant for Stage 1 PGD.
const GRAM = new Float64Array(PIGMENT_COUNT * PIGMENT_COUNT);
let PGD_STEP_SIZE = 1e-4;

{
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    for (let j = i; j < PIGMENT_COUNT; j++) {
      let dot = 0;
      const offI = i * SPECTRAL_BANDS;
      const offJ = j * SPECTRAL_BANDS;
      for (let b = 0; b < SPECTRAL_BANDS; b++) {
        dot += PIGMENT_KS[offI + b] * PIGMENT_KS[offJ + b];
      }
      GRAM[i * PIGMENT_COUNT + j] = dot;
      GRAM[j * PIGMENT_COUNT + i] = dot;
    }
  }
  // Power iteration for largest eigenvalue of 2 * GRAM -> exact Lipschitz constant.
  const v = new Float64Array(PIGMENT_COUNT).fill(1 / Math.sqrt(PIGMENT_COUNT));
  const next = new Float64Array(PIGMENT_COUNT);
  let lambdaMax = 1;
  for (let iter = 0; iter < 20; iter++) {
    let normSq = 0;
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      let sum = 0;
      const row = i * PIGMENT_COUNT;
      for (let j = 0; j < PIGMENT_COUNT; j++) {
        sum += GRAM[row + j] * v[j];
      }
      next[i] = sum;
      normSq += sum * sum;
    }
    lambdaMax = Math.sqrt(normSq) || 1;
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      v[i] = next[i] / lambdaMax;
    }
  }
  PGD_STEP_SIZE = 0.95 / (2 * lambdaMax);
}

/** Exact Euclidean projection onto the probability simplex (Duchi et al. 2008). */
function projectOntoSimplex(v: Float64Array, out: Float64Array): void {
  const sorted = Array.from(v).sort((a, b) => b - a);
  let cumSum = 0;
  let rho = 0;
  for (let i = 0; i < sorted.length; i++) {
    cumSum += sorted[i];
    if (sorted[i] - (cumSum - 1) / (i + 1) > 0) {
      rho = i;
    }
  }
  let sumTop = 0;
  for (let i = 0; i <= rho; i++) sumTop += sorted[i];
  const theta = (sumTop - 1) / (rho + 1);
  for (let i = 0; i < v.length; i++) {
    out[i] = Math.max(0, v[i] - theta);
  }
}

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function canonicalKey(counts: ArrayLike<number>): string {
  let g = 0;
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    const c = counts[i];
    if (c > 0) {
      g = g === 0 ? c : gcd(g, c);
      if (g === 1) break;
    }
  }
  if (g <= 1) {
    return `${counts[0]},${counts[1]},${counts[2]},${counts[3]},${counts[4]},${counts[5]},${counts[6]},${counts[7]},${counts[8]}`;
  }
  return `${counts[0] / g},${counts[1] / g},${counts[2] / g},${counts[3] / g},${counts[4] / g},${counts[5] / g},${counts[6] / g},${counts[7] / g},${counts[8] / g}`;
}

function countDistinct(counts: ArrayLike<number>): number {
  let d = 0;
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    if (counts[i] > 0) d++;
  }
  return d;
}

function sumCounts(counts: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < PIGMENT_COUNT; i++) s += counts[i];
  return s;
}

function reduceCounts(counts: Uint8Array): Uint8Array {
  let g = 0;
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    if (counts[i] > 0) {
      g = g === 0 ? counts[i] : gcd(g, counts[i]);
      if (g === 1) return counts;
    }
  }
  if (g <= 1) return counts;
  const out = new Uint8Array(PIGMENT_COUNT);
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    out[i] = counts[i] / g;
  }
  return out;
}

/** Largest-Remainder (Hamilton) apportionment of continuous ratios into N integer dabs. */
function hamiltonApportion(ratios: Float64Array, totalDabs: number): Uint8Array {
  const counts = new Uint8Array(PIGMENT_COUNT);
  const remainders: { idx: number; rem: number }[] = [];
  let assigned = 0;

  for (let i = 0; i < PIGMENT_COUNT; i++) {
    const exact = ratios[i] * totalDabs;
    const floored = Math.floor(exact);
    counts[i] = floored;
    assigned += floored;
    remainders.push({ idx: i, rem: exact - floored });
  }

  remainders.sort((a, b) => b.rem - a.rem);
  let remaining = totalDabs - assigned;
  for (let i = 0; i < remaining && i < remainders.length; i++) {
    counts[remainders[i].idx] += 1;
  }
  return counts;
}

interface Candidate {
  counts: Uint8Array;
  deltaE: number;
  distinct: number;
  total: number;
}

const _tmpXYZ: [number, number, number] = [0, 0, 0];
const _tmpLab: LabTuple = [0, 0, 0];

function evaluateCountsFast(counts: ArrayLike<number>, targetLab: LabTuple): number {
  const xyz = mixFactorsFastXYZ(counts, _tmpXYZ);
  if (!xyz) return Number.POSITIVE_INFINITY;
  xyzToLab(xyz, _tmpLab);
  return ciede2000(_tmpLab, targetLab);
}

/** Stage 1: Continuous K/S Simplex-NNLS -> Hamilton rounded seeds for k = 1..maxDabs. */
function computeSimplexSeeds(targetColor: spectral.Color, maxDabs: number): Uint8Array[] {
  const ksTarget = targetColor.KS;
  const rhs = new Float64Array(PIGMENT_COUNT);
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    let dot = 0;
    const off = i * SPECTRAL_BANDS;
    for (let b = 0; b < SPECTRAL_BANDS; b++) {
      dot += PIGMENT_KS[off + b] * ksTarget[b];
    }
    rhs[i] = dot;
  }

  const alpha = new Float64Array(PIGMENT_COUNT).fill(1 / PIGMENT_COUNT);
  const y = new Float64Array(alpha);
  const prevAlpha = new Float64Array(alpha);
  const candidate = new Float64Array(PIGMENT_COUNT);

  // 50 iterations of FISTA (Nesterov-accelerated PGD) on the 9-simplex
  // for fast convergence across ill-conditioned white-vs-black K/S spectra.
  let t = 1;
  for (let iter = 0; iter < 50; iter++) {
    prevAlpha.set(alpha);
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      let gY = 0;
      const row = i * PIGMENT_COUNT;
      for (let j = 0; j < PIGMENT_COUNT; j++) {
        gY += GRAM[row + j] * y[j];
      }
      const grad = 2 * (gY - rhs[i]);
      candidate[i] = y[i] - PGD_STEP_SIZE * grad;
    }
    projectOntoSimplex(candidate, alpha);
    const tNext = 0.5 * (1 + Math.sqrt(1 + 4 * t * t));
    const momentum = (t - 1) / tNext;
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      y[i] = alpha[i] + momentum * (alpha[i] - prevAlpha[i]);
    }
    t = tNext;
  }

  // Invert spectral.js quadratic weighting: alpha_i proportional to c_i^2 * w_i
  const rawVolumes = new Float64Array(PIGMENT_COUNT);
  let sumVol = 0;
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    if (alpha[i] > 1e-10) {
      const vol = Math.sqrt(alpha[i] / PIGMENT_WEIGHTS[i]);
      rawVolumes[i] = vol;
      sumVol += vol;
    }
  }
  if (sumVol > 0) {
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      rawVolumes[i] /= sumVol;
    }
  }

  const seeds: Uint8Array[] = [];
  for (let n = 1; n <= maxDabs; n++) {
    seeds.push(hamiltonApportion(rawVolumes, n));
  }
  return seeds;
}

/**
 * Fast (<20ms) 3-stage hybrid optimal <=10-dab recipe solver.
 * Stage 1: Continuous K/S Simplex-NNLS seeds.
 * Stage 2: Forward Beam Search (k = 1..maxDabs) with GCD deduplication.
 * Stage 3: 1-dab swap & reduction polish + simplicity tie-breaker.
 * Final winning recipe is always verified through spectral.mix().
 */
export function solveRecipe(
  target: string | spectral.Color,
  options: SolverOptions = {},
): SolverResult {
  const t0 = performance.now();
  const rawMaxDabs = options.maxDabs ?? MAX_CLASSIC_VOLUME;
  const maxDabs = Math.max(
    1,
    Math.min(20, Number.isFinite(rawMaxDabs) ? Math.floor(rawMaxDabs) : MAX_CLASSIC_VOLUME),
  );
  const rawBeamWidth = options.beamWidth ?? 12;
  const beamWidth = Math.max(4, Number.isFinite(rawBeamWidth) ? Math.floor(rawBeamWidth) : 12);
  const simplicityTol =
    options.simplicityToleranceDeltaE !== undefined && Number.isFinite(options.simplicityToleranceDeltaE)
      ? Math.max(0, options.simplicityToleranceDeltaE)
      : 0.15;

  const targetColor = colorToSpectral(target);
  const targetLab = xyzToLab(targetColor.XYZ);

  // Stage 1: Continuous K/S Simplex-NNLS seeds
  const seeds = computeSimplexSeeds(targetColor, maxDabs);

  // Stage 2: Forward Beam Search over k = 1..maxDabs
  // globalSeen caches deltaE by reduced canonical ratio; per-layer exactKeys
  // keep scaled multiples (e.g. [2,0,..] -> [9,0,..]) expandable to reach high-ratio pastels/darks.
  const globalSeen = new Map<string, Candidate>();
  let beam: Candidate[] = [];

  const registerCandidate = (
    counts: Uint8Array,
    targetList: Candidate[],
    layerExactSeen: Set<string>,
  ) => {
    const exactKey = `${counts[0]},${counts[1]},${counts[2]},${counts[3]},${counts[4]},${counts[5]},${counts[6]},${counts[7]},${counts[8]}`;
    if (layerExactSeen.has(exactKey)) return;
    layerExactSeen.add(exactKey);

    const key = canonicalKey(counts);
    const existing = globalSeen.get(key);
    const total = sumCounts(counts);
    let deltaE: number;
    if (existing) {
      deltaE = existing.deltaE;
      if (total < existing.total) {
        existing.counts = new Uint8Array(counts);
        existing.total = total;
      }
      targetList.push({
        counts: new Uint8Array(counts),
        deltaE,
        distinct: existing.distinct,
        total,
      });
      return;
    }
    deltaE = evaluateCountsFast(counts, targetLab);
    const cand: Candidate = {
      counts: new Uint8Array(counts),
      deltaE,
      distinct: countDistinct(counts),
      total,
    };
    globalSeen.set(key, cand);
    targetList.push(cand);
  };

  // Depth k = 1: all 9 single pigments + seed[0]
  const depth1: Candidate[] = [];
  const depth1Exact = new Set<string>();
  for (let p = 0; p < PIGMENT_COUNT; p++) {
    const c = new Uint8Array(PIGMENT_COUNT);
    c[p] = 1;
    registerCandidate(c, depth1, depth1Exact);
  }
  if (seeds[0]) registerCandidate(seeds[0], depth1, depth1Exact);
  depth1.sort((a, b) => a.deltaE - b.deltaE);
  beam = depth1.slice(0, beamWidth);

  for (let k = 2; k <= maxDabs; k++) {
    const nextLayer: Candidate[] = [];
    const layerExact = new Set<string>();
    for (let bi = 0; bi < beam.length; bi++) {
      const parent = beam[bi].counts;
      for (let p = 0; p < PIGMENT_COUNT; p++) {
        const nextCounts = new Uint8Array(parent);
        nextCounts[p] += 1;
        registerCandidate(nextCounts, nextLayer, layerExact);
      }
    }
    const seed = seeds[k - 1];
    if (seed) {
      registerCandidate(seed, nextLayer, layerExact);
    }
    nextLayer.sort((a, b) => a.deltaE - b.deltaE);
    beam = nextLayer.slice(0, beamWidth);
  }

  // Gather top 3 distinct recipes across all depths for Stage 3 polish
  const allCandidates = Array.from(globalSeen.values());
  allCandidates.sort((a, b) => a.deltaE - b.deltaE);
  const topSeeds = allCandidates.slice(0, 3);

  // Stage 3: 1-dab swap, addition, & removal polish
  const polished: Candidate[] = [];
  for (const seed of topSeeds) {
    let best: Candidate = {
      counts: new Uint8Array(seed.counts),
      deltaE: seed.deltaE,
      distinct: seed.distinct,
      total: seed.total,
    };

    let improved = true;
    let passes = 0;
    while (improved && passes < 4) {
      improved = false;
      passes++;
      const base = best.counts;
      const baseTotal = best.total;

      // 1-dab swaps (-1 of a, +1 of b)
      for (let a = 0; a < PIGMENT_COUNT; a++) {
        if (base[a] === 0) continue;
        for (let b = 0; b < PIGMENT_COUNT; b++) {
          if (a === b) continue;
          const trial = new Uint8Array(base);
          trial[a] -= 1;
          trial[b] += 1;
          const dE = evaluateCountsFast(trial, targetLab);
          if (dE < best.deltaE - 1e-4) {
            best = {
              counts: trial,
              deltaE: dE,
              distinct: countDistinct(trial),
              total: baseTotal,
            };
            improved = true;
          }
        }
      }

      // -1 dab removal (strictly simpler if it improves or stays within tie-break)
      if (baseTotal > 1) {
        for (let a = 0; a < PIGMENT_COUNT; a++) {
          if (base[a] === 0) continue;
          const trial = new Uint8Array(base);
          trial[a] -= 1;
          const dE = evaluateCountsFast(trial, targetLab);
          if (dE < best.deltaE - 1e-4) {
            best = {
              counts: trial,
              deltaE: dE,
              distinct: countDistinct(trial),
              total: baseTotal - 1,
            };
            improved = true;
          }
        }
      }

      // +1 dab addition if under maxDabs
      if (baseTotal < maxDabs) {
        for (let b = 0; b < PIGMENT_COUNT; b++) {
          const trial = new Uint8Array(base);
          trial[b] += 1;
          const dE = evaluateCountsFast(trial, targetLab);
          if (dE < best.deltaE - 1e-4) {
            best = {
              counts: trial,
              deltaE: dE,
              distinct: countDistinct(trial),
              total: baseTotal + 1,
            };
            improved = true;
          }
        }
      }
    }

    // Reduce common GCD factors so e.g. [2, 2] becomes [1, 1]
    const reduced = reduceCounts(best.counts);
    polished.push({
      counts: reduced,
      deltaE: best.deltaE,
      distinct: countDistinct(reduced),
      total: sumCounts(reduced),
    });
  }

  // Merge polished results with top candidates for simplicity tie-breaker
  const pool = [...polished, ...allCandidates.slice(0, 12)].map((c) => {
    const reduced = reduceCounts(c.counts);
    return {
      counts: reduced,
      deltaE: c.deltaE,
      distinct: countDistinct(reduced),
      total: sumCounts(reduced),
    };
  });

  let minDeltaE = Number.POSITIVE_INFINITY;
  for (const c of pool) {
    if (c.deltaE < minDeltaE) minDeltaE = c.deltaE;
  }

  // Simplicity Tie-Breaker: within 0.15 dE00 of best, prefer fewer distinct pigments, then fewer total dabs
  const finalists = pool.filter((c) => c.deltaE <= minDeltaE + simplicityTol);
  finalists.sort((a, b) => {
    if (a.distinct !== b.distinct) return a.distinct - b.distinct;
    if (a.total !== b.total) return a.total - b.total;
    return a.deltaE - b.deltaE;
  });

  const winner = finalists[0] ?? pool[0];
  const amounts = arrayToAmounts(winner.counts);

  // Final verification through canonical spectral.mix(), matching player scoring parity:
  // when target is a hex string, score the quantized hex output so identical recipes always produce === score/deltaE.
  const canonicalColor = mixPigments(amounts)!;
  const canonicalHex = canonicalColor.toString({ format: 'hex', method: 'map' });
  const verifiedLab =
    typeof target === 'string'
      ? xyzToLab(colorToSpectral(canonicalHex).XYZ)
      : xyzToLab(canonicalColor.XYZ);
  const verifiedDeltaE = ciede2000(verifiedLab, targetLab);
  const elapsedMs = performance.now() - t0;

  return {
    amounts,
    counts: Array.from(winner.counts),
    totalDabs: winner.total,
    distinctPigments: winner.distinct,
    hex: canonicalHex,
    deltaE: verifiedDeltaE,
    score: scoreFromDeltaE(verifiedDeltaE),
    elapsedMs,
    color: canonicalColor,
  };
}

/** Mulberry32 deterministic PRNG for reproducible target generation & daily challenges. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface TargetGenerationOptions {
  readonly seed?: number;
  readonly minDabs?: number;
  readonly maxDabs?: number;
  readonly minPigments?: number;
  readonly maxPigments?: number;
  readonly minLightness?: number;
  readonly maxLightness?: number;
  readonly targetHueRange?: readonly [number, number];
}

export interface GeneratedTarget {
  readonly hex: string;
  readonly recipe: PigmentAmounts;
  readonly totalDabs: number;
  readonly distinctPigments: number;
  readonly oklch: OKLChTuple;
  readonly color: spectral.Color;
}

function isHueInRange(hue: number, range: readonly [number, number]): boolean {
  const h = ((hue % 360) + 360) % 360;
  const start = ((range[0] % 360) + 360) % 360;
  const end = ((range[1] % 360) + 360) % 360;
  if (start <= end) return h >= start && h <= end;
  return h >= start || h <= end;
}

/**
 * Generates a reachable target color guaranteed to be mixable in <= maxDabs
 * using 2..4 distinct pigments, avoiding near-black/near-white extremes.
 */
export function generateTargetColor(options: TargetGenerationOptions = {}): GeneratedTarget {
  const rng = options.seed !== undefined ? createRng(options.seed) : Math.random;
  const minDabs = Math.max(2, options.minDabs ?? 3);
  const maxDabs = Math.min(MAX_CLASSIC_VOLUME, Math.max(minDabs, options.maxDabs ?? 8));
  const minPigments = Math.max(2, options.minPigments ?? 2);
  const maxPigments = Math.min(4, Math.max(minPigments, options.maxPigments ?? 4));
  const minL = options.minLightness ?? 0.28;
  const maxL = options.maxLightness ?? 0.9;

  // Chromatic pigment indices (exclude pure white=0 and black=1 from being the only pigments)
  const chromaticIndices = [2, 3, 4, 5, 6, 7, 8];
  let fallback: GeneratedTarget | null = null;

  for (let attempt = 0; attempt < 80; attempt++) {
    const numPigments = minPigments + Math.floor(rng() * (maxPigments - minPigments + 1));
    const totalDabs = Math.max(numPigments, minDabs + Math.floor(rng() * (maxDabs - minDabs + 1)));

    // Pick at least 1 chromatic pigment, then remaining distinct pigments from full palette
    const chosen = new Set<number>();
    chosen.add(chromaticIndices[Math.floor(rng() * chromaticIndices.length)]);
    while (chosen.size < numPigments) {
      chosen.add(Math.floor(rng() * PIGMENT_COUNT));
    }

    const chosenList = Array.from(chosen);
    const counts = new Uint8Array(PIGMENT_COUNT);
    for (const idx of chosenList) counts[idx] = 1;
    let remaining = totalDabs - chosenList.length;
    while (remaining > 0) {
      const idx = chosenList[Math.floor(rng() * chosenList.length)];
      counts[idx] += 1;
      remaining--;
    }

    const reduced = reduceCounts(counts);
    const recipe = arrayToAmounts(reduced);
    const color = mixPigments(recipe)!;
    const oklch = colorToOKLCh(color);
    const result: GeneratedTarget = {
      hex: color.toString({ format: 'hex', method: 'map' }),
      recipe,
      totalDabs: sumCounts(reduced),
      distinctPigments: countDistinct(reduced),
      oklch,
      color,
    };

    fallback = result;

    if (oklch[0] < minL || oklch[0] > maxL) continue;
    if (options.targetHueRange) {
      if (oklch[1] < 0.035 || !isHueInRange(oklch[2], options.targetHueRange)) continue;
    }
    return result;
  }

  return fallback!;
}

/**
 * Generates a visually varied batch of reachable targets stratified across hue sectors
 * and lightness bands so consecutive rounds never feel repetitive.
 */
export function generateTargetBatch(
  count: number,
  options: { seed?: number; maxDabs?: number } = {},
): GeneratedTarget[] {
  const baseSeed = options.seed ?? Math.floor(Math.random() * 1_000_000_000);
  const rng = createRng(baseSeed);
  const results: GeneratedTarget[] = [];

  // Divide the hue wheel into equal sectors and shuffle their order
  const sectorCount = Math.max(count, 6);
  const sectorWidth = 360 / sectorCount;
  const sectors = Array.from({ length: sectorCount }, (_, i) => i);
  for (let i = sectors.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [sectors[i], sectors[j]] = [sectors[j], sectors[i]];
  }

  const lightnessBands: readonly [number, number][] = [
    [0.32, 0.55],
    [0.52, 0.75],
    [0.72, 0.9],
  ];

  for (let i = 0; i < count; i++) {
    const sector = sectors[i % sectorCount];
    const startHue = sector * sectorWidth;
    const endHue = startHue + sectorWidth;
    const [minL, maxL] = lightnessBands[i % lightnessBands.length];
    const target = generateTargetColor({
      seed: baseSeed + (i + 1) * 7919,
      maxDabs: options.maxDabs ?? 8,
      minLightness: minL,
      maxLightness: maxL,
      targetHueRange: [startHue, endHue],
    });
    results.push(target);
  }

  return results;
}

export { PIGMENT_IDS };
