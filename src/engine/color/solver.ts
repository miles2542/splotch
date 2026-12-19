import type spectral from 'spectral.js';
import {
  MAX_CLASSIC_VOLUME,
  MIN_TOSS_VOLUME,
  PIGMENT_COUNT,
  PIGMENT_IDS,
  VOLUME_EPSILON,
  arrayToAmounts,
  type PigmentAmounts,
  type PigmentId,
  type SlabAction,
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
  xyzToOKLCh,
  type LabTuple,
  type OKLChTuple,
} from './perceptual';

export interface SolverOptions {
  readonly maxDabs?: number;
  readonly beamWidth?: number;
  readonly simplicityToleranceDeltaE?: number;
  readonly knownRecipe?: Readonly<PigmentAmounts>;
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

/**
 * Converts an integer or quarter-dab (0.25/0.5/0.75) recipe into an exact, playable
 * sequence of ADD_DAB and TOSS_HALF actions respecting MAX_CLASSIC_VOLUME and MIN_TOSS_VOLUME.
 */
export function buildOptimalPlaySteps(amounts: Readonly<PigmentAmounts>): SlabAction[] {
  const quarters = new Int32Array(PIGMENT_COUNT);
  let hasQuarters = false;
  let hasHalves = false;

  for (let i = 0; i < PIGMENT_COUNT; i++) {
    const v = amounts[PIGMENT_IDS[i]] ?? 0;
    if (!Number.isFinite(v) || v <= 1e-4) continue;
    const q = Math.round(v * 4);
    quarters[i] = q;
    if (q % 2 === 1) hasQuarters = true;
    else if (q % 4 === 2) hasHalves = true;
  }

  const steps: SlabAction[] = [];
  const pushDabs = (idx: number, count: number) => {
    const pigmentId: PigmentId = PIGMENT_IDS[idx];
    for (let k = 0; k < count; k++) {
      steps.push({ type: 'ADD_DAB', pigmentId, delta: 1 });
    }
  };

  if (hasQuarters) {
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      if (quarters[i] % 2 === 1) pushDabs(i, 1);
    }
    steps.push({ type: 'TOSS_HALF' });
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      if (Math.floor((quarters[i] % 4) / 2) === 1) pushDabs(i, 1);
    }
    steps.push({ type: 'TOSS_HALF' });
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      const whole = Math.floor(quarters[i] / 4);
      if (whole > 0) pushDabs(i, whole);
    }
    return steps;
  }

  if (hasHalves) {
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      if (quarters[i] % 4 === 2) pushDabs(i, 1);
    }
    steps.push({ type: 'TOSS_HALF' });
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      const whole = Math.floor(quarters[i] / 4);
      if (whole > 0) pushDabs(i, whole);
    }
    return steps;
  }

  for (let i = 0; i < PIGMENT_COUNT; i++) {
    const whole = Math.floor(quarters[i] / 4);
    if (whole > 0) pushDabs(i, whole);
  }
  return steps;
}

export function isPlayableFractionalCounts(counts: ArrayLike<number>, maxDabs: number = MAX_CLASSIC_VOLUME): boolean {
  let vol = 0;
  let hasQuarters = false;
  let hasHalves = false;
  let qCount = 0;
  let hCount = 0;
  let wholeCount = 0;

  for (let i = 0; i < PIGMENT_COUNT; i++) {
    const v = counts[i];
    if (!Number.isFinite(v) || v < -VOLUME_EPSILON) return false;
    if (v <= 1e-6) continue;
    const q = Math.round(v * 4);
    if (Math.abs(v * 4 - q) > 1e-4) return false;
    vol += q * 0.25;
    if (q % 2 === 1) {
      hasQuarters = true;
      qCount += 1;
    }
    if (Math.floor((q % 4) / 2) === 1) {
      hasHalves = true;
      hCount += 1;
    }
    wholeCount += Math.floor(q / 4);
  }

  const minPreToss = MIN_TOSS_VOLUME * 2 - VOLUME_EPSILON;
  if (vol <= VOLUME_EPSILON || vol > maxDabs + VOLUME_EPSILON) return false;
  if (hasQuarters) {
    if (qCount < minPreToss || qCount > maxDabs) return false;
    const afterToss1 = qCount * 0.5 + hCount;
    if (afterToss1 < minPreToss || afterToss1 > maxDabs + VOLUME_EPSILON) {
      return false;
    }
    return afterToss1 * 0.5 + wholeCount <= maxDabs + VOLUME_EPSILON;
  }
  if (hasHalves) {
    if (hCount < minPreToss || hCount > maxDabs) return false;
    return hCount * 0.5 + wholeCount <= maxDabs + VOLUME_EPSILON;
  }
  return wholeCount <= maxDabs;
}

/**
 * Verifies a recipe is 100% playable under the exact engine rules (MAX_CLASSIC_VOLUME cap,
 * MIN_TOSS_VOLUME * 2 pre-toss guard matching canTossHalf(), and exact final pigment parity).
 */
export function isPlayableRecipe(
  amounts: Readonly<PigmentAmounts>,
  maxDabs: number = MAX_CLASSIC_VOLUME,
): { playable: boolean; tossCount: number } {
  const counts = new Float64Array(PIGMENT_COUNT);
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    counts[i] = amounts[PIGMENT_IDS[i]] ?? 0;
  }
  if (!isPlayableFractionalCounts(counts, maxDabs)) {
    return { playable: false, tossCount: 0 };
  }
  const steps = buildOptimalPlaySteps(amounts);
  const sim = new Float64Array(PIGMENT_COUNT);
  let tossCount = 0;
  const minPreToss = MIN_TOSS_VOLUME * 2 - VOLUME_EPSILON;
  const vol = () => {
    let s = 0;
    for (let i = 0; i < PIGMENT_COUNT; i++) s += sim[i];
    return s;
  };
  for (const step of steps) {
    if (step.type === 'ADD_DAB') {
      const idx = PIGMENT_IDS.indexOf(step.pigmentId);
      if (idx < 0 || vol() + step.delta > maxDabs + VOLUME_EPSILON) {
        return { playable: false, tossCount };
      }
      sim[idx] += step.delta;
    } else if (step.type === 'TOSS_HALF') {
      if (vol() < minPreToss) return { playable: false, tossCount };
      for (let i = 0; i < PIGMENT_COUNT; i++) sim[i] *= 0.5;
      tossCount++;
    }
  }
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    if (Math.abs(sim[i] - counts[i]) > 1e-4) {
      return { playable: false, tossCount };
    }
  }
  return { playable: true, tossCount };
}

