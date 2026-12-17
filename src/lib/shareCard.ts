import type { ScoreTier } from '../engine/color';
import type { ActiveTarget } from './gameState';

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
}

export interface RenderedShareCard {
  readonly file: File | null;
  readonly dataUrl: string;
  readonly blob: Blob | null;
}

function scoreToArcEmoji(score: number): string {
  if (score >= 94) return '🟢';
  if (score >= 82) return '🟡';
  if (score >= 60) return '🟠';
  return '🔴';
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
        : `Splotch · ${input.target.colorName}`;

  const arcSteps =
    input.closenessArc.length > 0
      ? input.closenessArc.slice(-10).map(scoreToArcEmoji).join('')
      : scoreToArcEmoji(input.score);

  const dabsLabel = Number.isInteger(input.dabsUsed)
    ? `${input.dabsUsed} ${input.dabsUsed === 1 ? 'dab' : 'dabs'}`
    : `${input.dabsUsed.toFixed(1)} dabs`;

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

/**
 * Eagerly renders a 4:5 (960×1200) offscreen sRGB Polaroid PNG card.
 * Immediately zeroes temporary canvas dimensions after export to prevent iOS Safari
 * canvas memory blackout (~256-384 MB ceiling).
 */
export async function renderShareCardPng(
  input: ShareCardInput,
  logoSrc = '/assets/splotch-logo.png',
): Promise<RenderedShareCard | null> {
  if (typeof document === 'undefined') return null;

  const width = 960;
  const height = 1200;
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
    // 1. Warm studio paper backdrop
    ctx.fillStyle = '#EFECE6';
    ctx.fillRect(0, 0, width, height);

    // 2. Polaroid card frame with warm ink border & tactile bottom ledge
    const cardX = 64;
    const cardY = 64;
    const cardW = width - 128;
    const cardH = height - 128;

    ctx.fillStyle = '#3A3530';
    drawRoundedRect(ctx, cardX, cardY + 12, cardW, cardH, 36);
    ctx.fill();

    ctx.fillStyle = '#FAF8F5';
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 36);
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#3A3530';
    ctx.stroke();

    // 3. Splotch logo at top center
    const logo = await loadImage(logoSrc);
    if (logo && logo.naturalWidth > 0) {
      const targetLogoW = 248;
      const targetLogoH = (logo.naturalHeight / logo.naturalWidth) * targetLogoW;
      ctx.drawImage(logo, (width - targetLogoW) / 2, cardY + 34, targetLogoW, targetLogoH);
    } else {
      ctx.fillStyle = '#3A3530';
      ctx.font = '900 54px Nunito, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Splotch', width / 2, cardY + 106);
    }

    // 4. Touching-edge split swatch (Target left | Yours right — zero gap!)
    const swX = cardX + 48;
    const swY = cardY + 178;
    const swW = cardW - 96;
    const swH = 492;

    ctx.save();
    drawRoundedRect(ctx, swX, swY, swW, swH, 28);
    ctx.clip();

    ctx.fillStyle = input.target.hex;
    ctx.fillRect(swX, swY, swW / 2, swH);

    ctx.fillStyle = input.mixHex;
    ctx.fillRect(swX + swW / 2, swY, swW / 2, swH);
    ctx.restore();

    drawRoundedRect(ctx, swX, swY, swW, swH, 28);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#3A3530';
    ctx.stroke();

    // Subtle top pill labels for Target & Yours
    const drawChip = (label: string, cx: number, cy: number) => {
      ctx.font = '700 22px "Plus Jakarta Sans", system-ui, sans-serif';
      const tw = ctx.measureText(label).width;
      const bw = tw + 34;
      const bh = 42;
      ctx.fillStyle = 'rgba(250, 248, 245, 0.9)';
      drawRoundedRect(ctx, cx - bw / 2, cy, bw, bh, 21);
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#3A3530';
      ctx.stroke();
      ctx.fillStyle = '#3A3530';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx, cy + bh / 2 + 1);
    };

    drawChip('TARGET', swX + swW * 0.25, swY + 22);
    drawChip('YOURS', swX + swW * 0.75, swY + 22);

    // 5. Color Name & Mode Subtitle
    const metaY = swY + swH + 64;
    ctx.fillStyle = '#6E675F';
    ctx.font = '700 24px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const modeLine =
      input.target.mode === 'daily' && input.target.dailyNumber
        ? `DAILY #${input.target.dailyNumber}`
        : input.target.mode === 'challenge'
          ? 'FRIEND CHALLENGE'
          : 'ENDLESS STUDIO';
    ctx.fillText(modeLine, width / 2, metaY);

    ctx.fillStyle = '#2A2724';
    ctx.font = '900 54px Nunito, system-ui, sans-serif';
    ctx.fillText(input.target.colorName, width / 2, metaY + 62);

    // 6. Big Score + ΔE00 + Tier
    ctx.fillStyle = '#262320';
    ctx.font = '900 84px Nunito, system-ui, sans-serif';
    ctx.fillText(`${input.score.toFixed(1)}%`, width / 2, metaY + 162);

    const pillText = `${input.tier}  ·  ΔE00 ${input.deltaE.toFixed(1)}  ·  ${
      Number.isInteger(input.dabsUsed) ? input.dabsUsed : input.dabsUsed.toFixed(1)
    } dabs`;
    ctx.font = '700 26px "Plus Jakarta Sans", system-ui, sans-serif';
    const pillW = Math.min(swW, ctx.measureText(pillText).width + 56);
    const pillY = metaY + 188;

    ctx.fillStyle = '#EFECE6';
    drawRoundedRect(ctx, (width - pillW) / 2, pillY, pillW, 56, 28);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#3A3530';
    ctx.stroke();

    ctx.fillStyle = '#3A3530';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, width / 2, pillY + 29);

    // 7. Footer URL
    ctx.fillStyle = '#7C746B';
    ctx.font = '600 22px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('splotch · real paint-mixing color game', width / 2, cardY + cardH - 34);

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
