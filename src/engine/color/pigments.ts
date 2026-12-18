export type PigmentId =
  | 'titanium_white'
  | 'mars_black'
  | 'hansa_yellow'
  | 'yellow_ochre'
  | 'cadmium_red'
  | 'quin_magenta'
  | 'ultramarine_blue'
  | 'phthalo_blue'
  | 'burnt_umber';

export interface PigmentDef {
  readonly id: PigmentId;
  readonly name: string;
  readonly ciCode: string;
  readonly hex: string;
  readonly tintingStrength: number;
  readonly role: string;
}

export const PALETTE: readonly PigmentDef[] = [
  {
    id: 'titanium_white',
    name: 'Titanium White',
    ciCode: 'PW6',
    hex: '#F8F8F6',
    tintingStrength: 1.0,
    role: 'Opaque tinting base; raises lightness cleanly without chalky blue shift.',
  },
  {
    id: 'mars_black',
    name: 'Mars Black',
    ciCode: 'PBk11',
    hex: '#1D1E20',
    tintingStrength: 1.4,
    role: 'Neutral-cool shading base; darkens and mutes value without overpowering in 1 dab.',
  },
  {
    id: 'hansa_yellow',
    name: 'Hansa Yellow Light',
    ciCode: 'PY3',
    hex: '#F7E225',
    tintingStrength: 0.75,
    role: 'Cool lemon primary; mixes vivid greens with Phthalo Blue and bright oranges with Cadmium Red.',
  },
  {
    id: 'yellow_ochre',
    name: 'Yellow Ochre',
    ciCode: 'PY43',
    hex: '#C9963B',
    tintingStrength: 0.85,
    role: 'Warm muted earth yellow; shortcuts olive, sand, gold, and skin tones.',
  },
  {
    id: 'cadmium_red',
    name: 'Cadmium Red Light',
    ciCode: 'PR108',
    hex: '#E23828',
    tintingStrength: 1.1,
    role: 'Warm scarlet primary; mixes vivid tangerine with Hansa Yellow and terracotta with Ochre.',
  },
  {
    id: 'quin_magenta',
    name: 'Quinacridone Magenta',
    ciCode: 'PR122',
    hex: '#B81D65',
    tintingStrength: 1.35,
    role: 'Cool red-magenta primary; mixes vivid violet with Ultramarine and clean rose with White.',
  },
  {
    id: 'ultramarine_blue',
    name: 'Ultramarine Blue',
    ciCode: 'PB29',
    hex: '#1F3BA8',
    tintingStrength: 1.15,
    role: 'Warm red-leaning blue; mixes deep royal purple with Quin Magenta and chromatic charcoal with Umber.',
  },
  {
    id: 'phthalo_blue',
    name: 'Phthalo Blue (GS)',
    ciCode: 'PB15:3',
    hex: '#0B4C8C',
    tintingStrength: 1.85,
    role: 'Cool green-leaning cyan-blue; mixes electric teal and vivid green with Hansa Yellow.',
  },
  {
    id: 'burnt_umber',
    name: 'Burnt Umber',
    ciCode: 'PBr7',
    hex: '#5C3A26',
    tintingStrength: 1.25,
    role: 'Dark warm earth brown; shortcuts wood, espresso, and natural desaturation.',
  },
] as const;

export const PIGMENT_IDS: readonly PigmentId[] = PALETTE.map((p) => p.id);
export const PIGMENT_COUNT = PALETTE.length;
export const MAX_CLASSIC_VOLUME = 10;
export const MIN_TOSS_VOLUME = 0.25;
export const VOLUME_EPSILON = 1e-6;

export const PIGMENT_BY_ID: Readonly<Record<PigmentId, PigmentDef>> = Object.fromEntries(
  PALETTE.map((p) => [p.id, p]),
) as Record<PigmentId, PigmentDef>;

export const PIGMENT_INDEX: Readonly<Record<PigmentId, number>> = Object.fromEntries(
  PALETTE.map((p, idx) => [p.id, idx]),
) as Record<PigmentId, number>;

export interface NeutralMatPreset {
  readonly id: 'studio_gray' | 'night_slate' | 'ceramic';
  readonly label: string;
  readonly hex: string;
  readonly relativeLuminance: number;
}

