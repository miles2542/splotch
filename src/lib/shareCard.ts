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
export const SHARE_CARD_SCALE = 2;
export const SHARE_CARD_EXPORT_WIDTH = SHARE_CARD_WIDTH * SHARE_CARD_SCALE;
export const SHARE_CARD_EXPORT_HEIGHT = SHARE_CARD_HEIGHT * SHARE_CARD_SCALE;
export const SHARE_CARD_SPLIT_Y = 444;
export const SHARE_CARD_TAB_RADIUS = 6;
export const SHARE_CARD_LOGO_HEIGHT = 54;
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
  readonly tabHexFill: string;
  readonly tabLabelInk: string;
  readonly tabHexInk: string;
  readonly tabBorder: string;
  readonly tabHexBorder: string;
  readonly dnaBorder: string;
  readonly dotShadow: string;
  readonly dotRim: string;
}

export interface StudioStampMeta {
  readonly label: string;
  readonly ink: string;
  readonly textInk: string;
}

export function getShareCardPalette(theme: ShareCardTheme = 'light'): ShareCardPalette {
  if (theme === 'dark' || theme === 'dim') {
    return {
      isDark: true,
      paperHex: '#2E2C29',
      inkPrimary: '#F3EFE8',
      inkSecondary: '#D8D2C8',
      inkMuted: '#A8A197',
      hairline: 'rgba(243, 239, 232, 0.14)',
      swatchBorder: 'rgba(243, 239, 232, 0.16)',
      tabFill: '#363430',
      tabHexFill: 'rgba(46, 44, 41, 0.74)',
      tabLabelInk: '#F3EFE8',
      tabHexInk: 'rgba(243, 239, 232, 0.62)',
      tabBorder: 'rgba(243, 239, 232, 0.20)',
      tabHexBorder: 'rgba(243, 239, 232, 0.16)',
      dnaBorder: 'rgba(243, 239, 232, 0.22)',
      dotShadow: 'rgba(0, 0, 0, 0.34)',
      dotRim: 'rgba(243, 239, 232, 0.26)',
    };
  }
  return {
    isDark: false,
    paperHex: '#F6F3EC',
    inkPrimary: '#1C1917',
    inkSecondary: '#3C3732',
    inkMuted: '#6E675F',
    hairline: 'rgba(28, 25, 23, 0.13)',
    swatchBorder: 'rgba(28, 25, 23, 0.14)',
    tabFill: '#F8F6F1',
    tabHexFill: 'rgba(246, 243, 236, 0.72)',
    tabLabelInk: '#1C1917',
    tabHexInk: 'rgba(28, 25, 23, 0.56)',
    tabBorder: 'rgba(28, 25, 23, 0.18)',
    tabHexBorder: 'rgba(28, 25, 23, 0.16)',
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
  const textInk = isDark ? '#1C1917' : '#F6F3EC';
  if (score >= 99.5 || deltaE <= 0.5) {
    return { label: 'PERFECT', ink: isDark ? '#5EC295' : '#2D6A4F', textInk };
  }
  if (score >= 97.5 || deltaE <= 1.0) {
    return { label: 'MASTER EYE', ink: isDark ? '#5EC295' : '#2D6A4F', textInk };
  }
  if (score >= 94.0 || deltaE <= 2.0) {
    return { label: 'EXCELLENT', ink: isDark ? '#EB6B54' : '#B83B28', textInk };
  }
  if (score >= 86.0 || deltaE <= 3.5) {
    return { label: 'GREAT EYE', ink: isDark ? '#EB6B54' : '#B83B28', textInk };
  }
  if (score >= 70.0) {
    return { label: 'CLOSE', ink: isDark ? '#E0A458' : '#9A6324', textInk };
  }
  return { label: 'WARM UP', ink: isDark ? '#B5AEA6' : '#57534E', textInk };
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

export function formatColophonModeTag(target: ActiveTarget): string {
  if (target.mode === 'daily' && target.dailyNumber) {
    return `DAILY #${target.dailyNumber}`;
  }
  if (target.mode === 'challenge') {
    return 'FRIEND CHALLENGE';
  }
  if (target.mode === 'custom') {
    return 'CUSTOM MIX';
  }
  const tierTag =
    target.difficulty === 'hard'
      ? 'HARD'
      : target.difficulty === 'impossible'
        ? 'IMPOSSIBLE'
        : null;
  if (target.vibe && target.vibe !== 'all') {
    const shortLabel = SHORT_VIBE_LABELS[target.vibe] ?? STUDIO_VIBE_BY_ID[target.vibe]?.label;
    return tierTag
      ? `ENDLESS · ${shortLabel.toUpperCase()} · ${tierTag}`
      : `ENDLESS · ${shortLabel.toUpperCase()}`;
  }
  return tierTag ? `ENDLESS · ${tierTag}` : 'ENDLESS STUDIO';
}

/**
 * Builds a spoiler-free text share card with emoji closeness arc + URL embedded
 * directly inside text (so iOS Safari / Messenger / Zalo Copy never strips the link).
 */
export function buildSpoilerFreeShareText(input: ShareCardInput): string {
  const endlessTierLabel =
    input.target.difficulty === 'hard'
      ? 'Hard'
      : input.target.difficulty === 'impossible'
        ? 'Impossible'
        : null;
  const header =
    input.target.mode === 'daily' && input.target.dailyNumber
      ? `Splotch Daily #${input.target.dailyNumber} · ${input.target.colorName}`
      : input.target.mode === 'challenge'
        ? `Splotch Challenge · ${input.target.colorName}`
        : input.target.mode === 'custom'
          ? `Splotch Custom · ${input.target.colorName}`
          : endlessTierLabel
            ? `Splotch Endless · ${endlessTierLabel} · ${input.target.colorName}`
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
  x: number,
  y: number,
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
  for (let i = 0; i < 1200; i++) {
    const size = 0.75 + nextRand() * 1.0;
    const px = x + nextRand() * Math.max(0, w - size);
    const py = y + 1 + nextRand() * Math.max(0, h - size - 2);
    const warmTone = nextRand() > 0.45;
    const alpha = isDark
      ? warmTone
        ? 0.012 + nextRand() * 0.014
        : 0.015 + nextRand() * 0.018
      : warmTone
        ? 0.012 + nextRand() * 0.015
        : 0.014 + nextRand() * 0.016;
    if (isDark) {
      ctx.fillStyle = warmTone
        ? `rgba(243, 239, 232, ${alpha.toFixed(3)})`
        : `rgba(10, 9, 8, ${alpha.toFixed(3)})`;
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

function measureTrackedWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  letterSpacing: number,
): number {
  const chars = Array.from(text);
  if (chars.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < chars.length; i++) {
    total += ctx.measureText(chars[i]).width;
    if (i > 0) total += letterSpacing;
  }
  return total;
}

function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterSpacing: number,
  align: 'left' | 'center' | 'right' = 'center',
  baseline: CanvasTextBaseline = 'middle',
): void {
  const chars = Array.from(text);
  if (chars.length === 0) return;
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalW =
    widths.reduce((sum, w) => sum + w, 0) + Math.max(0, chars.length - 1) * letterSpacing;
  let cursorX = align === 'left' ? x : align === 'right' ? x - totalW : x - totalW / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = baseline;
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursorX, y);
    cursorX += widths[i] + letterSpacing;
  }
}

/**
 * Draws an architectural corner tab inside the top full-bleed paint field.
 * Uses solid theme-matched archival paper fill + subtle 1px hairline border
 * and 6px rounded corners so it remains crisp over near-white or near-black paint.
 */
function drawPaintCornerTab(
  ctx: CanvasRenderingContext2D,
  text: string,
  anchorX: number,
  y: number,
  align: 'left' | 'right',
  variant: 'label' | 'hex',
  palette: ShareCardPalette,
): void {
  ctx.save();
  const isLabel = variant === 'label';
  const font = isLabel
    ? '800 13.5px "Plus Jakarta Sans", system-ui, sans-serif'
    : '500 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const letterSpacing = isLabel ? 1.5 : 0.3;
  const padX = isLabel ? 15 : 10;
  const tabH = isLabel ? 36 : 26;
  const radius = SHARE_CARD_TAB_RADIUS;

  ctx.font = font;
  const textW = measureTrackedWidth(ctx, text, letterSpacing);
  const tabW = Math.ceil(padX * 2 + textW);
  const bx = align === 'left' ? anchorX : anchorX - tabW;

  ctx.fillStyle = isLabel ? palette.tabFill : palette.tabHexFill;
  drawRoundedRect(ctx, bx, y, tabW, tabH, radius);
  ctx.fill();

  ctx.lineWidth = 1;
  ctx.strokeStyle = isLabel ? palette.tabBorder : palette.tabHexBorder;
  ctx.stroke();

  ctx.fillStyle = isLabel ? palette.tabLabelInk : palette.tabHexInk;
  drawTrackedText(ctx, text, bx + tabW / 2, y + tabH / 2 + 0.5, letterSpacing, 'center', 'middle');
  ctx.restore();
}

/**
 * Draws Option C's solid-filled letterpress woodblock chop (e.g. EXCELLENT)
 * with subtle -2.5deg rotation, 3px corners, crisp inverted paper/charcoal text,
 * and subtle paper-grain flecks. Uses direct rounded-rect paths (zero clip/arcTo).
 */
function drawWoodblockTierStamp(
  ctx: CanvasRenderingContext2D,
  rightEdgeX: number,
  centerY: number,
  stamp: StudioStampMeta,
  palette: ShareCardPalette,
  seed: number,
): void {
  ctx.save();
  const font = '800 16px "Plus Jakarta Sans", Nunito, system-ui, sans-serif';
  const letterSpacing = 2.4;
  ctx.font = font;
  const textW = measureTrackedWidth(ctx, stamp.label, letterSpacing);
  const padX = 16;
  const stampW = Math.ceil(textW + padX * 2);
  const stampH = 36;
  const cx = rightEdgeX - stampW / 2 - 2;

  ctx.translate(cx, centerY);
  ctx.rotate((-2.5 * Math.PI) / 180);

  const halfW = stampW / 2;
  const halfH = stampH / 2;

  // Solid-filled letterpress woodblock chop (zero double-border outline)
  ctx.fillStyle = stamp.ink;
  drawRoundedRectRadii(ctx, -halfW, -halfH, stampW, stampH, [3, 3, 3, 3]);
  ctx.fill();

  // Crisp high-contrast tracked tier word
  ctx.fillStyle = stamp.textInk;
  ctx.font = font;
  drawTrackedText(ctx, stamp.label, 0, 0.5, letterSpacing, 'center', 'middle');

  // Subtle deterministic paper-grain flecks across the solid woodblock chop
  let s = seed >>> 0 || 4242;
  const nextRand = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  ctx.fillStyle = palette.paperHex;
  for (let i = 0; i < 24; i++) {
    const sx = (nextRand() - 0.5) * (stampW - 4);
    const sy = (nextRand() - 0.5) * (stampH - 4);
    const sz = 0.8 + nextRand() * 1.1;
    ctx.globalAlpha = 0.12 + nextRand() * 0.14;
    ctx.fillRect(sx - sz / 2, sy - sz / 2, sz, sz);
  }

  ctx.restore();
}

/**
 * Renders Option C: a panoramic 5:3 (3000×1800 physical / 1500×900 logical at 2×)
 * Full-Bleed Top Paint + Ceramic Chin share card PNG. Uses direct path fills with
 * zero ctx.clip() or arcTo() calls so Firefox Android / Gecko, Safari iOS, and
 * Chromium all render identical pixel-accurate split paint fields.
 */
export async function renderShareCardPng(
  input: ShareCardInput,
  logoSrc = '/assets/splotch-logo.webp',
): Promise<RenderedShareCard | null> {
  if (typeof document === 'undefined') return null;

  const width = SHARE_CARD_WIDTH;
  const height = SHARE_CARD_HEIGHT;
  const splitY = SHARE_CARD_SPLIT_Y;
  const halfW = width / 2;
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_CARD_EXPORT_WIDTH;
  canvas.height = SHARE_CARD_EXPORT_HEIGHT;

  const ctx =
    (canvas.getContext('2d', { colorSpace: 'srgb' }) as CanvasRenderingContext2D | null) ??
    canvas.getContext('2d');
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    return null;
  }

  try {
    ctx.scale(SHARE_CARD_SCALE, SHARE_CARD_SCALE);
    const theme = input.theme ?? 'light';
    const palette = getShareCardPalette(theme);
    const targetHex = input.target.hex.toUpperCase();
    const mixHex = input.mixHex.toUpperCase();

    // 1. Full-Bleed Top Paint Split (x: 0..1500, y: 0..444, zero gap, zero seam, zero outer frame)
    ctx.fillStyle = targetHex;
    ctx.fillRect(0, 0, halfW, splitY);

    ctx.fillStyle = mixHex;
    ctx.fillRect(halfW, 0, width - halfW, splitY);

    // 2. Archival Ceramic Chin (y: 444..900) + Subtle Deterministic Paper Grain
    ctx.fillStyle = palette.paperHex;
    ctx.fillRect(0, splitY, width, height - splitY);
    drawArchivalPaperGrain(ctx, 0, splitY, width, height - splitY, palette.isDark, 1777);

    // Crisp 1px horizon rule separating paint field and ceramic chin
    ctx.beginPath();
    ctx.moveTo(0, splitY + 0.5);
    ctx.lineTo(width, splitY + 0.5);
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.swatchBorder;
    ctx.stroke();

    // 3. Paint-Field Corner Tabs (6px rounded archival paper tabs with thin hairline borders)
    const tabInset = 24;
    const hexTabH = 26;
    drawPaintCornerTab(
      ctx,
      SHARE_CARD_TARGET_LABEL,
      tabInset,
      tabInset,
      'left',
      'label',
      palette,
    );
    drawPaintCornerTab(
      ctx,
      SHARE_CARD_PLAYER_LABEL,
      width - tabInset,
      tabInset,
      'right',
      'label',
      palette,
    );
    drawPaintCornerTab(
      ctx,
      targetHex,
      tabInset,
      splitY - tabInset - hexTabH,
      'left',
      'hex',
      palette,
    );
    drawPaintCornerTab(
      ctx,
      mixHex,
      width - tabInset,
      splitY - tabInset - hexTabH,
      'right',
      'hex',
      palette,
    );

    // 4. Bottom Ceramic Chin Layout (content band y: 444..804, colophon footer y: 804..900)
    const marginX = 56;
    const rightEdgeX = width - marginX; // 1444
    const footerRuleY = 804;
    const chinMidY = (splitY + footerRuleY) / 2; // 624

    // Left Editorial Stack (x: 56..960)
    const leftX = marginX;
    const leftMaxW = 904;

    const modeTag = formatColophonModeTag(input.target);
    const dateTag = formatDateTagUpper(input.target.dateKey);
    const eyebrowText = `${modeTag} · ${dateTag}`;

    // Pre-measure title, quip, and recipe so left stack centers cleanly in chin band
    let titleSize = 50;
    ctx.font = `800 ${titleSize}px "Plus Jakarta Sans", Nunito, system-ui, sans-serif`;
    if (ctx.measureText(input.target.colorName).width > leftMaxW) {
      titleSize = 42;
      ctx.font = `800 ${titleSize}px "Plus Jakarta Sans", Nunito, system-ui, sans-serif`;
    }
    let displayTitle = input.target.colorName;
    while (displayTitle.length > 4 && ctx.measureText(displayTitle).width > leftMaxW) {
      displayTitle = `${displayTitle.slice(0, -2).trimEnd()}…`;
    }

    const quipText = (input.quip ?? '').trim();
    let quipLines: string[] = [];
    if (quipText) {
      ctx.font = 'italic 400 23px Georgia, "Times New Roman", serif';
      quipLines = wrapTextLines(ctx, `“${quipText}”`, leftMaxW, 2);
    }

    const recipeItems = buildRecipeStripItems(input.mixAmounts);
    const eyebrowH = 14;
    const gapEyebrowTitle = 16;
    const titleCapH = Math.round(titleSize * 0.78);
    const quipBlockH = quipLines.length > 0 ? 22 + (quipLines.length - 1) * 31 + 20 : 0;
    const gapToDna = quipLines.length >= 2 ? 22 : quipLines.length === 1 ? 24 : 26;
    const dnaH = 8;
    const formulaBlockH = recipeItems.length > 0 ? 34 : 0;
    const leftStackH =
      eyebrowH + gapEyebrowTitle + titleCapH + quipBlockH + gapToDna + dnaH + formulaBlockH;
    const leftTopY = Math.round(chinMidY - leftStackH / 2);

    // Eyebrow: DAILY #N · DATE (cleanly separated from bottom-right domain)
    const eyebrowBaselineY = leftTopY + eyebrowH;
    ctx.font = '700 14px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillStyle = palette.inkMuted;
    drawTrackedText(ctx, eyebrowText, leftX, eyebrowBaselineY, 1.5, 'left', 'alphabetic');

    // Target Color Title
    const titleBaselineY = eyebrowBaselineY + gapEyebrowTitle + titleCapH;
    ctx.font = `800 ${titleSize}px "Plus Jakarta Sans", Nunito, system-ui, sans-serif`;
    ctx.fillStyle = palette.inkPrimary;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(displayTitle, leftX, titleBaselineY);

    // Optional Painter Quip
    let afterQuipY = titleBaselineY;
    if (quipLines.length > 0) {
      ctx.font = 'italic 400 23px Georgia, "Times New Roman", serif';
      ctx.fillStyle = palette.inkSecondary;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      for (let i = 0; i < quipLines.length; i++) {
        const lineY = titleBaselineY + 38 + i * 31;
        ctx.fillText(quipLines[i], leftX, lineY);
        afterQuipY = lineY;
      }
    }

    // Pigment DNA Ratio Bar (8px tall, 3px corners, hairline outline)
    const dnaY = afterQuipY + gapToDna;
    const dnaR = 3;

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

    // Naked Typographic Formula Line (glossy paint dots + pigment counts)
    if (recipeItems.length > 0) {
      const formulaY = dnaY + dnaH + 24;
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

    // 5. Right-Side Score Block (vertically centered inside bottom ceramic chin y: 444..804)
    const stampH = 36;
    const gapStampToScore = 24;
    const scoreCapH = 68;
    const gapScoreToMeta = 22;
    const metaCapH = 17;
    const scoreBlockTotalH = stampH + gapStampToScore + scoreCapH + gapScoreToMeta + metaCapH; // 167px
    const scoreBlockTopY = Math.round(chinMidY - scoreBlockTotalH / 2); // 541

    const stamp = getStudioStampMeta(input.score, input.deltaE, theme);
    const stampCenterY = scoreBlockTopY + stampH / 2; // 559
    const stampSeed = Math.round(input.score * 100) * 31 + Math.round(input.deltaE * 100) * 17;
    drawWoodblockTierStamp(ctx, rightEdgeX, stampCenterY, stamp, palette, stampSeed);

    const scoreStr = `${input.score.toFixed(1)}%`;
    const scoreBaselineY = scoreBlockTopY + stampH + gapStampToScore + scoreCapH; // 669
    ctx.font = '800 92px "Plus Jakarta Sans", Nunito, system-ui, sans-serif';
    ctx.fillStyle = palette.inkPrimary;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(scoreStr, rightEdgeX, scoreBaselineY);

    const countText = formatDabCount(input.dabsUsed);
    const dabsText = `${countText} ${countText === '1' ? 'dab' : 'dabs'}`;
    const metaBaselineY = scoreBaselineY + gapScoreToMeta + metaCapH; // 708
    ctx.fillStyle = palette.inkMuted;
    ctx.font = '600 22px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`ΔE00 ${input.deltaE.toFixed(1)} · ${dabsText}`, rightEdgeX, metaBaselineY);

    // 6. Quiet Colophon Footer (y: 804..900, centered y = 852)
    ctx.beginPath();
    ctx.moveTo(marginX, footerRuleY);
    ctx.lineTo(rightEdgeX, footerRuleY);
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.hairline;
    ctx.stroke();

    let logo = await loadImage(logoSrc);
    if (!logo && logoSrc !== '/assets/splotch-logo.png') {
      logo = await loadImage('/assets/splotch-logo.png');
    }
    const colophonCenterY = 852;
    if (logo && logo.naturalWidth > 0) {
      const logoH = SHARE_CARD_LOGO_HEIGHT;
      const logoW = (logo.naturalWidth / logo.naturalHeight) * logoH;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(logo, marginX, Math.round(colophonCenterY - logoH / 2), logoW, logoH);
      ctx.restore();
    } else {
      ctx.fillStyle = palette.inkPrimary;
      ctx.font = '900 32px Nunito, "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Splotch', marginX, colophonCenterY);
    }

    // Bottom-right colophon: domain cleanly separated from DAILY #N · DATE
    const domainText = 'splotch.weecee.dpdns.org';
    ctx.font = '600 17px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(domainText, rightEdgeX, colophonCenterY);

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
