import {
  formatDabCount,
  PIGMENT_BY_ID,
  type PigmentAmounts,
  type PigmentId,
  type ScoreTier,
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

export interface RecipeStripItem {
  readonly pigmentId: PigmentId;
  readonly hex: string;
  readonly shortName: string;
  readonly countText: string;
  readonly label: string;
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

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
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
  // Subtle warm archival cotton fibers & micro-speckle
  for (let i = 0; i < 1400; i++) {
    const px = x + nextRand() * w;
    const py = y + nextRand() * h;
    const warmDark = nextRand() > 0.42;
    const alpha = warmDark ? 0.014 + nextRand() * 0.02 : 0.018 + nextRand() * 0.022;
    const size = 1 + nextRand() * 1.8;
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
  ctx.arc(cx, cy + 1.5, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(42, 35, 28, 0.16)';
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
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(45, 40, 36, 0.26)';
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders a collectible 4:5 (1080×1350) offscreen sRGB archival studio Polaroid PNG.
 * Immediately zeroes temporary canvas dimensions after export to prevent iOS Safari
 * canvas memory blackout (~256-384 MB ceiling).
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

    // 1. Warm archival outer studio surround
    ctx.fillStyle = '#EAE4DA';
    ctx.fillRect(0, 0, width, height);
    drawCottonPaperGrain(ctx, 0, 0, width, height, 419);

    // 2. Polaroid cotton-paper frame with layered shadow + fine hairline inner mat
    const cardX = 56;
    const cardY = 52;
    const cardW = width - 112;
    const cardH = height - 104;

    ctx.save();
    ctx.shadowColor = 'rgba(42, 35, 28, 0.16)';
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = '#FAF7F1';
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 34);
    ctx.fill();
    ctx.restore();

    // Subtle cotton paper grain clipped to the card
    ctx.save();
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 34);
    ctx.clip();
    drawCottonPaperGrain(ctx, cardX, cardY, cardW, cardH, 1777);
    ctx.restore();

    // Crisp outer rim + fine inner archival mat line
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 34);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(58, 50, 42, 0.22)';
    ctx.stroke();

    drawRoundedRect(ctx, cardX + 16, cardY + 16, cardW - 32, cardH - 32, 24);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(58, 50, 42, 0.11)';
    ctx.stroke();

    const innerX = cardX + 52;
    const innerW = cardW - 104;

    // 3. Header: crisp splotch-logo.webp (left) + mode/date tag (right)
    const headerY = cardY + 42;
    let logo = await loadImage(logoSrc);
    if (!logo && logoSrc !== '/assets/splotch-logo.png') {
      logo = await loadImage('/assets/splotch-logo.png');
    }
    if (logo && logo.naturalWidth > 0) {
      const logoH = 54;
      const logoW = (logo.naturalWidth / logo.naturalHeight) * logoH;
      ctx.drawImage(logo, innerX, headerY, logoW, logoH);
    } else {
      ctx.fillStyle = '#2D2824';
      ctx.font = '900 42px Nunito, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Splotch', innerX, headerY + 28);
    }

    const modeTag =
      input.target.mode === 'daily' && input.target.dailyNumber
        ? `Daily #${input.target.dailyNumber}`
        : input.target.mode === 'challenge'
          ? 'Friend Challenge'
          : input.target.mode === 'custom'
            ? 'Custom Mix'
            : 'Endless Studio';
    const dateTag = formatDateTag(input.target.dateKey);

    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#2D2824';
    ctx.font = '800 22px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(modeTag.toUpperCase(), innerX + innerW, headerY + 24);
    ctx.fillStyle = '#756C63';
    ctx.font = '600 20px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(dateTag, innerX + innerW, headerY + 50);

    // 4. Large zero-gap split-swatch hero (TARGET | YOURS) with subtle studio top sheen
    const swX = innerX;
    const swY = headerY + 80;
    const swW = innerW;
    const swH = 446;

    ctx.save();
    drawRoundedRect(ctx, swX, swY, swW, swH, 24);
    ctx.clip();

    // Left: Target, Right: Yours (strictly zero gap!)
    const halfW = swW / 2;
    ctx.fillStyle = targetHex;
    ctx.fillRect(swX, swY, halfW, swH);

    ctx.fillStyle = mixHex;
    ctx.fillRect(swX + halfW, swY, halfW, swH);

    // Subtle studio gallery top sheen (never alters lower comparison band)
    const sheen = ctx.createLinearGradient(swX, swY, swX, swY + swH * 0.34);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    sheen.addColorStop(0.55, 'rgba(255, 255, 255, 0.04)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(swX, swY, swW, swH * 0.34);
    ctx.restore();

    // Hairline archival frame around split swatch
    drawRoundedRect(ctx, swX, swY, swW, swH, 24);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(58, 50, 42, 0.22)';
    ctx.stroke();

    // Corner pill labels inside top of swatch
    const drawCornerChip = (label: string, x: number, y: number, align: 'left' | 'right') => {
      ctx.font = '800 18px "Plus Jakarta Sans", system-ui, sans-serif';
      const tw = ctx.measureText(label).width;
      const bw = tw + 30;
      const bh = 36;
      const bx = align === 'left' ? x : x - bw;
      ctx.fillStyle = 'rgba(250, 247, 241, 0.9)';
      drawRoundedRect(ctx, bx, y, bw, bh, 18);
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(58, 50, 42, 0.2)';
      ctx.stroke();
      ctx.fillStyle = '#2D2824';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + bw / 2, y + bh / 2 + 0.5);
    };

    drawCornerChip('TARGET', swX + 20, swY + 20, 'left');
    drawCornerChip('YOURS', swX + swW - 20, swY + 20, 'right');

    // Both HEX codes cleanly labeled below each half
    const hexRowY = swY + swH + 34;
    ctx.font = '700 21px "Plus Jakarta Sans", ui-monospace, SFMono-Regular, monospace';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#6B635A';
    ctx.textAlign = 'center';
    ctx.fillText(`TARGET  ${targetHex}`, swX + halfW * 0.5, hexRowY);
    ctx.fillText(`YOURS  ${mixHex}`, swX + halfW * 1.5, hexRowY);

    // Subtle divider under HEX row
    const divY = hexRowY + 22;
    ctx.beginPath();
    ctx.moveTo(innerX, divY);
    ctx.lineTo(innerX + innerW, divY);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(58, 50, 42, 0.12)';
    ctx.stroke();

    // 5. Color Name + Score + Tier Stamp + Metrics
    const titleY = divY + 58;
    ctx.fillStyle = '#2B2622';
    ctx.font = '900 48px Nunito, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(input.target.colorName, innerX, titleY);

    // Crisp Tier Stamp on the right aligned with title/score
    const tierLabel = input.tier.toUpperCase();
    ctx.font = '900 22px Nunito, system-ui, sans-serif';
    const stampW = Math.max(168, ctx.measureText(tierLabel).width + 44);
    const stampH = 50;
    const stampCX = innerX + innerW - stampW / 2;
    const stampCY = titleY + 34;

    ctx.save();
    ctx.translate(stampCX, stampCY);
    ctx.rotate(-0.045);
    ctx.fillStyle = '#EFECE6';
    drawRoundedRect(ctx, -stampW / 2, -stampH / 2, stampW, stampH, 14);
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#2D2824';
    ctx.stroke();
    ctx.fillStyle = '#2D2824';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tierLabel, 0, 1);
    ctx.restore();

    // Big Match Score % + ΔE00 + Dab Count
    const scoreY = titleY + 90;
    ctx.fillStyle = '#231F1C';
    ctx.font = '900 84px Nunito, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const scoreStr = `${input.score.toFixed(1)}%`;
    ctx.fillText(scoreStr, innerX, scoreY);

    const scoreWidth = ctx.measureText(scoreStr).width;
    const countText = formatDabCount(input.dabsUsed);
    const dabsText = `${countText} ${countText === '1' ? 'dab' : 'dabs'}`;
    ctx.fillStyle = '#6F675E';
    ctx.font = '700 24px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(`ΔE00 ${input.deltaE.toFixed(1)}  ·  ${dabsText}`, innerX + scoreWidth + 24, scoreY - 12);

    // 6. Personal Pigment Recipe Strip (glossy colored paint dots + formatDabCount labels)
    const recipeItems = buildRecipeStripItems(input.mixAmounts);
    let cursorY = scoreY + 36;

    if (recipeItems.length > 0) {
      const chipH = 44;
      const chipGapX = 12;
      const chipGapY = 12;
      const dotR = 9.5;
      ctx.font = '700 20px "Plus Jakarta Sans", system-ui, sans-serif';

      // Lay out pills into centered rows fitting within innerW
      const rows: { items: { item: RecipeStripItem; width: number }[]; totalWidth: number }[] = [];
      let currentRow: { item: RecipeStripItem; width: number }[] = [];
      let currentW = 0;

      for (const item of recipeItems) {
        const textW = ctx.measureText(item.label).width;
        const pillW = Math.ceil(16 + dotR * 2 + 10 + textW + 18);
        const nextW = currentRow.length === 0 ? pillW : currentW + chipGapX + pillW;
        if (currentRow.length > 0 && nextW > innerW) {
          rows.push({ items: currentRow, totalWidth: currentW });
          currentRow = [{ item, width: pillW }];
          currentW = pillW;
        } else {
          currentRow.push({ item, width: pillW });
          currentW = nextW;
        }
      }
      if (currentRow.length > 0) {
        rows.push({ items: currentRow, totalWidth: currentW });
      }

      const visibleRows = rows.slice(0, 2);
      for (let r = 0; r < visibleRows.length; r++) {
        const row = visibleRows[r];
        let rx = innerX;
        const ry = cursorY + r * (chipH + chipGapY);
        for (const { item, width: pillW } of row.items) {
          ctx.fillStyle = '#F2EDE4';
          drawRoundedRect(ctx, rx, ry, pillW, chipH, chipH / 2);
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = 'rgba(58, 50, 42, 0.14)';
          ctx.stroke();

          drawGlossyPaintDot(ctx, rx + 16 + dotR, ry + chipH / 2, dotR, item.hex);

          ctx.fillStyle = '#2D2824';
          ctx.font = '700 20px "Plus Jakarta Sans", system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(item.label, rx + 16 + dotR * 2 + 10, ry + chipH / 2 + 0.5);

          rx += pillW + chipGapX;
        }
      }

      cursorY += visibleRows.length * (chipH + chipGapY) + 18;
    } else {
      cursorY += 16;
    }

    // 7. Witty Painter Quip
    const quipText = (input.quip ?? '').trim();
    if (quipText) {
      ctx.fillStyle = '#4A433C';
      ctx.font = 'italic 600 25px "Plus Jakarta Sans", Georgia, serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const quipLines = wrapTextLines(ctx, `“${quipText}”`, innerW, 2);
      for (let i = 0; i < quipLines.length; i++) {
        ctx.fillText(quipLines[i], innerX, cursorY + 26 + i * 35);
      }
    }

    // 8. Subtle archival footer
    const footerLineY = cardY + cardH - 72;
    ctx.beginPath();
    ctx.moveTo(innerX, footerLineY);
    ctx.lineTo(innerX + innerW, footerLineY);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(58, 50, 42, 0.11)';
    ctx.stroke();

    ctx.fillStyle = '#847B71';
    ctx.font = '600 21px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('splotch.weecee.dpdns.org', width / 2, cardY + cardH - 36);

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
