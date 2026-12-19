import { describe, expect, it } from 'vitest';
import { addDab, clearMix, createPigmentMix, tossHalf, undo } from '../../engine/color';
import { formatCustomColorTitle, inspectTargetColor } from '../colorInspector';
import { getNearestColorName, STUDIO_COLOR_NAMES } from '../colorNames';
import {
  buildChallengeUrl,
  computeClosenessArc,
  computeDailyStreak,
  computeRolling7DayStats,
  createCustomTarget,
  createDefaultState,
  createEndlessTarget,
  getDailyNumber,
  getDailyTarget,
  getIslandSurfaceHex,
  loadPersistedState,
  parseChallengeFromSearch,
  recordRoundResult,
  resetProgress,
  resolveStartupTarget,
  savePersistedState,
  type PersistedSplotchState,
} from '../gameState';
import {
  evaluateGamutCeiling,
  extractDominantPhotoColors,
  normalizeHexInput,
  QUICK_PICK_SWATCHES,
} from '../paletteStudio';
import {
  buildRecipeStripItems,
  buildSpoilerFreeShareText,
  formatColophonModeTag,
  getShareCardPalette,
  getStudioStampMeta,
  renderShareCardPng,
  SHARE_CARD_EXPORT_HEIGHT,
  SHARE_CARD_EXPORT_WIDTH,
  SHARE_CARD_HEIGHT,
  SHARE_CARD_LOGO_HEIGHT,
  SHARE_CARD_PLAYER_LABEL,
  SHARE_CARD_SCALE,
  SHARE_CARD_SPLIT_Y,
  SHARE_CARD_TAB_RADIUS,
  SHARE_CARD_TARGET_LABEL,
  SHARE_CARD_WIDTH,
} from '../shareCard';
import {
  analyzeSpriteLuminance,
  linearToSrgb,
  srgbToLinear,
  TARGET_SWATCH_SHADOW_FLOOR,
  tintRgbaBuffer,
  tintSpritePixelLinear,
} from '../pigmentTint';