/** Stage 1: Continuous K/S Simplex-NNLS -> Hamilton rounded seeds for k = 1..maxDabs. */
function computeSimplexSeeds(
  targetColor: spectral.Color,
  maxDabs: number,
): { seeds: Uint8Array[]; rawVolumes: Float64Array } {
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

  // Invert linear-mass concentration weighting: alpha_i proportional to c_i * w_i
  const rawVolumes = new Float64Array(PIGMENT_COUNT);
  let sumVol = 0;
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    if (alpha[i] > 1e-10) {
      const vol = alpha[i] / PIGMENT_WEIGHTS[i];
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
  return { seeds, rawVolumes };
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
  const rawBeamWidth = options.beamWidth ?? 24;
  const beamWidth = Math.max(4, Number.isFinite(rawBeamWidth) ? Math.floor(rawBeamWidth) : 24);
  const simplicityTol =
    options.simplicityToleranceDeltaE !== undefined && Number.isFinite(options.simplicityToleranceDeltaE)
      ? Math.max(0, options.simplicityToleranceDeltaE)
      : 0.15;

  const targetColor = colorToSpectral(target);
  const targetLab = xyzToLab(targetColor.XYZ);

  // Stage 1: Continuous K/S Simplex-NNLS seeds
  const { seeds, rawVolumes } = computeSimplexSeeds(targetColor, maxDabs);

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

  const intWinner = finalists[0] ?? pool[0];
  let winnerCounts: ArrayLike<number> = intWinner.counts;
  let winnerTotal = intWinner.total;
  let winnerDistinct = intWinner.distinct;

  // Stage 3b: Lightweight toss-half (0.5 / 0.25) fractional refinement when integer <=maxDabs leaves drift
  if (intWinner.deltaE > 0.35) {
    let bestFracCounts: Float64Array | null = null;
    let bestFracDeltaE = intWinner.deltaE - 0.25;
    let bestFracDistinct = intWinner.distinct;
    let bestFracTotal = intWinner.total;

    const tryFractional = (trial: Float64Array) => {
      if (!isPlayableFractionalCounts(trial, maxDabs)) return;
      const dist = countDistinct(trial);
      if (dist > 4) return;
      const dE = evaluateCountsFast(trial, targetLab);
      const tot = sumCounts(trial);
      if (
        dE < bestFracDeltaE - 1e-4 ||
        (Math.abs(dE - bestFracDeltaE) <= 0.12 && (dist < bestFracDistinct || (dist === bestFracDistinct && tot < bestFracTotal)))
      ) {
        bestFracCounts = new Float64Array(trial);
        bestFracDeltaE = dE;
        bestFracDistinct = dist;
        bestFracTotal = tot;
      }
    };

    const trial = new Float64Array(PIGMENT_COUNT);

    // 1) Continuous NNLS ratios quantized to 0.5-dab and 0.25-dab grids
    for (const scale of [2, 4]) {
      const maxUnits = Math.min(scale === 2 ? 20 : 32, maxDabs * scale);
      for (let units = scale + 1; units <= maxUnits; units++) {
        const apportioned = hamiltonApportion(rawVolumes, units);
        for (let i = 0; i < PIGMENT_COUNT; i++) {
          trial[i] = apportioned[i] / scale;
        }
        tryFractional(trial);
      }
    }

    // 2) Toss-half workflow around top integer winner: halve base (0.5x or 0.25x) + add dominant dabs
    for (const halfScale of [0.5, 0.25]) {
      for (let dom = 0; dom < PIGMENT_COUNT; dom++) {
        for (let add = 1; add <= 4; add++) {
          for (let j = 0; j < PIGMENT_COUNT; j++) {
            trial[j] = intWinner.counts[j] * halfScale;
          }
          trial[dom] += add;
          tryFractional(trial);
        }
      }
    }

    // 2b) Delicate micro-tint pairs (0.25/0.5 accent + 2..9 dominant base) when 1-2 pigment integer winner still has > 1.8 dE00 drift
    if (bestFracDeltaE > 1.8 && intWinner.distinct <= 2) {
      for (let base = 0; base < PIGMENT_COUNT; base++) {
        if (intWinner.counts[base] <= 0 && rawVolumes[base] < 0.35) continue;
        for (let acc = 0; acc < PIGMENT_COUNT; acc++) {
          if (acc === base) continue;
          for (const accAmt of [0.25, 0.5]) {
            for (let j = 0; j < PIGMENT_COUNT; j++) trial[j] = 0;
            trial[acc] = accAmt;
            const maxBase = Math.min(9, Math.floor(maxDabs - accAmt));
            for (let bAmt = 2; bAmt <= maxBase; bAmt++) {
              trial[base] = bAmt;
              tryFractional(trial);
            }
          }
        }
      }
    }

    // 3) 2-pass fractional coordinate polish (+/-0.25, +/-0.5, +/-1) on best candidate
    let polishBase = bestFracCounts ? new Float64Array(bestFracCounts) : Float64Array.from(intWinner.counts);
    let polishDeltaE = bestFracCounts ? bestFracDeltaE : intWinner.deltaE;
    const deltas = [-0.75, -0.5, -0.25, 0.25, 0.5, 1];
    for (let pass = 0; pass < 3 && polishDeltaE > 0.5; pass++) {
      let improved = false;
      for (let i = 0; i < PIGMENT_COUNT; i++) {
        for (const d of deltas) {
          const nextVal = Math.round((polishBase[i] + d) * 4) / 4;
          if (nextVal < 0) continue;
          for (let j = 0; j < PIGMENT_COUNT; j++) trial[j] = polishBase[j];
          trial[i] = nextVal;
          const prevBest = bestFracDeltaE;
          tryFractional(trial);
          if (bestFracCounts && bestFracDeltaE < prevBest - 1e-4) {
            polishBase = new Float64Array(bestFracCounts);
            polishDeltaE = bestFracDeltaE;
            improved = true;
          }
        }
      }
      if (!improved) break;
    }

    if (bestFracCounts) {
      winnerCounts = bestFracCounts;
      winnerTotal = Math.round(bestFracTotal * 100) / 100;
      winnerDistinct = bestFracDistinct;
    }
  }

  let amounts = arrayToAmounts(winnerCounts);

  // Final verification through canonical spectral.mix(), matching player scoring parity:
  // when target is a hex string, score the quantized hex output so identical recipes always produce === score/deltaE.
  let canonicalColor = mixPigments(amounts)!;
  let canonicalHex = canonicalColor.toString({ format: 'hex', method: 'map' });
  let verifiedLab =
    typeof target === 'string'
      ? xyzToLab(colorToSpectral(canonicalHex).XYZ)
      : xyzToLab(canonicalColor.XYZ);
  let verifiedDeltaE = ciede2000(verifiedLab, targetLab);

  // If a known generating recipe was supplied and is verified playable under the exact engine rules,
  // include it as a candidate so Optimal is guaranteed 100.0% (deltaE = 0.00) on generated targets.
  if (options.knownRecipe && isPlayableRecipe(options.knownRecipe, maxDabs).playable) {
    const knownColor = mixPigments(options.knownRecipe);
    if (knownColor) {
      const knownHex = knownColor.toString({ format: 'hex', method: 'map' });
      const knownLab =
        typeof target === 'string'
          ? xyzToLab(colorToSpectral(knownHex).XYZ)
          : xyzToLab(knownColor.XYZ);
      const knownDeltaE = ciede2000(knownLab, targetLab);
      const knownCounts = new Float64Array(PIGMENT_COUNT);
      for (let i = 0; i < PIGMENT_COUNT; i++) {
        knownCounts[i] = options.knownRecipe[PIGMENT_IDS[i]] ?? 0;
      }
      const knownDistinct = countDistinct(knownCounts);
      const knownTotal = Math.round(sumCounts(knownCounts) * 100) / 100;

      const strictlyMoreAccurate = knownDeltaE < verifiedDeltaE - 1e-6;
      const tiedAndSimpler =
        Math.abs(knownDeltaE - verifiedDeltaE) <= 1e-6 &&
        (knownDistinct < winnerDistinct ||
          (knownDistinct === winnerDistinct && knownTotal < winnerTotal));

      if (strictlyMoreAccurate || tiedAndSimpler) {
        winnerCounts = knownCounts;
        winnerTotal = knownTotal;
        winnerDistinct = knownDistinct;
        amounts = arrayToAmounts(knownCounts);
        canonicalColor = knownColor;
        canonicalHex = knownHex;
        verifiedLab = knownLab;
        verifiedDeltaE = knownDeltaE;
      }
    }
  }

  const elapsedMs = performance.now() - t0;

  return {
    amounts,
    counts: Array.from(winnerCounts),
    totalDabs: winnerTotal,
    distinctPigments: winnerDistinct,
    hex: canonicalHex,
    deltaE: verifiedDeltaE,
    score: scoreFromDeltaE(verifiedDeltaE),
    elapsedMs,
    color: canonicalColor,
  };
}

export const solveOptimalRecipe = solveRecipe;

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

export type StudioVibe =
  | 'all'
  | 'spring'
  | 'summer'
  | 'autumn'
  | 'winter'
  | 'pastels'
  | 'ceramic'
  | 'botanical'
  | 'nocturne';

export type StudioVibeGroup = 'all' | 'seasons' | 'collections';

export interface StudioVibeDef {
  readonly id: StudioVibe;
  readonly label: string;
  readonly subtitle: string;
  readonly group: StudioVibeGroup;
  readonly dots: readonly [string, string, string, string];
}

export const STUDIO_VIBES: readonly StudioVibeDef[] = [
  {
    id: 'all',
    label: 'All Studio',
    subtitle: 'Full balanced pigment spectrum',
    group: 'all',
    dots: ['#E25B4A', '#4B7F52', '#3B6BA5', '#D6A44C'],
  },
  {
    id: 'spring',
    label: 'Spring',
    subtitle: 'Warm, clear & sunlit',
    group: 'seasons',
    dots: ['#F07D62', '#F2B857', '#7BB761', '#F4E3B4'],
  },
  {
    id: 'summer',
    label: 'Summer',
    subtitle: 'Cool, soft & misty',
    group: 'seasons',
    dots: ['#97B5CE', '#C48A9B', '#A59BC0', '#96B2A3'],
  },
  {
    id: 'autumn',
    label: 'Autumn',
    subtitle: 'Warm, earthy & spiced',
    group: 'seasons',
    dots: ['#C25B3B', '#C9963B', '#6E7438', '#7C4249'],
  },
  {
    id: 'winter',
    label: 'Winter',
    subtitle: 'Cool, crisp & vivid',
    group: 'seasons',
    dots: ['#1F4E9E', '#B3244A', '#1E7A5C', '#343A46'],
  },
  {
    id: 'pastels',
    label: 'Impressionist Pastels',
    subtitle: 'Airy tints & delicate washes',
    group: 'collections',
    dots: ['#EAC6D3', '#C5DDD6', '#F1DEB5', '#C7C9E2'],
  },
  {
    id: 'ceramic',
    label: 'Ceramic & Earth',
    subtitle: 'Stoneware, clay & celadon',
    group: 'collections',
    dots: ['#B56E52', '#D8CBB8', '#8EA596', '#6D5141'],
  },
  {
    id: 'botanical',
    label: 'Botanical & Matcha',
    subtitle: 'Moss, matcha & pressed petals',
    group: 'collections',
    dots: ['#7C9658', '#4A6B47', '#9BB59E', '#D49A9A'],
  },
  {
    id: 'nocturne',
    label: 'Nocturne & Jewel',
    subtitle: 'Deep indigo, velvet & plum',
    group: 'collections',
    dots: ['#2B3459', '#6D233B', '#1F4E57', '#472D4F'],
  },
] as const;

export const STUDIO_VIBE_BY_ID: Readonly<Record<StudioVibe, StudioVibeDef>> = Object.fromEntries(
  STUDIO_VIBES.map((v) => [v.id, v]),
) as Record<StudioVibe, StudioVibeDef>;

export function isStudioVibe(value: unknown): value is StudioVibe {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(STUDIO_VIBE_BY_ID, value);
}

interface VibeConstraint {
  readonly minL: number;
  readonly maxL: number;
  readonly minC: number;
  readonly maxC: number;
  readonly hueRanges?: readonly (readonly [number, number])[];
  readonly fractionalChance: number;
  readonly preferredPigments: readonly number[];
  readonly bodyPigments: readonly number[];
  readonly customAccept?: (oklch: OKLChTuple) => boolean;
}

const VIBE_CONSTRAINTS: Readonly<Record<StudioVibe, VibeConstraint>> = {
  all: {
    minL: 0.28,
    maxL: 0.9,
    minC: 0.015,
    maxC: 0.32,
    fractionalChance: 0.38,
    preferredPigments: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    bodyPigments: [0, 2, 3, 4, 5, 6, 7, 8],
  },
  spring: {
    minL: 0.62,
    maxL: 0.9,
    minC: 0.075,
    maxC: 0.28,
    hueRanges: [
      [15, 162],
      [345, 360],
    ],
    fractionalChance: 0.42,
    preferredPigments: [0, 2, 3, 4, 5, 7],
    bodyPigments: [0, 2, 4, 3],
  },
  summer: {
    minL: 0.58,
    maxL: 0.86,
    minC: 0.025,
    maxC: 0.125,
    hueRanges: [[145, 358]],
    fractionalChance: 0.58,
    preferredPigments: [0, 5, 6, 7, 1, 2],
    bodyPigments: [0, 0, 6, 5, 7],
  },
  autumn: {
    minL: 0.34,
    maxL: 0.68,
    minC: 0.045,
    maxC: 0.18,
    hueRanges: [
      [12, 138],
      [330, 360],
    ],
    fractionalChance: 0.35,
    preferredPigments: [3, 4, 8, 2, 5, 7, 0],
    bodyPigments: [3, 8, 4, 2],
  },
  winter: {
    minL: 0.24,
    maxL: 0.88,
    minC: 0.015,
    maxC: 0.3,
    hueRanges: [
      [145, 360],
      [0, 25],
    ],
    fractionalChance: 0.32,
    preferredPigments: [6, 7, 5, 4, 1, 0, 2],
    bodyPigments: [6, 7, 5, 1, 0],
    customAccept: ([L, C, H]) => {
      const coolOrCrimson = isHueInRange(H, [145, 360]) || isHueInRange(H, [0, 25]);
      const vividJewel = L >= 0.26 && L <= 0.68 && C >= 0.1 && coolOrCrimson;
      const icyTint = L >= 0.76 && L <= 0.9 && C >= 0.02 && C <= 0.085 && isHueInRange(H, [185, 320]);
      const crispCharcoal = L >= 0.22 && L <= 0.35 && C <= 0.045;
      return vividJewel || icyTint || crispCharcoal;
    },
  },
  pastels: {
    minL: 0.74,
    maxL: 0.92,
    minC: 0.022,
    maxC: 0.115,
    fractionalChance: 0.78,
    preferredPigments: [0, 2, 3, 4, 5, 6, 7],
    bodyPigments: [0, 0, 0, 0, 2, 3],
  },
  ceramic: {
    minL: 0.38,
    maxL: 0.84,
    minC: 0.015,
    maxC: 0.105,
    hueRanges: [[20, 195]],
    fractionalChance: 0.5,
    preferredPigments: [0, 3, 8, 4, 7, 1, 2],
    bodyPigments: [0, 3, 8],
  },
  botanical: {
    minL: 0.38,
    maxL: 0.8,
    minC: 0.035,
    maxC: 0.16,
    hueRanges: [
      [92, 185],
      [335, 360],
      [0, 28],
    ],
    fractionalChance: 0.48,
    preferredPigments: [2, 3, 7, 6, 0, 8, 5],
    bodyPigments: [2, 3, 0, 7],
  },
  nocturne: {
    minL: 0.22,
    maxL: 0.48,
    minC: 0.04,
    maxC: 0.19,
    hueRanges: [
      [165, 360],
      [0, 25],
    ],
    fractionalChance: 0.35,
    preferredPigments: [6, 7, 5, 4, 1, 8],
    bodyPigments: [6, 7, 5, 1, 8],
  },
};

export type EndlessDifficulty = 'standard' | 'hard' | 'impossible';

export interface EndlessDifficultyDef {
  readonly id: EndlessDifficulty;
  readonly label: string;
  readonly shortLabel: string;
}

export const ENDLESS_DIFFICULTIES: readonly EndlessDifficultyDef[] = [
  { id: 'standard', label: 'Standard', shortLabel: 'Std' },
  { id: 'hard', label: 'Hard', shortLabel: 'Hard' },
  { id: 'impossible', label: 'Impossible', shortLabel: 'Imp' },
] as const;

export function isEndlessDifficulty(value: unknown): value is EndlessDifficulty {
  return value === 'standard' || value === 'hard' || value === 'impossible';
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
  readonly vibe?: StudioVibe;
  readonly difficulty?: EndlessDifficulty;
}

export interface GeneratedTarget {
  readonly hex: string;
  readonly recipe: PigmentAmounts;
  readonly totalDabs: number;
  readonly distinctPigments: number;
  readonly oklch: OKLChTuple;
  readonly color: spectral.Color;
  readonly isFractional?: boolean;
  readonly tossCount?: number;
  readonly vibe?: StudioVibe;
  readonly difficulty?: EndlessDifficulty;
}

function isHueInRange(hue: number, range: readonly [number, number]): boolean {
  const h = ((hue % 360) + 360) % 360;
  const start = ((range[0] % 360) + 360) % 360;
  const end = ((range[1] % 360) + 360) % 360;
  if (start <= end) return h >= start && h <= end;
  return h >= start || h <= end;
}

function isHueInAnyRange(
  hue: number,
  ranges: readonly (readonly [number, number])[],
): boolean {
  for (const r of ranges) {
    if (isHueInRange(hue, r)) return true;
  }
  return false;
}

function angularDistanceToRange(hue: number, range: readonly [number, number]): number {
  if (isHueInRange(hue, range)) return 0;
  const h = ((hue % 360) + 360) % 360;
  const s = ((range[0] % 360) + 360) % 360;
  const e = ((range[1] % 360) + 360) % 360;
  const d1 = Math.min(Math.abs(h - s), 360 - Math.abs(h - s));
  const d2 = Math.min(Math.abs(h - e), 360 - Math.abs(h - e));
  return Math.min(d1, d2);
}

function computeVibePenalty(
  oklch: OKLChTuple,
  minL: number,
  maxL: number,
  constraint: VibeConstraint,
  targetHueRange?: readonly [number, number],
): number {
  const [L, C, H] = oklch;
  let penalty = 0;
  if (L < minL) penalty += (minL - L) * 6;
  else if (L > maxL) penalty += (L - maxL) * 6;

  if (C < constraint.minC) penalty += (constraint.minC - C) * 8;
  else if (C > constraint.maxC) penalty += (C - constraint.maxC) * 8;

  if (targetHueRange) {
    if (C < 0.035) penalty += (0.035 - C) * 10;
    penalty += angularDistanceToRange(H, targetHueRange) / 45;
  } else if (constraint.hueRanges && constraint.hueRanges.length > 0 && C >= 0.015) {
    let bestHueDist = Number.POSITIVE_INFINITY;
    for (const r of constraint.hueRanges) {
      const d = angularDistanceToRange(H, r);
      if (d < bestHueDist) bestHueDist = d;
    }
    penalty += bestHueDist / 45;
  }
  return penalty;
}

// Lazy flat-typed 1- and 2-pigment LUT with fast L*/a*/b* bounding-box pruning
// for Hard & Impossible Endless difficulty screening (<15ms avg across all 9 Vibes).
let _twoPigLabs: Float64Array | null = null;
function getTwoPigLabs(): Float64Array {
  if (_twoPigLabs) return _twoPigLabs;
  const labs: number[] = [];
  const seen = new Set<string>();
  const xyz: [number, number, number] = [0, 0, 0];
  for (let a = 0; a < PIGMENT_COUNT; a++) {
    const c = new Uint8Array(PIGMENT_COUNT);
    c[a] = 1;
    mixFactorsFastXYZ(c, xyz);
    const l = xyzToLab(xyz);
    labs.push(l[0], l[1], l[2]);
  }
  for (let a = 0; a < PIGMENT_COUNT; a++) {
    for (let b = a + 1; b < PIGMENT_COUNT; b++) {
      for (let ca = 1; ca <= 9; ca++) {
        for (let cb = 1; cb <= 10 - ca; cb++) {
          const g = gcd(ca, cb);
          const ra = ca / g;
          const rb = cb / g;
          const key = `${a}:${ra},${b}:${rb}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const c = new Uint8Array(PIGMENT_COUNT);
          c[a] = ra;
          c[b] = rb;
          mixFactorsFastXYZ(c, xyz);
          const l = xyzToLab(xyz);
          labs.push(l[0], l[1], l[2]);
        }
      }
    }
  }
  _twoPigLabs = Float64Array.from(labs);
  return _twoPigLabs;
}

const _lutLab: LabTuple = [0, 0, 0];
function best2PigScoreFast(targetLab: LabTuple): number {
  const lut = getTwoPigLabs();
  const tL = targetLab[0];
  const ta = targetLab[1];
  const tb = targetLab[2];
  let bestDE = Number.POSITIVE_INFINITY;
  for (let i = 0; i < lut.length; i += 3) {
    const L = lut[i];
    if (Math.abs(L - tL) > 20) continue;
    const a = lut[i + 1];
    const b = lut[i + 2];
    const dE76Sq = (L - tL) ** 2 + (a - ta) ** 2 + (b - tb) ** 2;
    if (dE76Sq > 900 && bestDE < 15) continue;
    _lutLab[0] = L;
    _lutLab[1] = a;
    _lutLab[2] = b;
    const dE = ciede2000(_lutLab, targetLab);
    if (dE < bestDE) bestDE = dE;
  }
  return scoreFromDeltaE(bestDE);
}

function maxLeaveOneOutScore(counts: ArrayLike<number>, targetLab: LabTuple): number {
  let maxSc = 0;
  const trial = new Float64Array(PIGMENT_COUNT);
  for (let drop = 0; drop < PIGMENT_COUNT; drop++) {
    if (counts[drop] <= 1e-6) continue;
    for (let j = 0; j < PIGMENT_COUNT; j++) trial[j] = j === drop ? 0 : counts[j];
    const sc = scoreFromDeltaE(evaluateCountsFast(trial, targetLab));
    if (sc > maxSc) maxSc = sc;
  }
  return maxSc;
}

function fastIntBeamScore(targetLab: LabTuple, maxDabs: number, beamWidth = 6): number {
  interface BeamNode {
    counts: Uint8Array;
    dE: number;
  }
  let bestDE = Number.POSITIVE_INFINITY;
  let beam: BeamNode[] = [];
  for (let p = 0; p < PIGMENT_COUNT; p++) {
    const c = new Uint8Array(PIGMENT_COUNT);
    c[p] = 1;
    const dE = evaluateCountsFast(c, targetLab);
    if (dE < bestDE) bestDE = dE;
    beam.push({ counts: c, dE });
  }
  beam.sort((a, b) => a.dE - b.dE);
  beam = beam.slice(0, beamWidth);

  for (let k = 2; k <= maxDabs; k++) {
    const next: BeamNode[] = [];
    const seen = new Set<string>();
    for (let bi = 0; bi < beam.length; bi++) {
      const parent = beam[bi].counts;
      for (let p = 0; p < PIGMENT_COUNT; p++) {
        const nc = new Uint8Array(parent);
        nc[p]++;
        const key = `${nc[0]},${nc[1]},${nc[2]},${nc[3]},${nc[4]},${nc[5]},${nc[6]},${nc[7]},${nc[8]}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const dE = evaluateCountsFast(nc, targetLab);
        if (dE < bestDE) bestDE = dE;
        next.push({ counts: nc, dE });
      }
    }
    next.sort((a, b) => a.dE - b.dE);
    beam = next.slice(0, beamWidth);
  }
  return scoreFromDeltaE(bestDE);
}

function sampleHardCounts(vibe: StudioVibe, rng: () => number, maxDabs: number): Float64Array | null {
  const constraint = VIBE_CONSTRAINTS[vibe];
  const pool = constraint.preferredPigments;
  const c = new Float64Array(PIGMENT_COUNT);
  const wantFrac = rng() < 0.45;
  const nPig = rng() < 0.55 ? 3 : 4;

  const chosen: number[] = [];
  chosen.push(constraint.bodyPigments[Math.floor(rng() * constraint.bodyPigments.length)]);
  let guard = 0;
  while (chosen.length < nPig && guard++ < 30) {
    const p = rng() < 0.88 ? pool[Math.floor(rng() * pool.length)] : Math.floor(rng() * PIGMENT_COUNT);
    if (!chosen.includes(p)) chosen.push(p);
  }
  if (chosen.length < 3) return null;

  if (wantFrac) {
    // Clean 1-2 toss fractional with 2-6 body dabs
    const tossCount = rng() < 0.65 ? 1 : 2;
    const scale = tossCount === 1 ? 0.5 : 0.25;
    const bodyDabs = 2 + Math.floor(rng() * 5); // 2..6
    c[chosen[1]] = scale;
    if (chosen.length === 3) {
      c[chosen[2]] = tossCount === 1 ? [0.5, 1, 1.5][Math.floor(rng() * 3)] : [0.25, 0.5, 1][Math.floor(rng() * 3)];
      c[chosen[0]] = bodyDabs;
    } else {
      c[chosen[2]] = tossCount === 1 ? [0.5, 1][Math.floor(rng() * 2)] : [0.25, 0.5][Math.floor(rng() * 2)];
      const bodySplit = bodyDabs >= 3 ? 1 + Math.floor(rng() * (bodyDabs - 1)) : 1;
      c[chosen[0]] = bodySplit;
      c[chosen[3]] = bodyDabs - bodySplit;
    }
    if (sumCounts(c) > maxDabs + VOLUME_EPSILON) return null;
    let hasFrac = false;
    for (let i = 0; i < PIGMENT_COUNT; i++) {
      if (c[i] > 0 && Math.abs(c[i] - Math.round(c[i])) > 1e-3) {
        hasFrac = true;
        break;
      }
    }
    if (!hasFrac) return null;
    if (!isPlayableRecipe(arrayToAmounts(c), maxDabs).playable) return null;
    return c;
  }

  // 55% integer (8-10 dabs, irreducible)
  const cap = Math.min(maxDabs, MAX_CLASSIC_VOLUME);
  const low = Math.min(8, cap);
  const totalDabs = low + Math.floor(rng() * (cap - low + 1));
  for (const p of chosen) c[p] = 1;
  let rem = totalDabs - chosen.length;
  while (rem > 0) {
    c[chosen[Math.floor(rng() * chosen.length)]] += 1;
    rem--;
  }
  let gVal = 0;
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    if (c[i] > 0) gVal = gVal === 0 ? c[i] : gcd(gVal, c[i]);
  }
  if (gVal > 1) return null;
  return c;
}

type LightnessBand = 'dark' | 'mid' | 'light';

function sampleImpossibleCounts(
  vibe: StudioVibe,
  rng: () => number,
  maxDabs: number,
  band?: LightnessBand,
): Float64Array | null {
  const constraint = VIBE_CONSTRAINTS[vibe];
  const pool = constraint.preferredPigments;
  const c = new Float64Array(PIGMENT_COUNT);
  const isLightVibe = vibe === 'pastels' || vibe === 'summer' || vibe === 'spring' || band === 'light';
  const nPig = rng() < 0.08 ? 3 : 4;

  const bodyPool =
    band === 'dark'
      ? [4, 5, 6, 7, 8, 3]
      : band === 'light'
        ? [0, 0, 0, 2, 3]
        : band === 'mid'
          ? [2, 3, 4, 5, 6, 7, 8]
          : constraint.bodyPigments;

  const chosen: number[] = [];
  chosen.push(bodyPool[Math.floor(rng() * bodyPool.length)]);
  let guard = 0;
  while (chosen.length < nPig && guard++ < 30) {
    // Give the 0.25 micro-accent (slot 1) a higher chance to pull a contrasting pigment
    // outside the vibe's core pool so dark/earth vibes also get subtle undertones.
    const outsideChance = chosen.length === 1 ? 0.35 : 0.15;
    let p =
      rng() >= outsideChance
        ? pool[Math.floor(rng() * pool.length)]
        : Math.floor(rng() * PIGMENT_COUNT);
    if (band === 'dark' && p === 0 && rng() < 0.8) {
      p = [1, 3, 4, 5, 6, 7, 8][Math.floor(rng() * 7)];
    }
    if (!chosen.includes(p)) chosen.push(p);
  }
  if (chosen.length < 3) return null;

  // 100% fractional 1-2 toss recipes: under linear-mass K-M, 0.25-dab accents shift
  // hue/value meaningfully (2-6 dE00) while staying unreachable via integer <=10 mixes.
  if (isLightVibe || rng() < 0.65) {
    c[chosen[0]] = (isLightVibe ? 4 : 3) + Math.floor(rng() * 5); // 4..8 light, 3..7 mid/dark
    c[chosen[1]] = 0.25;
    c[chosen[2]] = [0.25, 0.5, 0.75, 1.25, 1.5][Math.floor(rng() * 5)];
    if (chosen[3] !== undefined) {
      c[chosen[3]] = [0.25, 0.5, 0.75, 1][Math.floor(rng() * 4)];
    }
  } else {
    // Split-body 4-pigment 2-toss (e.g. 3.5 + 1.5 + 0.75 + 0.25)
    c[chosen[0]] = [2.5, 3, 3.5, 4, 4.5][Math.floor(rng() * 5)];
    c[chosen[1]] = [1, 1.5, 2, 2.5][Math.floor(rng() * 4)];
    c[chosen[2]] = 0.25;
    if (chosen[3] !== undefined) {
      c[chosen[3]] = [0.25, 0.5, 0.75][Math.floor(rng() * 3)];
    }
  }
  if (sumCounts(c) > maxDabs + VOLUME_EPSILON) return null;
  let hasFrac = false;
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    if (c[i] > 0 && Math.abs(c[i] - Math.round(c[i])) > 1e-3) {
      hasFrac = true;
      break;
    }
  }
  if (!hasFrac) return null;
  if (!isPlayableRecipe(arrayToAmounts(c), maxDabs).playable) return null;
  return c;
}

