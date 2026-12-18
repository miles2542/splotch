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
  AUTO_MIX_SWIRL_DURATION_MS,
  computeHomogeneityFromRgba,
  computeKnifeOverlayGeometry,
  DAB_BOUND_MAX,
  DAB_BOUND_MIN,
  DEFAULT_HANDLE_TO_BLADE_OFFSET,
  DEFAULT_SWIRL_DURATION_MS,
  evaluateNeutralStudioLighting,
  MAX_SLAB_DPR,
  MAX_SLAB_SNAPSHOTS,
  projectKnifeSpriteToSlab,
  resolveBladeTipFromHandle,
  SlabEngine,
  SWIRL_CHOREOGRAPHY_STYLES,
  type RgbTuple,
  type SwirlChoreographyStyle,
  type SwirlReplayFrame,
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

  it('tracks blendProgress and isBlended accurately and converges to Kubelka-Munk target color', () => {
    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { autoResize: false });

    expect(engine.getBlendProgress()).toBe(0);
    expect(engine.isBlended()).toBe(false);
    expect(engine.isEmpty()).toBe(true);

    // Build a real Kubelka-Munk mix (Hansa Yellow + Phthalo Blue -> emerald green)
    let kmMix = createPigmentMix('classic_10dab');
    kmMix = addDab(kmMix, 'hansa_yellow', 1);
    const yellowRgb = hexToSRGB(PIGMENT_BY_ID.hansa_yellow.hex);
    engine.setTargetColor(yellowRgb);
    engine.dropDab(yellowRgb, 0.45, 0.5);

    // Single pigment is already uniform
    expect(engine.getBlendProgress()).toBe(1);
    expect(engine.isBlended()).toBe(true);
    expect(engine.getKnifeTipColor()).toEqual(yellowRgb);

    kmMix = addDab(kmMix, 'phthalo_blue', 1);
    const targetHex = mixPigmentsToHex(kmMix)!;
    const targetRgb: RgbTuple = hexToSRGB(targetHex);
    const blueRgb = hexToSRGB(PIGMENT_BY_ID.phthalo_blue.hex);

    engine.setTargetColor(targetRgb);
    engine.dropDab(blueRgb, 0.55, 0.5);

    // Adding a contrasting pigment must drop blendProgress and clear isBlended
    const afterSecondDab = engine.getBlendProgress();
    expect(afterSecondDab).toBeLessThan(0.6);
    expect(engine.isBlended()).toBe(false);

    // Stroking far away from paint must not advance blendProgress
    engine.strokeKnife(0.02, 0.02, 0.08, 0.08, 1.0);
    expect(engine.getBlendProgress()).toBe(afterSecondDab);
    expect(engine.isBlended()).toBe(false);

    // Repeated knife strokes across the paint cluster advance blendProgress monotonically to blended
    let prev = afterSecondDab;
    for (let i = 0; i < 14; i++) {
      const fromX = i % 2 === 0 ? 0.34 : 0.66;
      const toX = i % 2 === 0 ? 0.66 : 0.34;
      engine.strokeKnife(fromX, 0.5, toX, 0.5, 1.2);
      const curr = engine.getBlendProgress();
      expect(curr).toBeGreaterThanOrEqual(prev);
      expect(curr).toBeLessThanOrEqual(1);
      prev = curr;
    }
    expect(engine.isBlended()).toBe(true);
    expect(engine.getBlendProgress()).toBeGreaterThanOrEqual(0.82);

    // smoothFinishBlend locks exact Kubelka-Munk target color on knife tip
    engine.smoothFinishBlend();
    expect(engine.getBlendProgress()).toBe(1);
    expect(engine.isBlended()).toBe(true);
    expect(engine.getKnifeTipColor()).toEqual(targetRgb);
  });

  it('returns isBlended = false when an unmixed yellow dab sits on blended green paint, and true once swept', () => {
    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { autoResize: false });

    const greenRgb: RgbTuple = [72, 128, 76];
    const yellowRgb = hexToSRGB(PIGMENT_BY_ID.hansa_yellow.hex);
    const mixedTargetRgb: RgbTuple = [118, 152, 66];

    // Establish a 5-dab blended green slab (reproducing the 6th-dab real-device bug)
    engine.setTargetColor(greenRgb);
    for (let i = 0; i < 5; i++) {
      engine.dropDab(greenRgb, 0.38 + i * 0.03, 0.5);
    }
    engine.smoothFinishBlend();
    expect(engine.isBlended()).toBe(true);

    // Drop a contrasting unmixed yellow dab off to the right
    engine.setTargetColor(mixedTargetRgb);
    engine.dropDab(yellowRgb, 0.72, 0.48);

    // Must immediately report NOT blended while the yellow dab sits untouched
    expect(engine.isBlended()).toBe(false);
    expect(engine.getBlendState().hasUntouchedDab).toBe(true);
    expect(engine.getBlendProgress()).toBeLessThan(0.6);

    // Stroking ONLY on the left green region without touching the yellow dab must keep isBlended = false
    for (let i = 0; i < 12; i++) {
      engine.strokeKnife(0.22, 0.45, 0.42, 0.55, 1.3);
    }
    expect(engine.isBlended()).toBe(false);
    expect(engine.getBlendState().hasUntouchedDab).toBe(true);

    // Now sweep directly through the yellow dab and fold it into the green slab
    for (let i = 0; i < 16; i++) {
      const fromX = i % 2 === 0 ? 0.34 : 0.78;
      const toX = i % 2 === 0 ? 0.78 : 0.34;
      engine.strokeKnife(fromX, 0.48, toX, 0.49, 1.3);
    }
    expect(engine.isBlended()).toBe(true);
    expect(engine.getBlendState().hasUntouchedDab).toBe(false);
  });

  it('detects color spread on 32x32 RGBA homogeneity samples (unmixed yellow patch vs uniform green)', () => {
    const totalPixels = 32 * 32;
    const unmixed = new Uint8Array(totalPixels * 4);
    const uniform = new Uint8Array(totalPixels * 4);

    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      // 90% green paint, 10% bright unmixed yellow dab
      const isYellowPatch = i < Math.floor(totalPixels * 0.1);
      unmixed[idx] = isYellowPatch ? 247 : 74;
      unmixed[idx + 1] = isYellowPatch ? 226 : 128;
      unmixed[idx + 2] = isYellowPatch ? 37 : 78;
      unmixed[idx + 3] = 255;

      uniform[idx] = 104;
      uniform[idx + 1] = 148;
      uniform[idx + 2] = 70;
      uniform[idx + 3] = 255;
    }

    const unmixedStats = computeHomogeneityFromRgba(unmixed)!;
    const uniformStats = computeHomogeneityFromRgba(uniform)!;

    expect(unmixedStats.sampleCount).toBe(totalPixels);
    expect(unmixedStats.rmsSpread).toBeGreaterThan(0.12);
    expect(unmixedStats.p98Spread).toBeGreaterThan(0.3);

    expect(uniformStats.sampleCount).toBe(totalPixels);
    expect(uniformStats.rmsSpread).toBeCloseTo(0, 5);
    expect(uniformStats.p98Spread).toBeLessThan(0.02);
  });

  it('computes handle-to-blade offset up-and-left for right-handed and up-and-right for left-handed', () => {
    const rightPose = resolveBladeTipFromHandle(0.6, 0.65, 'right');
    expect(rightPose.handleX).toBeCloseTo(0.6, 5);
    expect(rightPose.handleY).toBeCloseTo(0.65, 5);
    expect(rightPose.bladeX).toBeCloseTo(0.6 + DEFAULT_HANDLE_TO_BLADE_OFFSET.dx, 5);
    expect(rightPose.bladeY).toBeCloseTo(0.65 + DEFAULT_HANDLE_TO_BLADE_OFFSET.dy, 5);
    expect(rightPose.bladeX).toBeLessThan(rightPose.handleX);
    expect(rightPose.bladeY).toBeLessThan(rightPose.handleY);

    const leftPose = resolveBladeTipFromHandle(0.4, 0.65, 'left');
    expect(leftPose.bladeX).toBeCloseTo(0.4 - DEFAULT_HANDLE_TO_BLADE_OFFSET.dx, 5);
    expect(leftPose.bladeY).toBeCloseTo(0.65 + DEFAULT_HANDLE_TO_BLADE_OFFSET.dy, 5);
    expect(leftPose.bladeX).toBeGreaterThan(leftPose.handleX);
    expect(leftPose.bladeY).toBeLessThan(leftPose.handleY);

    // Clamping near top-left edge stays within safe slab bounds
    const clamped = resolveBladeTipFromHandle(0.02, 0.02, 'right');
    expect(clamped.bladeX).toBeGreaterThanOrEqual(0.02);
    expect(clamped.bladeY).toBeGreaterThanOrEqual(0.02);
  });

  it('preserves exact sRGB identity on flat puddles and strictly achromatic lighting on ridges', () => {
    // All 9 studio pigments + neutral grays must be bit-exact on flat puddles (grad = 0, rim = 0)
    const testColors: RgbTuple[] = [
      ...Object.values(PIGMENT_BY_ID).map((p) => hexToSRGB(p.hex)),
      [119, 119, 119],
      [239, 236, 230],
      [255, 255, 255],
      [0, 0, 0],
    ];

    for (const rgb of testColors) {
      const lit = evaluateNeutralStudioLighting(rgb, 0, 0, 1, 0);
      expect(lit).toEqual(rgb);
    }

    // Sloped ridge on neutral mid-gray must stay strictly achromatic (zero warm/cool tint)
    const litRidge = evaluateNeutralStudioLighting([128, 128, 128], 0.35, -0.35, 1, 0);
    expect(litRidge[0]).toBe(litRidge[1]);
    expect(litRidge[1]).toBe(litRidge[2]);
    expect(litRidge[0]).toBeGreaterThan(128);
  });

  it('drives programmatic figure-8 swirl replay via animateSwirlMix to blend dabs', async () => {
    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { autoResize: false });

    const red = hexToSRGB(PIGMENT_BY_ID.cadmium_red.hex);
    const yellow = hexToSRGB(PIGMENT_BY_ID.hansa_yellow.hex);
    const orange: RgbTuple = [238, 134, 38];

    engine.setTargetColor(orange);
    engine.dropDab(red, 0.42, 0.48);
    engine.dropDab(yellow, 0.58, 0.52);
    expect(engine.isBlended()).toBe(false);

    const frames: SwirlReplayFrame[] = [];
    await engine.animateSwirlMix(600, (f) => frames.push(f));

    expect(frames.length).toBeGreaterThan(10);
    expect(frames[frames.length - 1].progress).toBe(1);
    expect(engine.isBlended()).toBe(true);
    expect(engine.getBlendProgress()).toBe(1);
    expect(engine.getKnifeTipColor()).toEqual(orange);
  });

  it('preserves tossHalf volume invariants matching PigmentMix.tossHalf()', () => {
    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { autoResize: false });

    engine.tossHalf();
    expect(engine.getVolume()).toBe(0);
    expect(engine.isEmpty()).toBe(true);

    let kmMix = createPigmentMix('classic_10dab');
    kmMix = addDab(kmMix, 'titanium_white', 1);
    kmMix = addDab(kmMix, 'titanium_white', 1);
    kmMix = addDab(kmMix, 'cadmium_red', 1);

    engine.dropDab(hexToSRGB(PIGMENT_BY_ID.titanium_white.hex), 0.4, 0.5);
    engine.dropDab(hexToSRGB(PIGMENT_BY_ID.titanium_white.hex), 0.6, 0.5);
    engine.dropDab(hexToSRGB(PIGMENT_BY_ID.cadmium_red.hex), 0.5, 0.5);

    expect(engine.getVolume()).toBeCloseTo(totalVolume(kmMix), 6);

    for (let step = 0; step < 3; step++) {
      kmMix = tossPigmentMixHalf(kmMix);
      engine.tossHalf();
      expect(engine.getVolume()).toBeCloseTo(totalVolume(kmMix), 6);
      expect(engine.isEmpty()).toBe(false);
    }

    engine.clear();
    expect(engine.getVolume()).toBe(0);
    expect(engine.getDabCount()).toBe(0);
    expect(engine.getBlendProgress()).toBe(0);
    expect(engine.isBlended()).toBe(false);
    expect(engine.getKnifeTipColor()).toEqual([0, 0, 0]);
    expect(engine.isEmpty()).toBe(true);
  });

  it('aligns palette knife handle grip and blade tip exactly for both right-handed and left-handed modes', () => {
    const handleGrip = { x: 0.7553, y: 0.7564 };
    const bladeTip = { x: 0.0338, y: 0.0338 };
    const spriteW = 104;
    const spriteH = 105;
    const slabW = 360;
    const slabH = 420;

    for (const handedness of ['right', 'left'] as const) {
      const geom = computeKnifeOverlayGeometry(
        handleGrip,
        bladeTip,
        spriteW,
        spriteH,
        slabW,
        slabH,
        handedness,
      );

      expect(geom.scaleX).toBe(handedness === 'left' ? -1 : 1);
      expect(geom.renderedHandleGrip.x).toBeCloseTo(
        handedness === 'left' ? 1 - handleGrip.x : handleGrip.x,
        6,
      );
      expect(geom.renderedBladeTip.x).toBeCloseTo(
        handedness === 'left' ? 1 - bladeTip.x : bladeTip.x,
        6,
      );

      const pointerX = handedness === 'left' ? 0.35 : 0.65;
      const pointerY = 0.68;
      const proj = projectKnifeSpriteToSlab(
        pointerX,
        pointerY,
        handleGrip,
        bladeTip,
        spriteW,
        spriteH,
        slabW,
        slabH,
        handedness,
      );
      const pose = resolveBladeTipFromHandle(pointerX, pointerY, handedness, geom.offset);

      // Rendered wooden handle grip must land directly under the touch pointer
      expect(proj.handlePixelX).toBeCloseTo(pointerX * slabW, 5);
      expect(proj.handlePixelY).toBeCloseTo(pointerY * slabH, 5);
      expect(proj.handleNormX).toBeCloseTo(pose.handleX, 6);
      expect(proj.handleNormY).toBeCloseTo(pose.handleY, 6);

      // Rendered steel blade tip must land directly on the active mixing contact point
      expect(proj.bladeNormX).toBeCloseTo(pose.bladeX, 6);
      expect(proj.bladeNormY).toBeCloseTo(pose.bladeY, 6);
      expect(proj.bladePixelX).toBeCloseTo(pose.bladeX * slabW, 5);
      expect(proj.bladePixelY).toBeCloseTo(pose.bladeY * slabH, 5);

      if (handedness === 'left') {
        expect(proj.bladePixelX).toBeGreaterThan(proj.handlePixelX);
      } else {
        expect(proj.bladePixelX).toBeLessThan(proj.handlePixelX);
      }
      expect(proj.bladePixelY).toBeLessThan(proj.handlePixelY);
    }
  });

  it('keeps steep impasto gradients velvety on dark paint while preserving flat-puddle sRGB identity', () => {
    const darkPaint: RgbTuple = [48, 52, 58];
    expect(evaluateNeutralStudioLighting(darkPaint, 0, 0, 1, 0)).toEqual(darkPaint);

    // Even an extreme slope must stay softly lit rather than spiking into harsh plastic white glare
    const steepLit = evaluateNeutralStudioLighting(darkPaint, 3.0, -3.0, 1, 0);
    expect(Math.max(...steepLit)).toBeLessThan(155);
    expect(steepLit[2]).toBeGreaterThanOrEqual(steepLit[0]);
  });

  it('restores exact pre-toss blended state via snapshot undo after tossHalf and clear', () => {
    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { autoResize: false });

    const pigments: RgbTuple[] = [
      hexToSRGB(PIGMENT_BY_ID.titanium_white.hex),
      hexToSRGB(PIGMENT_BY_ID.mars_black.hex),
      hexToSRGB(PIGMENT_BY_ID.yellow_ochre.hex),
      hexToSRGB(PIGMENT_BY_ID.cadmium_red.hex),
      hexToSRGB(PIGMENT_BY_ID.quin_magenta.hex),
      hexToSRGB(PIGMENT_BY_ID.phthalo_blue.hex),
    ];
    const targetRgb: RgbTuple = [96, 88, 102];
    engine.setTargetColor(targetRgb);

    for (const rgb of pigments) {
      engine.dropDab(rgb);
    }
    expect(engine.getDabCount()).toBe(6);
    expect(engine.getVolume()).toBe(6);
    expect(engine.isBlended()).toBe(false);

    // Blend all 6 dabs thoroughly
    engine.smoothFinishBlend();
    expect(engine.isBlended()).toBe(true);
    const preTossProgress = engine.getBlendProgress();
    const preTossTip = engine.getKnifeTipColor();

    // Toss half, then undo -> must restore the blended 6-dab slab (NOT unmixed dabs)
    engine.tossHalf();
    expect(engine.getVolume()).toBeCloseTo(3, 6);

    expect(engine.undo()).toBe(true);
    expect(engine.getVolume()).toBeCloseTo(6, 6);
    expect(engine.getDabCount()).toBe(6);
    expect(engine.isBlended()).toBe(true);
    expect(engine.getBlendProgress()).toBeCloseTo(preTossProgress, 6);
    expect(engine.getKnifeTipColor()).toEqual(preTossTip);

    // Clear, then undo -> restores pre-clear blended slab
    engine.clear();
    expect(engine.isEmpty()).toBe(true);
    expect(engine.undo()).toBe(true);
    expect(engine.getVolume()).toBeCloseTo(6, 6);
    expect(engine.isBlended()).toBe(true);

    // Snapshot stack caps cleanly at MAX_SLAB_SNAPSHOTS (12)
    engine.clear({ recordSnapshot: false, clearHistory: true });
    expect(engine.getSnapshotCount()).toBe(0);
    for (let i = 0; i < MAX_SLAB_SNAPSHOTS + 4; i++) {
      engine.dropDab(pigments[i % pigments.length]);
    }
    expect(engine.getSnapshotCount()).toBe(MAX_SLAB_SNAPSHOTS);
  });

  it('uses a 2100ms default duration and multi-pass swirl coverage in animateSwirlMix', async () => {
    expect(DEFAULT_SWIRL_DURATION_MS).toBe(2100);

    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { autoResize: false });
    const target: RgbTuple = [62, 118, 92];
    engine.setTargetColor(target);

    engine.dropDab(hexToSRGB(PIGMENT_BY_ID.hansa_yellow.hex), 0.36, 0.36);
    engine.dropDab(hexToSRGB(PIGMENT_BY_ID.phthalo_blue.hex), 0.64, 0.36);
    engine.dropDab(hexToSRGB(PIGMENT_BY_ID.yellow_ochre.hex), 0.36, 0.64);
    engine.dropDab(hexToSRGB(PIGMENT_BY_ID.mars_black.hex), 0.64, 0.64);

    const frames: SwirlReplayFrame[] = [];
    await engine.animateSwirlMix(undefined, (f) => frames.push(f));

    expect(frames.length).toBeGreaterThanOrEqual(40);
    expect(engine.isBlended()).toBe(true);
    expect(engine.getBlendProgress()).toBe(1);
    expect(engine.getKnifeTipColor()).toEqual(target);
  });

  it('varies 680ms Auto-Mix swirl trajectories per invocation, reports velocity, and stays undo-safe after Toss Half or queued dab', async () => {
    expect(AUTO_MIX_SWIRL_DURATION_MS).toBe(680);

    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { surfaceColor: '#EFECE6', autoResize: false });

    const yellow = hexToSRGB(PIGMENT_BY_ID.hansa_yellow.hex);
    const blue = hexToSRGB(PIGMENT_BY_ID.phthalo_blue.hex);
    const red = hexToSRGB(PIGMENT_BY_ID.cadmium_red.hex);
    const greenTarget: RgbTuple = [46, 122, 72];

    engine.setTargetColor(greenTarget);
    engine.dropDab(yellow, 0.42, 0.5);
    engine.dropDab(blue, 0.58, 0.5);
    expect(engine.isBlended()).toBe(false);

    const run1: SwirlReplayFrame[] = [];
    await engine.animateSwirlMix(AUTO_MIX_SWIRL_DURATION_MS, (f) => run1.push(f));
    expect(engine.isBlended()).toBe(true);
    expect(run1.length).toBeGreaterThanOrEqual(40);
    expect(run1.every((f) => Number.isFinite(f.speed) && f.speed > 0)).toBe(true);

    // Toss half after Auto-Mix -> Undo restores blended 2-dab state cleanly
    engine.tossHalf();
    expect(engine.getVolume()).toBeCloseTo(1, 6);
    expect(engine.undo()).toBe(true);
    expect(engine.getVolume()).toBeCloseTo(2, 6);
    expect(engine.isBlended()).toBe(true);

    // Queued dab right after Auto-Mix -> unblended -> second Auto-Mix uses varied path -> Undo restores blended 2-dab state
    engine.dropDab(red, 0.5, 0.44);
    expect(engine.isBlended()).toBe(false);
    expect(engine.undo()).toBe(true);
    expect(engine.getVolume()).toBeCloseTo(2, 6);
    expect(engine.isBlended()).toBe(true);

    engine.dropDab(red, 0.5, 0.44);
    const run2: SwirlReplayFrame[] = [];
    await engine.animateSwirlMix(AUTO_MIX_SWIRL_DURATION_MS, (f) => run2.push(f));
    expect(engine.isBlended()).toBe(true);
    expect(run2[0].style).not.toBe(run1[0].style);

    // Per-invocation choreography variation ensures repeated Auto-Mix calls follow distinct paths
    const diff = run1.reduce(
      (acc, f, i) => acc + Math.hypot(f.bladeX - run2[i].bladeX, f.bladeY - run2[i].bladeY),
      0,
    );
    expect(diff).toBeGreaterThan(1.0);

    engine.destroy();
  });

  it('cycles all 5 palette-knife choreographies without back-to-back repeats and blends smoothly at 680ms', async () => {
    expect(SWIRL_CHOREOGRAPHY_STYLES).toEqual([
      'figure8',
      'crisscross',
      'gather_spiral',
      'ribbon_butter',
      'clover_whisk',
    ]);

    const yellow = hexToSRGB(PIGMENT_BY_ID.hansa_yellow.hex);
    const blue = hexToSRGB(PIGMENT_BY_ID.phthalo_blue.hex);
    const red = hexToSRGB(PIGMENT_BY_ID.cadmium_red.hex);
    const white = hexToSRGB(PIGMENT_BY_ID.titanium_white.hex);
    const target: RgbTuple = [124, 132, 118];

    // 1. Verify each of the 5 styles independently produces distinct, bounded, smooth, fully blended output
    const traces = new Map<SwirlChoreographyStyle, SwirlReplayFrame[]>();
    for (const style of SWIRL_CHOREOGRAPHY_STYLES) {
      const engine = new SlabEngine();
      engine.mount(createHeadlessCanvas(), { surfaceColor: '#EFECE6', autoResize: false });
      engine.setTargetColor(target);
      engine.dropDab(yellow, 0.34, 0.36);
      engine.dropDab(blue, 0.66, 0.36);
      engine.dropDab(red, 0.34, 0.64);
      engine.dropDab(white, 0.66, 0.64);
      expect(engine.isBlended()).toBe(false);

      const frames: SwirlReplayFrame[] = [];
      await engine.animateSwirlMix(AUTO_MIX_SWIRL_DURATION_MS, (f) => frames.push(f), { style });

      expect(frames.length).toBeGreaterThanOrEqual(40);
      expect(frames[0].style).toBe(style);
      expect(frames[frames.length - 1].progress).toBe(1);
      expect(
        frames.every(
          (f) =>
            f.bladeX >= 0.08 &&
            f.bladeX <= 0.92 &&
            f.bladeY >= 0.08 &&
            f.bladeY <= 0.92 &&
            Number.isFinite(f.angle) &&
            Number.isFinite(f.speed) &&
            f.speed > 0,
        ),
      ).toBe(true);
      expect(engine.isBlended()).toBe(true);
      expect(engine.getBlendProgress()).toBe(1);
      expect(engine.getKnifeTipColor()).toEqual(target);

      traces.set(style, frames);
      engine.destroy();
    }

    // Every pair of styles must produce genuinely distinct trajectories
    for (let i = 0; i < SWIRL_CHOREOGRAPHY_STYLES.length; i++) {
      for (let j = i + 1; j < SWIRL_CHOREOGRAPHY_STYLES.length; j++) {
        const a = traces.get(SWIRL_CHOREOGRAPHY_STYLES[i])!;
        const b = traces.get(SWIRL_CHOREOGRAPHY_STYLES[j])!;
        const totalDist = a.reduce(
          (acc, f, idx) => acc + Math.hypot(f.bladeX - b[idx].bladeX, f.bladeY - b[idx].bladeY),
          0,
        );
        expect(totalDist).toBeGreaterThan(2.0);
      }
    }

    // 2. Verify automatic selection never repeats back-to-back and visits all 5 styles across 15 runs
    const autoEngine = new SlabEngine();
    autoEngine.mount(createHeadlessCanvas(), { surfaceColor: '#EFECE6', autoResize: false });
    const seenSequence: SwirlChoreographyStyle[] = [];
    for (let run = 0; run < 15; run++) {
      autoEngine.clear({ recordSnapshot: false, clearHistory: true });
      autoEngine.setTargetColor(target);
      autoEngine.dropDab(yellow, 0.4, 0.5);
      autoEngine.dropDab(blue, 0.6, 0.5);
      let usedStyle: SwirlChoreographyStyle | undefined;
      await autoEngine.animateSwirlMix(AUTO_MIX_SWIRL_DURATION_MS, (f) => {
        usedStyle = f.style;
      });
      expect(usedStyle).toBeDefined();
      expect(autoEngine.isBlended()).toBe(true);
      if (seenSequence.length > 0) {
        expect(usedStyle).not.toBe(seenSequence[seenSequence.length - 1]);
      }
      seenSequence.push(usedStyle!);
    }
    expect(new Set(seenSequence).size).toBe(SWIRL_CHOREOGRAPHY_STYLES.length);
    autoEngine.destroy();
  });
});
