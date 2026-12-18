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

export type ShareCardTheme = 'light' | 'dark' | 'dim';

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
  /** Optional player pigment recipe for the specimen DNA bar and formula line. */
  readonly mixAmounts?: Readonly<PigmentAmounts>;
  /** Optional painter-voiced coaching quip rendered on the specimen print. */
  readonly quip?: string | null;
  /** Active studio theme controlling archival paper stock and ink palette. */
  readonly theme?: ShareCardTheme;
}

export interface RenderedShareCard {
  readonly file: File | null;
  readonly dataUrl: string;
  readonly blob: Blob | null;
}

export const SHARE_CARD_WIDTH = 1500;
export const SHARE_CARD_HEIGHT = 900;
export const SHARE_CARD_TARGET_LABEL = 'TARGET';
export const SHARE_CARD_PLAYER_LABEL = 'MINE';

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

export interface ShareCardPalette {
  readonly isDark: boolean;
  readonly paperHex: string;
  readonly inkPrimary: string;
  readonly inkSecondary: string;
  readonly inkMuted: string;
  readonly hairline: string;
  readonly swatchBorder: string;
  readonly tabFill: string;
  readonly tabLabelInk: string;
  readonly tabHexInk: string;
  readonly tabBorder: string;
  readonly dnaBorder: string;
  readonly dotShadow: string;
  readonly dotRim: string;
}

export interface StudioStampMeta {
  readonly label: string;
  readonly ink: string;
}

export function getShareCardPalette(theme: ShareCardTheme = 'light'): ShareCardPalette {
  if (theme === 'dark' || theme === 'dim') {
    return {
      isDark: true,
      paperHex: '#22201E',
      inkPrimary: '#F2EFE9',
      inkSecondary: '#D6D1C9',
      inkMuted: '#A69F96',
      hairline: 'rgba(242, 239, 233, 0.14)',
      swatchBorder: 'rgba(242, 239, 233, 0.18)',
      tabFill: '#262422',
      tabLabelInk: '#A69F96',
      tabHexInk: '#F2EFE9',
      tabBorder: 'rgba(242, 239, 233, 0.26)',
      dnaBorder: 'rgba(242, 239, 233, 0.22)',
      dotShadow: 'rgba(0, 0, 0, 0.36)',
      dotRim: 'rgba(242, 239, 233, 0.26)',
    };
  }
  return {
    isDark: false,
    paperHex: '#F6F3EC',
    inkPrimary: '#1C1917',
    inkSecondary: '#3C3732',
    inkMuted: '#6E675F',
    hairline: 'rgba(28, 25, 23, 0.14)',
    swatchBorder: 'rgba(28, 25, 23, 0.16)',
    tabFill: '#F8F6F1',
    tabLabelInk: '#6E675F',
    tabHexInk: '#1C1917',
    tabBorder: 'rgba(28, 25, 23, 0.24)',
    dnaBorder: 'rgba(28, 25, 23, 0.18)',
    dotShadow: 'rgba(28, 25, 23, 0.16)',
    dotRim: 'rgba(28, 25, 23, 0.24)',
  };
}

