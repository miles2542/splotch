/**
 * Tactile studio paint assets (alpha-cleaned WebP sprites in `public/assets/studio/`)
 * and calibrated normalized (0..1) anchor coordinates for tool overlays.
 */
export interface NormalizedAnchor {
  readonly x: number;
  readonly y: number;
}

export interface StudioAssetSlots {
  readonly knife: string | null;
  readonly dollopWhite: string | null;
  readonly swatchWhite: string | null;
  readonly tubeTip: string | null;
}

export interface StudioAssetAnchors {
  readonly knifeBladeTip: NormalizedAnchor;
  readonly knifeHandleGrip: NormalizedAnchor;
  readonly tubeNozzleTip: NormalizedAnchor;
}

export const DOLLOP_ROUND_VARIANTS = [
  '/assets/studio/dollop-round-1.webp',
  '/assets/studio/dollop-round-2.webp',
  '/assets/studio/dollop-round-3.webp',
  '/assets/studio/dollop-round-4.webp',
] as const;

export const DOLLOP_SWIRL_VARIANTS = [
  '/assets/studio/dollop-swirl-1.webp',
  '/assets/studio/dollop-swirl-2.webp',
  '/assets/studio/dollop-swirl-3.webp',
  '/assets/studio/dollop-swirl-4.webp',
] as const;

export const SWATCH_VARIANTS = [
  '/assets/studio/swatch-01.webp',
  '/assets/studio/swatch-02.webp',
  '/assets/studio/swatch-03.webp',
  '/assets/studio/swatch-04.webp',
  '/assets/studio/swatch-05.webp',
  '/assets/studio/swatch-06.webp',
  '/assets/studio/swatch-07.webp',
  '/assets/studio/swatch-08.webp',
  '/assets/studio/swatch-09.webp',
  '/assets/studio/swatch-10.webp',
] as const;

export const STUDIO_ASSETS: StudioAssetSlots = {
  knife: '/assets/studio/knife-hero.webp',
  dollopWhite: DOLLOP_ROUND_VARIANTS[0],
  swatchWhite: SWATCH_VARIANTS[0],
  tubeTip: '/assets/studio/tube-tip.webp',
};

export const STUDIO_ASSET_ANCHORS: StudioAssetAnchors = {
  knifeBladeTip: { x: 0.0338, y: 0.0338 },
  knifeHandleGrip: { x: 0.7553, y: 0.7564 },
  tubeNozzleTip: { x: 0.1011, y: 0.8781 },
};
