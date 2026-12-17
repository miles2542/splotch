<script lang="ts">
  import { MAX_CLASSIC_VOLUME } from '../engine/color';
  import type { ActiveTarget } from '../lib/gameState';
  import { getCachedTintedSprite, tintStudioSprite } from '../lib/pigmentTint';
  import { SWATCH_VARIANTS } from '../lib/studioAssets';

  interface Props {
    target: ActiveTarget;
    volume: number;
    fullShakeKey?: number;
  }

  let { target, volume, fullShakeKey = 0 }: Props = $props();

  const SWATCH_SPEC_STRENGTH = 0.22;

  function hashString(input: string): number {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  const swatchVariantUrl = $derived.by(() => {
    const key = `${target.hex.toUpperCase()}|${target.colorName}|${target.dailyNumber ?? ''}`;
    const idx = hashString(key) % SWATCH_VARIANTS.length;
    return SWATCH_VARIANTS[idx];
  });

  let tintedSwatchUrl = $state<string | null>(null);

  $effect(() => {
    const url = swatchVariantUrl;
    const hex = target.hex;
    const cached = getCachedTintedSprite(url, hex, SWATCH_SPEC_STRENGTH);
    if (cached) {
      tintedSwatchUrl = cached;
      return;
    }

    let cancelled = false;
    void tintStudioSprite(url, hex, { specStrength: SWATCH_SPEC_STRENGTH })
      .then((dataUrl) => {
        if (!cancelled) {
          tintedSwatchUrl = dataUrl;
        }
      })
      .catch(() => {
        // Fallback fill remains visible if sprite cannot load
      });

    return () => {
      cancelled = true;
    };
  });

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
  <!-- Linear-Light Tinted Photographic Impasto Smear Swatch (deterministic per round) -->
  <div class="relative h-[58px] w-[100px] shrink-0 sm:h-[60px] sm:w-[112px]">
    <div
      class="relative flex h-full w-full items-center justify-center drop-shadow-[0_2px_3px_rgba(0,0,0,0.18)]"
      role="img"
      aria-label="Target swatch {target.colorName}"
    >
      {#if tintedSwatchUrl}
        <img
          src={tintedSwatchUrl}
          alt=""
          data-target-swatch="true"
          class="h-full w-full select-none object-contain"
          draggable="false"
        />
      {:else}
        <div
          aria-hidden="true"
          class="h-[46px] w-[92px] rounded-[14px]"
          style="background-color: {target.hex};"
        ></div>
      {/if}
    </div>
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
