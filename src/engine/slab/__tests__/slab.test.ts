import { describe, expect, it, vi } from 'vitest';
import {
  addDab,
  createPigmentMix,
  hexToSRGB,
  mixPigmentsToHex,
  NEUTRAL_MATS,
  PIGMENT_BY_ID,
  tossHalf as tossPigmentMixHalf,
  totalVolume,
} from '../../color';
import {
  DAB_BOUND_MAX,
  DAB_BOUND_MIN,
  MAX_SLAB_DPR,
  SlabEngine,
  type RgbTuple,
} from '../index';

function createHeadlessCanvas(width = 360, height = 360): HTMLCanvasElement {
  return {
    width,
    height,
    getBoundingClientRect: () => ({ width, height }) as DOMRect,
    getContext: () => null,
  } as unknown as HTMLCanvasElement;
}

function createMock2DCanvas(width = 360, height = 360) {
  const calls: string[] = [];
  const ctx2d = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    save: vi.fn(() => calls.push('save')),
    restore: vi.fn(() => calls.push('restore')),
    beginPath: vi.fn(() => calls.push('beginPath')),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(() => calls.push('fill')),
    stroke: vi.fn(() => calls.push('stroke')),
    fillRect: vi.fn(() => calls.push('fillRect')),
    clearRect: vi.fn(() => calls.push('clearRect')),
    drawImage: vi.fn(() => calls.push('drawImage')),
    createRadialGradient: vi.fn(() => ({
      addColorStop: vi.fn(),
    })),
  };

  const canvas = {
    width,
    height,
    getBoundingClientRect: () => ({ width, height }) as DOMRect,
    getContext: vi.fn((type: string) => (type === '2d' ? ctx2d : null)),
  } as unknown as HTMLCanvasElement;

  return { canvas, ctx2d, calls };
}

