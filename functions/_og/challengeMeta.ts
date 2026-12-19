import { getNearestColorName } from '../../src/lib/colorNameData';

export const CHALLENGE_OG_VERSION = '1';

export interface ParsedChallengeOg {
  readonly hex: string; // #RRGGBB uppercase
  readonly hexBare: string; // RRGGBB uppercase
  readonly colorName: string;
  readonly challengerName: string | null;
  readonly score: number | null;
  readonly dabs: number | null;
  readonly canonicalUrl: string;
  readonly ogImageUrl: string;
  readonly title: string;
  readonly description: string;
  readonly imageAlt: string;
}

function sanitizeName(raw: string | null): string | null {
  if (!raw) return null;
  // Strip control characters and collapse whitespace cleanly
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  if (!cleaned || cleaned.toLowerCase() === 'a friend') return null;
  return cleaned;
}

export function formatDabsCompact(dabs: number): string {
  const rounded = Math.round(dabs * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '');
}

export function parseChallengeOg(url: URL): ParsedChallengeOg | null {
  const rawHex = url.searchParams.get('t');
  if (!rawHex) return null;
  const clean = rawHex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;

  const hexBare = clean.toUpperCase();
  const hex = `#${hexBare}`;
  const colorName = getNearestColorName(hex).name;
  const challengerName = sanitizeName(url.searchParams.get('by'));

  const rawScore = url.searchParams.get('s');
  const parsedScore = rawScore !== null && rawScore !== '' ? Number(rawScore) : NaN;
  const score =
    Number.isFinite(parsedScore) && parsedScore >= 0 && parsedScore <= 100
      ? Math.round(parsedScore * 10) / 10
      : null;

  const rawDabs = url.searchParams.get('d');
  const parsedDabs = rawDabs !== null && rawDabs !== '' ? Number(rawDabs) : NaN;
  const dabs =
    Number.isFinite(parsedDabs) && parsedDabs > 0 && parsedDabs <= 100
      ? Math.round(parsedDabs * 100) / 100
      : null;

  const origin = url.origin;
  const canonical = new URL('/', origin);
  canonical.searchParams.set('t', hexBare);
  if (challengerName) canonical.searchParams.set('by', challengerName);
  if (score !== null) canonical.searchParams.set('s', score.toFixed(1));
  if (dabs !== null) canonical.searchParams.set('d', formatDabsCompact(dabs));

  const ogImg = new URL('/api/og/challenge.png', origin);
  ogImg.searchParams.set('t', hexBare);
  if (challengerName) ogImg.searchParams.set('by', challengerName);
  if (score !== null) ogImg.searchParams.set('s', score.toFixed(1));
  if (dabs !== null) ogImg.searchParams.set('d', formatDabsCompact(dabs));
  ogImg.searchParams.set('v', CHALLENGE_OG_VERSION);

  const scoreStr = score !== null ? `${score.toFixed(1)}%` : null;
  const dabsStr = dabs !== null ? `${formatDabsCompact(dabs)} ${dabs === 1 ? 'dab' : 'dabs'}` : null;

  let title: string;
  let description: string;
  if (challengerName && scoreStr) {
    const possessive = challengerName.endsWith('s') || challengerName.endsWith('S')
      ? `${challengerName}’`
      : `${challengerName}’s`;
    title = `Beat ${possessive} ${scoreStr} on ${colorName} — Splotch`;
    description = dabsStr
      ? `Can you match ${colorName} (${hex}) by eye? ${challengerName} hit ${scoreStr} in ${dabsStr} — mix real paint pigments to beat it.`
      : `Can you match ${colorName} (${hex}) by eye? ${challengerName} hit ${scoreStr} — mix real paint pigments to beat it.`;
  } else if (scoreStr) {
    title = `Can you beat ${scoreStr} on ${colorName}? — Splotch`;
    description = dabsStr
      ? `Mix real paint pigments by eye to match ${colorName} (${hex}) — beat ${scoreStr} in ${dabsStr}.`
      : `Mix real paint pigments by eye to match ${colorName} (${hex}) and beat ${scoreStr}.`;
  } else if (challengerName) {
    title = `${challengerName} challenged you to match ${colorName} — Splotch`;
    description = `Mix real paint pigments by eye to match ${colorName} (${hex}) on Splotch.`;
  } else {
    title = `Match ${colorName} (${hex}) — Splotch Challenge`;
    description = `Can you mix ${colorName} (${hex}) from real paint pigments by eye? Tap to try this Splotch challenge.`;
  }

  const imageAlt = scoreStr
    ? `Splotch paint-mixing challenge card for ${colorName} (${hex}) with ${scoreStr} score to beat`
    : `Splotch paint-mixing challenge card for ${colorName} (${hex})`;

  return {
    hex,
    hexBare,
    colorName,
    challengerName,
    score,
    dabs,
    canonicalUrl: canonical.toString(),
    ogImageUrl: ogImg.toString(),
    title,
    description,
    imageAlt,
  };
}
