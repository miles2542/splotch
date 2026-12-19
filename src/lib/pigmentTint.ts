/**
 * Pixel-exact linear-light neutral tinting with studio specular preservation
 * for pure-white 2.5D photographic paint sprites (`dollop-round-*.webp`, `swatch-*.webp`).
 *
 * Guarantees:
 * - Median body pixels (`L === L_med`) reproduce the exact target sRGB with zero hue shift.
 * - Highlight peaks (`L > L_spec`) add pure achromatic white studio specular in linear space,
 *   so dark pigments like Mars Black (#1D1E20) still catch crisp glossy white highlights.
 * - Original sprite alpha is preserved verbatim.
 */

export interface SpriteLuminanceStats {
  readonly medianLum: number;
  readonly specLum: number;
  readonly maxLum: number;
  readonly opaqueCount: number;
}

export interface TintOptions {
  /** Linear-space neutral white specular intensity added at highlight peaks (default 0.32). */
  readonly specStrength?: number;
  /** Minimum alpha (0..255) for opaque interior luminance statistics (default 192). */
  readonly alphaThreshold?: number;
}

interface LoadedSpriteData {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
  readonly stats: SpriteLuminanceStats;
}

const HISTOGRAM_BINS = 1024;
const DEFAULT_SPEC_STRENGTH = 0.32;
export const TARGET_SWATCH_SHADOW_FLOOR = 0.78;
export const TARGET_SWATCH_DARK_SHADOW_FLOOR = 0.8;

const spriteDataCache = new Map<string, Promise<LoadedSpriteData>>();
const tintedDataUrlCache = new Map<string, string>();
const tintedInFlightCache = new Map<string, Promise<string>>();

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function srgbToLinear(c01: number): number {
  const c = clamp01(c01);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(cLin: number): number {
  const c = clamp01(cLin);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function parseHexToLinearRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  let r = 0;
  let g = 0;
  let b = 0;
  if (cleaned.length === 3) {
    r = parseInt(cleaned[0] + cleaned[0], 16) || 0;
    g = parseInt(cleaned[1] + cleaned[1], 16) || 0;
    b = parseInt(cleaned[2] + cleaned[2], 16) || 0;
  } else if (cleaned.length >= 6) {
    r = parseInt(cleaned.slice(0, 2), 16) || 0;
    g = parseInt(cleaned.slice(2, 4), 16) || 0;
    b = parseInt(cleaned.slice(4, 6), 16) || 0;
  }
  return [srgbToLinear(r / 255), srgbToLinear(g / 255), srgbToLinear(b / 255)];
}

/**
 * Analyzes opaque interior pixels of a neutral white paint sprite in linear luminance
 * to find median diffuse luminance (`medianLum`) and specular onset (`specLum`).
 */
export function analyzeSpriteLuminance(
  rgba: Uint8ClampedArray | Uint8Array,
  alphaThreshold = 192,
): SpriteLuminanceStats {
  const histogram = new Uint32Array(HISTOGRAM_BINS);
  let opaqueCount = 0;

  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < alphaThreshold) continue;
    const rLin = srgbToLinear(rgba[i] / 255);
    const gLin = srgbToLinear(rgba[i + 1] / 255);
    const bLin = srgbToLinear(rgba[i + 2] / 255);
    const lum = 0.2126 * rLin + 0.7152 * gLin + 0.0722 * bLin;
    const bin = Math.min(HISTOGRAM_BINS - 1, Math.floor(clamp01(lum) * (HISTOGRAM_BINS - 1)));
    histogram[bin] += 1;
    opaqueCount += 1;
  }

  if (opaqueCount === 0) {
    return { medianLum: 0.75, specLum: 0.9, maxLum: 1.0, opaqueCount: 0 };
  }

  const quantile = (q: number): number => {
    const targetRank = Math.max(1, Math.ceil(opaqueCount * q));
    let acc = 0;
    for (let b = 0; b < HISTOGRAM_BINS; b++) {
      acc += histogram[b];
      if (acc >= targetRank) {
        return b / (HISTOGRAM_BINS - 1);
      }
    }
    return 1.0;
  };

  const medianLum = clamp(quantile(0.5), 0.15, 0.92);
  const rawSpec = quantile(0.9);
  const specLum = clamp(Math.max(rawSpec, medianLum + 0.06), 0.25, 0.95);
  const rawMax = quantile(0.995);
  const maxLum = clamp(Math.max(rawMax, specLum + 0.045), specLum + 0.04, 1.0);

  return { medianLum, specLum, maxLum, opaqueCount };
}

/**
 * Evaluates linear-light diffuse shading + pure achromatic white studio specular
 * for a single sprite pixel luminance against a target linear RGB pigment color.
 */