export function getStudioStampMeta(
  score: number,
  deltaE: number,
  theme: ShareCardTheme = 'light',
): StudioStampMeta {
  const isDark = theme === 'dark' || theme === 'dim';
  if (score >= 99.5 || deltaE <= 0.5) {
    return { label: 'PERFECT', ink: isDark ? '#5EC295' : '#2D6A4F' };
  }
  if (score >= 97.5 || deltaE <= 1.0) {
    return { label: 'MASTER EYE', ink: isDark ? '#5EC295' : '#2D6A4F' };
  }
  if (score >= 94.0 || deltaE <= 2.0) {
    return { label: 'EXCELLENT', ink: isDark ? '#EB6B54' : '#B83B28' };
  }
  if (score >= 86.0 || deltaE <= 3.5) {
    return { label: 'GREAT EYE', ink: isDark ? '#EB6B54' : '#B83B28' };
  }
  if (score >= 70.0) {
    return { label: 'CLOSE', ink: isDark ? '#E0A458' : '#9A6324' };
  }
  return { label: 'WARM UP', ink: isDark ? '#B5AEA6' : '#57534E' };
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

function scoreToArcEmoji(score: number): string {
  if (score >= 94) return '🟢';
  if (score >= 82) return '🟡';
  if (score >= 60) return '🟠';
  return '🔴';
}

function formatDateTagUpper(dateKey?: string): string {
  const key = dateKey ?? getTodayDateKey();
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return key.toUpperCase();
  const months = [
    'JAN',
    'FEB',
    'MAR',
    'APR',
    'MAY',
    'JUN',
    'JUL',
    'AUG',
    'SEP',
    'OCT',
    'NOV',
    'DEC',
  ];
  return `${months[(m - 1) % 12]} ${d}, ${y}`;
}

function formatColophonModeTag(target: ActiveTarget): string {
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

function drawArchivalPaperGrain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  isDark: boolean,
  seed: number,
): void {
  let s = seed >>> 0 || 1777;
  const nextRand = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };

  ctx.save();
  for (let i = 0; i < 1800; i++) {
    const px = nextRand() * w;
    const py = nextRand() * h;
    const warmTone = nextRand() > 0.45;
    const alpha = isDark
      ? warmTone
        ? 0.014 + nextRand() * 0.016
        : 0.018 + nextRand() * 0.02
      : warmTone
        ? 0.012 + nextRand() * 0.016
        : 0.015 + nextRand() * 0.018;
    const size = 1 + nextRand() * 1.5;
    if (isDark) {
      ctx.fillStyle = warmTone
        ? `rgba(242, 239, 233, ${alpha.toFixed(3)})`
        : `rgba(8, 7, 6, ${alpha.toFixed(3)})`;
    } else {
      ctx.fillStyle = warmTone
        ? `rgba(74, 62, 50, ${alpha.toFixed(3)})`
        : `rgba(255, 252, 245, ${alpha.toFixed(3)})`;
    }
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
  palette: ShareCardPalette,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy + 1.2, radius, 0, Math.PI * 2);
  ctx.fillStyle = palette.dotShadow;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = hex;
  ctx.fill();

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

  ctx.lineWidth = 1.25;
  ctx.strokeStyle = palette.dotRim;
  ctx.stroke();
  ctx.restore();
}

function drawMuseumCornerTab(
  ctx: CanvasRenderingContext2D,
  label: string,
  hexText: string,
  anchorX: number,
  y: number,
  align: 'left' | 'right',
  palette: ShareCardPalette,
): void {
  ctx.save();
  const labelFont = '700 13px "Plus Jakarta Sans", system-ui, sans-serif';
  const hexFont = '700 16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const padX = 14;
  const gap = 10;
  const tabH = 38;

  ctx.font = labelFont;
  const labelW = ctx.measureText(label).width;
  ctx.font = hexFont;
  const hexW = ctx.measureText(hexText).width;
  const tabW = Math.ceil(padX * 2 + labelW + gap + hexW);
  const bx = align === 'left' ? anchorX : anchorX - tabW;

  ctx.fillStyle = palette.tabFill;
  drawRoundedRect(ctx, bx, y, tabW, tabH, 2);
  ctx.fill();

  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.tabBorder;
  ctx.stroke();

  const midY = y + tabH / 2 + 0.5;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  ctx.font = labelFont;
  ctx.fillStyle = palette.tabLabelInk;
  ctx.fillText(label, bx + padX, midY);

  ctx.font = hexFont;
  ctx.fillStyle = palette.tabHexInk;
  ctx.fillText(hexText, bx + padX + labelW + gap, midY);
  ctx.restore();
}

function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  letterSpacing: number,
): void {
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalW =
    widths.reduce((sum, w) => sum + w, 0) + Math.max(0, chars.length - 1) * letterSpacing;
  let x = cx - totalW / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, cy);
    x += widths[i] + letterSpacing;
  }
}

function drawDiamondOrnament(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
  ctx.fill();
}

/**
 * Draws a bespoke artisanal circular letterpress atelier seal rotated at -7deg,
 * with double rings, cardinal ornaments, micro-labels, and organic paper-grain
 * ink breakups so it reads like a real studio stamp on archival stock.
 */
