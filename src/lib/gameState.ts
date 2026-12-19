import {
  addDab,
  clearMix,
  createPigmentMix,
  deltaE00,
  generateTargetColor,
  isEndlessDifficulty,
  isStudioVibe,
  mixPigmentsToHex,
  scoreFromDeltaE,
  tossHalf,
  type EndlessDifficulty,
  type GeneratedTarget,
  type PigmentAmounts,
  type SlabAction,
  type StudioVibe,
} from '../engine/color';
import { formatCustomColorTitle } from './colorInspector';
import { getNearestColorName } from './colorNames';

export type GameMode = 'daily' | 'endless' | 'challenge' | 'custom';
export type ThemeMode = 'light' | 'dark';
export type LightMatMode = 'ceramic' | 'munsell_n5';
export type DarkMatMode = 'munsell_n5' | 'dim_slate';
export type Handedness = 'right' | 'left';

export interface FriendChallenge {
  readonly hex: string;
  readonly challengerName: string;
  readonly challengerScore: number | null;
  readonly challengerDabs: number | null;
}

export interface ActiveTarget {
  readonly mode: GameMode;
  readonly hex: string;
  readonly colorName: string;
  readonly dailyNumber?: number;
  readonly dateKey?: string;
  readonly vibe?: StudioVibe;
  readonly difficulty?: EndlessDifficulty;
  readonly customSource?: 'picker' | 'photo';
  readonly generated?: GeneratedTarget;
  readonly challenge?: FriendChallenge;
}

export interface RoundHistoryEntry {
  readonly timestamp: number;
  readonly dateKey: string;
  readonly mode: GameMode;
  readonly targetHex: string;
  readonly mixHex: string;
  readonly colorName: string;
  readonly score: number;
  readonly deltaE: number;
  readonly dabsUsed: number;
}

export interface DailyCompletion {
  readonly dateKey: string;
  readonly dailyNumber: number;
  readonly targetHex: string;
  readonly mixHex: string;
  readonly colorName: string;
  readonly score: number;
  readonly deltaE: number;
  readonly dabsUsed: number;
  readonly mixAmounts?: PigmentAmounts;
  readonly closenessArc?: number[];
}

export interface SwatchbookEntry {
  readonly name: string;
  readonly hex: string;
  readonly bestScore: number;
  readonly bestDeltaE: number;
  readonly unlockedAt: string;
  readonly count: number;
}

export interface SplotchSettings {
  theme: ThemeMode;
  lightMat: LightMatMode;
  darkMat: DarkMatMode;
  handedness: Handedness;
  muted: boolean;
  volume: number;
  vibrationEnabled: boolean;
  hasSeenOnboarding: boolean;
  hasSeenTour: boolean;
  playerName: string;
  endlessVibe: StudioVibe;
  endlessDifficulty: EndlessDifficulty;
}

export interface PersistedSplotchState {
  readonly version: 1;
  readonly settings: SplotchSettings;
  readonly dailyCompleted: Record<string, DailyCompletion>;
  readonly history: RoundHistoryEntry[];
  readonly swatchbook: Record<string, SwatchbookEntry>;
}

const STORAGE_KEY = 'splotch_state_v1';
/** Anchor epoch so 2026-12-17 = Daily #14 */
const DAILY_EPOCH_UTC = Date.UTC(2026, 11, 4);
const MS_PER_DAY = 86_400_000;

export const SWATCHBOOK_UNLOCK_SCORE = 90;

