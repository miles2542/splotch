/**
 * Optional raster studio asset slots (2.5D tactile PNGs).
 * Leave null to render the built-in procedural SVG fallbacks; swap in
 * `/assets/<file>.png` paths once the raster assets are dropped in `public/assets/`.
 */
export interface StudioAssetSlots {
  readonly knife: string | null;
  readonly dollopWhite: string | null;
  readonly swatchWhite: string | null;
  readonly tubeTip: string | null;
}

export const STUDIO_ASSETS: StudioAssetSlots = {
  knife: null,
  dollopWhite: null,
  swatchWhite: null,
  tubeTip: null,
};
