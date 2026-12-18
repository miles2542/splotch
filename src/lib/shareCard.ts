import {
  formatDabCount,
  PIGMENT_BY_ID,
  STUDIO_VIBE_BY_ID,
  type PigmentAmounts,
  type PigmentId,
  type ScoreTier,
  type StudioVibe,
} from '../engine/color';
import { countActivePigmentBeads, getTodayDateKey, type ActiveTarget } from './gameState';

export interface ShareCardInput {
  readonly target: ActiveTarget;
  readonly mixHex: string;
  readonly score: number;
  readonly deltaE: number;
  readonly tier: ScoreTier;
  readonly dabsUsed: number;
  /** Per-dab score progression (0..100) for spoiler-free closeness arc. */
  readonly closenessArc: readonly number[];
  readonly shareUrl: string;
  /** Optional player pigment recipe for the collectible Polaroid recipe strip. */
  readonly mixAmounts?: Readonly<PigmentAmounts>;
  /** Optional painter-voiced coaching quip rendered on the Polaroid. */
  readonly quip?: string | null;
}

export interface RenderedShareCard {
  readonly file: File | null;
  readonly dataUrl: string;
  readonly blob: Blob | null;
}

export const SHARE_CARD_WIDTH = 1080;
export const SHARE_CARD_HEIGHT = 1350;

const PAPER_BG_HEX = '#F7F4ED';
const INK_PRIMARY = '#1C1917';
const INK_SECONDARY = '#292524';
const INK_MUTED = '#78716C';

const SHORT_PIGMENT_NAMES: Readonly<Record<PigmentId, string>> = {
  titanium_white: 'White',
  mars_black: 'Black',
  hansa_yellow: 'Hansa Yellow',
  yellow_ochre: 'Ochre',
  cadmium_red: 'Cad Red',
  quin_magenta: 'Quin Magenta',
  ultramarine_blue: 'Ultramarine',
  phthalo_blue: 'Phthalo',
  burnt_umber: 'Umber',
};

const SHORT_VIBE_LABELS: Readonly<Record<StudioVibe, string>> = {
  all: 'STUDIO',
  spring: 'SPRING',
  summer: 'SUMMER',
  autumn: 'AUTUMN',
  winter: 'WINTER',
  pastels: 'PASTELS',
  ceramic: 'CERAMIC',
  botanical: 'BOTANICAL',
  nocturne: 'NOCTURNE',
};

export interface RecipeStripItem {
  readonly pigmentId: PigmentId;
  readonly hex: string;
  readonly shortName: string;
  readonly amount: number;
  readonly countText: string;
  readonly label: string;
}

export interface ContrastPillTheme {
  readonly fill: string;
  readonly border: string;
  readonly text: string;
  readonly mode: 'light-on-dark' | 'dark-on-light';
}

export interface StudioStampMeta {
  readonly label: string;
  readonly ink: string;
  readonly fill: string;
}