export function getTodayDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateKeyUTC(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

export function getDailyNumber(dateKey: string): number {
  const diffDays = Math.floor((parseDateKeyUTC(dateKey) - DAILY_EPOCH_UTC) / MS_PER_DAY);
  return Math.max(1, diffDays + 1);
}

/** Deterministic FNV-1a 32-bit hash for YYYY-MM-DD daily seed. */
export function hashDateKey(dateKey: string): number {
  let h = 2166136261 >>> 0;
  const input = `splotch-daily-v1:${dateKey}`;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function getDailyTarget(dateKey: string = getTodayDateKey()): ActiveTarget {
  const seed = hashDateKey(dateKey);
  const dailyNumber = getDailyNumber(dateKey);
  const generated = generateTargetColor({
    seed,
    minDabs: 3,
    maxDabs: 8,
    minPigments: 2,
    maxPigments: 4,
    minLightness: 0.34,
    maxLightness: 0.86,
  });
  const colorName = getNearestColorName(generated.hex).name;
  return {
    mode: 'daily',
    hex: generated.hex.toUpperCase(),
    colorName,
    dailyNumber,
    dateKey,
    generated,
  };
}

export function createEndlessTarget(
  seed?: number,
  vibe: StudioVibe = 'all',
  difficulty: EndlessDifficulty = 'standard',
): ActiveTarget {
  const resolvedSeed = seed ?? ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0);
  const resolvedVibe: StudioVibe = isStudioVibe(vibe) ? vibe : 'all';
  const resolvedDifficulty: EndlessDifficulty = isEndlessDifficulty(difficulty)
    ? difficulty
    : 'standard';
  const generated = generateTargetColor({
    seed: resolvedSeed,
    minDabs: 3,
    maxDabs: resolvedDifficulty === 'standard' ? 8 : 10,
    minPigments: resolvedDifficulty === 'standard' ? 2 : 3,
    maxPigments: 4,
    vibe: resolvedVibe,
    difficulty: resolvedDifficulty,
    ...(resolvedVibe === 'all' ? { minLightness: 0.3, maxLightness: 0.88 } : {}),
  });
  const colorName = getNearestColorName(generated.hex).name;
  return {
    mode: 'endless',
    hex: generated.hex.toUpperCase(),
    colorName,
    vibe: resolvedVibe,
    difficulty: resolvedDifficulty,
    generated,
  };
}

/**
 * Resolves the initial target on app startup:
 * 1. Explicit Friend Challenge URL (`?t=...`) takes priority.
 * 2. If today's Daily is already completed, auto-switch directly to Endless
 *    preserving the player's saved Vibe and Endless difficulty tier.
 * 3. Otherwise load today's Daily puzzle.
 */
export function resolveStartupTarget(
  state: PersistedSplotchState,
  options: { search?: string; todayKey?: string; endlessSeed?: number } = {},
): ActiveTarget {
  if (options.search) {
    const challenge = parseChallengeFromSearch(options.search);
    if (challenge) return challenge;
  }
  const today = options.todayKey ?? getTodayDateKey();
  if (state.dailyCompleted[today]) {
    return createEndlessTarget(
      options.endlessSeed,
      state.settings.endlessVibe,
      state.settings.endlessDifficulty,
    );
  }
  return getDailyTarget(today);
}

export function createCustomTarget(
  rawHex: string,
  source: 'picker' | 'photo' = 'picker',
): ActiveTarget {
  const hex = normalizeHexParam(rawHex) ?? '#8FA368';
  const colorName = formatCustomColorTitle(hex);
  return {
    mode: 'custom',
    hex,
    colorName,
    customSource: source,
  };
}

export function normalizeHexParam(raw: string | null): string | null {
  if (!raw) return null;
  const clean = raw.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return `#${clean.toUpperCase()}`;
}

export function parseChallengeFromSearch(search: string): ActiveTarget | null {
  const params = new URLSearchParams(search);
  const hex = normalizeHexParam(params.get('t'));
  if (!hex) return null;

  const rawBy = (params.get('by') ?? '').trim().slice(0, 24);
  const challengerName = rawBy || 'A friend';

  const rawScore = params.get('s');
  const parsedScore = rawScore !== null && rawScore !== '' ? Number(rawScore) : NaN;
  const challengerScore =
    Number.isFinite(parsedScore) && parsedScore >= 0 && parsedScore <= 100
      ? Math.round(parsedScore * 10) / 10
      : null;

  const rawDabs = params.get('d');
  const parsedDabs = rawDabs !== null && rawDabs !== '' ? Number(rawDabs) : NaN;
  const challengerDabs =
    Number.isFinite(parsedDabs) && parsedDabs > 0 && parsedDabs <= 100
      ? Math.round(parsedDabs * 100) / 100
      : null;

  const colorName = getNearestColorName(hex).name;

  return {
    mode: 'challenge',
    hex,
    colorName,
    challenge: {
      hex,
      challengerName,
      challengerScore,
      challengerDabs,
    },
  };
}

export function buildChallengeUrl(
  baseUrl: string,
  params: { hex: string; by?: string; score?: number; dabs?: number },
): string {
  const cleanHex = params.hex.replace(/^#/, '').toUpperCase();
  const url = new URL(baseUrl);
  url.search = '';
  url.searchParams.set('t', cleanHex);
  if (params.by && params.by.trim()) {
    url.searchParams.set('by', params.by.trim().slice(0, 24));
  }
  if (params.score !== undefined && Number.isFinite(params.score)) {
    url.searchParams.set('s', (Math.round(params.score * 10) / 10).toFixed(1));
  }
  if (params.dabs !== undefined && Number.isFinite(params.dabs)) {
    url.searchParams.set('d', String(Math.round(params.dabs * 100) / 100));
  }
  return url.toString();
}

export function createDefaultState(): PersistedSplotchState {
  return {
    version: 1,
    settings: {
      theme: 'light',
      lightMat: 'ceramic',
      darkMat: 'munsell_n5',
      handedness: 'right',
      muted: false,
      volume: 0.85,
      vibrationEnabled: true,
      hasSeenOnboarding: false,
      hasSeenTour: false,
      playerName: '',
      endlessVibe: 'all',
      endlessDifficulty: 'standard',
    },
    dailyCompleted: {},
    history: [],
    swatchbook: {},
  };
}

export function loadPersistedState(): PersistedSplotchState {
  const fallback = createDefaultState();
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedSplotchState>;
    if (!parsed || typeof parsed !== 'object') return fallback;
    const rawSettings = parsed.settings ?? ({} as Partial<SplotchSettings>);
    const mergedVolume =
      typeof rawSettings.volume === 'number' && Number.isFinite(rawSettings.volume)
        ? Math.min(Math.max(rawSettings.volume, 0), 1)
        : fallback.settings.volume;
    const mergedVibration =
      typeof rawSettings.vibrationEnabled === 'boolean'
        ? rawSettings.vibrationEnabled
        : fallback.settings.vibrationEnabled;
    const mergedHasSeenTour =
      typeof rawSettings.hasSeenTour === 'boolean'
        ? rawSettings.hasSeenTour
        : fallback.settings.hasSeenTour;
    const mergedVibe: StudioVibe = isStudioVibe(rawSettings.endlessVibe)
      ? rawSettings.endlessVibe
      : fallback.settings.endlessVibe;
    const mergedDifficulty: EndlessDifficulty = isEndlessDifficulty(rawSettings.endlessDifficulty)
      ? rawSettings.endlessDifficulty
      : fallback.settings.endlessDifficulty;

    const mergedLightMat: LightMatMode =
      rawSettings.lightMat === 'munsell_n5' || rawSettings.lightMat === 'ceramic'
        ? rawSettings.lightMat
        : fallback.settings.lightMat;
    const mergedDarkMat: DarkMatMode =
      rawSettings.darkMat === 'dim_slate' || rawSettings.darkMat === 'munsell_n5'
        ? rawSettings.darkMat
        : fallback.settings.darkMat;

    return {
      version: 1,
      settings: {
        ...fallback.settings,
        ...rawSettings,
        lightMat: mergedLightMat,
        darkMat: mergedDarkMat,
        volume: mergedVolume,
        vibrationEnabled: mergedVibration,
        hasSeenTour: mergedHasSeenTour,
        endlessVibe: mergedVibe,
        endlessDifficulty: mergedDifficulty,
      },
      dailyCompleted:
        parsed.dailyCompleted && typeof parsed.dailyCompleted === 'object'
          ? parsed.dailyCompleted
          : {},
      history: Array.isArray(parsed.history) ? parsed.history.slice(-200) : [],
      swatchbook:
        parsed.swatchbook && typeof parsed.swatchbook === 'object' ? parsed.swatchbook : {},
    };
  } catch {
    return fallback;
  }
}

export function savePersistedState(state: PersistedSplotchState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-browsing errors cleanly
  }
}

