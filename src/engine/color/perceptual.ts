import spectral from 'spectral.js';

export type Vec3 = readonly [number, number, number];
export type LabTuple = [number, number, number];
export type OKLabTuple = [number, number, number];
export type OKLChTuple = [number, number, number];

// CIE 1931 2-degree D65 reference white (Y = 1.0)
const D65_XN = 0.95047;
const D65_YN = 1.0;
const D65_ZN = 1.08883;

const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const POW25_7 = 6103515625; // 25^7

// Stretched exponential scoring constants anchored to JND (~1.0-2.3 dE00)
export const SCORE_TAU = 13.5;
export const SCORE_POWER = 1.45;
export const PERFECT_MATCH_DELTA_E = 1.0;
export const SPOT_ON_COACHING_DELTA_E = 1.5;

export function srgbChannelToLinear(c8: number): number {
  const v = c8 / 255;
  return v > 0.04045 ? Math.pow((v + 0.055) / 1.055, 2.4) : v / 12.92;
}

export function srgbToXYZ(srgb: Vec3): [number, number, number] {
  const r = srgbChannelToLinear(srgb[0]);
  const g = srgbChannelToLinear(srgb[1]);
  const b = srgbChannelToLinear(srgb[2]);
  return [
    0.4124564 * r + 0.3575761 * g + 0.1804375 * b,
    0.2126729 * r + 0.7151522 * g + 0.072175 * b,
    0.0193339 * r + 0.119192 * g + 0.9503041 * b,
  ];
}

export function xyzToLab(xyz: Vec3, out?: LabTuple): LabTuple {
  const fx0 = xyz[0] / D65_XN;
  const fy0 = xyz[1] / D65_YN;
  const fz0 = xyz[2] / D65_ZN;

  const fx = fx0 > LAB_EPSILON ? Math.cbrt(fx0) : (LAB_KAPPA * fx0 + 16) / 116;
  const fy = fy0 > LAB_EPSILON ? Math.cbrt(fy0) : (LAB_KAPPA * fy0 + 16) / 116;
  const fz = fz0 > LAB_EPSILON ? Math.cbrt(fz0) : (LAB_KAPPA * fz0 + 16) / 116;

  const L = 116 * fy - 16;
  const a = 500 * (fx - fy);
  const b = 200 * (fy - fz);

  if (out) {
    out[0] = L;
    out[1] = a;
    out[2] = b;
    return out;
  }
  return [L, a, b];
}

export function xyzToOKLab(xyz: Vec3, out?: OKLabTuple): OKLabTuple {
  const X = xyz[0];
  const Y = xyz[1];
  const Z = xyz[2];

  // Björn Ottosson's D65 XYZ -> LMS -> OKLab matrices (matching spectral.js)
  const l = Math.cbrt(0.819022437996703 * X + 0.3619062600528904 * Y - 0.1288737815209879 * Z);
  const m = Math.cbrt(0.0329836539323885 * X + 0.9292868615863434 * Y + 0.0361446663506424 * Z);
  const s = Math.cbrt(0.0481771893596242 * X + 0.2642395317527308 * Y + 0.6335478284694309 * Z);

  const L = 0.210454268309314 * l + 0.7936177747023054 * m - 0.0040720430116193 * s;
  const a = 1.9779985324311684 * l - 2.4285922420485799 * m + 0.450593709617411 * s;
  const b = 0.0259040424655478 * l + 0.7827717124575296 * m - 0.8086757549230774 * s;

  if (out) {
    out[0] = L;
    out[1] = a;
    out[2] = b;
    return out;
  }
  return [L, a, b];
}

export function okLabToOKLCh(oklab: Vec3): OKLChTuple {
  const [L, a, b] = oklab;
  const C = Math.hypot(a, b);
  let H = Math.atan2(b, a) * RAD2DEG;
  if (H < 0) H += 360;
  return [L, C, H];
}

export function xyzToOKLCh(xyz: Vec3): OKLChTuple {
  return okLabToOKLCh(xyzToOKLab(xyz));
}

export function colorToXYZ(color: string | spectral.Color | Vec3): Vec3 {
  if (typeof color === 'string') {
    return new spectral.Color(color).XYZ;
  }
  if (color instanceof spectral.Color) {
    return color.XYZ;
  }
  return color;
}

export function colorToLab(color: string | spectral.Color | Vec3): LabTuple {
  return xyzToLab(colorToXYZ(color));
}

