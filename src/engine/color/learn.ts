import {
  MAX_CLASSIC_VOLUME,
  PALETTE,
  PIGMENT_BY_ID,
  PIGMENT_IDS,
  VOLUME_EPSILON,
  canTossHalf,
  createEmptyAmounts,
  getNormalizedRatios,
  totalVolume,
  type PigmentAmounts,
  type PigmentId,
  type PigmentMix,
} from './pigments';
import { hexToSRGB, mixPigments, srgbToHex } from './mix';
import {
  ciede2000,
  scoreFromDeltaE,
  srgbToXYZ,
  xyzToLab,
  xyzToOKLCh,
  type OKLChTuple,
  type Vec3,
} from './perceptual';

export type RgbTuple = readonly [number, number, number];
export type ColorInput = RgbTuple | string;

export type CompassStatus = 'on-target' | 'close' | 'off';

export interface CompassAxisReading {
  /** Signed normalized position in [-1, +1], where 0 is the target bullseye. */
  readonly position: number;
  readonly status: CompassStatus;
  readonly label: string;
  readonly leftLabel: string;
  readonly rightLabel: string;
  readonly hint: string;
  /** Raw signed delta (dL, dC, or dHDeg). */
  readonly delta: number;
}

export interface HueCompassAxisReading extends CompassAxisReading {
  /** True when target chroma < 0.025 (near-neutral gray); hue angle is gated. */
  readonly isNeutral: boolean;
}

export interface ColorCompassResult {
  readonly value: CompassAxisReading;
  readonly chroma: CompassAxisReading;
  readonly hue: HueCompassAxisReading;
  readonly mixOklch: OKLChTuple;
  readonly targetOklch: OKLChTuple;
  readonly deltas: {
    readonly dL: number;
    readonly dC: number;
    readonly dHDeg: number;
    readonly dHOk: number;
  };
}

export interface MatchEvaluation {
  readonly deltaE: number;
  readonly score: number;
  readonly rgb: [number, number, number];
  readonly hex: string;
}

export interface RescueMove {
  readonly pigmentId: PigmentId;
  readonly pigmentName: string;
  readonly actionLabel: string;
  readonly needsToss: boolean;
  readonly resultingRgb: [number, number, number];
  readonly resultingHex: string;
  readonly beforeScore: number;
  readonly afterScore: number;
  readonly scoreDelta: number;
  readonly reason: string;
}

export interface PigmentShareEntry {
  readonly pigmentId: PigmentId;
  readonly name: string;
  readonly hex: string;
  readonly share: number;
  readonly percent: number;
  readonly amount: number;
  readonly tintingStrength: number;
}

export interface OverpoweredPigmentEntry {
  readonly pigmentId: PigmentId;
  readonly name: string;
  readonly hex: string;
  readonly tintingStrength: number;
  readonly yourPercent: number;
  readonly optimalPercent: number;
  readonly deltaPercent: number;
}

export interface PigmentDiffResult {
  readonly yours: readonly PigmentShareEntry[];
  readonly optimal: readonly PigmentShareEntry[];
  readonly missingPigments: readonly PigmentShareEntry[];
  readonly extraPigments: readonly PigmentShareEntry[];
  readonly overpoweredPigments: readonly OverpoweredPigmentEntry[];
}

export const NEUTRAL_TARGET_CHROMA_GATE = 0.025;
export const RESCUE_MASTERY_SCORE = 99.0;
export const MIN_RESCUE_SCORE_DELTA = 0.5;
export const MISSING_EXTRA_SHARE_THRESHOLD = 0.08;
export const HIGH_TINTING_STRENGTH_THRESHOLD = 1.2;

const DEG2RAD = Math.PI / 180;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function resolveRgb(input: ColorInput): [number, number, number] {
  if (typeof input === 'string') {
    return hexToSRGB(input);
  }
  return [
    clamp(Math.round(input[0]), 0, 255),
    clamp(Math.round(input[1]), 0, 255),
    clamp(Math.round(input[2]), 0, 255),
  ];
}

