<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { formatDabCount, MAX_CLASSIC_VOLUME, STUDIO_VIBE_BY_ID } from '../engine/color';
  import { audioBridge } from '../lib/audioBridge';
  import { inspectTargetColor } from '../lib/colorInspector';
  import type { ActiveTarget } from '../lib/gameState';
  import { getCachedTintedSprite, tintStudioSprite } from '../lib/pigmentTint';
  import { SWATCH_VARIANTS } from '../lib/studioAssets';

  interface Props {
    target: ActiveTarget;
    volume: number;
    fullShakeKey?: number;
    flatCheckActive?: boolean;
    tourActive?: boolean;
    busy?: boolean;
    onNextEndless?: () => void;
    onInspectorOpenChange?: (open: boolean) => void;
  }

  let {
    target,
    volume,
    fullShakeKey = 0,
    flatCheckActive = false,
    tourActive = false,
    busy = false,
    onNextEndless,
    onInspectorOpenChange,
  }: Props = $props();

  const SWATCH_SPEC_STRENGTH = 0.13;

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

  const formattedVolume = $derived(formatDabCount(volume));

  const contextBadgeLabel = $derived.by(() => {
    if (target.mode === 'custom') return 'Custom Mix';
    if (target.mode === 'endless' && target.vibe && target.vibe !== 'all') {
      return STUDIO_VIBE_BY_ID[target.vibe]?.label ?? null;
    }
    return null;
  });

  const difficultyBadge = $derived.by(() => {
    if (target.mode !== 'endless') return null;
    if (target.difficulty === 'hard') {
      return {
        id: 'hard' as const,
        label: 'HARD',
        style:
          'background-color: #B84A2E; color: #FAF8F4; border-color: rgba(255, 255, 255, 0.22);',
      };
    }
    if (target.difficulty === 'impossible') {
      return {
        id: 'impossible' as const,
        label: 'IMPOSSIBLE',
        style:
          'background-color: #5B2349; color: #FAF8F4; border-color: rgba(255, 255, 255, 0.24);',
      };
    }
    return null;
  });

  const inspection = $derived(inspectTargetColor(target.hex));

  let inspectorOpen = $state(false);
  let copyDone = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let lastTriggerEl: HTMLButtonElement | null = null;
  let wasTourActive = false;
  let lastNotifiedInspector = false;
  let shufflePulse = $state(false);
  let shufflePulseTimer: ReturnType<typeof setTimeout> | null = null;

  function handleNextEndlessTap() {
    if (busy || !onNextEndless) return;
    audioBridge.onButtonTap();
    closeInspector(false);
    shufflePulse = true;
    if (shufflePulseTimer) clearTimeout(shufflePulseTimer);
    shufflePulseTimer = setTimeout(() => {
      shufflePulse = false;
      shufflePulseTimer = null;
    }, 220);
    onNextEndless();
  }

  $effect(() => {
    const active = tourActive;
    if (!active && wasTourActive && inspectorOpen) {
      inspectorOpen = false;
    }
    wasTourActive = active;
  });

  $effect(() => {
    const open = inspectorOpen;
    if (open !== lastNotifiedInspector) {
      lastNotifiedInspector = open;
      untrack(() => onInspectorOpenChange?.(open));
    }
  });

  onDestroy(() => {
    if (copyTimer) clearTimeout(copyTimer);
    if (shufflePulseTimer) clearTimeout(shufflePulseTimer);
  });

  function toggleInspector(ev: MouseEvent) {
    audioBridge.onButtonTap();
    if (inspectorOpen) {
      closeInspector(true);
    } else {
      lastTriggerEl = ev.currentTarget as HTMLButtonElement;
      copyDone = false;
      inspectorOpen = true;
    }
  }

  function closeInspector(restoreFocus = false) {
    if (!inspectorOpen) return;
    inspectorOpen = false;
    if (restoreFocus) {
      lastTriggerEl?.focus();
    }
  }

  function handleWindowKeyDown(ev: KeyboardEvent) {
    if (ev.key === 'Escape' && inspectorOpen) {
      ev.preventDefault();
      ev.stopPropagation();
      closeInspector(true);
    }
  }

  async function handleCopyHex() {
    audioBridge.onButtonTap();
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(inspection.hex);
        ok = true;
      }
    } catch {
      // Fallback below
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = inspection.hex;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, inspection.hex.length);
        document.execCommand('copy');
        document.body.removeChild(ta);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (ok) {
      copyDone = true;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copyDone = false;
      }, 1600);
    }
  }

  function preventContextMenu(ev: MouseEvent) {
    ev.preventDefault();
  }

  const pips = $derived(
    Array.from({ length: MAX_CLASSIC_VOLUME }, (_, idx) => {
      const fill = Math.max(0, Math.min(1, volume - idx));
      return fill;
    }),
  );
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<button
  type="button"
  aria-label="Close target color inspector"
  tabindex={inspectorOpen && !tourActive ? 0 : -1}
  data-open={inspectorOpen && !tourActive ? 'true' : 'false'}
  class="studio-backdrop fixed inset-0 z-30 bg-black/18 backdrop-blur-[1px]"
  onclick={() => closeInspector(false)}