export const NEUTRAL_MATS: readonly NeutralMatPreset[] = [
  { id: 'studio_gray', label: 'Studio Gray', hex: '#777777', relativeLuminance: 0.184 },
  { id: 'night_slate', label: 'Night Slate', hex: '#535353', relativeLuminance: 0.087 },
  { id: 'ceramic', label: 'Ceramic', hex: '#EFECE6', relativeLuminance: 0.841 },
] as const;

export type PigmentAmounts = Record<PigmentId, number>;
export type SlabMode = 'classic_10dab' | 'studio_precision';

export type SlabAction =
  | { readonly type: 'ADD_DAB'; readonly pigmentId: PigmentId; readonly delta: number }
  | { readonly type: 'TOSS_HALF' }
  | { readonly type: 'SET_RATIO'; readonly amounts: Readonly<PigmentAmounts> }
  | { readonly type: 'CLEAR' };

export interface PigmentMix {
  readonly amounts: Readonly<PigmentAmounts>;
  readonly history: readonly SlabAction[];
  readonly mode: SlabMode;
}

export type SlabState = PigmentMix;

export function createEmptyAmounts(): PigmentAmounts {
  return {
    titanium_white: 0,
    mars_black: 0,
    hansa_yellow: 0,
    yellow_ochre: 0,
    cadmium_red: 0,
    quin_magenta: 0,
    ultramarine_blue: 0,
    phthalo_blue: 0,
    burnt_umber: 0,
  };
}

export function createPigmentMix(mode: SlabMode = 'classic_10dab'): PigmentMix {
  return {
    amounts: createEmptyAmounts(),
    history: [],
    mode,
  };
}

function extractAmounts(mixOrAmounts: PigmentMix | Partial<PigmentAmounts>): Partial<PigmentAmounts> {
  if ('amounts' in mixOrAmounts && mixOrAmounts.amounts && typeof mixOrAmounts.amounts === 'object') {
    return (mixOrAmounts as PigmentMix).amounts;
  }
  return mixOrAmounts as Partial<PigmentAmounts>;
}

export function totalVolume(mixOrAmounts: PigmentMix | Partial<PigmentAmounts>): number {
  const amounts = extractAmounts(mixOrAmounts);
  let sum = 0;
  for (const id of PIGMENT_IDS) {
    const v = amounts[id] ?? 0;
    if (Number.isFinite(v) && v > 0) sum += v;
  }
  return sum;
}

export function isEmptyMix(mixOrAmounts: PigmentMix | Partial<PigmentAmounts>): boolean {
  return totalVolume(mixOrAmounts) <= VOLUME_EPSILON;
}

export function canTossHalf(mixOrAmounts: PigmentMix | Partial<PigmentAmounts>): boolean {
  return totalVolume(mixOrAmounts) >= MIN_TOSS_VOLUME * 2 - VOLUME_EPSILON;
}

export function formatDabCount(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '0';
  if (amount < 0.1) return '<0.1';
  const nearestInt = Math.round(amount);
  if (Math.abs(amount - nearestInt) < 1e-3) {
    return String(nearestInt);
  }
  const roundedHundredths = Math.round(amount * 100) / 100;
  const roundedInt = Math.round(roundedHundredths);
  if (Math.abs(roundedHundredths - roundedInt) < 1e-6) {
    return String(roundedInt);
  }
  return roundedHundredths.toFixed(2).replace(/\.?0+$/, '');
}

export function canAddDab(mix: PigmentMix, delta = 1.0): boolean {
  if (!Number.isFinite(delta) || delta <= 0) return false;
  if (mix.mode === 'classic_10dab') {
    return totalVolume(mix.amounts) + delta <= MAX_CLASSIC_VOLUME + VOLUME_EPSILON;
  }
  return true;
}