export function buildRecipeStripItems(
  mixAmounts?: Readonly<PigmentAmounts>,
): RecipeStripItem[] {
  if (!mixAmounts) return [];
  return countActivePigmentBeads(mixAmounts).map(({ pigmentId, amount }) => {
    const countText = formatDabCount(amount);
    const shortName = SHORT_PIGMENT_NAMES[pigmentId];
    return {
      pigmentId,
      hex: PIGMENT_BY_ID[pigmentId].hex,
      shortName,
      amount,
      countText,
      label: `${countText}× ${shortName}`,
    };
  });
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [120, 113, 108];
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

export function getRelativeLuminance(hex: string): number {
  const [r8, g8, b8] = parseHexRgb(hex);
  const toLin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(r8) + 0.7152 * toLin(g8) + 0.0722 * toLin(b8);
}

/**
 * Picks high-contrast frosted glass pill styling based on the underlying swatch's
 * WCAG relative luminance so both deep pigments (#5C3E28) and airy pastels stay razor-sharp.
 */
export function getContrastPillTheme(hex: string): ContrastPillTheme {
  const lum = getRelativeLuminance(hex);
  if (lum < 0.42) {
    return {
      fill: 'rgba(18, 16, 14, 0.46)',
      border: 'rgba(255, 252, 245, 0.24)',
      text: '#FAF8F4',
      mode: 'light-on-dark',
    };
  }
  return {
    fill: 'rgba(250, 247, 241, 0.86)',
    border: 'rgba(28, 25, 23, 0.16)',
    text: '#1C1917',
    mode: 'dark-on-light',
  };
}

/**
 * Ensures the quip vertical accent bar stays clearly visible against warm archival paper (#F7F4ED)
 * even when the player's mixed color is very pale or near-white.
 */
export function clampAccentColorForPaper(hex: string): string {
  const lum = getRelativeLuminance(hex);
  if (lum <= 0.62) return hex.toUpperCase();
  const [r, g, b] = parseHexRgb(hex);
  const factor = 0.62;
  const nr = Math.round(r * factor + 87 * (1 - factor));
  const ng = Math.round(g * factor + 83 * (1 - factor));
  const nb = Math.round(b * factor + 78 * (1 - factor));
  return `#${[nr, ng, nb].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export function getStudioStampMeta(score: number, deltaE: number): StudioStampMeta {
  if (score >= 99.5 || deltaE <= 0.5) {
    return { label: 'PERFECT', ink: '#1F5E3B', fill: 'rgba(31, 94, 59, 0.08)' };
  }
  if (score >= 97.5 || deltaE <= 1.0) {
    return { label: 'MASTER EYE', ink: '#1F5E3B', fill: 'rgba(31, 94, 59, 0.08)' };
  }
  if (score >= 94.0 || deltaE <= 2.0) {
    return { label: 'EXCELLENT', ink: '#B84426', fill: 'rgba(184, 68, 38, 0.07)' };
  }
  if (score >= 86.0 || deltaE <= 3.5) {
    return { label: 'GREAT EYE', ink: '#B84426', fill: 'rgba(184, 68, 38, 0.07)' };
  }
  if (score >= 70.0) {
    return { label: 'CLOSE MATCH', ink: '#9A6216', fill: 'rgba(154, 98, 22, 0.08)' };
  }
  return { label: 'WARMING UP', ink: '#44403C', fill: 'rgba(68, 64, 60, 0.06)' };
}

function scoreToArcEmoji(score: number): string {
  if (score >= 94) return '🟢';
  if (score >= 82) return '🟡';
  if (score >= 60) return '🟠';
  return '🔴';
}

function formatDateTag(dateKey?: string): string {
  const key = dateKey ?? getTodayDateKey();
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return key;
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return `${months[(m - 1) % 12]} ${d}, ${y}`;
}

function formatMastheadTag(target: ActiveTarget): string {
  if (target.mode === 'daily' && target.dailyNumber) {
    return `DAILY #${target.dailyNumber}`;
  }
  if (target.mode === 'challenge') {
    return 'FRIEND CHALLENGE';
  }
  if (target.mode === 'custom') {
    return 'CUSTOM MIX';
  }
  if (target.vibe && target.vibe !== 'all') {
    const shortLabel = SHORT_VIBE_LABELS[target.vibe] ?? STUDIO_VIBE_BY_ID[target.vibe]?.label;
    return `ENDLESS · ${shortLabel.toUpperCase()}`;
  }
  return 'ENDLESS STUDIO';
}

/**
 * Builds a spoiler-free text share card with emoji closeness arc + URL embedded
 * directly inside text (so iOS Safari / Messenger / Zalo Copy never strips the link).
 */