function generateDifficultyTarget(
  vibe: StudioVibe,
  difficulty: 'hard' | 'impossible',
  rng: () => number,
  maxDabs: number,
  matchesConstraints: (oklch: OKLChTuple) => boolean,
): GeneratedTarget | null {
  const xyz: [number, number, number] = [0, 0, 0];
  const maxAttempts = difficulty === 'impossible' ? 220 : 180;
  const maxDeepChecks = difficulty === 'impossible' ? 6 : 4;
  let deepChecks = 0;

  // Stratify Impossible 'all' across dark / mid / light bands so it doesn't skew purely pastel
  let band: LightnessBand | undefined;
  let bandMinL = 0;
  let bandMaxL = 1;
  if (difficulty === 'impossible' && vibe === 'all') {
    const r = rng();
    if (r < 0.34) {
      band = 'dark';
      bandMinL = 0.28;
      bandMaxL = 0.52;
    } else if (r < 0.68) {
      band = 'mid';
      bandMinL = 0.5;
      bandMaxL = 0.71;
    } else {
      band = 'light';
      bandMinL = 0.69;
      bandMaxL = 0.89;
    }
  }

  let best: { counts: Float64Array; rank: number } | null = null;

  for (let a = 0; a < maxAttempts; a++) {
    const c =
      difficulty === 'impossible'
        ? sampleImpossibleCounts(vibe, rng, maxDabs, band)
        : sampleHardCounts(vibe, rng, maxDabs);
    if (!c) continue;
    const res = mixFactorsFastXYZ(c, xyz);
    if (!res) continue;
    const oklch = xyzToOKLCh(res);
    if (!matchesConstraints(oklch)) continue;
    if (band && (oklch[0] < bandMinL || oklch[0] > bandMaxL)) continue;

    const lab = xyzToLab(res);
    // 1. Ultra-fast LOO check first (~0.005ms)
    const loo = maxLeaveOneOutScore(c, lab);
    if (difficulty === 'impossible') {
      if (loo > 93.0 && best) continue;
    } else {
      if (loo > 96.0 && best) continue;
    }

    // 2. Fast L*-pruned 2-pigment LUT check (~0.008ms)
    const b2 = best2PigScoreFast(lab);
    if (difficulty === 'impossible') {
      if (b2 > 90.0 && best) continue;
    } else {
      if (b2 > 94.0 && best) continue;
    }

    if (difficulty === 'impossible') {
      if (loo <= 91.5 && b2 <= 88.5 && deepChecks < maxDeepChecks) {
        deepChecks++;
        const b6 = Math.max(b2, fastIntBeamScore(lab, 6, 5));
        const b10 = b6 < 96.5 ? Math.max(b6, fastIntBeamScore(lab, 10, 6)) : b6;
        const rank = b10 * 0.5 + b6 * 0.3 + b2 * 0.1 + loo * 0.1;
        if (!best || rank < best.rank) {
          best = { counts: new Float64Array(c), rank };
        }
        if (b6 <= 88.0 && b10 <= 94.0) break;
        if (deepChecks >= maxDeepChecks) break;
      } else if (!best || b2 * 0.5 + loo * 0.5 + 15 < best.rank) {
        best = { counts: new Float64Array(c), rank: b2 * 0.5 + loo * 0.5 + 15 };
      }
    } else {
      // Hard gates: best2Pig <= 93.5%, maxLeaveOneOut <= 95.5%, bestInt6 <= 95.5%
      if (loo <= 95.5 && b2 <= 93.5 && deepChecks < maxDeepChecks) {
        deepChecks++;
        const b6 = Math.max(b2, fastIntBeamScore(lab, 6, 5));
        const rank = b6 * 0.5 + b2 * 0.25 + loo * 0.25 + (b6 > 95.5 ? 10 : 0);
        if (!best || rank < best.rank) {
          best = { counts: new Float64Array(c), rank };
        }
        if (b6 <= 95.5) break;
        if (deepChecks >= maxDeepChecks) break;
      } else if (!best || b2 * 0.5 + loo * 0.5 + 15 < best.rank) {
        best = { counts: new Float64Array(c), rank: b2 * 0.5 + loo * 0.5 + 15 };
      }
    }
  }

  if (!best) return null;
  const recipe = arrayToAmounts(best.counts);
  const playCheck = isPlayableRecipe(recipe, maxDabs);
  if (!playCheck.playable) return null;

  const color = mixPigments(recipe)!;
  const oklch = colorToOKLCh(color);
  return {
    hex: color.toString({ format: 'hex', method: 'map' }),
    recipe,
    totalDabs: Math.round(sumCounts(best.counts) * 100) / 100,
    distinctPigments: countDistinct(best.counts),
    oklch,
    color,
    isFractional: playCheck.tossCount > 0,
    tossCount: playCheck.tossCount,
    vibe,
    difficulty,
  };
}