describe('Splotch Studio UI Libs', () => {
  it('provides 120+ curated studio color names and resolves nearest OKLab match', () => {
    expect(STUDIO_COLOR_NAMES.length).toBeGreaterThanOrEqual(120);
    expect(getNearestColorName('#B36B7E').name).toBe('Dusty Berry');
    expect(getNearestColorName('#B46C7F').name).toBe('Dusty Berry');
  });

  it('generates deterministic Daily target and Daily # from YYYY-MM-DD', () => {
    expect(getDailyNumber('2026-12-17')).toBe(14);
    const a = getDailyTarget('2026-12-17');
    const b = getDailyTarget('2026-12-17');
    const nextDay = getDailyTarget('2026-12-18');
    expect(a.hex).toBe(b.hex);
    expect(a.colorName).toBe(b.colorName);
    expect(a.dailyNumber).toBe(14);
    expect(nextDay.dailyNumber).toBe(15);
    expect(nextDay.hex).not.toBe(a.hex);
  });

  it('round-trips stateless Friend Challenge URLs safely', () => {
    const url = buildChallengeUrl('https://splotch.example/play', {
      hex: '#B36B7E',
      by: 'Miles',
      score: 94.6,
      dabs: 6,
    });
    const parsed = parseChallengeFromSearch(new URL(url).search);
    expect(parsed).not.toBeNull();
    expect(parsed?.mode).toBe('challenge');
    expect(parsed?.hex).toBe('#B36B7E');
    expect(parsed?.challenge?.challengerName).toBe('Miles');
    expect(parsed?.challenge?.challengerScore).toBe(94.6);
    expect(parsed?.challenge?.challengerDabs).toBe(6);
  });

  it('tracks Daily streaks, 7-day rolling stats, and >=90% Swatchbook unlocks', () => {
    let state = createDefaultState();
    const d1 = getDailyTarget('2026-12-16');
    const d2 = getDailyTarget('2026-12-17');

    const r1 = recordRoundResult(state, {
      target: d1,
      mixHex: d1.hex,
      score: 88.2,
      deltaE: 3.1,
      dabsUsed: 7,
      now: new Date('2026-12-16T10:00:00Z'),
    });
    expect(r1.newlyUnlockedSwatch).toBe(false);
    state = r1.state;

    const r2 = recordRoundResult(state, {
      target: d2,
      mixHex: d2.hex,
      score: 95.4,
      deltaE: 1.5,
      dabsUsed: 5,
      now: new Date('2026-12-17T10:00:00Z'),
    });
    expect(r2.newlyUnlockedSwatch).toBe(true);
    state = r2.state;

    expect(computeDailyStreak(state.dailyCompleted, '2026-12-17')).toBe(2);
    const stats = computeRolling7DayStats(state.history, new Date('2026-12-17T12:00:00Z').getTime());
    expect(stats.rounds7d).toBe(2);
    expect(stats.avgMatch7d).toBe(91.8);
    expect(stats.medianDeltaE7d).toBe(2.3);
  });

  it('builds spoiler-free share text with closeness arc and embedded URL', () => {
    const target = getDailyTarget('2026-12-17');
    const text = buildSpoilerFreeShareText({
      target,
      mixHex: target.hex,
      score: 96.4,
      deltaE: 1.3,
      tier: 'Excellent',
      dabsUsed: 6,
      closenessArc: [42, 68, 84, 96.4],
      shareUrl: 'https://splotch.app/?t=B36B7E',
    });
    expect(text).toContain('Splotch Daily #14');
    expect(text).toContain('96.4% Match');
    expect(text).toContain('🔴🟠🟡🟢');
    expect(text).toContain('https://splotch.app/?t=B36B7E');
    expect(text).not.toContain('Titanium White');
    expect(text).not.toContain('Phthalo');
  });

  it('unifies light-mode island surface hex to #EFECE6 by default and supports Light N5 neutral gray', () => {
    expect(getIslandSurfaceHex('light', 'munsell_n5')).toBe('#EFECE6');
    expect(getIslandSurfaceHex('light', 'dim_slate')).toBe('#EFECE6');
    expect(getIslandSurfaceHex('light', 'munsell_n5', 'munsell_n5')).toBe('#777777');
    expect(getIslandSurfaceHex('dark', 'munsell_n5')).toBe('#777777');
    expect(getIslandSurfaceHex('dark', 'dim_slate')).toBe('#535353');
  });

  it('preserves exact closenessArc across Toss Half -> Undo and Clear -> Undo', () => {
    const targetHex = '#B36B7E';
    let mix = createPigmentMix('classic_10dab');
    mix = addDab(mix, 'titanium_white', 1);
    mix = addDab(mix, 'quin_magenta', 1);
    mix = addDab(mix, 'burnt_umber', 1);

    const beforeToss = computeClosenessArc(mix.history, targetHex);
    expect(beforeToss).toHaveLength(3);

    const afterToss = tossHalf(mix);
    expect(computeClosenessArc(afterToss.history, targetHex)).toEqual(beforeToss);

    const afterUndoToss = undo(afterToss);
    expect(computeClosenessArc(afterUndoToss.history, targetHex)).toEqual(beforeToss);

    const afterClear = clearMix(afterUndoToss);
    expect(computeClosenessArc(afterClear.history, targetHex)).toEqual([]);

    const afterUndoClear = undo(afterClear);
    expect(computeClosenessArc(afterUndoClear.history, targetHex)).toEqual(beforeToss);
  });

  it('defaults to light theme on first visit even when prefers-color-scheme is dark, while respecting saved dark preference', () => {
    const origWindow = globalThis.window;
    const origStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
      key: () => null,
      length: 0,
    } as Storage;

    try {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
          matchMedia: () => ({ matches: true }),
        },
      });
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: mockStorage,
      });

      const fresh = createDefaultState();
      expect(fresh.settings.theme).toBe('light');
      expect(loadPersistedState().settings.theme).toBe('light');

      savePersistedState({
        ...fresh,
        settings: { ...fresh.settings, theme: 'dark' },
      });
      expect(loadPersistedState().settings.theme).toBe('dark');
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: origWindow,
      });
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: origStorage,
      });
    }
  });

  it('tints pure-white paint sprites in linear light with exact median sRGB match and neutral specular peaks', () => {
    // Construct a synthetic 20-pixel sprite spanning shadow, median body, and specular peak + transparent edge
    const lums = [
      0.32, 0.45, 0.62, 0.72, 0.76, 0.77, 0.77, 0.77, 0.77, 0.77,
      0.77, 0.77, 0.78, 0.80, 0.84, 0.88, 0.91, 0.95, 0.98, 1.0,
    ];
    const rgba = new Uint8ClampedArray((lums.length + 1) * 4);
    for (let i = 0; i < lums.length; i++) {
      const v = Math.round(linearToSrgb(lums[i]) * 255);
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
    // Last pixel is transparent edge (alpha = 0)
    rgba[lums.length * 4 + 3] = 0;

    const stats = analyzeSpriteLuminance(rgba);
    expect(stats.opaqueCount).toBe(lums.length);
    expect(stats.medianLum).toBeCloseTo(0.77, 1);

    // 1. Mid-tone pigment (Dusty Berry #B36B7E = [179, 107, 126])
    const berryOut = tintRgbaBuffer(rgba, '#B36B7E', { specStrength: 0.32 }, stats);
    const medIdx = 7 * 4; // lum = 0.77 (median body)
    expect(Math.abs(berryOut[medIdx] - 179)).toBeLessThanOrEqual(2);
    expect(Math.abs(berryOut[medIdx + 1] - 107)).toBeLessThanOrEqual(2);
    expect(Math.abs(berryOut[medIdx + 2] - 126)).toBeLessThanOrEqual(2);
    expect(berryOut[medIdx + 3]).toBe(255);
    expect(berryOut[lums.length * 4 + 3]).toBe(0);

    // 2. Mars Black (#1D1E20 = [29, 30, 32]) — body accurate, specular peak bright & neutral/achromatic
    const blackOut = tintRgbaBuffer(rgba, '#1D1E20', { specStrength: 0.34 }, stats);
    expect(Math.abs(blackOut[medIdx] - 29)).toBeLessThanOrEqual(2);
    expect(Math.abs(blackOut[medIdx + 1] - 30)).toBeLessThanOrEqual(2);
    expect(Math.abs(blackOut[medIdx + 2] - 32)).toBeLessThanOrEqual(2);

    const peakIdx = 19 * 4; // lum = 1.0 (specular peak)
    const peakR = blackOut[peakIdx];
    const peakG = blackOut[peakIdx + 1];
    const peakB = blackOut[peakIdx + 2];
    expect(peakR).toBeGreaterThan(120);
    expect(peakG).toBeGreaterThan(120);
    expect(peakB).toBeGreaterThan(120);
    expect(Math.max(peakR, peakG, peakB) - Math.min(peakR, peakG, peakB)).toBeLessThanOrEqual(3);
  });

  it('inspects target colors into HEX/RGB/HSL/OKLCH with a neutral non-spoiler studio profile', () => {
    const teal = inspectTargetColor('#2A5C60');
    expect(teal.hex).toBe('#2A5C60');
    expect(teal.rgb).toEqual({ r: 42, g: 92, b: 96 });
    expect(teal.rgbText).toBe('42, 92, 96');
    expect(teal.hslText).toContain('%');
    expect(teal.oklchText).toContain('°');
    expect(teal.profile.toLowerCase()).toContain('teal');
    expect(teal.profile).not.toMatch(/phthalo|cadmium|ultramarine|umber|ochre|hansa|quin|titanium|mars/i);

    const gray = inspectTargetColor('#777777');
    expect(gray.oklch.h).toBeNull();
    expect(gray.oklchText).toContain('—');
    expect(gray.profile.toLowerCase()).toContain('neutral');
  });

  it('builds 3000x1800 (2x Retina) Option C full-bleed share card with solid woodblock chop and clip-free invariant', async () => {
    expect(SHARE_CARD_WIDTH).toBe(1500);
    expect(SHARE_CARD_HEIGHT).toBe(900);
    expect(SHARE_CARD_SCALE).toBe(2);
    expect(SHARE_CARD_EXPORT_WIDTH).toBe(3000);
    expect(SHARE_CARD_EXPORT_HEIGHT).toBe(1800);
    expect(SHARE_CARD_SPLIT_Y).toBe(444);
    expect(SHARE_CARD_TAB_RADIUS).toBe(6);
    expect(SHARE_CARD_LOGO_HEIGHT).toBe(54);
    expect(SHARE_CARD_TARGET_LABEL).toBe('TARGET');
    expect(SHARE_CARD_PLAYER_LABEL).toBe('MINE');

    let mix = createPigmentMix('classic_10dab');
    mix = addDab(mix, 'mars_black', 3);
    mix = addDab(mix, 'phthalo_blue', 2);
    mix = addDab(mix, 'cadmium_red', 0.04);

    const items = buildRecipeStripItems(mix.amounts);
    expect(items.map((i) => i.label)).toEqual(['3× Black', '2× Phthalo', '<0.1× Cad Red']);
    expect(items.map((i) => i.amount)).toEqual([3, 2, 0.04]);
    expect(items.every((i) => !i.label.startsWith('0×'))).toBe(true);

    // Runtime Canvas2D audit: verify 3000x1800 2x scale, zero clip()/arcTo(), solid woodblock chop fill, and no ATELIER SEAL text
    const origDocument = globalThis.document;
    const fillRects: Array<{ fillStyle: string; x: number; y: number; w: number; h: number }> = [];
    const fillStyles: string[] = [];
    const strokeStyles: string[] = [];
    const scaleCalls: Array<[number, number]> = [];
    const canvasDims: Array<[number, number]> = [];
    const texts: string[] = [];
    let clipCalls = 0;
    let arcToCalls = 0;
    let currentFill = '';
    let currentStroke = '';

    const mockCtx = {
      get fillStyle() {
        return currentFill;
      },
      set fillStyle(v: string) {
        currentFill = v;
      },
      get strokeStyle() {
        return currentStroke;
      },
      set strokeStyle(v: string) {
        currentStroke = v;
      },
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      globalAlpha: 1,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'low',
      save() {},
      restore() {},
      scale(sx: number, sy: number) {
        scaleCalls.push([sx, sy]);
      },
      translate() {},
      rotate() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      arc() {},
      fill() {
        fillStyles.push(currentFill);
      },
      stroke() {
        strokeStyles.push(currentStroke);
      },
      drawImage() {},
      clip() {
        clipCalls++;
      },
      arcTo() {
        arcToCalls++;
      },
      fillRect(x: number, y: number, w: number, h: number) {
        fillRects.push({ fillStyle: currentFill, x, y, w, h });
      },
      measureText(t: string) {
        return { width: t.length * 10 };
      },
      fillText(t: string) {
        texts.push(t);
      },
      createRadialGradient() {
        return { addColorStop() {} };
      },
    };

    try {
      const mockCanvas = {
        width: 0,
        height: 0,
        getContext: () => {
          canvasDims.push([mockCanvas.width, mockCanvas.height]);
          return mockCtx;
        },
        toDataURL: () => 'data:image/png;base64,AAAA',
        toBlob: (cb: (b: Blob | null) => void) => cb(null),
      };
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: {
          createElement: () => mockCanvas,
        },
      });

      const target = getDailyTarget('2026-12-18');
      const card = await renderShareCardPng({
        target,
        mixHex: '#5C3E28',
        score: 96.8,
        deltaE: 1.3,
        tier: 'Excellent',
        dabsUsed: 9,
        closenessArc: [62, 85, 96.8],
        shareUrl: 'https://splotch.weecee.dpdns.org',
        mixAmounts: mix.amounts,
        quip: 'Warm umber holds the shadow without muddying.',
        theme: 'dark',
      });

      expect(card).not.toBeNull();
      expect(canvasDims).toEqual([[3000, 1800]]);
      expect(scaleCalls).toEqual([[2, 2]]);
      expect(clipCalls).toBe(0);
      expect(arcToCalls).toBe(0);

      // Verify solid-filled woodblock stamp uses fill() with tier ink and NEVER strokes an outline border
      expect(fillStyles).toContain('#EB6B54');
      expect(strokeStyles).not.toContain('#EB6B54');

      // Verify full-bleed top paint split (0..750 & 750..1500, y: 0..444) + #2E2C29 ceramic chin (y: 444..900)
      expect(fillRects[0]).toEqual({
        fillStyle: target.hex.toUpperCase(),
        x: 0,
        y: 0,
        w: 750,
        h: 444,
      });
      expect(fillRects[1]).toEqual({
        fillStyle: '#5C3E28',
        x: 750,
        y: 0,
        w: 750,
        h: 444,
      });
      expect(fillRects[2]).toEqual({
        fillStyle: '#2E2C29',
        x: 0,
        y: 444,
        w: 1500,
        h: 456,
      });

      const joinedText = texts.join('');
      expect(joinedText).not.toContain('ATELIER');
      expect(joinedText).not.toContain('SEAL');
      expect(joinedText).toContain('EXCELLENT');
      expect(joinedText).toContain('96.8%');
      expect(joinedText).toContain('splotch.weecee.dpdns.org');
    } finally {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: origDocument,
      });
    }
  });

  it('resolves theme-aware archival paper (#F6F3EC / softer #2E2C29), quieter HEX tabs, and solid woodblock stamp inks', () => {
    const light = getShareCardPalette('light');
    expect(light.isDark).toBe(false);
    expect(light.paperHex).toBe('#F6F3EC');
    expect(light.inkPrimary).toBe('#1C1917');
    expect(light.tabFill).toBe('#F8F6F1');
    expect(light.tabHexFill).toBe('rgba(246, 243, 236, 0.72)');
    expect(light.tabLabelInk).toBe('#1C1917');
    expect(light.tabHexInk).toBe('rgba(28, 25, 23, 0.56)');

    const dark = getShareCardPalette('dark');
    expect(dark.isDark).toBe(true);
    expect(dark.paperHex).toBe('#2E2C29');
    expect(dark.inkPrimary).toBe('#F3EFE8');
    expect(dark.tabFill).toBe('#363430');
    expect(dark.tabHexFill).toBe('rgba(46, 44, 41, 0.74)');
    expect(dark.tabLabelInk).toBe('#F3EFE8');
    expect(dark.tabHexInk).toBe('rgba(243, 239, 232, 0.62)');

    const dim = getShareCardPalette('dim');
    expect(dim.isDark).toBe(true);
    expect(dim.paperHex).toBe('#2E2C29');
    expect(dim.tabFill).toBe('#363430');

    expect(getStudioStampMeta(99.7, 0.3, 'light')).toEqual({
      label: 'PERFECT',
      ink: '#2D6A4F',
      textInk: '#F6F3EC',
    });
    expect(getStudioStampMeta(98.1, 0.9, 'light')).toEqual({
      label: 'MASTER EYE',
      ink: '#2D6A4F',
      textInk: '#F6F3EC',
    });
    expect(getStudioStampMeta(96.8, 1.3, 'light')).toEqual({
      label: 'EXCELLENT',
      ink: '#B83B28',
      textInk: '#F6F3EC',
    });
    expect(getStudioStampMeta(89.5, 2.8, 'light')).toEqual({
      label: 'GREAT EYE',
      ink: '#B83B28',
      textInk: '#F6F3EC',
    });
    expect(getStudioStampMeta(76.0, 6.2, 'light')).toEqual({
      label: 'CLOSE',
      ink: '#9A6324',
      textInk: '#F6F3EC',
    });
    expect(getStudioStampMeta(52.0, 14.0, 'light')).toEqual({
      label: 'WARM UP',
      ink: '#57534E',
      textInk: '#F6F3EC',
    });

    expect(getStudioStampMeta(99.7, 0.3, 'dark')).toEqual({
      label: 'PERFECT',
      ink: '#5EC295',
      textInk: '#1C1917',
    });
    expect(getStudioStampMeta(96.8, 1.3, 'dark')).toEqual({
      label: 'EXCELLENT',
      ink: '#EB6B54',
      textInk: '#1C1917',
    });
    expect(getStudioStampMeta(76.0, 6.2, 'dim')).toEqual({
      label: 'CLOSE',
      ink: '#E0A458',
      textInk: '#1C1917',
    });
    expect(getStudioStampMeta(52.0, 14.0, 'dark')).toEqual({
      label: 'WARM UP',
      ink: '#B5AEA6',
      textInk: '#1C1917',
    });
  });

  it('persists volume and vibrationEnabled defaults and clamps invalid stored volume', () => {
    const origStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
      key: () => null,
      length: 0,
    } as Storage;

    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: mockStorage,
      });

      const fresh = createDefaultState();
      expect(fresh.settings.volume).toBe(0.85);
      expect(fresh.settings.vibrationEnabled).toBe(true);

      savePersistedState({
        ...fresh,
        settings: { ...fresh.settings, volume: 0.42, vibrationEnabled: false },
      });
      const reloaded = loadPersistedState();
      expect(reloaded.settings.volume).toBe(0.42);
      expect(reloaded.settings.vibrationEnabled).toBe(false);

      // Out-of-range volume clamps safely
      savePersistedState({
        ...fresh,
        settings: { ...fresh.settings, volume: 4.5 },
      });
      expect(loadPersistedState().settings.volume).toBe(1);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: origStorage,
      });
    }
  });

  it('persists endlessVibe in gameState and falls back to all on invalid stored value', () => {
    const origStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
      key: () => null,
      length: 0,
    } as Storage;

    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: mockStorage,
      });

      const fresh = createDefaultState();
      expect(fresh.settings.endlessVibe).toBe('all');

      savePersistedState({
        ...fresh,
        settings: { ...fresh.settings, endlessVibe: 'botanical' },
      });
      expect(loadPersistedState().settings.endlessVibe).toBe('botanical');

      // Endless target preserves selected vibe
      const endlessTarget = createEndlessTarget(12345, 'botanical');
      expect(endlessTarget.mode).toBe('endless');
      expect(endlessTarget.vibe).toBe('botanical');

      // Invalid stored vibe gracefully falls back to 'all'
      store.set(
        'splotch_state_v1',
        JSON.stringify({
          ...fresh,
          settings: { ...fresh.settings, endlessVibe: 'not_a_real_vibe' },
        }),
      );
      expect(loadPersistedState().settings.endlessVibe).toBe('all');
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: origStorage,
      });
    }
  });

  it('normalizes custom hex inputs, builds custom targets, evaluates gamut ceiling, and extracts diverse photo colors', () => {
    expect(normalizeHexInput('c46548')).toBe('#C46548');
    expect(normalizeHexInput('#abc')).toBe('#AABBCC');
    expect(normalizeHexInput('not-hex')).toBeNull();
    expect(QUICK_PICK_SWATCHES).toHaveLength(8);

    const custom = createCustomTarget('c46548', 'picker');
    expect(custom.mode).toBe('custom');
    expect(custom.hex).toBe('#C46548');
    expect(custom.customSource).toBe('picker');
    expect(custom.colorName).toBe(formatCustomColorTitle('#C46548'));
    expect(custom.colorName.length).toBeGreaterThan(4);

    // Physical studio color -> easy or close mixable
    const terracottaReport = evaluateGamutCeiling('#C46548');
    expect(terracottaReport.maxScore).toBeGreaterThanOrEqual(92);
    expect(['easy', 'close']).toContain(terracottaReport.tier);
    expect(terracottaReport.summary).toContain('mixable');

    // Pure neon digital green -> out of physical paint gamut
    const neonReport = evaluateGamutCeiling('#00FF00');
    expect(neonReport.tier).toBe('out_of_gamut');
    expect(neonReport.maxScore).toBeLessThan(92);
    expect(neonReport.summary).toContain('Out of paint gamut');
    expect(neonReport.closestHex).toMatch(/^#[0-9A-F]{6}$/);

    // Photo palette extraction picks distinct colors from a synthetic 5-band RGBA image
    const w = 50;
    const h = 10;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const bands: [number, number, number][] = [
      [196, 101, 72],
      [143, 163, 104],
      [29, 61, 166],
      [243, 225, 177],
      [168, 40, 84],
    ];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [r, g, b] = bands[Math.floor(x / 10)];
        const idx = (y * w + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }
    const extracted = extractDominantPhotoColors(rgba, w, h, 5);
    expect(extracted).toHaveLength(5);
    expect(new Set(extracted).size).toBe(5);
  });

  it('resetProgress wipes streaks, history, daily completion, and swatchbook while preserving user settings', () => {
    const base = createDefaultState();
    let state: PersistedSplotchState = {
      ...base,
      settings: {
        ...base.settings,
        theme: 'dark',
        darkMat: 'dim_slate',
        handedness: 'left',
        muted: true,
        volume: 0.35,
        vibrationEnabled: false,
        hasSeenTour: true,
        endlessVibe: 'autumn',
      },
    };

    const daily = getDailyTarget('2026-12-18');
    state = recordRoundResult(state, {
      target: daily,
      mixHex: daily.hex,
      score: 97.2,
      deltaE: 1.1,
      dabsUsed: 5,
      now: new Date('2026-12-18T08:00:00Z'),
    }).state;

    expect(Object.keys(state.dailyCompleted)).toHaveLength(1);
    expect(state.history).toHaveLength(1);
    expect(Object.keys(state.swatchbook)).toHaveLength(1);
    expect(computeDailyStreak(state.dailyCompleted, '2026-12-18')).toBe(1);

    const cleared = resetProgress(state);
    expect(cleared.dailyCompleted).toEqual({});
    expect(cleared.history).toEqual([]);
    expect(cleared.swatchbook).toEqual({});
    expect(computeDailyStreak(cleared.dailyCompleted, '2026-12-18')).toBe(0);

    // User preferences remain completely intact
    expect(cleared.settings.theme).toBe('dark');
    expect(cleared.settings.darkMat).toBe('dim_slate');
    expect(cleared.settings.handedness).toBe('left');
    expect(cleared.settings.muted).toBe(true);
    expect(cleared.settings.volume).toBe(0.35);
    expect(cleared.settings.vibrationEnabled).toBe(false);
    expect(cleared.settings.hasSeenTour).toBe(true);
    expect(cleared.settings.endlessVibe).toBe('autumn');
  });

  it('persists hasSeenTour in gameState and falls back to false on missing or invalid stored values', () => {
    const origStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
      key: () => null,
      length: 0,
    } as Storage;

    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: mockStorage,
      });

      const fresh = createDefaultState();
      expect(fresh.settings.hasSeenTour).toBe(false);
      expect(loadPersistedState().settings.hasSeenTour).toBe(false);

      savePersistedState({
        ...fresh,
        settings: { ...fresh.settings, hasSeenTour: true },
      });
      expect(loadPersistedState().settings.hasSeenTour).toBe(true);

      // Invalid stored type gracefully falls back to false
      store.set(
        'splotch_state_v1',
        JSON.stringify({
          ...fresh,
          settings: { ...fresh.settings, hasSeenTour: 'yes' },
        }),
      );
      expect(loadPersistedState().settings.hasSeenTour).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: origStorage,
      });
    }
  });

  it('enforces Target Swatch shadow floor >= 0.78 and restrained satin specular parity in pigmentTint', () => {
    expect(TARGET_SWATCH_SHADOW_FLOOR).toBeCloseTo(0.78, 2);

    const stats = { medianLum: 0.78, specLum: 0.90, maxLum: 1.0, opaqueCount: 100 };
    const midLin: [number, number, number] = [srgbToLinear(0.70), srgbToLinear(0.42), srgbToLinear(0.49)];

    // Deep photographic trough (lum = 0.10) must not plunge below 0.78x target linear luminance
    const trough = tintSpritePixelLinear(0.10, midLin, stats, { specStrength: 0.13 });
    expect(trough[0] / midLin[0]).toBeCloseTo(0.78, 2);
    expect(trough[1] / midLin[1]).toBeCloseTo(0.78, 2);
    expect(trough[2] / midLin[2]).toBeCloseTo(0.78, 2);

    // Median body reproduces exact target color (1.00x)
    const body = tintSpritePixelLinear(stats.medianLum, midLin, stats, { specStrength: 0.13 });
    expect(body[0]).toBeCloseTo(midLin[0], 4);
    expect(body[1]).toBeCloseTo(midLin[1], 4);
    expect(body[2]).toBeCloseTo(midLin[2], 4);

    // Specular peak adds restrained neutral satin catchlight (~0.13)
    const peak = tintSpritePixelLinear(1.0, midLin, stats, { specStrength: 0.13 });
    expect(peak[0] - midLin[0] * 1.04).toBeCloseTo(0.13, 2);
  });

  it('persists endlessDifficulty, formats colophon & spoiler-free share text cleanly for Standard/Hard/Impossible', () => {
    const origStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
      key: () => null,
      length: 0,
    } as Storage;

    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: mockStorage,
      });

      const fresh = createDefaultState();
      expect(fresh.settings.endlessDifficulty).toBe('standard');

      savePersistedState({
        ...fresh,
        settings: { ...fresh.settings, endlessDifficulty: 'impossible' },
      });
      expect(loadPersistedState().settings.endlessDifficulty).toBe('impossible');

      // Invalid stored difficulty falls back to 'standard'
      store.set(
        'splotch_state_v1',
        JSON.stringify({
          ...fresh,
          settings: { ...fresh.settings, endlessDifficulty: 'ultra_mega' },
        }),
      );
      expect(loadPersistedState().settings.endlessDifficulty).toBe('standard');
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: origStorage,
      });
    }

    const stdAll = createEndlessTarget(101, 'all', 'standard');
    const hardAll = createEndlessTarget(102, 'all', 'hard');
    const impAll = createEndlessTarget(103, 'all', 'impossible');
    const hardBotanical = createEndlessTarget(104, 'botanical', 'hard');
    const impPastels = createEndlessTarget(105, 'pastels', 'impossible');

    expect(formatColophonModeTag(stdAll)).toBe('ENDLESS STUDIO');
    expect(formatColophonModeTag(hardAll)).toBe('ENDLESS · HARD');
    expect(formatColophonModeTag(impAll)).toBe('ENDLESS · IMPOSSIBLE');
    expect(formatColophonModeTag(hardBotanical)).toBe('ENDLESS · BOTANICAL · HARD');
    expect(formatColophonModeTag(impPastels)).toBe('ENDLESS · PASTELS · IMPOSSIBLE');

    const baseShare = {
      mixHex: '#7A8E62',
      score: 94.2,
      deltaE: 1.8,
      tier: 'Excellent' as const,
      dabsUsed: 7,
      closenessArc: [55, 78, 94.2],
      shareUrl: 'https://splotch.weecee.dpdns.org/?t=7A8E62',
    };

    const stdText = buildSpoilerFreeShareText({ ...baseShare, target: stdAll });
    const hardText = buildSpoilerFreeShareText({ ...baseShare, target: hardAll });
    const impText = buildSpoilerFreeShareText({ ...baseShare, target: impAll });

    expect(stdText).toContain(`Splotch · ${stdAll.colorName}`);
    expect(stdText).not.toContain('Hard');
    expect(stdText).not.toContain('Impossible');
    expect(hardText).toContain(`Splotch Endless · Hard · ${hardAll.colorName}`);
    expect(impText).toContain(`Splotch Endless · Impossible · ${impAll.colorName}`);
  });

  it('auto-switches completed Daily to Endless on startup, prevents overwriting Daily, and rolls over next day', () => {
    const todayKey = '2026-12-18';
    const tomorrowKey = '2026-12-19';
    const base = createDefaultState();
    let state: PersistedSplotchState = {
      ...base,
      settings: {
        ...base.settings,
        endlessVibe: 'ceramic',
        endlessDifficulty: 'hard',
      },
    };

    // Before completion: startup resolves today's Daily
    const beforeComplete = resolveStartupTarget(state, { todayKey });
    expect(beforeComplete.mode).toBe('daily');
    expect(beforeComplete.dateKey).toBe(todayKey);

    // Record first Daily completion with mixAmounts & closenessArc
    const dailyMixAmounts = addDab(createPigmentMix('classic_10dab'), 'yellow_ochre', 2).amounts;
    state = recordRoundResult(state, {
      target: beforeComplete,
      mixHex: '#C49540',
      score: 91.4,
      deltaE: 2.3,
      dabsUsed: 2,
      mixAmounts: dailyMixAmounts,
      closenessArc: [62, 91.4],
      now: new Date('2026-12-18T09:00:00Z'),
    }).state;

    expect(state.dailyCompleted[todayKey]?.score).toBe(91.4);
    expect(state.dailyCompleted[todayKey]?.mixAmounts?.yellow_ochre).toBe(2);
    expect(state.dailyCompleted[todayKey]?.closenessArc).toEqual([62, 91.4]);

    // Replay guard: attempting to record today's Daily again does NOT overwrite saved completion
    state = recordRoundResult(state, {
      target: beforeComplete,
      mixHex: beforeComplete.hex,
      score: 100.0,
      deltaE: 0,
      dabsUsed: 5,
      now: new Date('2026-12-18T10:00:00Z'),
    }).state;
    expect(state.dailyCompleted[todayKey]?.score).toBe(91.4);
    expect(state.dailyCompleted[todayKey]?.mixHex).toBe('#C49540');

    // After completion: startup auto-switches to Endless preserving vibe & difficulty
    const afterComplete = resolveStartupTarget(state, { todayKey, endlessSeed: 777 });
    expect(afterComplete.mode).toBe('endless');
    expect(afterComplete.vibe).toBe('ceramic');
    expect(afterComplete.difficulty).toBe('hard');

    // Friend Challenge URL still takes precedence even when today's Daily is done
    const challengeStart = resolveStartupTarget(state, {
      todayKey,
      search: '?t=B36B7E&by=Miles',
    });
    expect(challengeStart.mode).toBe('challenge');
    expect(challengeStart.hex).toBe('#B36B7E');

    // Next-day rollover: tomorrow's Daily opens normally as playable
    const nextDayStart = resolveStartupTarget(state, { todayKey: tomorrowKey });
    expect(nextDayStart.mode).toBe('daily');
    expect(nextDayStart.dateKey).toBe(tomorrowKey);
    expect(nextDayStart.dailyNumber).toBe(getDailyNumber(tomorrowKey));
  });
});
