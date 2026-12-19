import { describe, expect, it } from 'vitest';
import {
  buildPainterTakeaway,
  computeColorCompass,
  computePigmentDiff,
  createEmptyAmounts,
  evaluateMatch,
  hexToSRGB,
  mixPigments,
  simulateRescueMoves,
  type PigmentAmounts,
} from './index';

function makeAmounts(partial: Partial<PigmentAmounts>): PigmentAmounts {
  return { ...createEmptyAmounts(), ...partial };
}

describe('Studio Coach Engine (learn.ts)', () => {
  describe('computeColorCompass', () => {
    it('returns on-target bullseye (0, 0, 0) for identical colors', () => {
      const target = hexToSRGB('#7A9B76');
      const compass = computeColorCompass(target, target);

      expect(compass.value.status).toBe('on-target');
      expect(compass.chroma.status).toBe('on-target');
      expect(compass.hue.status).toBe('on-target');
      expect(compass.hue.isNeutral).toBe(false);
      expect(compass.value.position).toBeCloseTo(0, 6);
      expect(compass.chroma.position).toBeCloseTo(0, 6);
      expect(compass.hue.position).toBeCloseTo(0, 6);
    });

    it('detects darker vs lighter Value directionality accurately', () => {
      const target = hexToSRGB('#A08060');
      const darker = hexToSRGB('#4A3828');
      const lighter = hexToSRGB('#E6D2BC');

      const darkCompass = computeColorCompass(darker, target);
      expect(darkCompass.value.position).toBeLessThan(-0.4);
      expect(darkCompass.value.status).toBe('off');
      expect(darkCompass.value.label.toLowerCase()).toContain('dark');

      const lightCompass = computeColorCompass(lighter, target);
      expect(lightCompass.value.position).toBeGreaterThan(0.4);
      expect(lightCompass.value.status).toBe('off');
      expect(lightCompass.value.label.toLowerCase()).toContain('light');
    });

    it('detects muted vs vivid Chroma directionality accurately', () => {
      const target = hexToSRGB('#B86D4B');
      const muted = hexToSRGB('#8C8580');
      const vivid = hexToSRGB('#E65319');

      const mutedCompass = computeColorCompass(muted, target);
      expect(mutedCompass.chroma.position).toBeLessThan(-0.3);
      expect(mutedCompass.chroma.status).toBe('off');
      expect(mutedCompass.chroma.label.toLowerCase()).toContain('muted');

      const vividCompass = computeColorCompass(vivid, target);
      expect(vividCompass.chroma.position).toBeGreaterThan(0.3);
      expect(vividCompass.chroma.status).toBe('off');
      expect(vividCompass.chroma.label.toLowerCase()).toContain('vivid');
    });

    it('maps signed Hue angular shift smoothly in [-1, 1]', () => {
      // Mid-green target (~145 deg OKLCH): yellow-green shifts negative, teal shifts positive
      const target = hexToSRGB('#4D9959');
      const yellowGreen = hexToSRGB('#82993D');
      const tealGreen = hexToSRGB('#359987');

      const ygCompass = computeColorCompass(yellowGreen, target);
      expect(ygCompass.hue.isNeutral).toBe(false);
      expect(ygCompass.hue.position).toBeLessThan(-0.2);
      expect(ygCompass.hue.position).toBeGreaterThanOrEqual(-1);
      expect(ygCompass.hue.status).not.toBe('on-target');

      const tealCompass = computeColorCompass(tealGreen, target);
      expect(tealCompass.hue.isNeutral).toBe(false);
      expect(tealCompass.hue.position).toBeGreaterThan(0.2);
      expect(tealCompass.hue.position).toBeLessThanOrEqual(1);
      expect(tealCompass.hue.status).not.toBe('on-target');
    });

    it('gates Hue with isNeutral: true when target chroma < 0.025', () => {
      const neutralGrayTarget = hexToSRGB('#888785');
      const warmTintMix = hexToSRGB('#94867A');

      const compass = computeColorCompass(warmTintMix, neutralGrayTarget);
      expect(compass.targetOklch[1]).toBeLessThan(0.025);
      expect(compass.hue.isNeutral).toBe(true);
      expect(compass.hue.position).toBe(0);
      expect(compass.hue.status).toBe('on-target');
    });

    it('never reports all 3 axes Spot on for muted near-misses with dE00 > 1.5', () => {
      const c1 = computeColorCompass('#5E6E4F', '#646C52');
      const c2 = computeColorCompass('#5A674B', '#646C52');
      const anyActive = (c: ReturnType<typeof computeColorCompass>) =>
        c.value.status !== 'on-target' ||
        c.chroma.status !== 'on-target' ||
        (!c.hue.isNeutral && c.hue.status !== 'on-target');
      expect(anyActive(c1)).toBe(true);
      expect(anyActive(c2)).toBe(true);
      expect(c2.value.status).toBe('close');
    });
  });

  describe('simulateRescueMoves', () => {
    it('finds strictly improving rescue moves with exact Kubelka-Munk parity', () => {
      // Target is a warm light sage (White + Yellow Ochre + Phthalo Blue)
      const targetMix = makeAmounts({
        titanium_white: 4,
        yellow_ochre: 2,
        phthalo_blue: 0.5,
      });
      const targetColor = mixPigments(targetMix)!;
      const targetHex = targetColor.toString({ format: 'hex', method: 'map' }).toUpperCase();
      const targetRgb = hexToSRGB(targetHex);

      // Player forgot Titanium White (too dark & chromatic)
      const playerMix = makeAmounts({
        yellow_ochre: 2,
        phthalo_blue: 0.5,
      });

      const moves = simulateRescueMoves(playerMix, targetRgb);
      expect(moves.length).toBeGreaterThan(0);
      expect(moves.length).toBeLessThanOrEqual(3);

      // Top move should be Titanium White and strictly improve score
      expect(moves[0].pigmentId).toBe('titanium_white');
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        expect(m.scoreDelta).toBeGreaterThanOrEqual(0.5);
        expect(m.afterScore).toBeGreaterThan(m.beforeScore);
        expect(m.resultingHex).toMatch(/^#[0-9A-F]{6}$/);
        expect(m.reason.length).toBeGreaterThan(6);
        if (i > 0) {
          expect(moves[i - 1].scoreDelta).toBeGreaterThanOrEqual(m.scoreDelta - 1e-6);
        }

        // Verify exact K/M parity by re-mixing manually
        const simulated = createEmptyAmounts();
        for (const [k, v] of Object.entries(playerMix)) {
          simulated[k as keyof PigmentAmounts] = m.needsToss ? v * 0.5 : v;
        }
        simulated[m.pigmentId] += 1;
        const recomputedHex = mixPigments(simulated)!
          .toString({ format: 'hex', method: 'map' })
          .toUpperCase();
        expect(m.resultingHex).toBe(recomputedHex);
        const evalCheck = evaluateMatch(recomputedHex, targetHex);
        expect(m.afterScore).toBeCloseTo(evalCheck.score, 0);
      }
    });

    it('uses ½ Toss + 1 rescue moves when player mix is at the 10-dab cap', () => {
      const targetHex = mixPigments(
        makeAmounts({ titanium_white: 3, cadmium_red: 1 }),
      )!.toString({ format: 'hex', method: 'map' });

      // Full 10-dab mix of pure Cadmium Red
      const cappedMix = makeAmounts({ cadmium_red: 10 });
      const moves = simulateRescueMoves(cappedMix, targetHex);

      expect(moves.length).toBeGreaterThan(0);
      expect(moves[0].needsToss).toBe(true);
      expect(moves[0].actionLabel).toContain('½ Toss + 1');
      expect(moves[0].pigmentId).toBe('titanium_white');
    });

    it('returns an empty rescue list for near-perfect mixes (>= 99%)', () => {
      const exactMix = makeAmounts({
        titanium_white: 3,
        yellow_ochre: 1,
        burnt_umber: 1,
      });
      const exactHex = mixPigments(exactMix)!.toString({ format: 'hex', method: 'map' });

      const moves = simulateRescueMoves(exactMix, exactHex);
      expect(moves).toEqual([]);
    });

    it('returns an empty rescue list for an empty mix', () => {
      const moves = simulateRescueMoves(createEmptyAmounts(), '#88A070');
      expect(moves).toEqual([]);
    });
  });

  describe('computePigmentDiff', () => {
    it('normalizes fractional ½ Toss mixes to 100% shares and detects missing/extra pigments', () => {
      const playerMix = makeAmounts({
        titanium_white: 1.5,
        cadmium_red: 0.5,
        mars_black: 0.5,
      });
      const optimalMix = makeAmounts({
        titanium_white: 3,
        yellow_ochre: 1,
        cadmium_red: 1,
      });

      const diff = computePigmentDiff(playerMix, optimalMix);

      const yourSum = diff.yours.reduce((acc, e) => acc + e.share, 0);
      const optSum = diff.optimal.reduce((acc, e) => acc + e.share, 0);
      expect(yourSum).toBeCloseTo(1, 5);
      expect(optSum).toBeCloseTo(1, 5);

      // Sorted descending by share
      expect(diff.yours[0].pigmentId).toBe('titanium_white');
      expect(diff.yours[0].percent).toBeCloseTo(60, 1);

      // Yellow Ochre (20%) is missing from player's mix
      expect(diff.missingPigments.map((p) => p.pigmentId)).toContain('yellow_ochre');
      // Mars Black (20%) is extra in player's mix
      expect(diff.extraPigments.map((p) => p.pigmentId)).toContain('mars_black');
    });

    it('flags high-tinting-strength pigments (>= 1.2) that overpowered the mix', () => {
      const playerMix = makeAmounts({
        titanium_white: 2,
        phthalo_blue: 2, // 50% share, tintingStrength = 1.85
      });
      const optimalMix = makeAmounts({
        titanium_white: 4,
        phthalo_blue: 0.5, // ~11% share
      });

      const diff = computePigmentDiff(playerMix, optimalMix);
      expect(diff.overpoweredPigments.length).toBeGreaterThan(0);
      expect(diff.overpoweredPigments[0].pigmentId).toBe('phthalo_blue');
      expect(diff.overpoweredPigments[0].tintingStrength).toBeGreaterThanOrEqual(1.2);
      expect(diff.overpoweredPigments[0].deltaPercent).toBeGreaterThan(30);
    });
  });

  describe('buildPainterTakeaway', () => {
    it('returns a mastery takeaway for >= 98% rounds', () => {
      const compass = computeColorCompass('#7D9378', '#7D9378');
      const diff = computePigmentDiff(
        makeAmounts({ titanium_white: 3, yellow_ochre: 1, phthalo_blue: 0.5 }),
        makeAmounts({ titanium_white: 3, yellow_ochre: 1, phthalo_blue: 0.5 }),
      );
      const tip = buildPainterTakeaway(compass, diff, 99.4, []);
      expect(tip.toLowerCase()).toContain('99.4%');
      expect(tip.toLowerCase()).toContain('target');
    });

    it('calls out high-tinting-strength overpower when present', () => {
      const compass = computeColorCompass('#16457A', '#8AB4D8');
      const diff = computePigmentDiff(
        makeAmounts({ titanium_white: 1, phthalo_blue: 2 }),
        makeAmounts({ titanium_white: 4, phthalo_blue: 0.5 }),
      );
      const tip = buildPainterTakeaway(compass, diff, 64.2, []);
      expect(tip).toContain('Phthalo Blue');
      expect(tip.toLowerCase()).toContain('tinting strength');
    });

    it('gives a value-first Titanium White tip when mix is too dark and missing White', () => {
      const compass = computeColorCompass('#6C4D2D', '#D9C2A3');
      const diff = computePigmentDiff(
        makeAmounts({ yellow_ochre: 2, cadmium_red: 1 }),
        makeAmounts({ titanium_white: 4, yellow_ochre: 2, cadmium_red: 1 }),
      );
      const tip = buildPainterTakeaway(compass, diff, 61.5, []);
      expect(tip).toContain('Titanium White');
    });

    it('gives a missing-pigment takeaway when value/chroma are close but a key pigment is missing', () => {
      const compass = computeColorCompass('#D6B265', '#CE9E47');
      const diff = computePigmentDiff(
        makeAmounts({ titanium_white: 2, hansa_yellow: 2, cadmium_red: 0.5 }),
        makeAmounts({ titanium_white: 2, yellow_ochre: 2 }),
      );
      const tip = buildPainterTakeaway(compass, diff, 87.5, []);
      expect(tip).toContain('Yellow Ochre');
    });

    it('gives a chroma-muting tip when mix is too vivid', () => {
      const compass = computeColorCompass('#E84C22', '#B56B52');
      const diff = computePigmentDiff(
        makeAmounts({ cadmium_red: 2, hansa_yellow: 1 }),
        makeAmounts({ cadmium_red: 2, hansa_yellow: 1 }),
      );
      const tip = buildPainterTakeaway(compass, diff, 78.0, []);
      expect(tip.toLowerCase()).toContain('vivid');
    });
  });
});
