<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    formatDabCount,
    PALETTE,
    type PigmentAmounts,
    type PigmentDef,
    type PigmentId,
  } from '../engine/color';
  import { getCachedTintedSprite, tintStudioSprite } from '../lib/pigmentTint';
  import { DOLLOP_ROUND_VARIANTS } from '../lib/studioAssets';

  interface Props {
    amounts: Readonly<PigmentAmounts>;
    disabled: boolean;
    full?: boolean;
    fullShakeKey?: number;
    onAddDab: (pigment: PigmentDef, index: number, origin?: { x: number; y: number }) => void;
    onFullTrayTap?: () => void;
  }

  let {
    amounts,
    disabled,
    full = false,
    fullShakeKey = 0,
    onAddDab,
    onFullTrayTap,
  }: Props = $props();

  const topRow = PALETTE.slice(0, 5);
  const bottomRow = PALETTE.slice(5, 9);

  // Unique organic per-pigment rotation angles so each photographic dollop feels hand-squeezed
  const DOLLOP_ROTATIONS = [0, 18, -14, 32, -24, 12, -30, 22, -16] as const;
  const DOLLOP_SPEC_STRENGTH = 0.34;

  let squishingId = $state<PigmentId | null>(null);
  let activeLabelPigment = $state<PigmentDef | null>(null);
  let tintedUrls = $state<Partial<Record<PigmentId, string>>>(
    Object.fromEntries(
      PALETTE.map((pigment, idx) => {
        const variant = DOLLOP_ROUND_VARIANTS[idx % DOLLOP_ROUND_VARIANTS.length];
        const cached = getCachedTintedSprite(variant, pigment.hex, DOLLOP_SPEC_STRENGTH);
        return [pigment.id, cached ?? undefined];
      }).filter((entry): entry is [PigmentId, string] => Boolean(entry[1])),
    ),
  );

  let squishTimer: ReturnType<typeof setTimeout> | null = null;
  let labelTimer: ReturnType<typeof setTimeout> | null = null;

  onMount(() => {
    let cancelled = false;
    void Promise.all(
      PALETTE.map(async (pigment, idx) => {
        const variant = DOLLOP_ROUND_VARIANTS[idx % DOLLOP_ROUND_VARIANTS.length];
        try {
          const url = await tintStudioSprite(variant, pigment.hex, {
            specStrength: DOLLOP_SPEC_STRENGTH,
          });
          if (!cancelled && tintedUrls[pigment.id] !== url) {
            tintedUrls = { ...tintedUrls, [pigment.id]: url };
          }
        } catch {
          // Keep clean fallback if image decoding fails in restricted environments
        }
      }),
    );
    return () => {
      cancelled = true;
    };
  });

  onDestroy(() => {
    if (squishTimer) clearTimeout(squishTimer);
    if (labelTimer) clearTimeout(labelTimer);
  });

  function formatCount(amount: number): string {
    return `×${formatDabCount(amount)}`;
  }

  function preventContextMenu(ev: MouseEvent) {
    ev.preventDefault();
  }

  function handleTap(pigment: PigmentDef, index: number, ev?: MouseEvent) {
    if (full) {
      onFullTrayTap?.();
      return;
    }
    showLabelBriefly(pigment);
    if (disabled) return;

    const btn = ev?.currentTarget as HTMLElement | null;
    let origin: { x: number; y: number } | undefined;
    if (btn) {
      const rect = btn.getBoundingClientRect();
      origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height * 0.32 };
    }

    squishingId = null;
    requestAnimationFrame(() => {
      squishingId = pigment.id;
    });
    if (squishTimer) clearTimeout(squishTimer);
    squishTimer = setTimeout(() => {
      squishingId = null;
    }, 280);

    onAddDab(pigment, index, origin);
  }

  function showLabelBriefly(pigment: PigmentDef) {
    activeLabelPigment = pigment;
    if (labelTimer) clearTimeout(labelTimer);
    labelTimer = setTimeout(() => {
      activeLabelPigment = null;
    }, 1150);
  }
</script>

