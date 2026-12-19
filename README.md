<div align="center">
  <img src="public/assets/splotch-logo.webp" alt="Splotch" width="176" />
  <p>Daily and endless paint mixing with real pigment physics, scored close to how your eyes see it.</p>
  <p><a href="https://splotch.weecee.dpdns.org"><strong>Play Splotch →</strong></a></p>
</div>

<p align="center">
  <img src="docs/media/hero-slab.png" alt="Three unblended pigment dabs, a palette-knife swirl into green, and a Toss Half cut" width="100%" />
</p>

## Why I built this

One day I saw a friend playing [Colormatching](https://colormixing.aoidevlab.workers.dev/match/) by AOI Dev Lab (`@Aoi_Dev_Lab`), a paint-mixing game that had gone viral on Threads. It looked fun, so I borrowed their phone to try a round, and something felt off right away. The mixing didn't behave like real paint, and even an obviously bad guess far from the target color still scored around 80 to 90%. To a simple math formula those colors might have looked "close," but to a human eye they really weren't.

That got me reading about how people actually judge color differences and how real paint mixes. For scoring, I went with **CIEDE2000** (`ΔE00`), a standard color-difference formula built specifically to match human perception, so a small gap on screen feels like a small gap in your score. For mixing, I used **Kubelka-Munk** pigment physics (via `spectral.js` v3), which models how light absorbs and reflects inside paint instead of averaging screen RGB values. That's why blue and yellow actually make green instead of muddy gray.

The core game and visual direction came together in about a day, with refinements since. It's built primarily for iPhone and Android; desktop works too, though there may still be a few rough edges there.

---

## How it plays

<p align="center">
  <img src="docs/media/mixing-demo.gif" alt="Adding pigment dabs, swirling into green with the palette knife, and cutting the puddle in half" width="300" />
</p>

The main screen stays uncluttered on purpose. Instead of packing the bottom bar with four separate buttons, Clear All lives inside a press-and-hold on Undo. **Auto-Mix** only pops up when there's unblended paint sitting on the slab. Everything else lives behind Settings, so it's easy to jump in and play while still having options when you want them.

- **Nine real pigments.** Titanium White (`PW6`), Mars Black (`PBk11`), Hansa Yellow Light (`PY3`), Yellow Ochre (`PY43`), Cadmium Red Light (`PR108`), Quinacridone Magenta (`PR122`), Ultramarine Blue (`PB29`), Phthalo Blue GS (`PB15:3`), and Burnt Umber (`PBr7`). Tinting strength matters, so a single dab of Phthalo Blue (`1.85×`) takes over lighter colors quickly.
- **Palette-knife slab.** Drag through paint to blend on a WebGL2 slab (with a Canvas2D fallback), tap **Auto-Mix** to swirl it smooth while keeping the ridges, or hold **Flat** to hide the gloss and check the raw color.
- **`½ Toss Half`.** AOI Dev Lab's original already had a toss-half button, but you could only use it once and it didn't go below whole dabs. Here it cuts the puddle in half at the actual 50% mass midpoint down to `0.25`, keeps the real fractional pigment ratios accurate instead of treating each pigment as equal, and conserves paint mass on the slab so a tiny leftover puddle can't be stretched across the whole screen.
- **Procedural sound and haptics.** Wet taps, palette-knife scrapes, and button feedback are synthesized with Web Audio, with volume/mute controls and iOS audio recovery.
- **Daily, Endless, and Vibes.** One shared Daily color each day, plus Endless in **Standard**, **Hard**, and **Impossible** tiers (Impossible uses fractional mixes). Filter by nine Vibes, roll with the **New** button, paste a custom HEX, or sample a photo on your phone.

<p align="center">
  <img src="docs/media/sheets-grid.png" alt="Endless difficulty menu, Vibes and custom color picker, and settings with neutral grounds and sound controls" width="100%" />
</p>

### Dark · N5 and neutral grounds

You can switch between four backgrounds: `Light`, `Light · N5`, `Dark · N5`, and `Dim Slate`. Neutral gray grounds keep surrounding color cast from tricking your eyes while you mix.

<p align="center">
  <img src="docs/media/dark-mode.png" alt="Dark N5 neutral gray ground with unblended dabs, palette-knife swirl, and post-round breakdown" width="100%" />
</p>

### Breakdown and Mix Coach

After each round, compare your color against the target in `ΔE00` and replay an optimal recipe. Open **Learn** for a simple Value, Chroma, and Hue compass (with hue advice hidden on grays where hue doesn't mean much), three simulated `+1` or `½ Toss + 1` rescue moves, a look at which pigments took over, and a scratch area to test tweaks without changing your score.

<p align="center">
  <img src="docs/media/breakdown-coach.png" alt="Post-round breakdown next to the Learn Mix Coach view" width="100%" />
</p>

### Share cards and link previews

Export `3000×1800` Light or Dark PNG cards straight from the browser (built without `ctx.clip()` so Firefox Android matches Safari and Chrome). Sharing a `/?t=<hex>` challenge link also generates a `1200×630` edge-cached preview card through Cloudflare Pages Functions.

<p align="center">
  <img src="docs/media/share-cards.png" alt="Light and Dark exported specimen share cards for Daily #16 Driftwood" width="100%" />
</p>

---

## Project layout

<p align="center">
  <img src="docs/media/project-layout.png" alt="Splotch folder layout diagram" width="100%" />
</p>

## Local development

```bash
pnpm install
pnpm dev        # Start local Vite dev server
pnpm test       # Run Vitest unit suite
pnpm check      # Run svelte-check + TypeScript diagnostics
pnpm build      # Build to dist/
pnpm preview    # Preview built dist/ locally
```

## Deployment

Hosted on Cloudflare Pages (`wrangler.jsonc`). Static assets and `/api/og/challenge.png` run without extra secrets.

The optional, `noindex` `/lab` perceptual calibration route uses the `SPLOTCH_CALIBRATION` KV binding and a `CALIBRATION_PASS` runtime secret. Without that secret, `/api/cal` stays locked.

## Credits & license

Inspired by [Colormatching](https://colormixing.aoidevlab.workers.dev/match/) by [AOI Dev Lab](https://colormixing.aoidevlab.workers.dev/) (`@Aoi_Dev_Lab`).

Copyright 2026 Miles. Licensed under the [Apache License 2.0](LICENSE).
