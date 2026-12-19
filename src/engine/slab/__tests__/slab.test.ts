import { describe, expect, it, vi } from 'vitest';
import {
  addDab,
  clearMix,
  createPigmentMix,
  hexToSRGB,
  mixPigmentsToHex,
  NEUTRAL_MATS,
  PIGMENT_BY_ID,
  tossHalf as tossPigmentMixHalf,
  totalVolume,
  undo as undoPigmentMix,
  type PigmentId,
} from '../../color';
import {
  AUTO_MIX_SWIRL_DURATION_MS,
  computeAutoMixHomogenizationStep,
  computeEffectiveBladeWidth,
  computeExpandAllowance,
  computeHomogeneityFromRgba,
  computeKnifeLoadCapacity,
  computeKnifeOverlayGeometry,
  computePaintMassFromRgba,
  computeVolumeAreaBudget,
  DAB_BOUND_MAX,
  DAB_BOUND_MIN,
  DEFAULT_HANDLE_TO_BLADE_OFFSET,
  DEFAULT_SWIRL_DURATION_MS,
  evaluateAutoMixHomogenizationCurve,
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

    // Logical undo stack stays 1-to-1 with every action while GPU snapshots cap at MAX_SLAB_SNAPSHOTS (12)
    engine.clear({ recordSnapshot: false, clearHistory: true });
    expect(engine.getSnapshotCount()).toBe(0);
    for (let i = 0; i < MAX_SLAB_SNAPSHOTS + 4; i++) {
      engine.dropDab(pigments[i % pigments.length]);
    }
    expect(engine.getSnapshotCount()).toBe(MAX_SLAB_SNAPSHOTS + 4);
    expect(engine.getGpuSnapshotCount()).toBeLessThanOrEqual(MAX_SLAB_SNAPSHOTS);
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

  it('maintains strict 1-to-1 LIFO Undo lockstep with PigmentMix across 15+ dabs, tossHalf, autoMix, clear, and undo back to empty', async () => {
    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { surfaceColor: '#EFECE6', autoResize: false });

    let mix = createPigmentMix('classic_10dab');
    const sequence: PigmentId[] = [
      'titanium_white',
      'hansa_yellow',
      'cadmium_red',
      'ultramarine_blue',
      'yellow_ochre',
      'burnt_umber',
      'quin_magenta',
      'phthalo_blue',
    ];

    const recordDab = (pid: PigmentId) => {
      mix = addDab(mix, pid, 1.0);
      const hex = mixPigmentsToHex(mix);
      engine.setTargetColor(hex ? hexToSRGB(hex) : null);
      engine.dropDab(hexToSRGB(PIGMENT_BY_ID[pid].hex));
    };

    const recordToss = () => {
      mix = tossPigmentMixHalf(mix);
      const hex = mixPigmentsToHex(mix);
      engine.setTargetColor(hex ? hexToSRGB(hex) : null);
      engine.tossHalf();
    };

    const recordClear = () => {
      mix = clearMix(mix);
      engine.clear();
    };

    // Build a 17-action history (> MAX_SLAB_SNAPSHOTS = 12):
    // 6 dabs -> Auto-Mix -> tossHalf -> 5 dabs -> Auto-Mix -> tossHalf -> 3 dabs -> clear -> 2 dabs
    for (let i = 0; i < 6; i++) recordDab(sequence[i % sequence.length]);
    await engine.animateSwirlMix(AUTO_MIX_SWIRL_DURATION_MS);
    expect(engine.isBlended()).toBe(true);

    recordToss();
    expect(engine.getVolume()).toBeCloseTo(totalVolume(mix), 6);

    for (let i = 0; i < 5; i++) recordDab(sequence[(i + 2) % sequence.length]);
    await engine.animateSwirlMix(AUTO_MIX_SWIRL_DURATION_MS);
    expect(engine.isBlended()).toBe(true);

    recordToss();
    for (let i = 0; i < 3; i++) recordDab(sequence[(i + 4) % sequence.length]);
    recordClear();
    expect(engine.isEmpty()).toBe(true);

    recordDab('cadmium_red');
    recordDab('hansa_yellow');

    expect(mix.history.length).toBe(19);
    expect(engine.getSnapshotCount()).toBe(mix.history.length);

    // Step backward one undo at a time all the way to empty and verify exact LIFO lockstep
    while (mix.history.length > 0) {
      mix = undoPigmentMix(mix);
      const undone = engine.undo();
      expect(undone).toBe(true);
      expect(engine.getSnapshotCount()).toBe(mix.history.length);
      expect(engine.getVolume()).toBeCloseTo(totalVolume(mix), 6);
      expect(engine.isEmpty()).toBe(totalVolume(mix) <= 1e-6);
    }

    expect(engine.isEmpty()).toBe(true);
    expect(engine.getVolume()).toBe(0);
    expect(engine.getDabCount()).toBe(0);
    expect(engine.canUndo()).toBe(false);
    expect(engine.undo()).toBe(false);
    engine.destroy();
  });

  it('uses WebKit-safe WebGL2 alpha:true quad copies (zero blitFramebuffer), clears empty canvas to transparent, and survives context loss/restore', () => {
    const listeners = new Map<string, Array<(e: Event) => void>>();
    const blitFramebuffer = vi.fn();
    const clearColor = vi.fn();
    const clear = vi.fn();
    const drawArrays = vi.fn();
    const contextAttrsCaptured: Array<Record<string, unknown> | undefined> = [];

    let nextId = 1;
    const glMock = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      TEXTURE_2D: 0x0de1,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      CLAMP_TO_EDGE: 0x812f,
      LINEAR: 0x2601,
      NEAREST: 0x2600,
      RGBA: 0x1908,
      RGBA8: 0x8058,
      RGBA16F: 0x881a,
      HALF_FLOAT: 0x140b,
      UNSIGNED_BYTE: 0x1401,
      FRAMEBUFFER: 0x8d40,
      COLOR_ATTACHMENT0: 0x8ce0,
      COLOR_ATTACHMENT1: 0x8ce1,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      COLOR: 0x1800,
      COLOR_BUFFER_BIT: 0x4000,
      TEXTURE0: 0x84c0,
      TEXTURE1: 0x84c1,
      TRIANGLES: 0x0004,
      BLEND: 0x0be2,
      DEPTH_TEST: 0x0b71,
      SCISSOR_TEST: 0x0c11,
      RENDERER: 0x1f01,
      VENDOR: 0x1f00,
      getExtension: vi.fn((name: string) => {
        if (name === 'EXT_color_buffer_half_float') return {};
        if (name === 'OES_texture_half_float_linear') return {};
        return null;
      }),
      getParameter: vi.fn((param: number) => {
        if (param === 0x1f01) return 'Apple GPU (Mock)';
        if (param === 0x1f00) return 'Apple Inc.';
        return null;
      }),
      createShader: vi.fn(() => ({ id: nextId++ })),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn(() => true),
      getShaderInfoLog: vi.fn(() => ''),
      deleteShader: vi.fn(),
      createProgram: vi.fn(() => ({ id: nextId++ })),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => true),
      getProgramInfoLog: vi.fn(() => ''),
      deleteProgram: vi.fn(),
      getUniformLocation: vi.fn(() => ({ id: nextId++ })),
      createVertexArray: vi.fn(() => ({ id: nextId++ })),
      bindVertexArray: vi.fn(),
      deleteVertexArray: vi.fn(),
      createTexture: vi.fn(() => ({ id: nextId++ })),
      bindTexture: vi.fn(),
      texParameteri: vi.fn(),
      texImage2D: vi.fn(),
      deleteTexture: vi.fn(),
      createFramebuffer: vi.fn(() => ({ id: nextId++ })),
      bindFramebuffer: vi.fn(),
      framebufferTexture2D: vi.fn(),
      drawBuffers: vi.fn(),
      checkFramebufferStatus: vi.fn(() => 0x8cd5),
      deleteFramebuffer: vi.fn(),
      viewport: vi.fn(),
      clearBufferfv: vi.fn(),
      clearColor,
      clear,
      disable: vi.fn(),
      colorMask: vi.fn(),
      useProgram: vi.fn(),
      activeTexture: vi.fn(),
      uniform1i: vi.fn(),
      uniform1f: vi.fn(),
      uniform2f: vi.fn(),
      uniform3f: vi.fn(),
      drawArrays,
      blitFramebuffer,
      readPixels: vi.fn(),
      isContextLost: vi.fn(() => false),
    };

    const canvas = {
      width: 360,
      height: 360,
      getBoundingClientRect: () => ({ width: 360, height: 360 }) as DOMRect,
      getContext: vi.fn((type: string, attrs?: Record<string, unknown>) => {
        contextAttrsCaptured.push(attrs);
        return type === 'webgl2' ? glMock : null;
      }),
      addEventListener: vi.fn((ev: string, fn: (e: Event) => void) => {
        const list = listeners.get(ev) ?? [];
        list.push(fn);
        listeners.set(ev, list);
      }),
      removeEventListener: vi.fn((ev: string, fn: (e: Event) => void) => {
        const list = listeners.get(ev) ?? [];
        listeners.set(
          ev,
          list.filter((f) => f !== fn),
        );
      }),
    } as unknown as HTMLCanvasElement;

    const onLost = vi.fn();
    const onRestored = vi.fn();
    const engine = new SlabEngine();
    engine.mount(canvas, {
      surfaceColor: '#EFECE6',
      autoResize: false,
      onContextLost: onLost,
      onContextRestored: onRestored,
    });

    expect(engine.getRendererBackend()).toBe('webgl2');
    expect(contextAttrsCaptured[0]).toMatchObject({
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      preserveDrawingBuffer: false,
    });

    // Drop 15 dabs (> MAX_SLAB_SNAPSHOTS) and resize -> must NEVER call blitFramebuffer
    const red = hexToSRGB(PIGMENT_BY_ID.cadmium_red.hex);
    const blue = hexToSRGB(PIGMENT_BY_ID.phthalo_blue.hex);
    for (let i = 0; i < 15; i++) {
      engine.dropDab(i % 2 === 0 ? red : blue);
    }
    engine.resize(400, 420, 2);
    expect(engine.getSnapshotCount()).toBe(15);
    expect(engine.getGpuSnapshotCount()).toBe(MAX_SLAB_SNAPSHOTS);
    expect(blitFramebuffer).not.toHaveBeenCalled();

    // Simulate WebGL context loss + restore -> must preventDefault, notify, and reconstruct puddle
    const lostEvent = { preventDefault: vi.fn() } as unknown as Event;
    for (const fn of listeners.get('webglcontextlost') ?? []) fn(lostEvent);
    expect(lostEvent.preventDefault).toHaveBeenCalledOnce();
    expect(onLost).toHaveBeenCalledOnce();
    expect(engine.getWebGLInfo().contextLost).toBe(true);

    for (const fn of listeners.get('webglcontextrestored') ?? []) fn({} as Event);
    expect(onRestored).toHaveBeenCalledOnce();
    expect(engine.getWebGLInfo().contextLost).toBe(false);
    expect(engine.getWebGLInfo().contextEpoch).toBe(1);
    expect(engine.getGpuSnapshotCount()).toBe(0); // Old-epoch GPU textures invalidated
    expect(engine.getSnapshotCount()).toBe(15); // Logical undo stack intact

    // Undo all 15 dabs (using safe puddle reconstruction fallback) back to empty
    for (let i = 0; i < 15; i++) {
      expect(engine.undo()).toBe(true);
    }
    expect(engine.isEmpty()).toBe(true);
    expect(blitFramebuffer).not.toHaveBeenCalled();

    // Empty slab must explicitly clear to transparent (0, 0, 0, 0)
    expect(clearColor).toHaveBeenLastCalledWith(0, 0, 0, 0);
    expect(clear).toHaveBeenLastCalledWith(glMock.COLOR_BUFFER_BIT);

    engine.destroy();
  });

  it('converges Auto-Mix homogenization smoothly with frame-rate independence and zero final snap', () => {
    // 1. Untouched marbling window through t <= 0.15
    expect(evaluateAutoMixHomogenizationCurve(-0.1)).toBe(0);
    expect(evaluateAutoMixHomogenizationCurve(0)).toBe(0);
    expect(evaluateAutoMixHomogenizationCurve(0.15)).toBe(0);
    expect(evaluateAutoMixHomogenizationCurve(Number.NaN)).toBe(0);

    // 2. Gentle onset, monotonic ramp, >99% converged by t = 0.90..0.95
    const c25 = evaluateAutoMixHomogenizationCurve(0.25);
    const c50 = evaluateAutoMixHomogenizationCurve(0.5);
    const c75 = evaluateAutoMixHomogenizationCurve(0.75);
    const c90 = evaluateAutoMixHomogenizationCurve(0.9);
    const c95 = evaluateAutoMixHomogenizationCurve(0.95);
    const c100 = evaluateAutoMixHomogenizationCurve(1.0);

    expect(c25).toBeGreaterThan(0);
    expect(c25).toBeLessThan(0.08);
    expect(c50).toBeGreaterThan(0.25);
    expect(c50).toBeLessThan(0.55);
    expect(c75).toBeGreaterThan(0.8);
    expect(c90).toBeGreaterThan(0.99);
    expect(c95).toBeGreaterThanOrEqual(0.995);
    expect(c100).toBe(1);

    // 3. Exact telescoping convergence across 30fps, 60fps, and 120Hz ProMotion frame counts
    for (const frameCount of [20, 41, 82]) {
      let remaining = 1;
      let prevT = 0;
      let residualAt90 = 1;
      for (let i = 1; i <= frameCount; i++) {
        const currT = i / frameCount;
        const step = computeAutoMixHomogenizationStep(prevT, currT);
        expect(step).toBeGreaterThanOrEqual(0);
        expect(step).toBeLessThanOrEqual(1);
        remaining *= 1 - step;
        if (prevT < 0.9 && currT >= 0.9) {
          residualAt90 = remaining;
        }
        prevT = currT;
      }
      // On max 255-unit contrast, remaining color jump after t=0.90 is <= 2 RGB levels
      expect(residualAt90 * 255).toBeLessThanOrEqual(2.0);
      expect(remaining).toBeLessThan(1e-9);
    }
  });

  it('caps 3x Retina iPhone DPR to MAX_SLAB_DPR and repaints on visibilitychange / BFCache pageshow', () => {
    const docListeners = new Map<string, Set<EventListener>>();
    const winListeners = new Map<string, Set<EventListener>>();

    const fakeCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      setTransform: vi.fn(),
      scale: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(32 * 32 * 4) })),
    };
    const mockDoc = {
      visibilityState: 'visible',
      createElement: vi.fn(() => ({
        width: 0,
        height: 0,
        getContext: () => fakeCtx,
      })),
      addEventListener: vi.fn((ev: string, fn: EventListener) => {
        if (!docListeners.has(ev)) docListeners.set(ev, new Set());
        docListeners.get(ev)!.add(fn);
      }),
      removeEventListener: vi.fn((ev: string, fn: EventListener) => {
        docListeners.get(ev)?.delete(fn);
      }),
    };
    const mockWin = {
      devicePixelRatio: 3,
      addEventListener: vi.fn((ev: string, fn: EventListener) => {
        if (!winListeners.has(ev)) winListeners.set(ev, new Set());
        winListeners.get(ev)!.add(fn);
      }),
      removeEventListener: vi.fn((ev: string, fn: EventListener) => {
        winListeners.get(ev)?.delete(fn);
      }),
    };

    vi.stubGlobal('document', mockDoc);
    vi.stubGlobal('window', mockWin);

    try {
      const canvas = {
        width: 390,
        height: 460,
        getBoundingClientRect: () => ({ width: 390, height: 460 }),
        getContext: vi.fn((type: string) => (type === '2d' ? fakeCtx : null)),
      } as unknown as HTMLCanvasElement;

      const engine = new SlabEngine();
      engine.mount(canvas, { surfaceColor: '#EFECE6', autoResize: false, preferredBackend: 'canvas2d' });
      expect(engine.getRendererBackend()).toBe('canvas2d');
      expect(engine.getDpr()).toBe(MAX_SLAB_DPR);

      const fillsBefore = fakeCtx.fillRect.mock.calls.length;
      // Returning from iOS app switcher triggers repaint
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn({} as Event);
      }
      expect(fakeCtx.fillRect.mock.calls.length).toBeGreaterThan(fillsBefore);

      // Returning from iOS Safari BFCache (pageshow.persisted = true) triggers repaint
      const fillsBeforePageShow = fakeCtx.fillRect.mock.calls.length;
      for (const fn of winListeners.get('pageshow') ?? []) {
        fn({ persisted: true } as unknown as Event);
      }
      expect(fakeCtx.fillRect.mock.calls.length).toBeGreaterThan(fillsBeforePageShow);

      engine.destroy();
      expect(docListeners.get('visibilitychange')?.size ?? 0).toBe(0);
      expect(winListeners.get('pageshow')?.size ?? 0).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('computes longest-axis 50%-mass cut plans and removes ~50% painted area across 3 consecutive tosses', () => {
    const W = 32;
    const H = 32;

    const makeRectGrid = (x0: number, x1: number, y0: number, y1: number) => {
      const buf = new Uint8Array(W * H * 4);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * W + x) * 4;
          buf[idx] = 180;
          buf[idx + 1] = 100;
          buf[idx + 2] = 90;
          buf[idx + 3] = 255;
        }
      }
      return buf;
    };

    // 1. Wide off-center left puddle: width 12 > height 8 -> vertical cut along X at median (~0.25)
    const wideLeft = makeRectGrid(2, 14, 12, 20);
    const wideMass = computePaintMassFromRgba(wideLeft, W, H, { flipY: false })!;
    expect(wideMass).not.toBeNull();
    expect(wideMass.cutAxis).toBe(0);
    expect(wideMass.cutPos).toBeCloseTo(8 / W, 2);
    // Off-center left -> keeps right half (+1) closer to slab center
    expect(wideMass.keepSign).toBe(1);

    // 2. Tall vertical puddle: height 14 > width 6 -> horizontal cut along Y at median
    const tallBuf = makeRectGrid(10, 16, 4, 18);
    const tallMass = computePaintMassFromRgba(tallBuf, W, H, { flipY: false })!;
    expect(tallMass.cutAxis).toBe(1);
    expect(tallMass.cutPos).toBeCloseTo(11 / H, 2);

    // 3. Three consecutive tosses on an off-center puddle each remove ~50% of remaining painted cells
    const grid = makeRectGrid(2, 18, 6, 22); // 16x16 off-center square (256 cells)
    let prevCount = 256;
    const axes: Array<0 | 1> = [];
    for (let toss = 0; toss < 3; toss++) {
      const stats = computePaintMassFromRgba(grid, W, H, { flipY: false })!;
      expect(stats.sampleCount).toBe(prevCount);
      axes.push(stats.cutAxis);

      // Apply the exact cut to the 32x32 grid
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const coord = stats.cutAxis === 0 ? (x + 0.5) / W : (y + 0.5) / H;
          const signedKeep = (coord - stats.cutPos) * stats.keepSign;
          if (signedKeep < 0) {
            grid[(y * W + x) * 4 + 3] = 0;
          }
        }
      }
      const nextStats = computePaintMassFromRgba(grid, W, H, { flipY: false })!;
      const retainedRatio = nextStats.sampleCount / prevCount;
      expect(retainedRatio).toBeGreaterThanOrEqual(0.42);
      expect(retainedRatio).toBeLessThanOrEqual(0.58);
      prevCount = nextStats.sampleCount;
    }
    // Longest-axis alternation keeps the remaining puddle compact (X -> Y -> X)
    expect(axes).toEqual([0, 1, 0]);
  });

  it('anchors omitted-coordinate dropDab around existing puddle centroid clamped to [0.24, 0.76]', () => {
    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { autoResize: false });

    // Drop an initial dab far to the left-top
    engine.dropDab([200, 80, 60], 0.26, 0.30);
    const next = engine.dropDab([40, 120, 210]);
    // Must land near (0.26, 0.30), not hardcoded (0.5, 0.5)
    expect(Math.hypot(next.x - 0.26, next.y - 0.30)).toBeLessThan(0.14);
    expect(Math.hypot(next.x - 0.5, next.y - 0.5)).toBeGreaterThan(0.15);

    // Extreme edge dab clamps centroid anchor inside [0.24, 0.76]
    engine.clear();
    engine.dropDab([200, 80, 60], DAB_BOUND_MIN, DAB_BOUND_MIN);
    const nearEdgeNext = engine.dropDab([40, 120, 210]);
    expect(nearEdgeNext.x).toBeGreaterThanOrEqual(DAB_BOUND_MIN);
    expect(nearEdgeNext.y).toBeGreaterThanOrEqual(DAB_BOUND_MIN);
    expect(nearEdgeNext.x).toBeLessThan(0.42);
    expect(nearEdgeNext.y).toBeLessThan(0.42);
  });

  it('scales physical volume area budget naturally (0.25..10 dabs) and gates bare-ceramic expandAllowance smoothly', () => {
    const b025 = computeVolumeAreaBudget(0.25);
    const b100 = computeVolumeAreaBudget(1.0);
    const b200 = computeVolumeAreaBudget(2.0);
    const b1000 = computeVolumeAreaBudget(10.0);

    expect(b025).toBeGreaterThanOrEqual(0.022);
    expect(b025).toBeLessThanOrEqual(0.028);
    expect(b100).toBeGreaterThanOrEqual(0.07);
    expect(b100).toBeLessThanOrEqual(0.08);
    expect(b200).toBeGreaterThanOrEqual(0.12);
    expect(b200).toBeLessThanOrEqual(0.14);
    expect(b1000).toBeGreaterThanOrEqual(0.34);
    expect(b1000).toBeLessThanOrEqual(0.38);

    // Smoothstep expandAllowance: 1.0 below 85% budget, ~0.5 at 100%, 0.0 at >= 115%
    expect(computeExpandAllowance(b025 * 0.5, 0.25)).toBe(1);
    expect(computeExpandAllowance(b025 * 0.85, 0.25)).toBe(1);
    expect(computeExpandAllowance(b025 * 1.0, 0.25)).toBeCloseTo(0.5, 4);
    expect(computeExpandAllowance(b025 * 1.15, 0.25)).toBe(0);
    expect(computeExpandAllowance(b025 * 1.5, 0.25)).toBe(0);

    // Gentle slope stays un-washed (no broad milky velvet sheen), while flat interior stays exact
    const flat = evaluateNeutralStudioLighting([140, 95, 110], 0, 0, 1, 0);
    expect(flat).toEqual([140, 95, 110]);
    const gentleSlope = evaluateNeutralStudioLighting([128, 128, 128], 0.04, -0.04, 1, 0);
    expect(gentleSlope[0]).toBe(gentleSlope[1]);
    expect(gentleSlope[1]).toBe(gentleSlope[2]);
    expect(gentleSlope[0] - 128).toBeLessThanOrEqual(4);
  });

  it('tracks finite volume-capped knifeLoad (replenishes on paint, depletes to 0 on bare ceramic, resets on endStroke/tossHalf/undo/clear)', () => {
    const smallCap = computeKnifeLoadCapacity(0.25);
    const medCap = computeKnifeLoadCapacity(1.0);
    const largeCap = computeKnifeLoadCapacity(4.0);
    expect(computeKnifeLoadCapacity(0)).toBe(0);
    expect(smallCap).toBeGreaterThan(0.1);
    expect(medCap).toBeGreaterThan(smallCap);
    expect(largeCap).toBeGreaterThan(medCap);
    expect(largeCap).toBeLessThanOrEqual(1);

    const wSmall = computeEffectiveBladeWidth(0.25, 1.0);
    const wLarge = computeEffectiveBladeWidth(4.0, 1.0);
    expect(wLarge).toBeGreaterThan(wSmall);

    const engine = new SlabEngine();
    engine.mount(createHeadlessCanvas(), { autoResize: false });
    engine.dropDab([210, 45, 45], 0.5, 0.5);
    engine.tossHalf(); // 1.0 -> 0.5
    engine.tossHalf(); // 0.5 -> 0.25
    expect(engine.getVolume()).toBeCloseTo(0.25, 6);
    // Post-toss 0.25 floor: further tossHalf is a no-op
    engine.tossHalf();
    expect(engine.getVolume()).toBeCloseTo(0.25, 6);

    // Drag across paint -> replenishes knifeLoad up to volume-scaled cap
    engine.strokeKnife(0.45, 0.5, 0.55, 0.5, 0.8, 0, 1.0);
    const loaded = engine.getKnifeLoad();
    expect(loaded.amount).toBeGreaterThan(0);
    expect(loaded.amount).toBeLessThanOrEqual(smallCap + 1e-6);

    // Drag repeatedly across bare ceramic -> depletes cleanly to 0
    for (let i = 0; i < 6; i++) {
      engine.strokeKnife(0.05 + i * 0.04, 0.1, 0.09 + i * 0.04, 0.1, 0.8, 0, 1.0);
    }
    expect(engine.getKnifeLoad().amount).toBe(0);

    // Replenish then reset on endStroke
    engine.strokeKnife(0.46, 0.5, 0.54, 0.5, 0.8, 0, 1.0);
    expect(engine.getKnifeLoad().amount).toBeGreaterThan(0);
    engine.endStroke();
    expect(engine.getKnifeLoad().amount).toBe(0);
  });

  it('has zero remaining SURFACE_TENSION_FRAG shaders or applySurfaceTension hooks on WebGL/Canvas2D renderers', async () => {
    const { WebGLSlabRenderer } = await import('../webglRenderer');
    const { Canvas2DSlabRenderer } = await import('../canvas2dRenderer');
    expect('applySurfaceTension' in WebGLSlabRenderer.prototype).toBe(false);
    expect('applySurfaceTension' in Canvas2DSlabRenderer.prototype).toBe(false);

    const compiledSources: string[] = [];
    let nextId = 1;
    const glMock = {
      VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
      TEXTURE_2D: 0x0de1, TEXTURE0: 0x84c0, TEXTURE1: 0x84c1, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
      TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, CLAMP_TO_EDGE: 0x812f, LINEAR: 0x2601, NEAREST: 0x2600,
      RGBA: 0x1908, RGBA8: 0x8058, RGBA16F: 0x881a, UNSIGNED_BYTE: 0x1401, HALF_FLOAT: 0x140b,
      FRAMEBUFFER: 0x8d40, COLOR_ATTACHMENT0: 0x8ce0, COLOR_ATTACHMENT1: 0x8ce1, FRAMEBUFFER_COMPLETE: 0x8cd5,
      COLOR: 0x1800, COLOR_BUFFER_BIT: 0x4000, TRIANGLES: 0x0004, BLEND: 0x0be2, DEPTH_TEST: 0x0b71, SCISSOR_TEST: 0x0c11,
      RENDERER: 0x1f01, VENDOR: 0x1f00,
      getExtension: vi.fn(() => null),
      getParameter: vi.fn(() => 'Mock'),
      createShader: vi.fn(() => ({ id: nextId++ })),
      shaderSource: vi.fn((_s: unknown, src: string) => { compiledSources.push(src); }),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn(() => true),
      getShaderInfoLog: vi.fn(() => ''),
      deleteShader: vi.fn(),
      createProgram: vi.fn(() => ({ id: nextId++ })),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => true),
      getProgramInfoLog: vi.fn(() => ''),
      deleteProgram: vi.fn(),
      getUniformLocation: vi.fn(() => ({ id: nextId++ })),
      createVertexArray: vi.fn(() => ({ id: nextId++ })),
      bindVertexArray: vi.fn(),
      deleteVertexArray: vi.fn(),
      createTexture: vi.fn(() => ({ id: nextId++ })),
      bindTexture: vi.fn(),
      texParameteri: vi.fn(),
      texImage2D: vi.fn(),
      deleteTexture: vi.fn(),
      createFramebuffer: vi.fn(() => ({ id: nextId++ })),
      bindFramebuffer: vi.fn(),
      framebufferTexture2D: vi.fn(),
      drawBuffers: vi.fn(),
      checkFramebufferStatus: vi.fn(() => 0x8cd5),
      deleteFramebuffer: vi.fn(),
      viewport: vi.fn(),
      clearBufferfv: vi.fn(),
      clearColor: vi.fn(),
      clear: vi.fn(),
      disable: vi.fn(),
      colorMask: vi.fn(),
      useProgram: vi.fn(),
      activeTexture: vi.fn(),
      uniform1i: vi.fn(),
      uniform1f: vi.fn(),
      uniform2f: vi.fn(),
      uniform3f: vi.fn(),
      drawArrays: vi.fn(),
      isContextLost: vi.fn(() => false),
    };
    const canvas = {
      width: 300, height: 300,
      getContext: vi.fn((type: string) => (type === 'webgl2' ? glMock : null)),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const renderer = new WebGLSlabRenderer(canvas, [239, 236, 230]);
    expect(compiledSources.length).toBeGreaterThan(0);
    for (const src of compiledSources) {
      expect(src).not.toMatch(/uCentroid|SURFACE_TENSION/i);
    }
    expect(compiledSources.some((src) => src.includes('uExpandAllowance'))).toBe(true);
    expect(compiledSources.some((src) => src.includes('uFlatCheck'))).toBe(true);
    expect(compiledSources.every((src) => !src.includes('scoopW'))).toBe(true);
    renderer.setFlatCheck(true);
    renderer.render();
    renderer.setFlatCheck(false);
    renderer.destroy();
  });

  it('tracks setFlatCheck state and avoids white-chalk accumulation in Canvas2D strokes', () => {
    const { canvas, ctx2d } = createMock2DCanvas(320, 320);
    const strokeColors: string[] = [];
    const origStroke = ctx2d.stroke;
    ctx2d.stroke = vi.fn(() => {
      strokeColors.push(String(ctx2d.strokeStyle));
      return origStroke();
    });
    const engine = new SlabEngine();
    engine.mount(canvas, { surfaceColor: '#EFECE6', dpr: 2, autoResize: false });
    engine.setTargetColor([100, 108, 82]);
    engine.dropDab([100, 108, 82], 0.5, 0.5);
    strokeColors.length = 0;
    engine.strokeKnife(0.35, 0.5, 0.65, 0.5, 1.0);
    expect(strokeColors.length).toBeGreaterThan(0);
    expect(strokeColors.some((s) => s.includes('255, 255, 255'))).toBe(false);

    expect(engine.isFlatCheckActive()).toBe(false);
    engine.setFlatCheck(true);
    expect(engine.isFlatCheckActive()).toBe(true);
    engine.setFlatCheck(false);
    expect(engine.isFlatCheckActive()).toBe(false);
    engine.destroy();
  });
});