function extractAmounts(
  mixOrAmounts: PigmentMix | Readonly<PigmentAmounts> | Partial<PigmentAmounts>,
): PigmentAmounts {
  const raw =
    'amounts' in mixOrAmounts && mixOrAmounts.amounts && typeof mixOrAmounts.amounts === 'object'
      ? (mixOrAmounts as PigmentMix).amounts
      : (mixOrAmounts as Partial<PigmentAmounts>);
  const out = createEmptyAmounts();
  for (const id of PIGMENT_IDS) {
    const v = raw[id] ?? 0;
    out[id] = Number.isFinite(v) && v > 0 ? v : 0;
  }
  return out;
}

export function rgbToOklch(input: ColorInput): OKLChTuple {
  const rgb = resolveRgb(input);
  return xyzToOKLCh(srgbToXYZ(rgb));
}

export function evaluateMatch(mixInput: ColorInput, targetInput: ColorInput): MatchEvaluation {
  const mixRgb = resolveRgb(mixInput);
  const targetRgb = resolveRgb(targetInput);
  const mixLab = xyzToLab(srgbToXYZ(mixRgb));
  const targetLab = xyzToLab(srgbToXYZ(targetRgb));
  const deltaE = ciede2000(mixLab, targetLab);
  const score = scoreFromDeltaE(deltaE);
  return {
    deltaE,
    score,
    rgb: mixRgb,
    hex: srgbToHex(mixRgb),
  };
}

function getHueSectorMeta(targetH: number): {
  leftLabel: string;
  rightLabel: string;
  negLabel: string;
  posLabel: string;
  negHint: string;
  posHint: string;
} {
  const h = ((targetH % 360) + 360) % 360;
  if (h < 35) {
    return {
      leftLabel: 'Cooler',
      rightLabel: 'Warmer',
      negLabel: 'Leans cool/pink',
      posLabel: 'Leans warm/orange',
      negHint: 'Warm it up with Cadmium Red or a touch of Yellow.',
      posHint: 'Cool it down slightly with Quinacridone Magenta.',
    };
  }
  if (h < 75) {
    return {
      leftLabel: 'Redder',
      rightLabel: 'Yellower',
      negLabel: 'Leans red',
      posLabel: 'Leans yellow',
      negHint: 'Nudge toward orange with Hansa Yellow or Yellow Ochre.',
      posHint: 'Warm it back toward orange with Cadmium Red.',
    };
  }
  if (h < 115) {
    return {
      leftLabel: 'Warmer',
      rightLabel: 'Greener',
      negLabel: 'Leans warm',
      posLabel: 'Leans green',
      negHint: 'Shift cooler with Hansa Yellow Light.',
      posHint: 'Warm it up with Yellow Ochre or a whisper of Cadmium Red.',
    };
  }
  if (h < 175) {
    return {
      leftLabel: 'Yellower',
      rightLabel: 'Bluer',
      negLabel: 'Leans yellow-green',
      posLabel: 'Leans teal',
      negHint: 'Cool the green with a touch of Phthalo or Ultramarine Blue.',
      posHint: 'Warm the green with Hansa Yellow or Yellow Ochre.',
    };
  }
  if (h < 235) {
    return {
      leftLabel: 'Greener',
      rightLabel: 'Bluer',
      negLabel: 'Leans green',
      posLabel: 'Leans blue',
      negHint: 'Steer bluer with Ultramarine or Phthalo Blue.',
      posHint: 'Pull slightly greener with a touch of Hansa Yellow.',
    };
  }
  if (h < 290) {
    return {
      leftLabel: 'Teal',
      rightLabel: 'Violet',
      negLabel: 'Leans teal',
      posLabel: 'Leans violet',
      negHint: 'Shift warmer toward Ultramarine Blue or Quin Magenta.',
      posHint: 'Cool it down with a touch of Phthalo Blue.',
    };
  }
  return {
    leftLabel: 'Bluer',
    rightLabel: 'Redder',
    negLabel: 'Leans cool/blue',
    posLabel: 'Leans warm/red',
    negHint: 'Warm the violet with Quinacridone Magenta.',
    posHint: 'Cool the magenta with Ultramarine Blue.',
  };
}