export function colorToOKLCh(color: string | spectral.Color | Vec3): OKLChTuple {
  return xyzToOKLCh(colorToXYZ(color));
}

/**
 * Exact CIEDE2000 (ΔE00) color difference per Sharma, Wu, Dalal (2005).
 */
export function ciede2000(
  lab1: Vec3,
  lab2: Vec3,
  weights: { kL?: number; kC?: number; kH?: number } = {},
): number {
  const kL = weights.kL ?? 1;
  const kC = weights.kC ?? 1;
  const kH = weights.kH ?? 1;

  const L1 = lab1[0];
  const a1 = lab1[1];
  const b1 = lab1[2];
  const L2 = lab2[0];
  const a2 = lab2[1];
  const b2 = lab2[2];

  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = 0.5 * (C1 + C2);
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + POW25_7)));

  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;

  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);

  const h1p =
    b1 === 0 && a1p === 0 ? 0 : ((Math.atan2(b1, a1p) * RAD2DEG) % 360 + 360) % 360;
  const h2p =
    b2 === 0 && a2p === 0 ? 0 : ((Math.atan2(b2, a2p) * RAD2DEG) % 360 + 360) % 360;

  const dLp = L2 - L1;
  const dCp = C2p - C1p;

  const C1pC2p = C1p * C2p;
  let dhp = 0;
  if (C1pC2p !== 0) {
    const diff = h2p - h1p;
    if (Math.abs(diff) <= 180) {
      dhp = diff;
    } else if (diff > 180) {
      dhp = diff - 360;
    } else {
      dhp = diff + 360;
    }
  }

  const dHp = 2 * Math.sqrt(C1pC2p) * Math.sin(0.5 * dhp * DEG2RAD);

  const Lbarp = 0.5 * (L1 + L2);
  const Cbarp = 0.5 * (C1p + C2p);

  let hbarp: number;
  if (C1pC2p === 0) {
    hbarp = h1p + h2p;
  } else if (Math.abs(h1p - h2p) <= 180) {
    hbarp = 0.5 * (h1p + h2p);
  } else if (h1p + h2p < 360) {
    hbarp = 0.5 * (h1p + h2p + 360);
  } else {
    hbarp = 0.5 * (h1p + h2p - 360);
  }

  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * DEG2RAD) +
    0.24 * Math.cos(2 * hbarp * DEG2RAD) +
    0.32 * Math.cos((3 * hbarp + 6) * DEG2RAD) -
    0.2 * Math.cos((4 * hbarp - 63) * DEG2RAD);

  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + POW25_7));

  const LbarpMinus50Sq = (Lbarp - 50) * (Lbarp - 50);
  const SL = 1 + (0.015 * LbarpMinus50Sq) / Math.sqrt(20 + LbarpMinus50Sq);
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin(2 * dTheta * DEG2RAD) * RC;

  const termL = dLp / (kL * SL);
  const termC = dCp / (kC * SC);
  const termH = dHp / (kH * SH);

  return Math.sqrt(
    Math.max(0, termL * termL + termC * termC + termH * termH + RT * termC * termH),
  );
}

export function deltaE00(
  color1: string | spectral.Color | Vec3,
  color2: string | spectral.Color | Vec3,
): number {
  return ciede2000(colorToLab(color1), colorToLab(color2));
}

/**
 * Stretched exponential JND-anchored match score in [0, 100].
 * score(ΔE00) = 100 * exp(-(ΔE00 / 13.5)^1.45)
 */
export function scoreFromDeltaE(deltaE: number): number {
  if (!Number.isFinite(deltaE)) return deltaE < 0 ? 100 : 0;
  const clamped = Math.max(0, deltaE);
  return 100 * Math.exp(-Math.pow(clamped / SCORE_TAU, SCORE_POWER));
}

export type ScoreTier =
  | 'Perfect'
  | 'Master Match'
  | 'Excellent'
  | 'Great'
  | 'Good'
  | 'Close-ish'
  | 'Off Track'
  | 'Miss'
  | 'Complete Miss';

export function getScoreTier(deltaE: number): ScoreTier {
  if (deltaE <= 0.5) return 'Perfect';
  if (deltaE <= 1.0) return 'Master Match';
  if (deltaE <= 2.0) return 'Excellent';
  if (deltaE <= 3.5) return 'Great';
  if (deltaE <= 6.0) return 'Good';
  if (deltaE <= 10.0) return 'Close-ish';
  if (deltaE <= 15.0) return 'Off Track';
  if (deltaE <= 25.0) return 'Miss';
  return 'Complete Miss';
}

