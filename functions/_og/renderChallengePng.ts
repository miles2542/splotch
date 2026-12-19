import {
  OG_ATLAS_DEFLATED_B64,
  OG_FONTS_META,
  OG_LOGO_META,
  OG_SWATCH_META,
  type GlyphTuple,
} from './atlasData';
import { formatDabsCompact, type ParsedChallengeOg } from './challengeMeta';

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
const SPLIT_Y = 362;

type FontName = keyof typeof OG_FONTS_META;
type Rgb = readonly [number, number, number];

let cachedAtlasPromise: Promise<Uint8Array> | null = null;

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function zlibInflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function zlibDeflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function getAtlasBytes(): Promise<Uint8Array> {
  if (!cachedAtlasPromise) {
    cachedAtlasPromise = zlibInflate(base64ToBytes(OG_ATLAS_DEFLATED_B64));
  }
  return cachedAtlasPromise;
}

function parseHexRgb(hex: string): Rgb {
  const h = hex.replace(/^#/, '');
  return [
    parseInt(h.slice(0, 2), 16) || 0,
    parseInt(h.slice(2, 4), 16) || 0,
    parseInt(h.slice(4, 6), 16) || 0,
  ];
}

function srgbToLinear(c01: number): number {
  const c = c01 < 0 ? 0 : c01 > 1 ? 1 : c01;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(cLin: number): number {
  const c = cLin < 0 ? 0 : cLin > 1 ? 1 : cLin;
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

function smoothstep(e0: number, e1: number, x: number): number {
  if (e1 <= e0) return x >= e1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Lightweight 24-bit RGB canvas buffer with anti-aliased rounded rects,
 * pre-baked font glyph blitting, RGBA logo compositing, and linear-light impasto smear tinting.
 */
class RgbCanvas {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.rgb = new Uint8Array(width * height * 3);
  }

  fillRect(x: number, y: number, w: number, h: number, color: Rgb, alpha = 1): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    if (x0 >= x1 || y0 >= y1 || alpha <= 0) return;

    const [cr, cg, cb] = color;
    const buf = this.rgb;
    const stride = this.width * 3;

    if (alpha >= 0.999) {
      for (let py = y0; py < y1; py++) {
        let idx = py * stride + x0 * 3;
        for (let px = x0; px < x1; px++) {
          buf[idx] = cr;
          buf[idx + 1] = cg;
          buf[idx + 2] = cb;
          idx += 3;
        }
      }
      return;
    }

    const inv = 1 - alpha;
    for (let py = y0; py < y1; py++) {
      let idx = py * stride + x0 * 3;
      for (let px = x0; px < x1; px++) {
        buf[idx] = Math.round(buf[idx] * inv + cr * alpha);
        buf[idx + 1] = Math.round(buf[idx + 1] * inv + cg * alpha);
        buf[idx + 2] = Math.round(buf[idx + 2] * inv + cb * alpha);
        idx += 3;
      }
    }
  }

  private blendPixel(px: number, py: number, color: Rgb, alpha: number): void {
    if (px < 0 || py < 0 || px >= this.width || py >= this.height || alpha <= 0.002) return;
    const idx = (py * this.width + px) * 3;
    const buf = this.rgb;
    if (alpha >= 0.998) {
      buf[idx] = color[0];
      buf[idx + 1] = color[1];
      buf[idx + 2] = color[2];
      return;
    }
    const inv = 1 - alpha;
    buf[idx] = Math.round(buf[idx] * inv + color[0] * alpha);
    buf[idx + 1] = Math.round(buf[idx + 1] * inv + color[1] * alpha);
    buf[idx + 2] = Math.round(buf[idx + 2] * inv + color[2] * alpha);
  }

  /** Anti-aliased rounded rectangle with optional 1px hairline border via exact SDF. */
  drawRoundedRect(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    fill: Rgb,
    fillAlpha = 1,
    border?: { color: Rgb; alpha: number; width?: number },
  ): void {
    const r = Math.min(radius, w * 0.5, h * 0.5);
    const x0 = Math.max(0, Math.floor(x) - 1);
    const y0 = Math.max(0, Math.floor(y) - 1);
    const x1 = Math.min(this.width, Math.ceil(x + w) + 1);
    const y1 = Math.min(this.height, Math.ceil(y + h) + 1);
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const bx = w * 0.5 - r;
    const by = h * 0.5 - r;
    const bw = border?.width ?? 1.25;

    for (let py = y0; py < y1; py++) {
      const dy = Math.abs(py + 0.5 - cy) - by;
      const dyPos = dy > 0 ? dy : 0;
      for (let px = x0; px < x1; px++) {
        const dx = Math.abs(px + 0.5 - cx) - bx;
        const dxPos = dx > 0 ? dx : 0;
        const dist = Math.hypot(dxPos, dyPos) + Math.min(Math.max(dx, dy), 0) - r;
        const cov = clamp(0.5 - dist, 0, 1);
        if (cov <= 0) continue;

        this.blendPixel(px, py, fill, cov * fillAlpha);

        if (border && dist > -bw - 0.75) {
          const innerCov = clamp(0.5 - (dist + bw), 0, 1);
          const ringCov = Math.max(0, cov - innerCov);
          if (ringCov > 0) {
            this.blendPixel(px, py, border.color, ringCov * border.alpha);
          }
        }
      }
    }
  }

  measureText(fontName: FontName, text: string, letterSpacing = 0): number {
    const font = OG_FONTS_META[fontName];
    const glyphs = font.glyphs;
    const fallback = glyphs['?'] ?? glyphs[' '];
    let width = 0;
    const chars = Array.from(text);
    for (let i = 0; i < chars.length; i++) {
      const g: GlyphTuple | undefined = glyphs[chars[i]] ?? fallback;
      if (!g) continue;
      width += g[0];
      if (i < chars.length - 1) width += letterSpacing;
    }
    return width;
  }

  drawText(
    atlas: Uint8Array,
    fontName: FontName,
    text: string,
    x: number,
    baselineY: number,
    color: Rgb,
    opts?: { align?: 'left' | 'right' | 'center'; letterSpacing?: number; alpha?: number },
  ): number {
    const font = OG_FONTS_META[fontName];
    const glyphs = font.glyphs;
    const fallback = glyphs['?'] ?? glyphs[' '];
    const spacing = opts?.letterSpacing ?? 0;
    const alphaScale = (opts?.alpha ?? 1) / 255;
    const totalW = this.measureText(fontName, text, spacing);

    let cursorX = x;
    if (opts?.align === 'right') cursorX = x - totalW;
    else if (opts?.align === 'center') cursorX = x - totalW * 0.5;

    const [cr, cg, cb] = color;
    const buf = this.rgb;
    const cw = this.width;
    const ch = this.height;

    const chars = Array.from(text);
    for (let i = 0; i < chars.length; i++) {
      const g: GlyphTuple | undefined = glyphs[chars[i]] ?? fallback;
      if (!g) continue;
      const [adv, xOff, yOff, gw, gh, dataOff] = g;
      if (gw > 0 && gh > 0) {
        const startX = Math.round(cursorX + xOff);
        const startY = Math.round(baselineY + yOff);
        for (let gy = 0; gy < gh; gy++) {
          const py = startY + gy;
          if (py < 0 || py >= ch) continue;
          const dstRow = py * cw * 3;
          const srcRow = dataOff + gy * gw;
          for (let gx = 0; gx < gw; gx++) {
            const px = startX + gx;
            if (px < 0 || px >= cw) continue;
            const aByte = atlas[srcRow + gx];
            if (aByte === 0) continue;
            const a = aByte * alphaScale;
            const idx = dstRow + px * 3;
            const inv = 1 - a;
            buf[idx] = Math.round(buf[idx] * inv + cr * a);
            buf[idx + 1] = Math.round(buf[idx + 1] * inv + cg * a);
            buf[idx + 2] = Math.round(buf[idx + 2] * inv + cb * a);
          }
        }
      }
      cursorX += adv + spacing;
    }

    return totalW;
  }

  /** Blits pre-baked RGBA Splotch logo at integer coordinates. */
  blitLogo(atlas: Uint8Array, dstX: number, dstY: number, opacity = 1): void {
    const { w, h, off } = OG_LOGO_META;
    const x0 = Math.round(dstX);
    const y0 = Math.round(dstY);
    const buf = this.rgb;

    for (let sy = 0; sy < h; sy++) {
      const py = y0 + sy;
      if (py < 0 || py >= this.height) continue;
      for (let sx = 0; sx < w; sx++) {
        const px = x0 + sx;
        if (px < 0 || px >= this.width) continue;
        const sIdx = off + (sy * w + sx) * 4;
        const aByte = atlas[sIdx + 3];
        if (aByte === 0) continue;
        const a = (aByte / 255) * opacity;
        const inv = 1 - a;
        const dIdx = (py * this.width + px) * 3;
        buf[dIdx] = Math.round(buf[dIdx] * inv + atlas[sIdx] * a);
        buf[dIdx + 1] = Math.round(buf[dIdx + 1] * inv + atlas[sIdx + 1] * a);
        buf[dIdx + 2] = Math.round(buf[dIdx + 2] * inv + atlas[sIdx + 2] * a);
      }
    }
  }

  /**
   * Blits the pre-baked photographic white impasto smear (2 bytes/px: [lumByte, alphaByte])
   * with linear-light neutral diffuse tinting, neutral white studio specular, and soft drop shadow.
   */
  blitTintedSwatch(atlas: Uint8Array, dstX: number, dstY: number, targetRgb: Rgb): void {
    const { w, h, off, stats } = OG_SWATCH_META;
    const x0 = Math.round(dstX);
    const y0 = Math.round(dstY);
    const targetLin: Rgb = [
      srgbToLinear(targetRgb[0] / 255),
      srgbToLinear(targetRgb[1] / 255),
      srgbToLinear(targetRgb[2] / 255),
    ];
    const targetY = 0.2126 * targetLin[0] + 0.7152 * targetLin[1] + 0.0722 * targetLin[2];
    const darkBlend = smoothstep(0.01, 0.22, targetY);
    const shadowFloor = 0.8 + (0.78 - 0.8) * darkBlend;
    const specHi = Math.min(1, Math.max(stats.specLum + 0.04, stats.maxLum));
    const specStrength = 0.14;
    const buf = this.rgb;

    // Pass 1: Soft directional cast shadow on ceramic paper
    for (let sy = 0; sy < h; sy++) {
      const py = y0 + sy + 5;
      if (py < 0 || py >= this.height) continue;
      for (let sx = 0; sx < w; sx++) {
        const px = x0 + sx + 2;
        if (px < 0 || px >= this.width) continue;
        const sIdx = off + (sy * w + sx) * 2;
        const aByte = atlas[sIdx + 1];
        if (aByte < 16) continue;
        const a = (aByte / 255) * 0.12;
        const inv = 1 - a;
        const dIdx = (py * this.width + px) * 3;
        buf[dIdx] = Math.round(buf[dIdx] * inv + 28 * a);
        buf[dIdx + 1] = Math.round(buf[dIdx + 1] * inv + 24 * a);
        buf[dIdx + 2] = Math.round(buf[dIdx + 2] * inv + 20 * a);
      }
    }

    // Pass 2: Linear-light tinted paint smear
    for (let sy = 0; sy < h; sy++) {
      const py = y0 + sy;
      if (py < 0 || py >= this.height) continue;
      for (let sx = 0; sx < w; sx++) {
        const px = x0 + sx;
        if (px < 0 || px >= this.width) continue;
        const sIdx = off + (sy * w + sx) * 2;
        const aByte = atlas[sIdx + 1];
        if (aByte === 0) continue;

        const lum = atlas[sIdx] / 255;
        const shade = clamp(lum / Math.max(0.05, stats.medianLum), shadowFloor, 1.04);
        const spec = smoothstep(stats.specLum, specHi, lum) * specStrength;
        const r = Math.round(linearToSrgb(clamp(targetLin[0] * shade + spec, 0, 1)) * 255);
        const g = Math.round(linearToSrgb(clamp(targetLin[1] * shade + spec, 0, 1)) * 255);
        const b = Math.round(linearToSrgb(clamp(targetLin[2] * shade + spec, 0, 1)) * 255);

        const a = aByte / 255;
        const inv = 1 - a;
        const dIdx = (py * this.width + px) * 3;
        buf[dIdx] = Math.round(buf[dIdx] * inv + r * a);
        buf[dIdx + 1] = Math.round(buf[dIdx + 1] * inv + g * a);
        buf[dIdx + 2] = Math.round(buf[dIdx + 2] * inv + b * a);
      }
    }
  }
}

// --- Minimal RFC 2083 PNG encoder (24-bit RGB, Sub scanline filter, native zlib IDAT) ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  const crc = crc32(out, 4, 8 + data.length);
  view.setUint32(8 + data.length, crc, false);
  return out;
}

async function encodeRgbToPng(rgb: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const rowBytes = width * 3;
  const filtered = new Uint8Array(height * (1 + rowBytes));

  // Filter type 1 (Sub): makes flat color regions & horizontal fills compress to ~20-35 KB
  for (let y = 0; y < height; y++) {
    const srcOff = y * rowBytes;
    const dstOff = y * (1 + rowBytes);
    filtered[dstOff] = 1;
    filtered[dstOff + 1] = rgb[srcOff];
    filtered[dstOff + 2] = rgb[srcOff + 1];
    filtered[dstOff + 3] = rgb[srcOff + 2];
    for (let x = 3; x < rowBytes; x++) {
      filtered[dstOff + 1 + x] = (rgb[srcOff + x] - rgb[srcOff + x - 3]) & 0xff;
    }
  }

  const idatPayload = await zlibDeflate(filtered);

  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type: Truecolor RGB
  ihdrData[10] = 0; // compression: deflate
  ihdrData[11] = 0; // filter: adaptive
  ihdrData[12] = 0; // interlace: none

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = makePngChunk('IHDR', ihdrData);
  const srgb = makePngChunk('sRGB', new Uint8Array([0])); // Perceptual sRGB intent
  const idat = makePngChunk('IDAT', idatPayload);
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + ihdr.length + srgb.length + idat.length + iend.length);
  let p = 0;
  png.set(sig, p); p += sig.length;
  png.set(ihdr, p); p += ihdr.length;
  png.set(srgb, p); p += srgb.length;
  png.set(idat, p); p += idat.length;
  png.set(iend, p);
  return png;
}