/**
 * Computes a 3-axis perceptual color compass (Value, Chroma, Hue) from OKLCH.
 * Positions are signed in [-1, +1] where 0 = target bullseye.
 */
export function computeColorCompass(
  mixRgb: ColorInput,
  targetRgb: ColorInput,
): ColorCompassResult {
  const mixXYZ = srgbToXYZ(resolveRgb(mixRgb));
  const targetXYZ = srgbToXYZ(resolveRgb(targetRgb));
  const mixOklch = xyzToOKLCh(mixXYZ);
  const targetOklch = xyzToOKLCh(targetXYZ);
  const deltaE = ciede2000(xyzToLab(mixXYZ), xyzToLab(targetXYZ));

  const [mixL, mixC, mixH] = mixOklch;
  const [targetL, targetC, targetH] = targetOklch;

  const dL = mixL - targetL;
  const dC = mixC - targetC;
  const dHDeg = (((mixH - targetH + 540) % 360) + 360) % 360 - 180;
  const dHOk =
    2 * Math.sqrt(Math.max(0, mixC * targetC)) * Math.sin(0.5 * Math.abs(dHDeg) * DEG2RAD);

  // 1. Value (OKLCH L)
  const valuePos = clamp(dL / 0.18, -1, 1);
  const absDL = Math.abs(dL);
  let valueStatus: CompassStatus = 'on-target';
  let valueLabel = 'Spot on';
  let valueHint = 'Lightness is dialed in.';
  if (absDL >= 0.065) {
    valueStatus = 'off';
    valueLabel = dL < 0 ? 'Too dark' : 'Too light';
    valueHint =
      dL < 0
        ? 'Lift value with Titanium White or a bright yellow.'
        : 'Deepen value with Burnt Umber, Mars Black, or a dark primary.';
  } else if (absDL >= 0.022) {
    valueStatus = 'close';
    valueLabel = dL < 0 ? 'A touch dark' : 'A touch light';
    valueHint =
      dL < 0
        ? 'A small lift of Titanium White will bring it home.'
        : 'A subtle touch of Umber or Black will settle the value.';
  }

  // 2. Chroma (OKLCH C)
  const chromaPos = clamp(dC / 0.1, -1, 1);
  const absDC = Math.abs(dC);
  let chromaStatus: CompassStatus = 'on-target';
  let chromaLabel = 'Spot on';
  let chromaHint = 'Saturation matches the target.';
  if (absDC >= 0.048) {
    chromaStatus = 'off';
    chromaLabel = dC < 0 ? 'Too muted' : 'Too vivid';
    chromaHint =
      dC < 0
        ? 'Use cleaner primaries with less Black or Burnt Umber.'
        : 'Tone down intensity with Burnt Umber, Ochre, or a complement.';
  } else if (absDC >= 0.016) {
    chromaStatus = 'close';
    chromaLabel = dC < 0 ? 'Slightly muted' : 'Slightly vivid';
    chromaHint =
      dC < 0
        ? 'Boost purity slightly with a clean primary dab.'
        : 'Soften chroma slightly with Ochre or Umber.';
  }

  // 3. Hue (OKLCH H, chroma-gated for near-neutral targets)
  const isNeutral = targetC < NEUTRAL_TARGET_CHROMA_GATE;
  const sector = getHueSectorMeta(targetH);
  let hue: HueCompassAxisReading;

  if (isNeutral) {
    hue = {
      position: 0,
      status: 'on-target',
      label: 'Neutral gray',
      leftLabel: 'Cool',
      rightLabel: 'Warm',
      hint: 'Target is near-neutral — focus on Value and Chroma.',
      delta: 0,
      isNeutral: true,
    };
  } else if (mixC < 0.012) {
    hue = {
      position: 0,
      status: 'off',
      label: 'Needs hue',
      leftLabel: sector.leftLabel,
      rightLabel: sector.rightLabel,
      hint: 'Your mix is nearly gray — add a chromatic primary to establish hue.',
      delta: dHDeg,
      isNeutral: false,
    };
  } else {
    const huePos = clamp(Math.tanh(dHDeg / 42), -1, 1);
    const absDH = Math.abs(dHDeg);
    let hueStatus: CompassStatus = 'on-target';
    let hueLabel = 'Spot on';
    let hueHint = 'Hue angle is locked in.';

    if (absDH >= 18 && dHOk >= 0.032) {
      hueStatus = 'off';
      hueLabel = dHDeg < 0 ? sector.negLabel : sector.posLabel;
      hueHint = dHDeg < 0 ? sector.negHint : sector.posHint;
    } else if (absDH >= 6 && dHOk >= 0.012) {
      hueStatus = 'close';
      hueLabel = dHDeg < 0 ? sector.negLabel : sector.posLabel;
      hueHint = dHDeg < 0 ? sector.negHint : sector.posHint;
    }

    hue = {
      position: huePos,
      status: hueStatus,
      label: hueLabel,
      leftLabel: sector.leftLabel,
      rightLabel: sector.rightLabel,
      hint: hueHint,
      delta: dHDeg,
      isNeutral: false,
    };
  }

  // Prevent all 3 axes reading "Spot on" on close/muted misses where ΔE00 > 1.5
  if (
    deltaE > 1.5 &&
    valueStatus === 'on-target' &&
    chromaStatus === 'on-target' &&
    (isNeutral || hue.status === 'on-target')
  ) {
    const normL = absDL / 0.022;
    const normC = absDC / 0.016;
    const canHue = !isNeutral && mixC >= 0.012 && Math.abs(dHDeg) >= 2.5;
    const normH = canHue ? dHOk / 0.012 : -1;

    if (normL >= normC && normL >= normH && absDL > 1e-4) {
      valueStatus = 'close';
      valueLabel = dL < 0 ? 'A touch dark' : 'A touch light';
      valueHint =
        dL < 0
          ? 'A small lift of Titanium White will bring it home.'
          : 'A subtle touch of Umber or Black will settle the value.';
    } else if (normH >= normC && normH > 0) {
      hue = {
        ...hue,
        status: 'close',
        label: dHDeg < 0 ? sector.negLabel : sector.posLabel,
        hint: dHDeg < 0 ? sector.negHint : sector.posHint,
      };
    } else if (absDC > 1e-4) {
      chromaStatus = 'close';
      chromaLabel = dC < 0 ? 'Slightly muted' : 'Slightly vivid';
      chromaHint =
        dC < 0
          ? 'Boost purity slightly with a clean primary dab.'
          : 'Soften chroma slightly with Ochre or Umber.';
    }
  }

  return {
    value: {
      position: valuePos,
      status: valueStatus,
      label: valueLabel,
      leftLabel: 'Darker',
      rightLabel: 'Lighter',
      hint: valueHint,
      delta: dL,
    },
    chroma: {
      position: chromaPos,
      status: chromaStatus,
      label: chromaLabel,
      leftLabel: 'Muted',
      rightLabel: 'Vivid',
      hint: chromaHint,
      delta: dC,
    },
    hue,
    mixOklch,
    targetOklch,
    deltas: { dL, dC, dHDeg, dHOk },
  };
}