/**
 * Generates a reachable target color guaranteed to be mixable in <= maxDabs
 * using 2..4 distinct pigments, avoiding near-black/near-white extremes.
 * Supports deterministic StudioVibe perceptual steering (OKLCH bounds + pigment affinity)
 * across both clean integer recipes and realistic 1-toss / 2-toss fractional recipes.
 */
export function generateTargetColor(options?: TargetGenerationOptions): GeneratedTarget;
export function generateTargetColor(
  seed: number,
  maxDabs?: number,
  vibe?: StudioVibe,
): GeneratedTarget;
export function generateTargetColor(
  optionsOrSeed: TargetGenerationOptions | number = {},
  positionalMaxDabs?: number,
  positionalVibe?: StudioVibe,
): GeneratedTarget {
  const options: TargetGenerationOptions =
    typeof optionsOrSeed === 'number'
      ? {
          seed: optionsOrSeed,
          maxDabs: positionalMaxDabs ?? 10,
          vibe: positionalVibe ?? 'all',
        }
      : optionsOrSeed;

  const vibe: StudioVibe = options.vibe && isStudioVibe(options.vibe) ? options.vibe : 'all';
  const difficulty: EndlessDifficulty = isEndlessDifficulty(options.difficulty)
    ? options.difficulty
    : 'standard';
  const constraint = VIBE_CONSTRAINTS[vibe];
  const rng = options.seed !== undefined ? createRng(options.seed) : Math.random;
  const minDabs = Math.max(2, options.minDabs ?? 3);
  const maxDabs = Math.min(
    MAX_CLASSIC_VOLUME,
    Math.max(minDabs, options.maxDabs ?? (difficulty === 'standard' ? 8 : MAX_CLASSIC_VOLUME)),
  );
  const minPigments = Math.max(2, options.minPigments ?? 2);
  const maxPigments = Math.min(4, Math.max(minPigments, options.maxPigments ?? 4));
  const minL = options.minLightness ?? constraint.minL;
  const maxL = options.maxLightness ?? constraint.maxL;

  const chromaticIndices =
    vibe === 'all'
      ? [2, 3, 4, 5, 6, 7, 8]
      : constraint.preferredPigments.filter((idx) => idx >= 2);
  const effectiveChromatic = chromaticIndices.length > 0 ? chromaticIndices : [2, 3, 4, 5, 6, 7, 8];
  const pigmentPool = constraint.preferredPigments;

  const strongBaseIndices =
    vibe === 'all' ? [1, 4, 5, 6, 7, 8, 2, 3] : effectiveChromatic;
  const lightBodyIndices = [0, 0, 0, 2, 3];
  const midBodyIndices = [0, 2, 3, 4, 5, 6, 7, 8];
  const darkBodyIndices = [8, 6, 7, 5, 4, 3, 1];
  const dominantBodyIndices =
    vibe !== 'all'
      ? constraint.bodyPigments
      : minL >= 0.65
        ? lightBodyIndices
        : maxL <= 0.58
          ? darkBodyIndices
          : midBodyIndices;

  const matchesConstraints = (oklch: OKLChTuple): boolean => {
    const [L, C, H] = oklch;
    if (L < minL || L > maxL) return false;
    if (options.targetHueRange) {
      if (C < 0.035 || !isHueInRange(H, options.targetHueRange)) return false;
    }
    if (vibe === 'all') return true;
    if (constraint.customAccept) {
      return constraint.customAccept(oklch);
    }
    if (C < constraint.minC || C > constraint.maxC) return false;
    if (constraint.hueRanges && constraint.hueRanges.length > 0) {
      if (!isHueInAnyRange(H, constraint.hueRanges)) return false;
    }
    return true;
  };

  if (difficulty === 'hard' || difficulty === 'impossible') {
    const tiered = generateDifficultyTarget(vibe, difficulty, rng, maxDabs, matchesConstraints);
    if (tiered) return tiered;
  }

  let bestFallback: GeneratedTarget | null = null;
  let bestPenalty = Number.POSITIVE_INFINITY;

  const considerFallback = (candidate: GeneratedTarget) => {
    if (vibe === 'all') {
      bestFallback = candidate;
      return;
    }
    const penalty = computeVibePenalty(
      candidate.oklch,
      minL,
      maxL,
      constraint,
      options.targetHueRange,
    );
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestFallback = candidate;
    }
  };

  const wantFractionalDefault = rng() < constraint.fractionalChance;
  const maxAttempts = vibe === 'all' ? 96 : 140;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const wantFractional =
      vibe === 'all'
        ? wantFractionalDefault
        : attempt < 80
          ? rng() < constraint.fractionalChance
          : rng() < 0.5;

    if (wantFractional) {
      const tossCount = rng() < 0.65 ? 1 : 2;
      const scale = tossCount === 1 ? 0.5 : 0.25;
      const baseDabs = tossCount === 1 ? 1 + Math.floor(rng() * 3) : 1 + Math.floor(rng() * 2);
      const baseVol = baseDabs * scale;
      const maxAddedCap = vibe === 'all' ? 5 : tossCount === 2 ? 4 : 5;
      const maxAdded = Math.min(maxAddedCap, Math.floor(maxDabs - baseVol));
      if (maxAdded < 1) continue;

      const addedDabs = 1 + Math.floor(rng() * maxAdded);
      const counts = new Float64Array(PIGMENT_COUNT);

      // Base mix before tossHalf (1-2 distinct pigments)
      const basePigmentCount = baseDabs === 1 ? 1 : rng() < 0.55 ? 2 : 1;
      const baseChosen: number[] = [];
      let guard = 0;
      while (baseChosen.length < basePigmentCount && guard++ < 16) {
        const idx = strongBaseIndices[Math.floor(rng() * strongBaseIndices.length)];
        if (!baseChosen.includes(idx)) baseChosen.push(idx);
      }
      if (baseChosen.length === 0) continue;
      for (const idx of baseChosen) counts[idx] += scale;
      for (let r = baseChosen.length; r < baseDabs; r++) {
        const idx = baseChosen[Math.floor(rng() * baseChosen.length)];
        counts[idx] += scale;
      }

      // Dominant dabs added after tossHalf
      const targetDistinct = minPigments + Math.floor(rng() * (maxPigments - minPigments + 1));
      const allChosen = new Set<number>(baseChosen);
      const addedPool: number[] = [];

      const dominantProb = vibe === 'all' ? 0.55 : 0.65;
      const firstAdded =
        rng() < dominantProb
          ? dominantBodyIndices[Math.floor(rng() * dominantBodyIndices.length)]
          : pigmentPool[Math.floor(rng() * pigmentPool.length)];
      allChosen.add(firstAdded);
      addedPool.push(firstAdded);

      const hasChromatic = () => Array.from(allChosen).some((i) => i >= 2);
      if (!hasChromatic()) {
        const chrom = effectiveChromatic[Math.floor(rng() * effectiveChromatic.length)];
        allChosen.add(chrom);
        addedPool.push(chrom);
      }

      let pickGuard = 0;
      while (allChosen.size < targetDistinct && addedPool.length < addedDabs && pickGuard++ < 20) {
        const idx = pigmentPool[Math.floor(rng() * pigmentPool.length)];
        if (!allChosen.has(idx)) {
          allChosen.add(idx);
          addedPool.push(idx);
        }
      }

      if (allChosen.size < minPigments || allChosen.size > maxPigments) continue;

      let remainingAdded = addedDabs;
      for (const idx of addedPool) {
        if (remainingAdded <= 0) break;
        counts[idx] += 1;
        remainingAdded--;
      }
      while (remainingAdded > 0) {
        const idx = addedPool[Math.floor(rng() * addedPool.length)];
        counts[idx] += 1;
        remainingAdded--;
      }

      let hasFractionalPigment = false;
      for (let i = 0; i < PIGMENT_COUNT; i++) {
        if (counts[i] > 0 && Math.abs(counts[i] - Math.round(counts[i])) > 1e-3) {
          hasFractionalPigment = true;
          break;
        }
      }
      if (!hasFractionalPigment) continue;

      const totalVol = Math.round(sumCounts(counts) * 100) / 100;
      const distinct = countDistinct(counts);
      if (distinct < minPigments || totalVol > maxDabs + 1e-6) continue;

      const fastXyz = mixFactorsFastXYZ(counts, _tmpXYZ);
      if (!fastXyz) continue;
      const oklch = xyzToOKLCh(fastXyz);
      const accepted = matchesConstraints(oklch);
      const penalty =
        accepted || vibe === 'all'
          ? 0
          : computeVibePenalty(oklch, minL, maxL, constraint, options.targetHueRange);
      if (!accepted && bestFallback && vibe !== 'all' && penalty >= bestPenalty) {
        continue;
      }

      const recipe = arrayToAmounts(counts);
      const color = mixPigments(recipe)!;
      const result: GeneratedTarget = {
        hex: color.toString({ format: 'hex', method: 'map' }),
        recipe,
        totalDabs: totalVol,
        distinctPigments: distinct,
        oklch,
        color,
        isFractional: true,
        tossCount,
        vibe,
      };

      considerFallback(result);
      if (accepted) return result;
      continue;
    }

    const numPigments = minPigments + Math.floor(rng() * (maxPigments - minPigments + 1));
    const totalDabs = Math.max(numPigments, minDabs + Math.floor(rng() * (maxDabs - minDabs + 1)));

    const chosen = new Set<number>();
    chosen.add(effectiveChromatic[Math.floor(rng() * effectiveChromatic.length)]);
    if (vibe !== 'all' && rng() < 0.6) {
      chosen.add(dominantBodyIndices[Math.floor(rng() * dominantBodyIndices.length)]);
    }
    let pickGuard = 0;
    while (chosen.size < numPigments && pickGuard++ < 24) {
      chosen.add(pigmentPool[Math.floor(rng() * pigmentPool.length)]);
    }
    while (chosen.size < numPigments) {
      chosen.add(Math.floor(rng() * PIGMENT_COUNT));
    }

    const chosenList = Array.from(chosen);
    const counts = new Uint8Array(PIGMENT_COUNT);
    for (const idx of chosenList) counts[idx] = 1;
    let remaining = totalDabs - chosenList.length;
    while (remaining > 0) {
      const idx =
        vibe !== 'all' && rng() < 0.45 && chosenList.includes(dominantBodyIndices[0])
          ? dominantBodyIndices[0]
          : chosenList[Math.floor(rng() * chosenList.length)];
      counts[idx] += 1;
      remaining--;
    }

    const reduced = reduceCounts(counts);
    const fastXyz = mixFactorsFastXYZ(reduced, _tmpXYZ);
    if (!fastXyz) continue;
    const oklch = xyzToOKLCh(fastXyz);
    const accepted = matchesConstraints(oklch);
    const penalty =
      accepted || vibe === 'all'
        ? 0
        : computeVibePenalty(oklch, minL, maxL, constraint, options.targetHueRange);
    if (!accepted && bestFallback && vibe !== 'all' && penalty >= bestPenalty) {
      continue;
    }

    const recipe = arrayToAmounts(reduced);
    const color = mixPigments(recipe)!;
    const result: GeneratedTarget = {
      hex: color.toString({ format: 'hex', method: 'map' }),
      recipe,
      totalDabs: sumCounts(reduced),
      distinctPigments: countDistinct(reduced),
      oklch,
      color,
      isFractional: false,
      tossCount: 0,
      vibe,
    };

    considerFallback(result);
    if (accepted) return result;
  }

  return bestFallback!;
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