export function buildSpoilerFreeShareText(input: ShareCardInput): string {
  const header =
    input.target.mode === 'daily' && input.target.dailyNumber
      ? `Splotch Daily #${input.target.dailyNumber} · ${input.target.colorName}`
      : input.target.mode === 'challenge'
        ? `Splotch Challenge · ${input.target.colorName}`
        : input.target.mode === 'custom'
          ? `Splotch Custom · ${input.target.colorName}`
          : `Splotch · ${input.target.colorName}`;

  const arcSteps =
    input.closenessArc.length > 0
      ? input.closenessArc.slice(-10).map(scoreToArcEmoji).join('')
      : scoreToArcEmoji(input.score);

  const countText = formatDabCount(input.dabsUsed);
  const dabsLabel = `${countText} ${countText === '1' ? 'dab' : 'dabs'}`;

  return [
    header,
    `${input.score.toFixed(1)}% Match (ΔE ${input.deltaE.toFixed(1)}) · ${input.tier}`,
    `${arcSteps} · ${dabsLabel}`,
    input.shareUrl,
  ].join('\n');
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Draws a rounded rectangle with independent corner radii [tl, tr, br, bl] using
 * explicit arc() + lineTo() segments (never ctx.clip() or arcTo()), avoiding
 * Firefox Android / Gecko Canvas2D non-rectangular clip-stencil bugs.
 */
function drawRoundedRectRadii(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: readonly [number, number, number, number],
): void {
  const maxR = Math.max(0, Math.min(w / 2, h / 2));
  const tl = Math.max(0, Math.min(radii[0], maxR));
  const tr = Math.max(0, Math.min(radii[1], maxR));
  const br = Math.max(0, Math.min(radii[2], maxR));
  const bl = Math.max(0, Math.min(radii[3], maxR));

  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr > 0) {
    ctx.arc(x + w - tr, y + tr, tr, -Math.PI / 2, 0);
  }
  ctx.lineTo(x + w, y + h - br);
  if (br > 0) {
    ctx.arc(x + w - br, y + h - br, br, 0, Math.PI / 2);
  }
  ctx.lineTo(x + bl, y + h);
  if (bl > 0) {
    ctx.arc(x + bl, y + h - bl, bl, Math.PI / 2, Math.PI);
  }
  ctx.lineTo(x, y + tl);
  if (tl > 0) {
    ctx.arc(x + tl, y + tl, tl, Math.PI, Math.PI * 1.5);
  }
  ctx.closePath();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  drawRoundedRectRadii(ctx, x, y, w, h, [r, r, r, r]);
}

function drawCottonPaperGrain(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
): void {
  let s = seed >>> 0 || 1337;
  const nextRand = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };

  ctx.save();
  for (let i = 0; i < 1600; i++) {
    const px = x + nextRand() * w;
    const py = y + nextRand() * h;
    const warmDark = nextRand() > 0.44;
    const alpha = warmDark ? 0.012 + nextRand() * 0.018 : 0.016 + nextRand() * 0.02;
    const size = 1 + nextRand() * 1.6;
    ctx.fillStyle = warmDark
      ? `rgba(74, 62, 50, ${alpha.toFixed(3)})`
      : `rgba(255, 252, 245, ${alpha.toFixed(3)})`;
    ctx.fillRect(px, py, size, size);
  }
  ctx.restore();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        const rest = [current, ...words.slice(i + 1)].join(' ');
        let trimmed = rest;
        while (trimmed.length > 3 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
          trimmed = trimmed.slice(0, -1).trimEnd();
        }
        lines.push(trimmed === rest ? rest : `${trimmed}…`);
        return lines;
      }
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function drawGlossyPaintDot(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  hex: string,
): void {
  ctx.save();
  // Soft contact shadow
  ctx.beginPath();
  ctx.arc(cx, cy + 1.4, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(28, 25, 23, 0.16)';
  ctx.fill();

  // Pigment body
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = hex;
  ctx.fill();

  // Studio specular highlight
  const spec = ctx.createRadialGradient(
    cx - radius * 0.34,
    cy - radius * 0.36,
    radius * 0.08,
    cx - radius * 0.2,
    cy - radius * 0.2,
    radius * 0.95,
  );
  spec.addColorStop(0, 'rgba(255, 255, 255, 0.62)');
  spec.addColorStop(0.32, 'rgba(255, 255, 255, 0.14)');
  spec.addColorStop(0.78, 'rgba(0, 0, 0, 0)');
  spec.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
  ctx.fillStyle = spec;
  ctx.fill();

  // Crisp studio rim
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(28, 25, 23, 0.24)';
  ctx.stroke();
  ctx.restore();
}

function drawContrastCornerPill(
  ctx: CanvasRenderingContext2D,
  label: string,
  anchorX: number,
  y: number,
  align: 'left' | 'right',
  theme: ContrastPillTheme,
  font: string,
  pillH: number,
  padX: number,
): void {
  ctx.save();
  ctx.font = font;
  const tw = ctx.measureText(label).width;
  const bw = Math.ceil(tw + padX * 2);
  const bx = align === 'left' ? anchorX : anchorX - bw;

  ctx.fillStyle = theme.fill;
  drawRoundedRect(ctx, bx, y, bw, pillH, pillH / 2);
  ctx.fill();

  ctx.lineWidth = 1.5;
  ctx.strokeStyle = theme.border;
  ctx.stroke();

  ctx.fillStyle = theme.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, bx + bw / 2, y + pillH / 2 + 0.5);
  ctx.restore();
}

