import { colorToOKLCh, hexToSRGB } from '../engine/color';

export interface ColorInspection {
  readonly hex: string;
  readonly rgb: { readonly r: number; readonly g: number; readonly b: number };
  readonly hsl: { readonly h: number; readonly s: number; readonly l: number };
  readonly oklch: { readonly l: number; readonly c: number; readonly h: number | null };
  readonly rgbText: string;
  readonly hslText: string;
  readonly oklchText: string;
  readonly profile: string;
}

function srgbToHsl(r8: number, g8: number, b8: number): { h: number; s: number; l: number } {
  const r = r8 / 255;
  const g = g8 / 255;
  const b = b8 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) {
    return { h: 0, s: 0, l: Math.round(l * 100) };
  }

  const s = d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max === r) {
    h = ((g - b) / d) % 6;
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }
  h = Math.round(h * 60);
  if (h < 0) h += 360;

  return {
    h,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

function describeNeutralProfile(l: number, c: number, h: number): string {
  const valueWord =
    l < 0.34
      ? 'Deep'
      : l < 0.5
        ? 'Dark'
        : l < 0.68
          ? 'Mid-tone'
          : l < 0.84
            ? 'Soft'
            : 'Pale';

  if (c < 0.015) {
    if (l < 0.28) return 'Deep studio charcoal neutral';
    if (l > 0.86) return 'Pale luminous studio neutral';
    return `${valueWord} balanced neutral gray`;
  }

  const normH = ((h % 360) + 360) % 360;
  const isWarm = normH < 120 || normH >= 325;
  const tempWord = isWarm ? 'warm' : 'cool';

  if (c < 0.038) {
    const tint = isWarm ? 'stone' : 'slate';
    return `${valueWord} muted ${tempWord} ${tint}`;
  }

  const chromaWord = c < 0.085 ? 'muted' : c < 0.155 ? 'rich' : 'vivid';

  let family: string;
  if (normH < 24 || normH >= 348) family = 'crimson';
  else if (normH < 48) family = l < 0.52 ? 'russet' : 'coral';
  else if (normH < 72) family = l < 0.54 ? 'terracotta' : 'amber';
  else if (normH < 102) family = l < 0.58 ? 'olive gold' : 'gold';
  else if (normH < 132) family = 'chartreuse';
  else if (normH < 164) family = 'emerald green';
  else if (normH < 212) family = 'teal';
  else if (normH < 238) family = 'cerulean';
  else if (normH < 264) family = 'cobalt blue';
  else if (normH < 292) family = 'indigo';
  else if (normH < 322) family = 'plum violet';
  else family = 'rose berry';

  return `${valueWord} ${chromaWord} ${tempWord} ${family}`;
}

/**
 * Computes exact HEX, RGB, HSL, OKLCH readouts and a 1-line neutral studio
 * color profile derived purely from OKLCH (never revealing pigment recipes).
 */
export function inspectTargetColor(rawHex: string): ColorInspection {
  const hex = rawHex.startsWith('#') ? rawHex.toUpperCase() : `#${rawHex.toUpperCase()}`;
  const [r, g, b] = hexToSRGB(hex);
  const hsl = srgbToHsl(r, g, b);
  const [okL, okC, okH] = colorToOKLCh(hex);

  const isAchromatic = okC < 0.004;
  const roundedL = Math.round(okL * 1000) / 10;
  const roundedC = Math.round(okC * 1000) / 1000;
  const roundedH = isAchromatic ? null : Math.round(okH);

  return {
    hex,
    rgb: { r, g, b },
    hsl,
    oklch: { l: okL, c: okC, h: roundedH },
    rgbText: `${r}, ${g}, ${b}`,
    hslText: `${hsl.h}°, ${hsl.s}%, ${hsl.l}%`,
    oklchText:
      roundedH === null
        ? `${roundedL.toFixed(1)}% · ${roundedC.toFixed(3)} · —`
        : `${roundedL.toFixed(1)}% · ${roundedC.toFixed(3)} · ${roundedH}°`,
    profile: describeNeutralProfile(okL, okC, okH),
  };
}