describe('SlabEngine', () => {
  it('clamps DPR to MAX_SLAB_DPR (2) and falls back cleanly to headless when no context exists', () => {
    const engine = new SlabEngine();
    const canvas = createHeadlessCanvas(390, 420);

    engine.mount(canvas, { dpr: 3.5, surfaceColor: '#777777', autoResize: false });

    expect(engine.getRendererBackend()).toBe('headless');
    expect(engine.getDpr()).toBe(MAX_SLAB_DPR);
    expect(engine.getSurfaceColor()).toBe('#777777');

    engine.resize(400, 400, 4);
    expect(engine.getDpr()).toBe(MAX_SLAB_DPR);

    // Destroy must be idempotent
    engine.destroy();
    engine.destroy();
    expect(engine.getRendererBackend()).toBe('headless');
  });

  it('falls back to Canvas2DSlabRenderer when WebGL2 is unavailable', () => {
    const { canvas, ctx2d } = createMock2DCanvas(320, 320);
    const engine = new SlabEngine();

    engine.mount(canvas, { surfaceColor: '#EFECE6', dpr: 3, autoResize: false });
    expect(engine.getRendererBackend()).toBe('canvas2d');
    expect(canvas.width).toBe(640);
    expect(canvas.height).toBe(640);
    expect(ctx2d.fillRect).toHaveBeenCalled();

    engine.dropDab([226, 56, 40], 0.5, 0.5);
    engine.strokeKnife(0.35, 0.5, 0.65, 0.5, 1.0);
    expect(ctx2d.fill).toHaveBeenCalled();
    expect(ctx2d.stroke).toHaveBeenCalled();

    engine.destroy();
  });

  it('supports all three neutral studio mat presets without throwing', () => {
    const engine = new SlabEngine();
    for (const mat of NEUTRAL_MATS) {
      engine.setSurfaceColor(mat.hex);
      expect(engine.getSurfaceColor()).toBe(mat.hex.toUpperCase());
    }
    expect(() => engine.setSurfaceColor('not-a-hex')).toThrow();
  });

  it('clamps explicit dab coordinates inside safe slab bounds and clusters omitted coordinates', () => {
    const engine = new SlabEngine();

    const clampedLow = engine.dropDab([247, 226, 37], -0.4, -1.2);
    expect(clampedLow.x).toBe(DAB_BOUND_MIN);
    expect(clampedLow.y).toBe(DAB_BOUND_MIN);

    const clampedHigh = engine.dropDab([11, 76, 140], 1.5, 2.0);
    expect(clampedHigh.x).toBe(DAB_BOUND_MAX);
    expect(clampedHigh.y).toBe(DAB_BOUND_MAX);

    engine.clear();
    const placements = Array.from({ length: 10 }, () => engine.dropDab([200, 120, 80]));
    expect(placements[0].x).toBeCloseTo(0.5, 5);
    expect(placements[0].y).toBeCloseTo(0.5, 5);

    for (const p of placements) {
      expect(p.x).toBeGreaterThanOrEqual(DAB_BOUND_MIN);
      expect(p.x).toBeLessThanOrEqual(DAB_BOUND_MAX);
      expect(p.y).toBeGreaterThanOrEqual(DAB_BOUND_MIN);
      expect(p.y).toBeLessThanOrEqual(DAB_BOUND_MAX);
    }
  });

  it('tracks mixProgress monotonically under knife strokes and converges to Kubelka-Munk target color', () => {
    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { autoResize: false });

    expect(engine.getMixProgress()).toBe(0);
    expect(engine.isEmpty()).toBe(true);

    // Build a real Kubelka-Munk mix (Hansa Yellow + Phthalo Blue -> emerald green)
    let kmMix = createPigmentMix('classic_10dab');
    kmMix = addDab(kmMix, 'hansa_yellow', 1);
    const yellowRgb = hexToSRGB(PIGMENT_BY_ID.hansa_yellow.hex);
    engine.setTargetColor(yellowRgb);
    engine.dropDab(yellowRgb, 0.45, 0.5);

    // Single pigment is already uniform
    expect(engine.getMixProgress()).toBe(1);
    expect(engine.getKnifeTipColor()).toEqual(yellowRgb);

    kmMix = addDab(kmMix, 'phthalo_blue', 1);
    const targetHex = mixPigmentsToHex(kmMix)!;
    const targetRgb: RgbTuple = hexToSRGB(targetHex);
    const blueRgb = hexToSRGB(PIGMENT_BY_ID.phthalo_blue.hex);

    engine.setTargetColor(targetRgb);
    engine.dropDab(blueRgb, 0.55, 0.5);

    // Adding a contrasting pigment must drop mixProgress below 1
    const afterSecondDab = engine.getMixProgress();
    expect(afterSecondDab).toBeLessThan(0.8);
    expect(afterSecondDab).toBeGreaterThanOrEqual(0);

    // Stroking far away from paint must not advance mixProgress
    engine.strokeKnife(0.02, 0.02, 0.08, 0.08, 1.0);
    expect(engine.getMixProgress()).toBe(afterSecondDab);

    // Repeated knife strokes across the paint cluster advance mixProgress monotonically to 1
    let prev = afterSecondDab;
    for (let i = 0; i < 12; i++) {
      const fromX = i % 2 === 0 ? 0.35 : 0.65;
      const toX = i % 2 === 0 ? 0.65 : 0.35;
      engine.strokeKnife(fromX, 0.5, toX, 0.5, 1.2);
      const curr = engine.getMixProgress();
      expect(curr).toBeGreaterThanOrEqual(prev);
      expect(curr).toBeLessThanOrEqual(1);
      prev = curr;
    }
    expect(engine.getMixProgress()).toBe(1);

    // smoothFinishBlend locks exact Kubelka-Munk target color on knife tip
    engine.smoothFinishBlend();
    expect(engine.getMixProgress()).toBe(1);
    expect(engine.getKnifeTipColor()).toEqual(targetRgb);
  });

  it('preserves tossHalf volume invariants matching PigmentMix.tossHalf()', () => {
    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { autoResize: false });

    // No-op on empty slab
    engine.tossHalf();
    expect(engine.getVolume()).toBe(0);
    expect(engine.isEmpty()).toBe(true);

    // Add 3 dabs to both PigmentMix and SlabEngine
    let kmMix = createPigmentMix('classic_10dab');
    kmMix = addDab(kmMix, 'titanium_white', 1);
    kmMix = addDab(kmMix, 'titanium_white', 1);
    kmMix = addDab(kmMix, 'cadmium_red', 1);

    engine.dropDab(hexToSRGB(PIGMENT_BY_ID.titanium_white.hex), 0.4, 0.5);
    engine.dropDab(hexToSRGB(PIGMENT_BY_ID.titanium_white.hex), 0.6, 0.5);
    engine.dropDab(hexToSRGB(PIGMENT_BY_ID.cadmium_red.hex), 0.5, 0.5);

    expect(engine.getVolume()).toBeCloseTo(totalVolume(kmMix), 6);

    // Repeated tossHalf preserves continuous floating-point halving (3 -> 1.5 -> 0.75 -> 0.375)
    for (let step = 0; step < 3; step++) {
      kmMix = tossPigmentMixHalf(kmMix);
      engine.tossHalf();
      expect(engine.getVolume()).toBeCloseTo(totalVolume(kmMix), 6);
      expect(engine.isEmpty()).toBe(false);
    }

    // Clear resets everything
    engine.clear();
    expect(engine.getVolume()).toBe(0);
    expect(engine.getDabCount()).toBe(0);
    expect(engine.getMixProgress()).toBe(0);
    expect(engine.getKnifeTipColor()).toEqual([0, 0, 0]);
    expect(engine.isEmpty()).toBe(true);
  });
});