/**
 * Renders a collectible 4:5 (1080×1350) full-bleed archival Gallery Specimen Polaroid PNG.
 * Uses direct rounded-corner path fills with zero ctx.clip() calls so Firefox Android /
 * Gecko, Safari iOS, and Chromium all render identical pixel-accurate swatches.
 * Immediately zeroes temporary canvas dimensions after export to stay below iOS Safari's
 * canvas backing-store ceiling.
 */
export async function renderShareCardPng(
  input: ShareCardInput,
  logoSrc = '/assets/splotch-logo.webp',
): Promise<RenderedShareCard | null> {
  if (typeof document === 'undefined') return null;

  const width = SHARE_CARD_WIDTH;
  const height = SHARE_CARD_HEIGHT;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    return null;
  }

  try {
    const targetHex = input.target.hex.toUpperCase();
    const mixHex = input.mixHex.toUpperCase();

    // 1. Full-Bleed Archival Cotton Paper + Subtle Fine Grain (zero outer grey box)
    ctx.fillStyle = PAPER_BG_HEX;
    ctx.fillRect(0, 0, width, height);
    drawCottonPaperGrain(ctx, 0, 0, width, height, 1777);

    // Single crisp gallery hairline border (inset 28px, rx 20)
    drawRoundedRect(ctx, 28, 28, width - 56, height - 56, 20);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(28, 25, 23, 0.14)';
    ctx.stroke();

    const innerX = 56;
    const innerW = width - innerX * 2; // 968px (even integer -> exact 484px halves)

    // 2. Top Masthead (y: 52..118)
    let logo = await loadImage(logoSrc);
    if (!logo && logoSrc !== '/assets/splotch-logo.png') {
      logo = await loadImage('/assets/splotch-logo.png');
    }
    if (logo && logo.naturalWidth > 0) {
      const logoH = 52;
      const logoW = (logo.naturalWidth / logo.naturalHeight) * logoH;
      ctx.drawImage(logo, innerX, 58, logoW, logoH);
    } else {
      ctx.fillStyle = INK_PRIMARY;
      ctx.font = '900 40px Nunito, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Splotch', innerX, 84);
    }

    const modeTag = formatMastheadTag(input.target);
    const dateTag = formatDateTag(input.target.dateKey);

    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = INK_PRIMARY;
    ctx.font = '800 22px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(modeTag, innerX + innerW, 80);
    ctx.fillStyle = INK_MUTED;
    ctx.font = '600 19px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(dateTag, innerX + innerW, 106);

    // 3. Monumental Zero-Gap Split-Swatch Hero (y: 140..784, 644px tall — ~48% of card)
    const swX = innerX;
    const swY = 140;
    const swW = innerW;
    const swH = 644;
    const swR = 20;
    const halfW = swW / 2; // 484px exact integer boundary at x = 540

    // Left half: exact targetHex (direct path fill, NO ctx.clip())
    drawRoundedRectRadii(ctx, swX, swY, halfW, swH, [swR, 0, 0, swR]);
    ctx.fillStyle = targetHex;
    ctx.fill();

    // Right half: exact player mixHex touching edge-to-edge with zero gap (NO ctx.clip())
    drawRoundedRectRadii(ctx, swX + halfW, swY, halfW, swH, [0, swR, swR, 0]);
    ctx.fillStyle = mixHex;
    ctx.fill();

    // Whisper-soft top studio sheen (max 5% alpha, never washes out true pigment color)
    const sheenH = 240;
    const sheen = ctx.createLinearGradient(swX, swY, swX, swY + sheenH);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
    sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0.015)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    drawRoundedRectRadii(ctx, swX, swY, swW, sheenH, [swR, swR, 0, 0]);
    ctx.fillStyle = sheen;
    ctx.fill();

    // Crisp hairline gallery frame around swatch
    drawRoundedRect(ctx, swX, swY, swW, swH, swR);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(28, 25, 23, 0.14)';
    ctx.stroke();

    // Two tiny 10px exterior center registration tick marks (top & bottom of split seam)
    const centerX = swX + halfW;
    ctx.save();
    ctx.strokeStyle = 'rgba(28, 25, 23, 0.3)';
    ctx.lineWidth = 1.75;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(centerX, swY - 14);
    ctx.lineTo(centerX, swY - 4);
    ctx.moveTo(centerX, swY + swH + 4);
    ctx.lineTo(centerX, swY + swH + 14);
    ctx.stroke();
    ctx.restore();

    // Contrast-aware corner glass pills inside the swatch
    const targetPillTheme = getContrastPillTheme(targetHex);
    const mixPillTheme = getContrastPillTheme(mixHex);
    const labelPillFont = '800 17px "Plus Jakarta Sans", system-ui, sans-serif';
    const hexPillFont = '700 19px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

    drawContrastCornerPill(
      ctx,
      'TARGET',
      swX + 22,
      swY + 22,
      'left',
      targetPillTheme,
      labelPillFont,
      36,
      16,
    );
    drawContrastCornerPill(
      ctx,
      'YOURS',
      swX + swW - 22,
      swY + 22,
      'right',
      mixPillTheme,
      labelPillFont,
      36,
      16,
    );
    drawContrastCornerPill(
      ctx,
      targetHex,
      swX + 22,
      swY + swH - 22 - 38,
      'left',
      targetPillTheme,
      hexPillFont,
      38,
      16,
    );
    drawContrastCornerPill(
      ctx,
      mixHex,
      swX + swW - 22,
      swY + swH - 22 - 38,
      'right',
      mixPillTheme,
      hexPillFont,
      38,
      16,
    );

    // 4. Editorial Title, Studio Tier Rubber Stamp & Monumental Score (y: 814..974)
    const stamp = getStudioStampMeta(input.score, input.deltaE);
    ctx.font = '900 21px Nunito, "Plus Jakarta Sans", system-ui, sans-serif';
    const stampW = Math.max(176, Math.ceil(ctx.measureText(stamp.label).width + 44));
    const stampH = 48;
    const stampCX = innerX + innerW - stampW / 2 - 4;
    const stampCY = 846;

    // Row 1 Left: Bold editorial Target Color Name (auto-fit to never collide with stamp)
    const maxTitleW = innerW - stampW - 36;
    let titleSize = 46;
    ctx.font = `900 ${titleSize}px Nunito, "Plus Jakarta Sans", system-ui, sans-serif`;
    if (ctx.measureText(input.target.colorName).width > maxTitleW) {
      titleSize = 38;
      ctx.font = `900 ${titleSize}px Nunito, "Plus Jakarta Sans", system-ui, sans-serif`;
    }
    let displayTitle = input.target.colorName;
    while (displayTitle.length > 4 && ctx.measureText(displayTitle).width > maxTitleW) {
      displayTitle = `${displayTitle.slice(0, -2).trimEnd()}…`;
    }
    ctx.fillStyle = INK_PRIMARY;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(displayTitle, innerX, 860);

    // Row 1 Right: Rotated (-4deg) Tactile Studio Tier Rubber Stamp
    ctx.save();
    ctx.translate(stampCX, stampCY);
    ctx.rotate((-4 * Math.PI) / 180);
    ctx.fillStyle = stamp.fill;
    drawRoundedRect(ctx, -stampW / 2, -stampH / 2, stampW, stampH, 10);
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = stamp.ink;
    ctx.stroke();

    // Inner double-line rubber-stamp impression
    ctx.globalAlpha = 0.42;
    drawRoundedRect(ctx, -stampW / 2 + 4.5, -stampH / 2 + 4.5, stampW - 9, stampH - 9, 6.5);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = stamp.ink;
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.fillStyle = stamp.ink;
    ctx.font = '900 21px Nunito, "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(stamp.label, 0, 1);
    ctx.restore();

    // Row 2: Monumental Score % (88px) + Vertical Hairline Divider + Stacked Telemetry
    const scoreStr = `${input.score.toFixed(1)}%`;
    ctx.fillStyle = INK_PRIMARY;
    ctx.font = '900 88px Nunito, "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(scoreStr, innerX, 964);

    const scoreW = ctx.measureText(scoreStr).width;
    const dividerX = Math.round(innerX + scoreW + 28);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dividerX, 902);
    ctx.lineTo(dividerX, 962);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(28, 25, 23, 0.16)';
    ctx.stroke();
    ctx.restore();

    const recipeItems = buildRecipeStripItems(input.mixAmounts);
    const countText = formatDabCount(input.dabsUsed);
    const dabsText = `${countText} ${countText === '1' ? 'dab' : 'dabs'}`;
    const telemetryX = dividerX + 26;

    ctx.fillStyle = INK_SECONDARY;
    ctx.font = '700 26px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(`ΔE00 ${input.deltaE.toFixed(1)}  ·  ${dabsText}`, telemetryX, 929);

    const subTelemetry =
      recipeItems.length > 0
        ? `${recipeItems.length} ${recipeItems.length === 1 ? 'PIGMENT' : 'PIGMENTS'}  ·  ${input.tier.toUpperCase()}`
        : input.tier.toUpperCase();
    ctx.fillStyle = INK_MUTED;
    ctx.font = '700 18px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(subTelemetry, telemetryX, 959);

    // 5. Proportional Pigment DNA Bar & Recipe Strip (y: 1002..1110)
    const dnaY = 1002;
    const dnaH = 16;
    const dnaR = dnaH / 2;

    if (recipeItems.length > 0) {
      const totalAmount = recipeItems.reduce((sum, item) => sum + item.amount, 0) || 1;
      let segX = innerX;
      for (let i = 0; i < recipeItems.length; i++) {
        const item = recipeItems[i];
        const isFirst = i === 0;
        const isLast = i === recipeItems.length - 1;
        const segW = isLast
          ? innerX + innerW - segX
          : Math.max(8, Math.round((item.amount / totalAmount) * innerW));
        const radii: [number, number, number, number] =
          recipeItems.length === 1
            ? [dnaR, dnaR, dnaR, dnaR]
            : isFirst
              ? [dnaR, 0, 0, dnaR]
              : isLast
                ? [0, dnaR, dnaR, 0]
                : [0, 0, 0, 0];
        drawRoundedRectRadii(ctx, segX, dnaY, segW, dnaH, radii);
        ctx.fillStyle = item.hex;
        ctx.fill();
        segX += segW;
      }
    } else {
      // Fallback 2-tone bar if mixAmounts omitted
      drawRoundedRectRadii(ctx, innerX, dnaY, halfW, dnaH, [dnaR, 0, 0, dnaR]);
      ctx.fillStyle = targetHex;
      ctx.fill();
      drawRoundedRectRadii(ctx, innerX + halfW, dnaY, halfW, dnaH, [0, dnaR, dnaR, 0]);
      ctx.fillStyle = mixHex;
      ctx.fill();
    }

    // Crisp hairline around DNA bar so Titanium White segments read clearly on archival paper
    drawRoundedRect(ctx, innerX, dnaY, innerW, dnaH, dnaR);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(28, 25, 23, 0.15)';
    ctx.stroke();

    // Glossy paint-dot recipe chips directly below DNA bar (up to 2 clean rows)
    if (recipeItems.length > 0) {
      const chipGapX = 12;
      const chipGapY = 10;
      const dotR = 9;
      ctx.font = '700 19px "Plus Jakarta Sans", system-ui, sans-serif';

      const rows: { items: { item: RecipeStripItem; width: number }[] }[] = [];
      let currentRow: { item: RecipeStripItem; width: number }[] = [];
      let currentW = 0;

      for (const item of recipeItems) {
        const textW = ctx.measureText(item.label).width;
        const pillW = Math.ceil(14 + dotR * 2 + 10 + textW + 16);
        const nextW = currentRow.length === 0 ? pillW : currentW + chipGapX + pillW;
        if (currentRow.length > 0 && nextW > innerW) {
          rows.push({ items: currentRow });
          currentRow = [{ item, width: pillW }];
          currentW = pillW;
        } else {
          currentRow.push({ item, width: pillW });
          currentW = nextW;
        }
      }
      if (currentRow.length > 0) {
        rows.push({ items: currentRow });
      }

      const visibleRows = rows.slice(0, 2);
      const chipH = visibleRows.length === 1 ? 42 : 36;
      const startChipY = visibleRows.length === 1 ? 1040 : 1032;

      for (let r = 0; r < visibleRows.length; r++) {
        const row = visibleRows[r];
        let rx = innerX;
        const ry = startChipY + r * (chipH + chipGapY);
        for (const { item, width: pillW } of row.items) {
          ctx.fillStyle = '#EFECE4';
          drawRoundedRect(ctx, rx, ry, pillW, chipH, chipH / 2);
          ctx.fill();
          ctx.lineWidth = 1.25;
          ctx.strokeStyle = 'rgba(28, 25, 23, 0.13)';
          ctx.stroke();

          drawGlossyPaintDot(ctx, rx + 14 + dotR, ry + chipH / 2, dotR, item.hex);

          ctx.fillStyle = INK_PRIMARY;
          ctx.font = '700 19px "Plus Jakarta Sans", system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(item.label, rx + 14 + dotR * 2 + 10, ry + chipH / 2 + 0.5);

          rx += pillW + chipGapX;
        }
      }
    }

    // 6. Editorial Painter Quip Callout (y: 1138..1238)
    const quipText = (input.quip ?? '').trim();
    if (quipText) {
      ctx.font = 'italic 500 28px Georgia, "Times New Roman", serif';
      const quipLines = wrapTextLines(ctx, `“${quipText}”`, innerW - 26, 2);
      const lineHeight = 38;
      const blockH = quipLines.length * lineHeight;
      const blockTop = Math.round(1188 - blockH / 2);

      // Left vertical accent bar tinted with playerHex (clamped for archival paper contrast)
      const accentHex = clampAccentColorForPaper(mixHex);
      ctx.fillStyle = accentHex;
      drawRoundedRect(ctx, innerX, blockTop + 2, 5, blockH - 4, 2.5);
      ctx.fill();

      ctx.fillStyle = INK_SECONDARY;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      for (let i = 0; i < quipLines.length; i++) {
        ctx.fillText(quipLines[i], innerX + 22, blockTop + 28 + i * lineHeight);
      }
    }

    // 7. Grounded Specimen Footer (y: 1266..1314)
    const footerRuleY = 1264;
    ctx.beginPath();
    ctx.moveTo(innerX, footerRuleY);
    ctx.lineTo(innerX + innerW, footerRuleY);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(28, 25, 23, 0.14)';
    ctx.stroke();

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = INK_MUTED;
    ctx.font = '700 16px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText('MIXED BY EYE WITH REAL PIGMENTS', innerX, 1298);

    ctx.textAlign = 'right';
    ctx.fillStyle = INK_PRIMARY;
    ctx.font = '800 20px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText('splotch.weecee.dpdns.org', innerX + innerW, 1298);

    const dataUrl = canvas.toDataURL('image/png');
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );

    const safeSlug = input.target.colorName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const file =
      blob && typeof File !== 'undefined'
        ? new File([blob], `splotch-${safeSlug}.png`, { type: 'image/png' })
        : null;

    return { file, dataUrl, blob };
  } finally {
    // Release GPU/RAM backing store immediately (iOS Safari memory ceiling safety)
    canvas.width = 0;
    canvas.height = 0;
  }
}
