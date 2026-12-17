<script lang="ts">
  import { MAX_CLASSIC_VOLUME } from '../engine/color';
  import type { ActiveTarget } from '../lib/gameState';
  import { STUDIO_ASSETS } from '../lib/studioAssets';

  interface Props {
    target: ActiveTarget;
    volume: number;
    fullShakeKey?: number;
  }

  let { target, volume, fullShakeKey = 0 }: Props = $props();

  const formattedVolume = $derived(
    Math.abs(volume - Math.round(volume)) < 0.05
      ? String(Math.round(volume))
      : volume.toFixed(1),
  );

  const pips = $derived(
    Array.from({ length: MAX_CLASSIC_VOLUME }, (_, idx) => {
      const fill = Math.max(0, Math.min(1, volume - idx));
      return fill;
    }),
  );
</script>

<div
  class="flex items-center gap-3 px-3 py-2.5 sm:gap-3.5 sm:px-3.5"
  style="border-bottom: 1px solid var(--island-hairline); color: var(--island-ink);"
>
  <!-- Realistic Painted Brushstroke Swatch (PNG-swappable via STUDIO_ASSETS.swatchWhite; neutral ridges -> zero hue shift) -->
  <div class="relative h-[58px] w-[100px] shrink-0 sm:h-[60px] sm:w-[112px]">
    {#if STUDIO_ASSETS.swatchWhite}
      <div
        class="relative h-full w-full drop-shadow-[0_2px_2px_rgba(0,0,0,0.16)]"
        role="img"
        aria-label="Target swatch {target.colorName}"
      >
        <div
          class="absolute inset-0"
          style="background-color: {target.hex}; mask-image: url('{STUDIO_ASSETS.swatchWhite}'); -webkit-mask-image: url('{STUDIO_ASSETS.swatchWhite}'); mask-size: contain; -webkit-mask-size: contain; mask-repeat: no-repeat; -webkit-mask-repeat: no-repeat; mask-position: center; -webkit-mask-position: center;"
        ></div>
        <img
          src={STUDIO_ASSETS.swatchWhite}
          alt=""
          class="relative h-full w-full object-contain mix-blend-multiply opacity-90"
          draggable="false"
        />
      </div>
    {:else}
      <svg
        viewBox="0 0 160 88"
        class="h-full w-full drop-shadow-[0_2px_2px_rgba(0,0,0,0.16)]"
        role="img"
        aria-label="Target swatch {target.colorName}"
      >
        <defs>
          <clipPath id="splotch-target-brush">
            <path
              d="M15 17 C29 11, 61 9, 98 10 C123 11, 141 9, 148 15 C151 18, 145 21, 152 26 C157 30, 149 34, 155 40 C158 44, 149 48, 153 55 C156 60, 146 65, 149 71 C146 76, 129 74, 108 76 C77 79, 44 80, 21 77 C13 76, 16 70, 11 66 C7 62, 13 56, 8 51 C4 46, 12 41, 7 35 C4 30, 14 25, 11 20 Z"
            />
          </clipPath>
        </defs>

        <!-- Exact Target Hex Fill -->
        <rect
          x="0"
          y="0"
          width="160"
          height="88"
          fill={target.hex}
          clip-path="url(#splotch-target-brush)"
        />

        <!-- Strictly Neutral Impasto Bristle Ridges (white/black alpha only -> zero chroma/hue bias) -->
        <g clip-path="url(#splotch-target-brush)" pointer-events="none">
          <path
            d="M16 25 C46 19, 94 21, 144 23"
            fill="none"
            stroke="#FFFFFF"
            stroke-opacity="0.22"
            stroke-width="3.2"
            stroke-linecap="round"
          />
          <path
            d="M14 39 C48 33, 98 36, 148 34"
            fill="none"
            stroke="#000000"
            stroke-opacity="0.11"
            stroke-width="2.6"
            stroke-linecap="round"
          />
          <path
            d="M18 46 C55 41, 104 44, 147 43"
            fill="none"
            stroke="#FFFFFF"
            stroke-opacity="0.18"
            stroke-width="2.4"
            stroke-linecap="round"
          />
          <path
            d="M16 61 C54 57, 100 60, 145 57"
            fill="none"
            stroke="#000000"
            stroke-opacity="0.13"
            stroke-width="2.8"
            stroke-linecap="round"
          />
          <path
            d="M22 69 C58 66, 98 69, 140 67"
            fill="none"
            stroke="#FFFFFF"
            stroke-opacity="0.14"
            stroke-width="1.8"
            stroke-linecap="round"
          />
        </g>
      </svg>
    {/if}
  </div>

  <!-- Right: Target Meta & 10-Pip Capacity Bar -->
  <div class="min-w-0 flex-1">
    <div class="flex items-center gap-1.5">
      <span
        class="font-meta text-[10.5px] font-bold uppercase tracking-[0.07em]"
        style="color: var(--island-ink-muted);"
      >
        Target
      </span>
      {#if target.challenge}
        <span
          class="truncate rounded-full px-1.5 py-0.5 font-meta text-[10px] font-bold"
          style="background-color: rgba(0,0,0,0.12); color: var(--island-ink);"
        >
          vs. {target.challenge.challengerName}{target.challenge.challengerScore !== null
            ? ` · ${target.challenge.challengerScore.toFixed(1)}%`
            : ''}
        </span>
      {/if}
    </div>

    <h1 class="truncate font-display text-[21px] font-black leading-tight tracking-[-0.015em]">
      {target.colorName}
    </h1>

    <!-- 10-Pip Dab Capacity Bar -->
    {#key fullShakeKey}
      <div
        class="mt-1.5 flex items-center gap-1.5 sm:gap-2 {fullShakeKey > 0 ? 'animate-tray-shake' : ''}"
      >
        <div class="flex items-center gap-[3px] sm:gap-[3.5px]" aria-label="{formattedVolume} of 10 dabs used">
          {#each pips as fill, i (i)}
            <span
              class="relative h-[8.5px] w-[8.5px] overflow-hidden rounded-full border-[1.5px] sm:h-[9px] sm:w-[9px]"
              style="border-color: var(--island-ink);"
            >
              <span
                class="absolute inset-0 block origin-left"
                style="transform: scaleX({fill > 0.02 ? fill.toFixed(3) : 0}); background-color: var(--island-ink); transition: transform 150ms var(--ease-out);"
              ></span>
            </span>
          {/each}
        </div>
        <span
          class="min-w-[66px] whitespace-nowrap font-meta text-[11px] font-semibold tabular-nums sm:min-w-[74px] sm:text-[11.5px]"
          style="color: var(--island-ink-muted);"
        >
          {formattedVolume} / {MAX_CLASSIC_VOLUME} dabs
        </span>
      </div>
    {/key}
  </div>
</div>
