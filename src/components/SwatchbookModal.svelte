<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { STUDIO_COLOR_NAMES } from '../lib/colorNames';
  import {
    computeDailyStreak,
    computeRolling7DayStats,
    SWATCHBOOK_UNLOCK_SCORE,
    type PersistedSplotchState,
  } from '../lib/gameState';
  import { audioBridge } from '../lib/audioBridge';

  interface Props {
    persisted: PersistedSplotchState;
    onClose: () => void;
  }

  let { persisted, onClose }: Props = $props();

  let isOpen = $state(false);
  let isClosing = $state(false);
  let previousActiveEl: HTMLElement | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  const streak = $derived(computeDailyStreak(persisted.dailyCompleted));
  const stats = $derived(computeRolling7DayStats(persisted.history));
  const unlockedList = $derived(
    Object.values(persisted.swatchbook).sort((a, b) => b.bestScore - a.bestScore),
  );

  function requestClose() {
    if (isClosing) return;
    isClosing = true;
    isOpen = false;
    closeTimer = setTimeout(() => {
      closeTimer = null;
      previousActiveEl?.focus?.();
      onClose();
    }, 220);
  }

  function handleWindowKeyDown(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      requestClose();
    }
  }

  onMount(() => {
    if (typeof document !== 'undefined') {
      previousActiveEl = document.activeElement as HTMLElement | null;
    }
    requestAnimationFrame(() => {
      isOpen = true;
    });
  });

  onDestroy(() => {
    if (closeTimer) clearTimeout(closeTimer);
  });
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<div
  class="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
  role="dialog"
  aria-modal="true"
  aria-label="Splotch Swatchbook"
>
  <div
    data-open={isOpen ? 'true' : 'false'}
    class="studio-backdrop fixed inset-0 bg-black/42 backdrop-blur-[2px]"
    aria-hidden="true"
    onclick={requestClose}
  ></div>

  <div
    data-open={isOpen ? 'true' : 'false'}
    data-closing={isClosing ? 'true' : 'false'}
    class="tactile-sheet studio-sheet relative z-10 flex max-h-[88dvh] w-full max-w-[436px] flex-col overflow-hidden rounded-t-[26px] sm:rounded-[26px]"
  >
    <div
      class="flex items-center justify-between border-b px-4 py-3.5"
      style="border-color: var(--studio-hairline);"
    >
      <div>
        <h2 class="font-display text-xl font-black leading-tight tracking-[-0.015em]">Swatchbook</h2>
        <p class="font-meta text-xs font-semibold opacity-65 tabular-nums">
          {unlockedList.length} / {STUDIO_COLOR_NAMES.length} colors unlocked (≥{SWATCHBOOK_UNLOCK_SCORE}%)
        </p>
      </div>
      <button
        type="button"
        class="tactile-btn hit-target-44 h-8 w-8 rounded-full p-0 text-sm"
        aria-label="Close Swatchbook"
        onclick={() => {
          audioBridge.onButtonTap();
          requestClose();
        }}
      >
        <span class="translate-y-[-0.5px]">✕</span>
      </button>
    </div>

    <div
      class="overflow-y-auto overscroll-contain px-4 pt-3.5"
      style="padding-bottom: max(16px, env(safe-area-inset-bottom));"
    >
      <div class="grid grid-cols-3 gap-2">
        <div
          class="rounded-[14px] border p-2.5 text-center"
          style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
        >
          <div class="font-display text-xl font-black tabular-nums">{streak}</div>
          <div class="font-meta text-[10px] font-bold uppercase tracking-[0.06em] opacity-65">
            Daily Streak
          </div>
        </div>
        <div
          class="rounded-[14px] border p-2.5 text-center"
          style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
        >
          <div class="font-display text-xl font-black tabular-nums">
            {stats.avgMatch7d !== null ? `${stats.avgMatch7d.toFixed(1)}%` : '—'}
          </div>
          <div class="font-meta text-[10px] font-bold uppercase tracking-[0.06em] opacity-65">
            7-Day Avg
          </div>
        </div>
        <div
          class="rounded-[14px] border p-2.5 text-center"
          style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
        >
          <div class="font-display text-xl font-black tabular-nums">
            {stats.medianDeltaE7d !== null ? stats.medianDeltaE7d.toFixed(1) : '—'}
          </div>
          <div class="font-meta text-[10px] font-bold uppercase tracking-[0.06em] opacity-65">
            7-Day Med ΔE
          </div>
        </div>
      </div>

      {#if unlockedList.length === 0}
        <div
          class="mt-4 rounded-[16px] border border-dashed p-6 text-center"
          style="border-color: var(--studio-hairline);"
        >
          <div class="font-display text-base font-extrabold">Your swatch deck is waiting</div>
          <p class="mt-1 text-xs opacity-70">
            Match any target at <strong>{SWATCHBOOK_UNLOCK_SCORE}% or higher</strong> to collect its
            painted studio swatch here.
          </p>
        </div>
      {:else}
        <div class="mt-3.5 grid grid-cols-2 gap-2.5">
          {#each unlockedList as swatch (swatch.name)}
            <div
              class="overflow-hidden rounded-[16px] border"
              style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
            >
              <div class="h-16 w-full" style="background-color: {swatch.hex};"></div>
              <div class="px-2.5 py-2">
                <div class="truncate font-display text-[13.5px] font-extrabold leading-tight">
                  {swatch.name}
                </div>
                <div class="mt-0.5 flex items-center justify-between font-meta text-[11px] font-semibold opacity-65 tabular-nums">
                  <span>{swatch.bestScore.toFixed(1)}%</span>
                  <span>ΔE {swatch.bestDeltaE.toFixed(1)}</span>
                </div>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>