/**
 * Resets streaks, round history, daily completions, and swatchbook unlocks while
 * preserving the player's studio preferences (theme, ground, handedness, audio, tour).
 */
export function resetProgress(state: PersistedSplotchState): PersistedSplotchState {
  return {
    ...state,
    dailyCompleted: {},
    history: [],
    swatchbook: {},
  };
}

export function recordRoundResult(
  state: PersistedSplotchState,
  result: {
    target: ActiveTarget;
    mixHex: string;
    score: number;
    deltaE: number;
    dabsUsed: number;
    mixAmounts?: Readonly<PigmentAmounts>;
    closenessArc?: readonly number[];
    now?: Date;
  },
): { state: PersistedSplotchState; newlyUnlockedSwatch: boolean } {
  const nowDate = result.now ?? new Date();
  const dateKey = result.target.dateKey ?? getTodayDateKey(nowDate);
  const roundedScore = Math.round(result.score * 10) / 10;
  const roundedDeltaE = Math.round(result.deltaE * 100) / 100;

  const entry: RoundHistoryEntry = {
    timestamp: nowDate.getTime(),
    dateKey,
    mode: result.target.mode,
    targetHex: result.target.hex,
    mixHex: result.mixHex.toUpperCase(),
    colorName: result.target.colorName,
    score: roundedScore,
    deltaE: roundedDeltaE,
    dabsUsed: Math.round(result.dabsUsed * 100) / 100,
  };

  const nextDaily = { ...state.dailyCompleted };
  if (result.target.mode === 'daily') {
    const prev = nextDaily[dateKey];
    if (!prev) {
      nextDaily[dateKey] = {
        dateKey,
        dailyNumber: result.target.dailyNumber ?? getDailyNumber(dateKey),
        targetHex: result.target.hex,
        mixHex: result.mixHex.toUpperCase(),
        colorName: result.target.colorName,
        score: roundedScore,
        deltaE: roundedDeltaE,
        dabsUsed: entry.dabsUsed,
        ...(result.mixAmounts ? { mixAmounts: { ...result.mixAmounts } } : {}),
        ...(result.closenessArc ? { closenessArc: [...result.closenessArc] } : {}),
      };
    }
  }

  const nextSwatchbook = { ...state.swatchbook };
  let newlyUnlockedSwatch = false;
  if (result.score >= SWATCHBOOK_UNLOCK_SCORE) {
    const key = result.target.colorName;
    const prev = nextSwatchbook[key];
    if (!prev) {
      newlyUnlockedSwatch = true;
      nextSwatchbook[key] = {
        name: key,
        hex: result.target.hex,
        bestScore: roundedScore,
        bestDeltaE: roundedDeltaE,
        unlockedAt: dateKey,
        count: 1,
      };
    } else {
      nextSwatchbook[key] = {
        ...prev,
        bestScore: Math.max(prev.bestScore, roundedScore),
        bestDeltaE: Math.min(prev.bestDeltaE, roundedDeltaE),
        count: prev.count + 1,
      };
    }
  }

  const nextState: PersistedSplotchState = {
    ...state,
    dailyCompleted: nextDaily,
    history: [...state.history, entry].slice(-200),
    swatchbook: nextSwatchbook,
  };

  return { state: nextState, newlyUnlockedSwatch };
}

