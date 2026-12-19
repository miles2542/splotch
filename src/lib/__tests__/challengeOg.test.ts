import { describe, expect, it } from 'vitest';
import { parseChallengeOg } from '../../../functions/_og/challengeMeta';
import { OG_HEIGHT, OG_WIDTH, renderChallengeOgPng } from '../../../functions/_og/renderChallengePng';

const TEST_ORIGIN = 'https://splotch.example';

describe('Dynamic Challenge OG metadata & PNG renderer', () => {
  it('parses valid challenge URLs into exact color names, canonical URLs, and OG image endpoints', () => {
    const url = new URL(`${TEST_ORIGIN}/?t=646c52&by=Miles&s=88.74&d=6.25`);
    const meta = parseChallengeOg(url);
    expect(meta).not.toBeNull();
    expect(meta!.hex).toBe('#646C52');
    expect(meta!.colorName).toBe('Mossy Stone');
    expect(meta!.challengerName).toBe('Miles');
    expect(meta!.score).toBe(88.7);
    expect(meta!.dabs).toBe(6.25);
    expect(meta!.canonicalUrl).toBe(`${TEST_ORIGIN}/?t=646C52&by=Miles&s=88.7&d=6.25`);
    expect(meta!.ogImageUrl).toBe(
      `${TEST_ORIGIN}/api/og/challenge.png?t=646C52&by=Miles&s=88.7&d=6.25&v=1`,
    );
    expect(meta!.title).toContain('88.7%');
    expect(meta!.title).toContain('Mossy Stone');
    expect(meta!.description).toContain('6.25 dabs');

    expect(parseChallengeOg(new URL(`${TEST_ORIGIN}/`))).toBeNull();
    expect(parseChallengeOg(new URL(`${TEST_ORIGIN}/?t=XYZ123`))).toBeNull();
  });

  it('renders a valid 1200x630 sRGB PNG cleanly for both scored and unscored challenges', async () => {
    const scored = parseChallengeOg(
      new URL(`${TEST_ORIGIN}/?t=C2674A&by=Kiên&s=96.4&d=5.5`),
    )!;
    const t0 = performance.now();
    const png = await renderChallengeOgPng(scored);
    const elapsedMs = performance.now() - t0;

    expect(Array.from(png.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    expect(view.getUint32(16, false)).toBe(OG_WIDTH);
    expect(view.getUint32(20, false)).toBe(OG_HEIGHT);
    expect(png[24]).toBe(8);
    expect(png[25]).toBe(2);
    expect(png.byteLength).toBeGreaterThan(8_000);
    expect(png.byteLength).toBeLessThan(180_000);
    expect(elapsedMs).toBeLessThan(400);

    const bare = parseChallengeOg(new URL(`${TEST_ORIGIN}/?t=1F3BA8`))!;
    const pngBare = await renderChallengeOgPng(bare);
    expect(Array.from(pngBare.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(pngBare.byteLength).toBeGreaterThan(8_000);
    expect(pngBare.byteLength).toBeLessThan(180_000);
  });
});