export function isPerfectMatch(deltaE: number): boolean {
  return deltaE <= PERFECT_MATCH_DELTA_E;
}

export type CoachingAxis = 'lightness' | 'chroma' | 'hue';

export interface CoachingCallout {
  readonly axis: CoachingAxis;
  readonly severity: 'mild' | 'strong';
  readonly magnitude: number;
  readonly message: string;
}

export interface OKLChDeltas {
  readonly dL: number;
  readonly dC: number;
  readonly dHDeg: number;
  readonly dHOk: number;
}

export interface CoachingResult {
  readonly deltaE: number;
  readonly score: number;
  readonly tier: ScoreTier;
  readonly isSpotOn: boolean;
  readonly summary: string | null;
  readonly callouts: readonly CoachingCallout[];
  readonly deltas: OKLChDeltas;
}

export type CoachingQuipTier = 'perfect' | 'master' | 'close' | 'solid' | 'wild';

export const COACHING_QUIPS: Readonly<Record<CoachingQuipTier, readonly string[]>> = {
  perfect: [
    'Did you just eyedropper reality? Put the knife down and take a bow.',
    'Indistinguishable under gallery glass. The pigments practically mixed themselves.',
    'Dead ringer. Even a spectrophotometer would squint and call it a tie.',
    'Pure studio alchemy — that swatch belongs in the permanent collection.',
    "Not a hair off. Vermeer's ghost is nodding quietly from the corner.",
    'Textbook Kubelka-Munk mastery. Your eye just beat a lab bench.',
    'Uncanny. If you painted over the target, nobody would find the seam.',
    "Museum-grade color matching. Frame the palette knife while you're at it.",
    'Bullseye on the first glance — your rods and cones are showing off.',
    "That's the exact pigment recipe the universe had in mind.",
    'Zero drift, zero guesswork. Cleanest mix on the ceramic slab today.',
    "Color-blindness test: undefeated. That's a studio-grade twin.",
  ],
  master: [
    'Gallery-ready. Only a magnifying loupe and a grumpy curator could tell.',
    "Hair's breadth away — one whisper of pigment shy of a dead ringer.",
    "Serious painter's eye. Most folks would swear those two swatches are twins.",
    'Dialed in tight. Just a tiny nudge separates this from perfection.',
    "Chef's kiss of a mix — you're dancing right on the edge of JND.",
    'Sharper than a fresh palette knife. Practically indistinguishable in daylight.',
    'Top-shelf mixing. You nailed the mood and nearly stole the exact formula.',
    'Close enough to hang in the studio window without anyone blinking.',
    "That's seasoned studio intuition — just a micro-dab away from 100%.",
    'Subtle, balanced, and controlled. Only the finest hair of drift remains.',
    "You've got the pigment whisperer touch — almost indistinguishable.",
    'Right on the money. One tiny tweak and even a colorimeter gives up.',
  ],
  close: [
    'Right neighborhood, wrong house number — a small nudge brings it home.',
    'Same family, slightly different cousin. One thoughtful dab will bridge it.',
    'Good bones on that mix — now tune the temperature and value.',
    'You caught the spirit of the swatch; tighten the balance to lock it in.',
    "Solid studio instinct. You're one or two dabs from a gallery match.",
    'Respectable mix — close enough to see the finish line from here.',
    'Nice read on the base pigments; polish the nuance to seal the deal.',
    'Warming up nicely. A quick half-toss and a surgical dab would nail it.',
    "Strong foundation — you're in the right hue lane, just trimming the edges.",
    "Almost singing in tune; one small harmonic tweak and it's a match.",
    'Your eye caught the big picture — now dial in the fine grain.',
    "Promising blend. You're close enough that the slab is rooting for you.",
  ],
  solid: [
    'Interesting cousin, not quite the sibling — check value before chasing hue.',
    'Halfway to the target, halfway to a happy accident. Re-anchor the base.',
    "You're orbiting the swatch — pull the brightness and chroma closer in.",
    "Decent rough sketch! Now steer it back toward the target's core.",
    'Not a bad paint color in its own right, just not the one on the easel.',
    'The slab has character, even if it wandered a few blocks off-route.',
    'Good start — lock down lightness first, then nudge the hue into place.',
    "You've got the rough silhouette; time to sculpt the undertones.",
    'Respectable studio experiment — steer the next round closer to center.',
    'On the map, just a couple neighborhoods west of the target.',
    'You can see where it wanted to go — a cleaner primary mix gets you there.',
    'Solid warm-up mix. Trim the extra pigment and let the core hue breathe.',
  ],
  wild: [
    'Bold creative reinterpretation! Unfortunately the client asked for the swatch on the left.',
    "Abstract expressionism has entered the chat. Let's start fresh on the slab.",
    'A fearless detour into completely uncharted pigment territory.',
    'Great color for a totally different painting. Try building from the dominant primary.',
    'Plot twist on the palette — wipe the knife and anchor the base hue first.',
    'Rogue mix energy. Start with two core pigments before adding modifiers.',
    "That's a statement piece, alright — just not the statement we were matching.",
    'Way off the trail, but hey, even masters scrape the slab and try again.',
    'Wildly original! Reset with a simpler 2-pigment base and adjust from there.',
    'The palette knife went rogue. Match lightness first, then dial in the hue.',
    'Two different zip codes on the color wheel — clear the slab and regroup.',
    'Points for audacity. Next round, start light and sneak up on the target.',
  ],
};