export function computeDailyStreak(
  dailyCompleted: Record<string, DailyCompletion>,
  todayKey: string = getTodayDateKey(),
): number {
  const keys = Object.keys(dailyCompleted);
  if (keys.length === 0) return 0;

  let cursorUtc = parseDateKeyUTC(todayKey);
  if (!dailyCompleted[todayKey]) {
    // Allow active streak if yesterday was completed and today hasn't been played yet
    cursorUtc -= MS_PER_DAY;
  }

  let streak = 0;
  while (true) {
    const d = new Date(cursorUtc);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate(),
    ).padStart(2, '0')}`;
    if (!dailyCompleted[key]) break;
    streak++;
    cursorUtc -= MS_PER_DAY;
  }
  return streak;
}

export interface RollingStats {
  readonly rounds7d: number;
  readonly avgMatch7d: number | null;
  readonly medianDeltaE7d: number | null;
  readonly totalRounds: number;
}

export function computeRolling7DayStats(
  history: readonly RoundHistoryEntry[],
  nowMs: number = Date.now(),
): RollingStats {
  const cutoff = nowMs - 7 * MS_PER_DAY;
  const recent = history.filter((r) => r.timestamp >= cutoff);
  if (recent.length === 0) {
    return {
      rounds7d: 0,
      avgMatch7d: null,
      medianDeltaE7d: null,
      totalRounds: history.length,
    };
  }

  const avgMatch7d =
    Math.round((recent.reduce((acc, r) => acc + r.score, 0) / recent.length) * 10) / 10;

  const sortedDE = recent.map((r) => r.deltaE).sort((a, b) => a - b);
  const mid = Math.floor(sortedDE.length / 2);
  const rawMedian =
    sortedDE.length % 2 === 1 ? sortedDE[mid] : (sortedDE[mid - 1] + sortedDE[mid]) / 2;
  const medianDeltaE7d = Math.round(rawMedian * 10) / 10;

  return {
    rounds7d: recent.length,
    avgMatch7d,
    medianDeltaE7d,
    totalRounds: history.length,
  };
}

export function getIslandSurfaceHex(
  theme: ThemeMode,
  darkMat: DarkMatMode,
  lightMat: LightMatMode = 'ceramic',
): string {
  if (theme === 'light') return lightMat === 'munsell_n5' ? '#777777' : '#EFECE6';
  return darkMat === 'dim_slate' ? '#535353' : '#777777';
}

/**
 * Deterministically derives the spoiler-free closeness arc directly from a mix's
 * action history so Toss Half, Undo, and Clear -> Undo always stay in exact sync.
 */
export function computeClosenessArc(
  history: readonly SlabAction[],
  targetHex: string,
): number[] {
  let sim = createPigmentMix('classic_10dab');
  let arc: number[] = [];

  for (const action of history) {
    if (action.type === 'ADD_DAB') {
      sim = addDab(sim, action.pigmentId, action.delta);
      const hex = mixPigmentsToHex(sim);
      if (hex) {
        arc.push(scoreFromDeltaE(deltaE00(hex, targetHex)));
      }
    } else if (action.type === 'TOSS_HALF') {
      sim = tossHalf(sim);
    } else if (action.type === 'CLEAR') {
      sim = clearMix(sim);
      arc = [];
    }
  }

  return arc;
}

export function countActivePigmentBeads(
  amounts: Readonly<PigmentAmounts>,
): { pigmentId: keyof PigmentAmounts; amount: number }[] {
  return (Object.entries(amounts) as [keyof PigmentAmounts, number][])
    .filter(([, amt]) => amt > 1e-4)
    .sort((a, b) => b[1] - a[1])
    .map(([pigmentId, amount]) => ({ pigmentId, amount }));
}