function applyAction(amounts: Readonly<PigmentAmounts>, action: SlabAction): PigmentAmounts {
  switch (action.type) {
    case 'ADD_DAB': {
      const next = { ...amounts };
      next[action.pigmentId] = Math.max(0, next[action.pigmentId] + action.delta);
      return next;
    }
    case 'TOSS_HALF': {
      const next = createEmptyAmounts();
      let sum = 0;
      for (const id of PIGMENT_IDS) {
        const v = amounts[id] * 0.5;
        // Preserve minority floating-point volumes (never round to integers).
        if (Number.isFinite(v) && v > 1e-12) {
          next[id] = v;
          sum += v;
        }
      }
      // Collapse sub-epsilon totals cleanly to zero so isEmptyMix never leaves zombie residuals.
      if (sum <= VOLUME_EPSILON) {
        return createEmptyAmounts();
      }
      return next;
    }
    case 'SET_RATIO': {
      const next = createEmptyAmounts();
      for (const id of PIGMENT_IDS) {
        const v = action.amounts[id] ?? 0;
        next[id] = Number.isFinite(v) && v > 0 ? v : 0;
      }
      return next;
    }
    case 'CLEAR':
      return createEmptyAmounts();
  }
}

export function addDab(mix: PigmentMix, pigmentId: PigmentId, delta = 1.0): PigmentMix {
  if (!canAddDab(mix, delta)) {
    return mix;
  }
  const action: SlabAction = { type: 'ADD_DAB', pigmentId, delta };
  return {
    mode: mix.mode,
    amounts: applyAction(mix.amounts, action),
    history: [...mix.history, action],
  };
}

export function tossHalf(mix: PigmentMix): PigmentMix {
  if (!canTossHalf(mix)) {
    return mix;
  }
  const action: SlabAction = { type: 'TOSS_HALF' };
  return {
    mode: mix.mode,
    amounts: applyAction(mix.amounts, action),
    history: [...mix.history, action],
  };
}

export function setRatio(mix: PigmentMix, partialAmounts: Partial<PigmentAmounts>): PigmentMix {
  const sanitized = createEmptyAmounts();
  let sum = 0;
  for (const id of PIGMENT_IDS) {
    const v = partialAmounts[id] ?? 0;
    if (Number.isFinite(v) && v > 0) {
      sanitized[id] = v;
      sum += v;
    }
  }
  const finalAmounts = sum <= VOLUME_EPSILON ? createEmptyAmounts() : sanitized;
  const action: SlabAction = { type: 'SET_RATIO', amounts: finalAmounts };
  return {
    mode: mix.mode,
    amounts: finalAmounts,
    history: [...mix.history, action],
  };
}

export function clear(mix: PigmentMix): PigmentMix {
  if (isEmptyMix(mix)) {
    return mix;
  }
  const action: SlabAction = { type: 'CLEAR' };
  return {
    mode: mix.mode,
    amounts: createEmptyAmounts(),
    history: [...mix.history, action],
  };
}

export const clearMix = clear;

export function undo(mix: PigmentMix): PigmentMix {
  if (mix.history.length === 0) {
    return mix;
  }
  const nextHistory = mix.history.slice(0, -1);
  let amounts = createEmptyAmounts();
  for (const action of nextHistory) {
    amounts = applyAction(amounts, action);
  }
  return {
    mode: mix.mode,
    amounts,
    history: nextHistory,
  };
}

export function getNormalizedRatios(mixOrAmounts: PigmentMix | Partial<PigmentAmounts>): PigmentAmounts {
  const amounts = extractAmounts(mixOrAmounts);
  const total = totalVolume(amounts);
  const out = createEmptyAmounts();
  if (total <= VOLUME_EPSILON) return out;
  for (const id of PIGMENT_IDS) {
    const v = amounts[id] ?? 0;
    out[id] = Number.isFinite(v) && v > 0 ? v / total : 0;
  }
  return out;
}

export function amountsToArray(amounts: Partial<PigmentAmounts>): Float64Array {
  const arr = new Float64Array(PIGMENT_COUNT);
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    const v = amounts[PIGMENT_IDS[i]] ?? 0;
    arr[i] = Number.isFinite(v) && v > 0 ? v : 0;
  }
  return arr;
}

export function arrayToAmounts(counts: ArrayLike<number>): PigmentAmounts {
  const out = createEmptyAmounts();
  for (let i = 0; i < PIGMENT_COUNT; i++) {
    const v = counts[i] ?? 0;
    out[PIGMENT_IDS[i]] = Number.isFinite(v) && v > 0 ? v : 0;
  }
  return out;
}