function drawCircularAtelierSeal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  stamp: StudioStampMeta,
  palette: ShareCardPalette,
  seed: number,
): void {
  const outerR = 56;
  const innerR = 48;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((-7 * Math.PI) / 180);

  // Subtle letterpress ink tint inside seal
  ctx.beginPath();
  ctx.arc(0, 0, outerR, 0, Math.PI * 2);
  ctx.fillStyle = stamp.ink;
  ctx.globalAlpha = palette.isDark ? 0.09 : 0.055;
  ctx.fill();

  // Outer stamp ring
  ctx.globalAlpha = 0.92;
  ctx.beginPath();
  ctx.arc(0, 0, outerR, 0, Math.PI * 2);
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = stamp.ink;
  ctx.stroke();

  // Inner concentric ring
  ctx.globalAlpha = 0.72;
  ctx.beginPath();
  ctx.arc(0, 0, innerR, 0, Math.PI * 2);
  ctx.lineWidth = 1.15;
  ctx.strokeStyle = stamp.ink;
  ctx.stroke();

  // Subtle horizontal register hairlines framing the center tier word
  ctx.globalAlpha = 0.36;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-30, -14);
  ctx.lineTo(30, -14);
  ctx.moveTo(-30, 14);
  ctx.lineTo(30, 14);
  ctx.stroke();

  // Decorative cardinal dots / diamonds
  ctx.globalAlpha = 0.82;
  ctx.fillStyle = stamp.ink;
  drawDiamondOrnament(ctx, -40, 0, 2.5);
  drawDiamondOrnament(ctx, 40, 0, 2.5);
  ctx.beginPath();
  ctx.arc(0, -39, 1.8, 0, Math.PI * 2);
  ctx.arc(0, 39, 1.8, 0, Math.PI * 2);
  ctx.fill();

  // Micro-labels: ATELIER (top) & SEAL (bottom)
  ctx.globalAlpha = 0.84;
  ctx.font = '700 9.5px "Plus Jakarta Sans", system-ui, sans-serif';
  drawTrackedText(ctx, 'ATELIER', 0, -25, 2.2);
  drawTrackedText(ctx, 'SEAL', 0, 26, 2.6);

  // Bold centered tier word auto-fitted inside the inner ring
  let fontSize = 15;
  ctx.font = `900 ${fontSize}px "Plus Jakarta Sans", Nunito, system-ui, sans-serif`;
  while (fontSize > 11 && ctx.measureText(stamp.label).width > 74) {
    fontSize -= 0.5;
    ctx.font = `900 ${fontSize}px "Plus Jakarta Sans", Nunito, system-ui, sans-serif`;
  }
  ctx.globalAlpha = 0.96;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(stamp.label, 0, 0.5);

  // Deterministic organic letterpress ink-stipple breakups (paper flecks)
  let s = seed >>> 0 || 4242;
  const nextRand = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  ctx.fillStyle = palette.paperHex;
  for (let i = 0; i < 64; i++) {
    const angle = nextRand() * Math.PI * 2;
    const onRing = nextRand() > 0.35;
    const radius = onRing
      ? (nextRand() > 0.45 ? outerR : innerR) + (nextRand() - 0.5) * 3.2
      : nextRand() * (innerR - 4);
    const sx = Math.cos(angle) * radius;
    const sy = Math.sin(angle) * radius;
    const sz = 1 + nextRand() * 1.9;
    ctx.globalAlpha = 0.26 + nextRand() * 0.34;
    ctx.fillRect(sx - sz / 2, sy - sz / 2, sz, sz);
  }

  ctx.restore();
}