function describeRescueReason(
  beforeCompass: ColorCompassResult,
  afterCompass: ColorCompassResult,
  needsToss: boolean,
): string {
  const dLImproved = Math.abs(beforeCompass.deltas.dL) - Math.abs(afterCompass.deltas.dL);
  const dCImproved = Math.abs(beforeCompass.deltas.dC) - Math.abs(afterCompass.deltas.dC);
  const dHImproved = beforeCompass.hue.isNeutral
    ? 0
    : beforeCompass.deltas.dHOk - afterCompass.deltas.dHOk;

  const parts: string[] = [];

  if (dLImproved > 0.015) {
    parts.push(beforeCompass.deltas.dL < 0 ? 'lifts value' : 'deepens value');
  }
  if (dCImproved > 0.01) {
    parts.push(beforeCompass.deltas.dC < 0 ? 'boosts chroma' : 'tames excess chroma');
  }
  if (dHImproved > 0.01) {
    const towardWarm = beforeCompass.deltas.dHDeg < 0;
    const h = ((beforeCompass.targetOklch[2] % 360) + 360) % 360;
    if (h < 115 || h >= 290) {
      parts.push(towardWarm ? 'warms the hue' : 'cools the hue');
    } else {
      parts.push('steers hue closer');
    }
  }

  let body: string;
  if (parts.length === 0) {
    body = 'fine-tunes overall balance';
  } else if (parts.length === 1) {
    body = parts[0];
  } else {
    body = `${parts[0]} and ${parts[1]}`;
  }

  if (needsToss) {
    return `Halves the puddle, then ${body}`;
  }
  return body.charAt(0).toUpperCase() + body.slice(1);
}