export function tintSpritePixelLinear(
  lum: number,
  targetLin: readonly [number, number, number],
  stats: SpriteLuminanceStats,
  options?: TintOptions,
): [number, number, number] {
  const specStrength = options?.specStrength ?? DEFAULT_SPEC_STRENGTH;
  const targetY = 0.2126 * targetLin[0] + 0.7152 * targetLin[1] + 0.0722 * targetLin[2];

  // Heavy-body satin-impasto shadow floor aligned with Mixing Slab lighting parity (~0.68..1.04)
  // so photographic creases stay tactile without plunging far darker than true target value.
  const darkBlend = smoothstep(0.01, 0.22, targetY);
  const shadowFloor =
    TARGET_SWATCH_DARK_SHADOW_FLOOR +
    (TARGET_SWATCH_SHADOW_FLOOR - TARGET_SWATCH_DARK_SHADOW_FLOOR) * darkBlend;

  const shade = clamp(lum / Math.max(0.05, stats.medianLum), shadowFloor, 1.04);
  const spec = smoothstep(stats.specLum, Math.min(1.0, Math.max(stats.specLum + 0.04, stats.maxLum)), lum);
  const specAdd = spec * specStrength;

  return [
    clamp01(targetLin[0] * shade + specAdd),
    clamp01(targetLin[1] * shade + specAdd),
    clamp01(targetLin[2] * shade + specAdd),
  ];
}

/**
 * Tints an RGBA pixel buffer of a pure-white studio paint sprite into `hex`
 * in linear light, preserving exact original alpha and glossy neutral highlights.
 */
export function tintRgbaBuffer(
  src: Uint8ClampedArray | Uint8Array,
  hex: string,
  options?: TintOptions,
  precomputedStats?: SpriteLuminanceStats,
): Uint8ClampedArray {
  const stats = precomputedStats ?? analyzeSpriteLuminance(src, options?.alphaThreshold ?? 192);
  const targetLin = parseHexToLinearRgb(hex);
  const out = new Uint8ClampedArray(src.length);

  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3];
    if (a === 0) continue;

    const rLin = srgbToLinear(src[i] / 255);
    const gLin = srgbToLinear(src[i + 1] / 255);
    const bLin = srgbToLinear(src[i + 2] / 255);
    const lum = 0.2126 * rLin + 0.7152 * gLin + 0.0722 * bLin;

    const [outR, outG, outB] = tintSpritePixelLinear(lum, targetLin, stats, options);
    out[i] = Math.round(linearToSrgb(outR) * 255);
    out[i + 1] = Math.round(linearToSrgb(outG) * 255);
    out[i + 2] = Math.round(linearToSrgb(outB) * 255);
    out[i + 3] = a;
  }

  return out;
}

function makeCacheKey(url: string, hex: string, specStrength: number): string {
  return `${url}|${hex.trim().toUpperCase()}|${specStrength.toFixed(2)}`;
}

function loadSpriteData(url: string): Promise<LoadedSpriteData> {
  const existing = spriteDataCache.get(url);
  if (existing) return existing;

  const promise = new Promise<LoadedSpriteData>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      try {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        canvas.width = width;
        canvas.height = height;
        const ctx =
          (canvas.getContext('2d', {
            willReadFrequently: true,
            colorSpace: 'srgb',
          }) as CanvasRenderingContext2D | null) ??
          canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          reject(new Error('2D canvas context unavailable for sprite tinting'));
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        const stats = analyzeSpriteLuminance(imageData.data);
        resolve({ width, height, rgba: imageData.data, stats });
      } catch (err) {
        reject(err);
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
    img.onerror = () => {
      spriteDataCache.delete(url);
      reject(new Error(`Failed to load studio sprite: ${url}`));
    };
    img.src = url;
  });

  spriteDataCache.set(url, promise);
  return promise;
}

/**
 * Synchronous cache lookup for already-tinted studio sprites (prevents flicker on re-render).
 */
export function getCachedTintedSprite(
  url: string,
  hex: string,
  specStrength = DEFAULT_SPEC_STRENGTH,
): string | null {
  return tintedDataUrlCache.get(makeCacheKey(url, hex, specStrength)) ?? null;
}

/**
 * Loads (with caching) a pure-white studio paint sprite WebP and returns a cached
 * PNG data URL tinted in linear light to `hex` with preserved specular highlights and alpha.
 */
export function tintStudioSprite(
  url: string,
  hex: string,
  options?: TintOptions,
): Promise<string> {
  const specStrength = options?.specStrength ?? DEFAULT_SPEC_STRENGTH;
  const key = makeCacheKey(url, hex, specStrength);

  const cached = tintedDataUrlCache.get(key);
  if (cached) return Promise.resolve(cached);

  const inFlight = tintedInFlightCache.get(key);
  if (inFlight) return inFlight;

  const task = loadSpriteData(url)
    .then((sprite) => {
      const tintedRgba = tintRgbaBuffer(
        sprite.rgba,
        hex,
        { ...options, specStrength },
        sprite.stats,
      );
      const canvas = document.createElement('canvas');
      try {
        canvas.width = sprite.width;
        canvas.height = sprite.height;
        const ctx =
          (canvas.getContext('2d', { colorSpace: 'srgb' }) as CanvasRenderingContext2D | null) ??
          canvas.getContext('2d');
        if (!ctx) {
          throw new Error('2D canvas context unavailable for tinted output');
        }
        const outImage = new ImageData(new Uint8ClampedArray(tintedRgba), sprite.width, sprite.height);
        ctx.putImageData(outImage, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        tintedDataUrlCache.set(key, dataUrl);
        tintedInFlightCache.delete(key);
        return dataUrl;
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    })
    .catch((err) => {
      tintedInFlightCache.delete(key);
      throw err;
    });

  tintedInFlightCache.set(key, task);
  return task;
}

export function clearTintCache(): void {
  spriteDataCache.clear();
  tintedDataUrlCache.clear();
  tintedInFlightCache.clear();
}