/**
 * Renders a panoramic 5:3 (1500×900) Horizontal Gallery Specimen Print PNG.
 * Uses direct rounded-corner path fills with zero ctx.clip() or arcTo() calls
 * so Firefox Android / Gecko, Safari iOS, and Chromium all render identical
 * pixel-accurate split paint fields.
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
    const theme = input.theme ?? 'light';
    const palette = getShareCardPalette(theme);
    const targetHex = input.target.hex.toUpperCase();
    const mixHex = input.mixHex.toUpperCase();

    // 1. Edge-to-Edge Archival Paper Stock + Subtle Deterministic Grain (NO nested outer frame)
    ctx.fillStyle = palette.paperHex;
    ctx.fillRect(0, 0, width, height);
    drawArchivalPaperGrain(ctx, width, height, palette.isDark, 1777);

    // 2. Pure Panoramic Zero-Gap Split Paint Field (y: 44..544, 1412×500, crisp 3px corners)
    const marginX = 44;
    const swX = marginX;
    const swY = 44;
    const swW = width - marginX * 2; // 1412px (exact 706px halves meeting at x = 750)
    const swH = 500;
    const swR = 3;
    const halfW = swW / 2;

    // Left half: exact targetHex (direct path fill, NO ctx.clip(), NO sheen wash)
    drawRoundedRectRadii(ctx, swX, swY, halfW, swH, [swR, 0, 0, swR]);
    ctx.fillStyle = targetHex;
    ctx.fill();

    // Right half: exact player mixHex touching edge-to-edge at x = 750 with ZERO seam
    drawRoundedRectRadii(ctx, swX + halfW, swY, halfW, swH, [0, swR, swR, 0]);
    ctx.fillStyle = mixHex;
    ctx.fill();

    // Crisp 1px architectural outline so near-paper paint fields hold a clean edge
    drawRoundedRect(ctx, swX, swY, swW, swH, swR);
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.swatchBorder;
    ctx.stroke();

    // ONLY 2 crisp architectural museum-label tabs (2px corners) in bottom corners
    const tabInset = 18;
    const tabY = swY + swH - tabInset - 38;
    drawMuseumCornerTab(
      ctx,
      SHARE_CARD_TARGET_LABEL,
      targetHex,
      swX + tabInset,
      tabY,
      'left',
      palette,
    );
    drawMuseumCornerTab(
      ctx,
      SHARE_CARD_PLAYER_LABEL,
      mixHex,
      swX + swW - tabInset,
      tabY,
      'right',
      palette,
    );

    // 3. Architectural Swiss Bottom Chin (y: 572..862)
    // Row 1 Left Column (x: 44..940)
    const leftX = marginX;
    const leftMaxW = 896;

    // Target Color Name (48px bold sans)
    let titleSize = 48;
    ctx.font = `800 ${titleSize}px "Plus Jakarta Sans", Nunito, system-ui, sans-serif`;
    if (ctx.measureText(input.target.colorName).width > leftMaxW) {
      titleSize = 40;
      ctx.font = `800 ${titleSize}px "Plus Jakarta Sans", Nunito, system-ui, sans-serif`;
    }
    let displayTitle = input.target.colorName;
    while (displayTitle.length > 4 && ctx.measureText(displayTitle).width > leftMaxW) {
      displayTitle = `${displayTitle.slice(0, -2).trimEnd()}…`;
    }
    ctx.fillStyle = palette.inkPrimary;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(displayTitle, leftX, 624);

    // Painter Quip (24px editorial serif italic, 1–2 lines max, NO | blockquote bar)
    const quipText = (input.quip ?? '').trim();
    let quipLines: string[] = [];
    if (quipText) {
      ctx.font = 'italic 400 24px Georgia, "Times New Roman", serif';
      quipLines = wrapTextLines(ctx, `“${quipText}”`, leftMaxW, 2);
      ctx.fillStyle = palette.inkSecondary;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      for (let i = 0; i < quipLines.length; i++) {
        ctx.fillText(quipLines[i], leftX, 664 + i * 32);
      }
    }

    // Crisp 8px Proportional Pigment DNA Bar (2px corners, hairline outline)
    const recipeItems = buildRecipeStripItems(input.mixAmounts);
    const dnaY = quipLines.length >= 2 ? 720 : quipLines.length === 1 ? 694 : 662;
    const dnaH = 8;
    const dnaR = 2;

    if (recipeItems.length > 0) {
      const totalAmount = recipeItems.reduce((sum, item) => sum + item.amount, 0) || 1;
      let segX = leftX;
      for (let i = 0; i < recipeItems.length; i++) {
        const item = recipeItems[i];
        const isFirst = i === 0;
        const isLast = i === recipeItems.length - 1;
        const segW = isLast
          ? leftX + leftMaxW - segX
          : Math.max(6, Math.round((item.amount / totalAmount) * leftMaxW));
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
      const halfDnaW = leftMaxW / 2;
      drawRoundedRectRadii(ctx, leftX, dnaY, halfDnaW, dnaH, [dnaR, 0, 0, dnaR]);
      ctx.fillStyle = targetHex;
      ctx.fill();
      drawRoundedRectRadii(ctx, leftX + halfDnaW, dnaY, halfDnaW, dnaH, [0, dnaR, dnaR, 0]);
      ctx.fillStyle = mixHex;
      ctx.fill();
    }

    drawRoundedRect(ctx, leftX, dnaY, leftMaxW, dnaH, dnaR);
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.dnaBorder;
    ctx.stroke();

    // Single Naked Typographic Formula Line (pure glossy paint dots + clean text, ZERO pill borders)
    if (recipeItems.length > 0) {
      const formulaY = dnaY + 32;
      let fontSize = 18;
      let dotR = 6.5;
      let itemGap = 24;
      const dotGap = 8;

      const measureFormula = (size: number, r: number, gap: number) => {
        ctx.font = `600 ${size}px "Plus Jakarta Sans", system-ui, sans-serif`;
        return recipeItems.reduce(
          (sum, item, idx) =>
            sum + (idx > 0 ? gap : 0) + r * 2 + dotGap + ctx.measureText(item.label).width,
          0,
        );
      };

      if (measureFormula(fontSize, dotR, itemGap) > leftMaxW) {
        fontSize = 16;
        dotR = 5.5;
        itemGap = 16;
      }

      ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      let cursorX = leftX;
      for (let i = 0; i < recipeItems.length; i++) {
        const item = recipeItems[i];
        const itemW = dotR * 2 + dotGap + ctx.measureText(item.label).width;
        const remaining = recipeItems.length - i;
        if (i > 0 && cursorX + itemW > leftX + leftMaxW - (remaining > 1 ? 42 : 0)) {
          ctx.fillStyle = palette.inkMuted;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(`+${remaining}`, cursorX, formulaY);
          break;
        }
        drawGlossyPaintDot(ctx, cursorX + dotR, formulaY, dotR, item.hex, palette);
        ctx.fillStyle = palette.inkPrimary;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(item.label, cursorX + dotR * 2 + dotGap, formulaY + 0.5);
        cursorX += itemW + itemGap;
      }
    }

    // Row 1 Right Column (x: 980..1456, flush-right)
    const rightEdgeX = width - marginX; // 1456
    const scoreStr = `${input.score.toFixed(1)}%`;
    ctx.font = '800 86px "Plus Jakarta Sans", Nunito, system-ui, sans-serif';
    const scoreWidth = ctx.measureText(scoreStr).width;

    ctx.fillStyle = palette.inkPrimary;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(scoreStr, rightEdgeX, 668);

    // Directly under score: ONLY ΔE00 X.X · N dabs (ZERO duplicate tier text)
    const countText = formatDabCount(input.dabsUsed);
    const dabsText = `${countText} ${countText === '1' ? 'dab' : 'dabs'}`;
    ctx.fillStyle = palette.inkMuted;
    ctx.font = '600 22px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`ΔE00 ${input.deltaE.toFixed(1)} · ${dabsText}`, rightEdgeX, 708);

    // Bespoke Artisanal Circular Atelier Seal beside the score (-7deg rotation)
    const stamp = getStudioStampMeta(input.score, input.deltaE, theme);
    const sealCX = Math.max(1036, Math.min(1066, Math.round(rightEdgeX - scoreWidth - 88)));
    const sealCY = 654;
    const stampSeed = Math.round(input.score * 100) * 31 + Math.round(input.deltaE * 100) * 17;
    drawCircularAtelierSeal(ctx, sealCX, sealCY, stamp, palette, stampSeed);

    // 4. Row 2: Quiet Print Colophon (y: 792..862)
    const ruleY = 792;
    ctx.beginPath();
    ctx.moveTo(marginX, ruleY);
    ctx.lineTo(rightEdgeX, ruleY);
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.hairline;
    ctx.stroke();

    // Left: crisp splotch-logo.webp (~38px tall)
    let logo = await loadImage(logoSrc);
    if (!logo && logoSrc !== '/assets/splotch-logo.png') {
      logo = await loadImage('/assets/splotch-logo.png');
    }
    const colophonCenterY = 832;
    if (logo && logo.naturalWidth > 0) {
      const logoH = 38;
      const logoW = (logo.naturalWidth / logo.naturalHeight) * logoH;
      ctx.drawImage(logo, marginX, Math.round(colophonCenterY - logoH / 2), logoW, logoH);
    } else {
      ctx.fillStyle = palette.inkPrimary;
      ctx.font = '900 28px Nunito, "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Splotch', marginX, colophonCenterY);
    }

    // Right: quiet tracked uppercase metadata + domain (NO marketing slogan)
    const modeTag = formatColophonModeTag(input.target);
    const dateTag = formatDateTagUpper(input.target.dateKey);
    const domainText = 'splotch.weecee.dpdns.org';
    const metaPrefix = `${modeTag} · ${dateTag}`;

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';

    ctx.font = '600 17px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillStyle = palette.inkPrimary;
    const domainW = ctx.measureText(domainText).width;
    ctx.fillText(domainText, rightEdgeX, colophonCenterY);

    ctx.font = '700 15px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText(`${metaPrefix}   ·   `, rightEdgeX - domainW, colophonCenterY);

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