function halveAmounts(amounts: Readonly<PigmentAmounts>): PigmentAmounts {
  const next = createEmptyAmounts();
  for (const id of PIGMENT_IDS) {
    const v = amounts[id] * 0.5;
    next[id] = Number.isFinite(v) && v > 1e-12 ? v : 0;
  }
  return next;
}

/**
 * Simulates real Kubelka-Munk rescue moves (+1 dab, and ½ Toss + 1 dab when applicable)
 * on the player's finished mix and returns up to 3 highest-gain moves (>= +0.5% score).
 */
export function simulateRescueMoves(
  playerMix: PigmentMix | Readonly<PigmentAmounts>,
  targetRgb: ColorInput,
): RescueMove[] {
  const baseAmounts = extractAmounts(playerMix);
  const baseVol = totalVolume(baseAmounts);
  if (baseVol <= VOLUME_EPSILON) {
    return [];
  }

  const beforeColor = mixPigments(baseAmounts);
  if (!beforeColor) return [];

  const targetResolved = resolveRgb(targetRgb);
  const targetLab = xyzToLab(srgbToXYZ(targetResolved));

  const beforeRgb = beforeColor.sRGB as Vec3;
  const beforeDeltaE = ciede2000(xyzToLab(beforeColor.XYZ), targetLab);
  const beforeScore = scoreFromDeltaE(beforeDeltaE);

  if (beforeScore >= RESCUE_MASTERY_SCORE) {
    return [];
  }

  const beforeCompass = computeColorCompass(beforeRgb, targetResolved);
  const allowDirectAdd = baseVol + 1 <= MAX_CLASSIC_VOLUME + VOLUME_EPSILON;
  const allowTossAdd = canTossHalf(baseAmounts);
  const halvedBase = allowTossAdd ? halveAmounts(baseAmounts) : null;

  interface Candidate {
    pigmentIndex: number;
    move: RescueMove;
  }

  const bestPerPigment: Candidate[] = [];

  for (let idx = 0; idx < PALETTE.length; idx++) {
    const pigment = PALETTE[idx];
    let bestForPigment: RescueMove | null = null;

    const tryCandidate = (amounts: PigmentAmounts, needsToss: boolean) => {
      const mixed = mixPigments(amounts);
      if (!mixed) return;
      const afterDeltaE = ciede2000(xyzToLab(mixed.XYZ), targetLab);
      const afterScore = scoreFromDeltaE(afterDeltaE);
      const scoreDelta = afterScore - beforeScore;
      if (scoreDelta < MIN_RESCUE_SCORE_DELTA) return;

      // Prefer direct +1 over ½ Toss + 1 if their gain is essentially tied (< 0.25% better).
      if (
        bestForPigment &&
        (!needsToss ? scoreDelta <= bestForPigment.scoreDelta : scoreDelta < bestForPigment.scoreDelta + 0.25)
      ) {
        return;
      }

      const resultingHex = mixed.toString({ format: 'hex', method: 'map' }).toUpperCase();
      const resultingRgb = hexToSRGB(resultingHex);
      const afterCompass = computeColorCompass(resultingRgb, targetResolved);

      bestForPigment = {
        pigmentId: pigment.id,
        pigmentName: pigment.name,
        actionLabel: needsToss ? `½ Toss + 1 ${pigment.name}` : `+1 ${pigment.name}`,
        needsToss,
        resultingRgb,
        resultingHex,
        beforeScore,
        afterScore,
        scoreDelta,
        reason: describeRescueReason(beforeCompass, afterCompass, needsToss),
      };
    };

    if (allowDirectAdd) {
      const next = { ...baseAmounts, [pigment.id]: baseAmounts[pigment.id] + 1 };
      tryCandidate(next, false);
    }

    if (halvedBase) {
      const next = { ...halvedBase, [pigment.id]: halvedBase[pigment.id] + 1 };
      tryCandidate(next, true);
    }

    if (bestForPigment) {
      bestPerPigment.push({ pigmentIndex: idx, move: bestForPigment });
    }
  }

  bestPerPigment.sort((a, b) => {
    if (Math.abs(b.move.scoreDelta - a.move.scoreDelta) > 1e-6) {
      return b.move.scoreDelta - a.move.scoreDelta;
    }
    if (a.move.needsToss !== b.move.needsToss) {
      return a.move.needsToss ? 1 : -1;
    }
    return a.pigmentIndex - b.pigmentIndex;
  });

  return bestPerPigment.slice(0, 3).map((c) => c.move);
}