{#snippet pigmentDollop(pigment: PigmentDef, idx: number)}
  {@const amt = amounts[pigment.id] ?? 0}
  {@const tintedSrc = tintedUrls[pigment.id]}
  {@const rotationDeg = DOLLOP_ROTATIONS[idx % DOLLOP_ROTATIONS.length]}
  <button
    type="button"
    class="dollop-btn group relative flex h-[54px] w-[54px] items-center justify-center rounded-full p-0 sm:h-[58px] sm:w-[58px]"
    style="opacity: {disabled || full ? 0.45 : 1}; -webkit-touch-callout: none; user-select: none; -webkit-user-select: none;"
    aria-label="Squeeze {pigment.name} ({pigment.ciCode})"
    title="{pigment.name} ({pigment.ciCode})"
    oncontextmenu={preventContextMenu}
    onclick={(ev) => handleTap(pigment, idx, ev)}
    onpointerdown={() => {
      if (!full) showLabelBriefly(pigment);
    }}
  >
    <div
      class="dollop-svg relative h-full w-full drop-shadow-[0_3px_4px_rgba(0,0,0,0.22)] {squishingId === pigment.id ? 'animate-dollop-squish' : ''}"
    >
      {#if tintedSrc}
        <img
          src={tintedSrc}
          alt=""
          data-tinted-dollop={pigment.id}
          class="h-full w-full select-none object-contain"
          style="transform: rotate({rotationDeg}deg); -webkit-touch-callout: none; user-select: none; -webkit-user-select: none;"
          draggable="false"
          oncontextmenu={preventContextMenu}
        />
      {:else}
        <span
          aria-hidden="true"
          class="block h-full w-full rounded-full"
          style="background: radial-gradient(circle at 35% 30%, rgba(255,255,255,0.34) 0%, {pigment.hex} 36%, {pigment.hex} 82%, rgba(0,0,0,0.2) 100%);"
        ></span>
      {/if}
    </div>

    {#if amt > 1e-4}
      <span
        class="pointer-events-none absolute -right-1 -top-1 z-10 min-w-[22px] rounded-full border px-1.5 py-[1px] text-center font-meta text-[10.5px] font-bold leading-tight tabular-nums shadow-sm"
        style="background-color: var(--studio-surface); color: var(--studio-ink); border-color: var(--studio-border);"
      >
        {formatCount(amt)}
      </span>
    {/if}
  </button>
{/snippet}

<section
  data-tour-target="mix-zone"
  aria-label="Paint Pigment Tray"
  class="relative px-3 pt-2.5 pb-1.5"
>
  <!-- Subtle Floating Pigment Name Pill (zero layout shift, interruptible) -->
  <div
    aria-hidden={!activeLabelPigment}
    data-visible={activeLabelPigment ? 'true' : 'false'}
    class="tray-label-pill pointer-events-none absolute -top-3.5 left-1/2 z-20 whitespace-nowrap rounded-full px-2.5 py-0.5 font-meta text-[11px] font-bold"
  >
    {#if activeLabelPigment}
      {activeLabelPigment.name}
      <span class="opacity-60">· {activeLabelPigment.ciCode}</span>
    {/if}
  </div>

  {#key fullShakeKey}
    <div
      class="rounded-[20px] border px-1.5 py-1.5 {fullShakeKey > 0 ? 'animate-tray-shake' : ''}"
      style="background-color: var(--tray-bg); border-color: var(--studio-hairline);"
    >
      <!-- Row 1: 5 Pigments -->
      <div class="flex items-center justify-center gap-2 sm:gap-3">
        {#each topRow as pigment, idx (pigment.id)}
          {@render pigmentDollop(pigment, idx)}
        {/each}
      </div>

      <!-- Row 2: 4 Pigments Centered -->
      <div class="mt-1.5 flex items-center justify-center gap-2.5 sm:gap-3.5">
        {#each bottomRow as pigment, idx (pigment.id)}
          {@render pigmentDollop(pigment, idx + 5)}
        {/each}
      </div>
    </div>
  {/key}
</section>