></button>

<div
  data-tour-target="top-studio"
  class="relative z-[35] flex items-center gap-2.5 px-3 py-2.5 sm:gap-3.5 sm:px-3.5"
  style="border-bottom: 1px solid var(--island-hairline); color: var(--island-ink);"
>
  <!-- Linear-Light Tinted Photographic Impasto Smear Swatch (switches to flat hex during Flat Check) -->
  <button
    type="button"
    aria-label="Inspect target color {target.colorName} (HEX and OKLCH)"
    title="Tap to inspect color specs"
    aria-haspopup="dialog"
    aria-expanded={inspectorOpen}
    class="press-pill relative h-[54px] w-[86px] shrink-0 rounded-[14px] p-0 sm:h-[60px] sm:w-[108px]"
    style="-webkit-touch-callout: none; user-select: none; -webkit-user-select: none;"
    oncontextmenu={preventContextMenu}
    onclick={toggleInspector}
  >
    <div
      class="relative flex h-full w-full items-center justify-center {flatCheckActive
        ? ''
        : 'drop-shadow-[0_2px_3px_rgba(0,0,0,0.18)]'}"
      role="img"
      aria-label="Target swatch {target.colorName}"
    >
      {#if flatCheckActive}
        <div
          data-target-swatch-flat="true"
          aria-hidden="true"
          class="h-[46px] w-[82px] rounded-[12px] sm:h-[50px] sm:w-[100px]"
          style="background-color: {target.hex};"
        ></div>
      {:else if tintedSwatchUrl}
        <img
          src={tintedSwatchUrl}
          alt=""
          data-target-swatch="true"
          class="h-full w-full select-none object-contain"
          style="-webkit-touch-callout: none; user-select: none; -webkit-user-select: none;"
          draggable="false"
          oncontextmenu={preventContextMenu}
        />
      {:else}
        <div
          aria-hidden="true"
          class="h-[46px] w-[82px] rounded-[12px] sm:h-[50px] sm:w-[100px]"
          style="background-color: {target.hex};"
        ></div>
      {/if}
    </div>
  </button>

  <!-- Right: Target Meta, Title + Endless New Pill, & 10-Pip Capacity Bar -->
  <div class="min-w-0 flex-1">
    <div class="flex min-w-0 items-center gap-1.5">
      <span
        class="shrink-0 font-meta text-[10.5px] font-bold uppercase tracking-[0.07em]"
        style="color: var(--island-ink-muted);"
      >
        Target
      </span>
      {#if difficultyBadge}
        <span
          data-difficulty-badge={difficultyBadge.id}
          class="shrink-0 rounded-full border px-1.5 py-0.5 font-meta text-[9.5px] font-extrabold uppercase tracking-[0.05em] leading-none"
          style={difficultyBadge.style}
        >
          {difficultyBadge.label}
        </span>
      {/if}
      {#if target.challenge}
        <span
          class="truncate rounded-full px-1.5 py-0.5 font-meta text-[10px] font-bold"
          style="background-color: rgba(0,0,0,0.12); color: var(--island-ink);"
        >
          vs. {target.challenge.challengerName}{target.challenge.challengerScore !== null
            ? ` · ${target.challenge.challengerScore.toFixed(1)}%`
            : ''}
        </span>
      {:else if contextBadgeLabel}
        <span
          class="truncate rounded-full border px-1.5 py-0.5 font-meta text-[10px] font-bold leading-none"
          style="background-color: color-mix(in srgb, var(--island-ink) 10%, transparent); border-color: var(--island-hairline); color: var(--island-ink);"
        >
          {contextBadgeLabel}
        </span>
      {/if}
    </div>

    <div class="mt-0.5 flex items-center justify-between gap-2">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={inspectorOpen}
        aria-label="Inspect target color {target.colorName}"
        class="press-pill block min-w-0 flex-1 rounded-md text-left"
        onclick={toggleInspector}
      >
        <h1 class="truncate font-display text-[20px] font-black leading-tight tracking-[-0.015em] sm:text-[21px]">
          {target.colorName}
        </h1>
      </button>

      {#if target.mode === 'endless' && onNextEndless}
        <button
          type="button"
          data-next-endless-btn="true"
          disabled={busy}
          aria-label="Roll a new Endless color"
          title="New Endless color"
          class="tactile-btn hit-target-44 h-7 shrink-0 gap-1 rounded-full px-2.5 text-[11px] tracking-[-0.01em] sm:h-7.5 sm:px-3 sm:text-[11.5px]"
          onclick={handleNextEndlessTap}
        >
          <svg
            class="h-[13px] w-[13px] shrink-0 transition-transform duration-200 {shufflePulse ? 'translate-x-[1.5px] scale-110' : ''}"
            style="transition-timing-function: var(--ease-out);"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m18 14 4 4-4 4" />
            <path d="m18 2 4 4-4 4" />
            <path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22" />
            <path d="M2 6h1.972a4 4 0 0 1 3.6 2.2" />
            <path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45" />
          </svg>
          <span class="whitespace-nowrap">New</span>
        </button>
      {/if}
    </div>

    <!-- 10-Pip Dab Capacity Bar -->
    {#key fullShakeKey}
      <div
        class="mt-1.5 flex items-center gap-1.5 sm:gap-2 {fullShakeKey > 0 ? 'animate-tray-shake' : ''}"
      >
        <div class="flex shrink-0 items-center gap-[2.5px] sm:gap-[3.5px]" aria-label="{formattedVolume} of 10 dabs used">
          {#each pips as fill, i (i)}
            <span
              class="relative h-[8px] w-[8px] overflow-hidden rounded-full border-[1.5px] sm:h-[9px] sm:w-[9px]"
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
          class="shrink-0 whitespace-nowrap font-meta text-[10.5px] font-semibold tabular-nums sm:text-[11.5px]"
          style="color: var(--island-ink-muted);"
        >
          {formattedVolume} / {MAX_CLASSIC_VOLUME} dabs
        </span>
      </div>
    {/key}
  </div>

  <!-- Warm-Ceramic Target Color Inspector Popover -->
  <div
    role="dialog"
    aria-label="Target Color Inspector"
    aria-hidden={!inspectorOpen}
    inert={!inspectorOpen}
    data-open={inspectorOpen ? 'true' : 'false'}
    data-tour-target={inspectorOpen ? 'top-studio-menu' : undefined}
    class="studio-popover studio-popover-left absolute left-3 top-[calc(100%+6px)] z-50 w-[min(316px,calc(100%-24px))] rounded-[20px] p-3.5"
    style="color: var(--studio-ink);"
  >
    <div class="flex items-center justify-between gap-2.5">
      <div class="flex min-w-0 items-center gap-2.5">
        <span
          class="h-8 w-8 shrink-0 rounded-full border shadow-xs"
          style="background-color: {inspection.hex}; border-color: var(--studio-border);"
        ></span>
        <div class="min-w-0">
          <div class="truncate font-display text-[15px] font-black leading-tight">
            {target.colorName}
          </div>
          <div class="font-meta text-[12px] font-bold tracking-[0.03em] tabular-nums opacity-70">
            {inspection.hex}
          </div>
        </div>
      </div>

      <button
        type="button"
        class="tactile-btn h-8 min-w-[78px] shrink-0 rounded-full px-2.5 text-[11.5px]"
        onclick={handleCopyHex}
      >
        {copyDone ? 'Copied!' : 'Copy HEX'}
      </button>
    </div>

    <div
      class="mt-3 space-y-1.5 rounded-[14px] border px-3 py-2 font-meta text-[12px] tabular-nums"
      style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="text-[10.5px] font-bold uppercase tracking-[0.06em] opacity-60">RGB</span>
        <span class="font-semibold">{inspection.rgbText}</span>
      </div>
      <div class="flex items-center justify-between gap-2">
        <span class="text-[10.5px] font-bold uppercase tracking-[0.06em] opacity-60">HSL</span>
        <span class="font-semibold">{inspection.hslText}</span>
      </div>
      <div class="flex items-center justify-between gap-2">
        <span class="text-[10.5px] font-bold uppercase tracking-[0.06em] opacity-60">OKLCH</span>
        <span class="font-semibold">{inspection.oklchText}</span>
      </div>
    </div>

    <p class="mt-2.5 text-[12px] font-medium italic leading-snug opacity-75">
      {inspection.profile}
    </p>
  </div>
</div>