function getScoreBadgeColor(score: number): Rgb {
  if (score >= 95) return [45, 106, 79]; // Studio Emerald #2D6A4F
  if (score >= 82) return [184, 59, 40]; // Studio Terracotta #B83B28
  if (score >= 65) return [154, 99, 36]; // Studio Ochre #9A6324
  return [87, 83, 78]; // Warm Slate #57534E
}

function fitTruncate(
  canvas: RgbCanvas,
  fontName: FontName,
  text: string,
  maxWidth: number,
  letterSpacing = 0,
): string {
  if (canvas.measureText(fontName, text, letterSpacing) <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1) {
    chars.pop();
    const candidate = `${chars.join('').trimEnd()}…`;
    // Fallback to '...' since ellipsis may not be in every subset
    const safeCandidate = `${chars.join('').trimEnd()}...`;
    if (canvas.measureText(fontName, safeCandidate, letterSpacing) <= maxWidth) {
      return safeCandidate;
    }
    void candidate;
  }
  return text.slice(0, 1);
}

/**
 * Renders a crisp 1200x630 ceramic specimen Challenge OG PNG for the given challenge metadata.
 * Runs in pure TS + native CompressionStream (zero WASM, <5ms typical CPU).
 */
export async function renderChallengeOgPng(meta: ParsedChallengeOg): Promise<Uint8Array> {
  const atlas = await getAtlasBytes();
  const canvas = new RgbCanvas(OG_WIDTH, OG_HEIGHT);

  const PAPER: Rgb = [246, 243, 236]; // #F6F3EC warm archival cotton stock
  const TAB_BG: Rgb = [248, 246, 241]; // #F8F6F1
  const INK_PRIMARY: Rgb = [28, 25, 23]; // #1C1917
  const INK_SECONDARY: Rgb = [74, 67, 60]; // #4A433C
  const INK_MUTED: Rgb = [110, 103, 95]; // #6E675F
  const targetRgb = parseHexRgb(meta.hex);

  // 1. Full-bleed exact Target Color top specimen band (y: 0..362)
  canvas.fillRect(0, 0, OG_WIDTH, SPLIT_Y, targetRgb);

  // 2. Warm archival ceramic paper bottom chin (y: 362..630)
  canvas.fillRect(0, SPLIT_Y, OG_WIDTH, OG_HEIGHT - SPLIT_Y, PAPER);

  // Subtle 1px hairline seam separating top paint band and ceramic paper
  canvas.fillRect(0, SPLIT_Y, OG_WIDTH, 1, INK_PRIMARY, 0.14);

  // 3. Top-band archival corner registration tabs (matching Splotch Option C share card)
  const topEyebrow = meta.challengerName
    ? `${meta.challengerName.toUpperCase()} CHALLENGED YOU`
    : 'FRIEND CHALLENGE';
  const topEyebrowFitted = fitTruncate(canvas, 'ui16', topEyebrow, 420, 1.4);
  const topTabW = Math.round(canvas.measureText('ui16', topEyebrowFitted, 1.4) + 32);
  canvas.drawRoundedRect(32, 26, topTabW, 38, 7, TAB_BG, 0.94, {
    color: INK_PRIMARY,
    alpha: 0.18,
    width: 1,
  });
  canvas.drawText(atlas, 'ui16', topEyebrowFitted, 48, 51, INK_PRIMARY, {
    letterSpacing: 1.4,
  });

  // Bottom-left TARGET · #HEX quiet frosted paper tab inside the color band
  const hexTag = `TARGET  ·  ${meta.hex}`;
  const hexTabW = Math.round(canvas.measureText('ui16', hexTag, 1.1) + 30);
  canvas.drawRoundedRect(32, SPLIT_Y - 56, hexTabW, 34, 7, TAB_BG, 0.84, {
    color: INK_PRIMARY,
    alpha: 0.18,
    width: 1,
  });
  canvas.drawText(atlas, 'ui16', hexTag, 47, SPLIT_Y - 33, INK_PRIMARY, {
    letterSpacing: 1.1,
    alpha: 0.88,
  });

  // 4. Bottom Ceramic Chin — Left Editorial Block
  // Linear-light tinted photographic impasto paint smear on the left
  canvas.blitTintedSwatch(atlas, 42, 396, targetRgb);

  // Target Color Title + Subtitle beside the smear
  const titleX = 198;
  const maxTitleW = meta.score !== null ? 590 : 620;
  const useSmallTitle = canvas.measureText('title54', meta.colorName) > maxTitleW;
  const titleFont: FontName = useSmallTitle ? 'title42' : 'title54';
  const fittedTitle = fitTruncate(canvas, titleFont, meta.colorName, maxTitleW);
  canvas.drawText(atlas, titleFont, fittedTitle, titleX, useSmallTitle ? 442 : 448, INK_PRIMARY);

  const subtitle =
    meta.score !== null
      ? 'Can you mix a closer match by eye?'
      : 'Mix real paint pigments to match this color';
  canvas.drawText(atlas, 'ui22', subtitle, titleX, 484, INK_SECONDARY);

  // Quiet bottom hairline + colophon (real Splotch logo + domain)
  canvas.fillRect(46, 536, OG_WIDTH - 92, 1, INK_PRIMARY, 0.11);
  canvas.blitLogo(atlas, 46, 558, 0.96);
  canvas.drawText(atlas, 'ui16', 'SPLOTCH.WEECEE.DPDNS.ORG', 176, 590, INK_MUTED, {
    letterSpacing: 1.4,
  });
  canvas.drawText(atlas, 'ui16', 'TAP TO PLAY  →', OG_WIDTH - 46, 590, INK_PRIMARY, {
    align: 'right',
    letterSpacing: 1.3,
    alpha: 0.72,
  });

  // 5. Bottom Ceramic Chin — Right Score / CTA Block (aligned with Option C)
  const rightEdge = OG_WIDTH - 48;
  if (meta.score !== null) {
    const badgeText = 'SCORE TO BEAT';
    const badgeColor = getScoreBadgeColor(meta.score);
    const badgeW = Math.round(canvas.measureText('ui16', badgeText, 1.4) + 28);
    const badgeX = rightEdge - badgeW;
    canvas.drawRoundedRect(badgeX, 388, badgeW, 30, 5, badgeColor, 1);
    canvas.drawText(atlas, 'ui16', badgeText, badgeX + badgeW * 0.5, 409, PAPER, {
      align: 'center',
      letterSpacing: 1.4,
    });

    const scoreText = `${meta.score.toFixed(1)}%`;
    canvas.drawText(atlas, 'score88', scoreText, rightEdge, 492, INK_PRIMARY, {
      align: 'right',
    });

    const metaLine =
      meta.dabs !== null
        ? `in ${formatDabsCompact(meta.dabs)} ${meta.dabs === 1 ? 'dab' : 'dabs'}`
        : 'Real Kubelka-Munk mix';
    canvas.drawText(atlas, 'ui16', metaLine.toUpperCase(), rightEdge, 520, INK_MUTED, {
      align: 'right',
      letterSpacing: 1.2,
    });
  } else {
    const ctaText = 'MIX THIS COLOR  →';
    const ctaW = Math.round(canvas.measureText('ui22', ctaText, 0.8) + 46);
    const ctaX = rightEdge - ctaW;
    canvas.drawRoundedRect(ctaX, 412, ctaW, 56, 28, INK_PRIMARY, 1);
    canvas.drawText(atlas, 'ui22', ctaText, ctaX + ctaW * 0.5, 448, PAPER, {
      align: 'center',
      letterSpacing: 0.8,
    });
    canvas.drawText(atlas, 'ui16', 'REAL PIGMENT PHYSICS', rightEdge, 496, INK_MUTED, {
      align: 'right',
      letterSpacing: 1.3,
    });
  }

  return encodeRgbToPng(canvas.rgb, OG_WIDTH, OG_HEIGHT);
}