function buildSortedShares(amounts: Readonly<PigmentAmounts>): PigmentShareEntry[] {
  const ratios = getNormalizedRatios(amounts);
  const entries: PigmentShareEntry[] = [];
  for (const id of PIGMENT_IDS) {
    const share = ratios[id];
    if (share > 0.001) {
      const def = PIGMENT_BY_ID[id];
      entries.push({
        pigmentId: id,
        name: def.name,
        hex: def.hex,
        share,
        percent: Math.round(share * 1000) / 10,
        amount: amounts[id],
        tintingStrength: def.tintingStrength,
      });
    }
  }
  entries.sort((a, b) => b.share - a.share);
  return entries;
}

/**
 * Normalizes both player and optimal mixes to 100% shares (supporting fractional mixes),
 * and identifies missing, extra, and high-tinting-strength overpowered pigments.
 */
export function computePigmentDiff(
  playerMix: PigmentMix | Readonly<PigmentAmounts>,
  optimalMix: PigmentMix | Readonly<PigmentAmounts>,
): PigmentDiffResult {
  const yourAmounts = extractAmounts(playerMix);
  const optAmounts = extractAmounts(optimalMix);

  const yourRatios = getNormalizedRatios(yourAmounts);
  const optRatios = getNormalizedRatios(optAmounts);

  const yours = buildSortedShares(yourAmounts);
  const optimal = buildSortedShares(optAmounts);

  const missingPigments: PigmentShareEntry[] = [];
  const extraPigments: PigmentShareEntry[] = [];
  const overpoweredPigments: OverpoweredPigmentEntry[] = [];

  for (const entry of optimal) {
    if (entry.share >= MISSING_EXTRA_SHARE_THRESHOLD && yourRatios[entry.pigmentId] < 0.005) {
      missingPigments.push(entry);
    }
  }

  for (const entry of yours) {
    const optShare = optRatios[entry.pigmentId];
    if (entry.share >= MISSING_EXTRA_SHARE_THRESHOLD && optShare < 0.005) {
      extraPigments.push(entry);
    }

    if (entry.tintingStrength >= HIGH_TINTING_STRENGTH_THRESHOLD) {
      const delta = entry.share - optShare;
      if (delta >= 0.1 || (optShare > 0.005 && entry.share >= 0.15 && entry.share >= optShare * 1.6)) {
        overpoweredPigments.push({
          pigmentId: entry.pigmentId,
          name: entry.name,
          hex: entry.hex,
          tintingStrength: entry.tintingStrength,
          yourPercent: Math.round(entry.share * 100),
          optimalPercent: Math.round(optShare * 100),
          deltaPercent: Math.round(delta * 100),
        });
      }
    }
  }

  overpoweredPigments.sort((a, b) => b.deltaPercent - a.deltaPercent);

  return {
    yours,
    optimal,
    missingPigments,
    extraPigments,
    overpoweredPigments,
  };
}