export function getCoachingQuipTier(score: number): CoachingQuipTier {
  if (score >= 99.5) return 'perfect';
  if (score >= 95.0) return 'master';
  if (score >= 85.0) return 'close';
  if (score >= 70.0) return 'solid';
  return 'wild';
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function getCoachingQuip(targetKey: string, score: number): string {
  const tier = getCoachingQuipTier(score);
  const bank = COACHING_QUIPS[tier];
  const scoreTenths = Number.isFinite(score) ? Math.round(score * 10) : 0;
  const seed = `${targetKey.trim().toUpperCase()}|${scoreTenths}`;
  return bank[fnv1a32(seed) % bank.length];
}

function targetToSeedKey(target: string | spectral.Color | Vec3): string {
  if (typeof target === 'string') return target.trim().toUpperCase();
  if (target instanceof spectral.Color) {
    return target.toString({ format: 'hex', method: 'map' }).toUpperCase();
  }
  return `${target[0].toFixed(4)},${target[1].toFixed(4)},${target[2].toFixed(4)}`;
}

// Coaching thresholds from Section 3.2
const DL_TRIGGER = 0.025;
const DL_STRONG = 0.075;
const DC_TRIGGER = 0.018;
const DC_STRONG = 0.055;
const DH_TRIGGER = 0.018;
const DH_STRONG = 0.05;
const HUE_CHROMA_GATE = 0.035;

function describeHueShift(targetH: number, dHDeg: number, strong: boolean): string {
  const h = ((targetH % 360) + 360) % 360;
  const intensity = strong ? 'Too' : 'Slightly too';

  if (h < 110) {
    // Near Red / Orange / Yellow [0°, 110°)
    if (h < 35) {
      return dHDeg < 0
        ? `${intensity} pink/cool — warm it up with Cadmium Red or Yellow`
        : `${intensity} warm/orange — lean cooler with Quin Magenta`;
    }
    if (h < 70) {
      return dHDeg < 0
        ? `${intensity} red/warm — add a touch of Yellow`
        : `${intensity} yellow — warm it up with Cadmium Red or Ochre`;
    }
    return dHDeg < 0
      ? `${intensity} warm/orange — lean cooler with Hansa Yellow`
      : `${intensity} yellow-green — warm it up with Ochre or Cadmium Red`;
  }

  if (h < 180) {
    // Near Green [110°, 180°)
    return dHDeg < 0
      ? `${intensity} yellow-green — add a touch of Blue`
      : `${intensity} teal/blue-green — add a touch of Yellow`;
  }

  if (h < 285) {
    // Near Blue / Cyan [180°, 285°)
    return dHDeg < 0
      ? `${intensity} green/teal — lean Ultramarine Blue`
      : `${intensity} purple/violet — lean Phthalo Blue`;
  }

  // Near Purple / Magenta [285°, 360°)
  return dHDeg < 0
    ? `${intensity} blue/cool — add Quin Magenta`
    : `${intensity} red/warm — add Ultramarine Blue`;
}

/**
 * Computes OKLCH directional artist coaching (playerMix - target).
 * Caps output to the top 2 highest-magnitude triggered axes, with chroma gating
 * so neutral grays/browns never receive noisy hue feedback.
 */
export function getArtistCoaching(
  playerMix: string | spectral.Color | Vec3,
  target: string | spectral.Color | Vec3,
): CoachingResult {
  const mixXYZ = colorToXYZ(playerMix);
  const targetXYZ = colorToXYZ(target);

  const deltaE = ciede2000(xyzToLab(mixXYZ), xyzToLab(targetXYZ));
  const score = scoreFromDeltaE(deltaE);
  const tier = getScoreTier(deltaE);

  const [mixL, mixC, mixH] = xyzToOKLCh(mixXYZ);
  const [targetL, targetC, targetH] = xyzToOKLCh(targetXYZ);

  const dL = mixL - targetL;
  const dC = mixC - targetC;
  const dHDeg = (((mixH - targetH + 540) % 360) + 360) % 360 - 180;
  const dHOk = 2 * Math.sqrt(Math.max(0, mixC * targetC)) * Math.sin(0.5 * Math.abs(dHDeg) * DEG2RAD);

  const deltas: OKLChDeltas = { dL, dC, dHDeg, dHOk };
  const summary = getCoachingQuip(targetToSeedKey(target), score);

  if (deltaE <= SPOT_ON_COACHING_DELTA_E || score >= 99.5) {
    return {
      deltaE,
      score,
      tier,
      isSpotOn: true,
      summary,
      callouts: [],
      deltas,
    };
  }

  const callouts: CoachingCallout[] = [];

  const absDL = Math.abs(dL);
  if (absDL >= DL_TRIGGER) {
    const strong = absDL >= DL_STRONG;
    const message =
      dL < 0
        ? strong
          ? 'Too dark — add Titanium White or Yellow'
          : 'A touch dark — brighten slightly with White or Yellow'
        : strong
          ? 'Too light — deepen with Mars Black, Umber, or a dark primary'
          : 'A touch light — darken slightly with Umber or Mars Black';
    callouts.push({
      axis: 'lightness',
      severity: strong ? 'strong' : 'mild',
      magnitude: absDL,
      message,
    });
  }

  const absDC = Math.abs(dC);
  if (absDC >= DC_TRIGGER) {
    const strong = absDC >= DC_STRONG;
    const message =
      dC < 0
        ? strong
          ? 'Too muted — use purer primaries and less Black or Umber'
          : 'Slightly dull — boost chroma with cleaner primaries'
        : strong
          ? 'Too vivid — mute with Burnt Umber, Ochre, or a complement'
          : 'Slightly bright — tone down with a touch of Umber or Ochre';
    callouts.push({
      axis: 'chroma',
      severity: strong ? 'strong' : 'mild',
      magnitude: absDC,
      message,
    });
  }

  if (dHOk >= DH_TRIGGER && Math.min(mixC, targetC) >= HUE_CHROMA_GATE) {
    const strong = dHOk >= DH_STRONG;
    callouts.push({
      axis: 'hue',
      severity: strong ? 'strong' : 'mild',
      magnitude: dHOk,
      message: describeHueShift(targetH, dHDeg, strong),
    });
  }

  // Fallback for close/muted mixes where ΔE00 > 1.5 (e.g. CIEDE2000 G-factor tint amplification)
  // yet all fixed OKLCH thresholds stayed silent: surface the dominant normalized drift axis.
  if (callouts.length === 0) {
    const normL = absDL / DL_TRIGGER;
    const normC = absDC / DC_TRIGGER;
    const canHue = Math.min(mixC, targetC) >= HUE_CHROMA_GATE && Math.abs(dHDeg) >= 2.5;
    const normH = canHue ? dHOk / DH_TRIGGER : -1;

    if (normL >= normC && normL >= normH && absDL > 1e-4) {
      callouts.push({
        axis: 'lightness',
        severity: 'mild',
        magnitude: absDL,
        message:
          dL < 0
            ? 'A touch dark — brighten slightly with White or Yellow'
            : 'A touch light — darken slightly with Umber or Mars Black',
      });
    } else if (normH >= normC && normH > 0) {
      callouts.push({
        axis: 'hue',
        severity: 'mild',
        magnitude: dHOk,
        message: describeHueShift(targetH, dHDeg, false),
      });
    } else if (absDC > 1e-4) {
      callouts.push({
        axis: 'chroma',
        severity: 'mild',
        magnitude: absDC,
        message:
          dC < 0
            ? 'Slightly dull — boost chroma with cleaner primaries'
            : 'Slightly bright — tone down with a touch of Umber or Ochre',
      });
    }
  }

  callouts.sort((a, b) => b.magnitude - a.magnitude);

  return {
    deltaE,
    score,
    tier,
    isSpotOn: false,
    summary,
    callouts: callouts.slice(0, 2),
    deltas,
  };
}