/**
 * Synthesizes one concrete, non-generic painter's takeaway tailored to the round's primary gap.
 */
export function buildPainterTakeaway(
  compass: ColorCompassResult,
  diff: PigmentDiffResult,
  score: number,
  rescueMoves: readonly RescueMove[] = [],
): string {
  if (score >= 98.0) {
    if (diff.yours.length > 0 && diff.optimal.length > 0 && diff.yours.length > diff.optimal.length + 1) {
      return `Gallery-grade match (${score.toFixed(1)}%). You nailed the color — Optimal just reaches the same spot in ${diff.optimal.length} core pigments.`;
    }
    return `Dialed-in eye (${score.toFixed(1)}%). Value, chroma, and hue are all sitting right on the target.`;
  }

  // 1. High-tinting pigment overpower is the #1 real-world paint-mixing trap
  if (diff.overpoweredPigments.length > 0) {
    const top = diff.overpoweredPigments[0];
    return `${top.name} carries ${top.tintingStrength}× tinting strength — build your lighter base first and add strong pigments in smaller shares (or via ½ Toss).`;
  }

  // 2. Strong value gap (especially trying to lighten a dark puddle)
  if (compass.value.status === 'off' && Math.abs(compass.value.position) >= Math.abs(compass.chroma.position)) {
    if (compass.deltas.dL < 0) {
      const missingWhite = diff.missingPigments.some((p) => p.pigmentId === 'titanium_white');
      if (missingWhite) {
        return 'Start light and tint down: anchor this pale target with Titanium White first instead of trying to rescue a dark puddle.';
      }
      return 'Value reads first to the eye — lift lightness into Titanium White or Yellow before chasing fine hue tweaks.';
    }
    return 'Lock down value earlier: anchor with Burnt Umber, Mars Black, or a deep primary before adding lighter modifiers.';
  }

  // 3. Missing core pigment family from Optimal
  if (diff.missingPigments.length > 0) {
    const mainMissing = diff.missingPigments[0];
    return `${mainMissing.name} makes up ${Math.round(mainMissing.share * 100)}% of the Optimal mix — anchoring that pigment early avoids muddy workarounds.`;
  }

  // 4. Chroma error
  if (compass.chroma.status === 'off') {
    if (compass.deltas.dC > 0) {
      return 'Your mix is too vivid — tame saturation with a whisper of Burnt Umber, Yellow Ochre, or an earth complement instead of heavy black.';
    }
    return 'Keep chroma clean by using fewer pigments — extra earth tones or Mars Black quickly flatten vivid targets.';
  }

  // 5. Hue error
  if (!compass.hue.isNeutral && compass.hue.status !== 'on-target') {
    if (rescueMoves.length > 0) {
      return `Hue ${compass.hue.label.toLowerCase()} — ${rescueMoves[0].actionLabel} is the quickest nudge back toward center.`;
    }
    return `Hue ${compass.hue.label.toLowerCase()} — ${compass.hue.hint}`;
  }

  // 6. Close refinement
  if (rescueMoves.length > 0) {
    return `Close read — ${rescueMoves[0].actionLabel} closes the gap by +${rescueMoves[0].scoreDelta.toFixed(1)}%.`;
  }
  return 'Strong foundation — use ½ Toss to shrink the puddle when you only need a subtle final shift.';
}
