<script lang="ts">
  import { untrack } from 'svelte';
  import {
    ENDLESS_DIFFICULTIES,
    STUDIO_VIBE_BY_ID,
    type EndlessDifficulty,
    type StudioVibe,
  } from '../engine/color';
  import type { ActiveTarget, DailyCompletion, GameMode } from '../lib/gameState';
  import { audioBridge } from '../lib/audioBridge';

  interface Props {
    target: ActiveTarget;
    dailyNumber: number;
    dailyDoneToday: boolean;
    dailyCompletion?: DailyCompletion | null;
    endlessVibe: StudioVibe;
    endlessDifficulty: EndlessDifficulty;
    swatchCount: number;
    settingsOpen?: boolean;
    tourActive?: boolean;
    tourMenuOpen?: boolean;
    onModeMenuOpenChange?: (open: boolean) => void;
    onSelectMode: (mode: Exclude<GameMode, 'challenge' | 'custom'>) => void;
    onSelectDifficulty: (difficulty: EndlessDifficulty) => void;
    onOpenPaletteStudio: () => void;
    onOpenSwatchbook: () => void;
    onOpenSettings: () => void;
  }

  let {
    target,
    dailyNumber,
    dailyDoneToday,
    dailyCompletion = null,
    endlessVibe,
    endlessDifficulty,
    swatchCount,
    settingsOpen = false,
    tourActive = false,
    tourMenuOpen = false,
    onModeMenuOpenChange,
    onSelectMode,
    onSelectDifficulty,
    onOpenPaletteStudio,
    onOpenSwatchbook,
    onOpenSettings,
  }: Props = $props();

  let modeMenuOpen = $state(false);
  let modeTriggerEl: HTMLButtonElement | undefined = $state();
  let wasTourActive = false;
  let lastNotifiedOpen = false;

  $effect(() => {
    const active = tourActive;
    const desired = tourMenuOpen;
    if (active) {
      modeMenuOpen = desired;
    } else if (wasTourActive) {
      modeMenuOpen = false;
    }
    wasTourActive = active;
  });

  $effect(() => {
    const open = modeMenuOpen;
    if (open !== lastNotifiedOpen) {
      lastNotifiedOpen = open;
      untrack(() => onModeMenuOpenChange?.(open));
    }
  });

  const modeLabel = $derived(
    target.mode === 'daily'
      ? `Daily #${target.dailyNumber ?? dailyNumber}`
      : target.mode === 'challenge'
        ? 'Challenge'
        : target.mode === 'custom'
          ? 'Custom'
          : 'Endless',
  );

  const activeVibeLabel = $derived(STUDIO_VIBE_BY_ID[endlessVibe]?.label ?? 'All Studio');
  const hasActiveStudioFilter = $derived(
    target.mode === 'custom' || (target.mode === 'endless' && endlessVibe !== 'all'),
  );

  function closeModeMenu(restoreFocus = false) {
    const wasMode = modeMenuOpen;
    modeMenuOpen = false;
    if (restoreFocus && wasMode) {
      modeTriggerEl?.focus();
    }
  }

  function handleSelectMode(mode: Exclude<GameMode, 'challenge' | 'custom'>) {
    audioBridge.onButtonTap();
    modeMenuOpen = false;
    onSelectMode(mode);
    modeTriggerEl?.focus();
  }

  function handleSelectDifficulty(difficulty: EndlessDifficulty) {
    audioBridge.onButtonTap();
    modeMenuOpen = false;
    onSelectDifficulty(difficulty);
    modeTriggerEl?.focus();
  }

  function getDifficultyPillStyle(tierId: EndlessDifficulty, active: boolean): string {
    if (!active) return 'background-color: transparent; color: var(--studio-ink);';
    if (tierId === 'hard') return 'background-color: #B84A2E; color: #FAF8F4;';
    if (tierId === 'impossible') return 'background-color: #5B2349; color: #FAF8F4;';
    return 'background-color: var(--cta-bg); color: var(--cta-fg);';
  }

  function handleWindowKeyDown(ev: KeyboardEvent) {
    if (ev.key === 'Escape' && modeMenuOpen) {
      ev.preventDefault();
      ev.stopPropagation();
      closeModeMenu(true);
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<button
  type="button"
  aria-label="Close mode menu"
  tabindex={modeMenuOpen && !tourActive ? 0 : -1}
  data-open={modeMenuOpen && !tourActive ? 'true' : 'false'}
  class="studio-backdrop fixed inset-0 z-30 bg-black/18 backdrop-blur-[1px]"
  onclick={() => closeModeMenu(false)}
></button>

<header
  data-tour-target="top-studio"
  class="relative z-40 flex items-center justify-between gap-2 px-3.5 pb-1.5"
  style="padding-top: max(10px, env(safe-area-inset-top));"
>
  {#if modeMenuOpen}
    <button
      type="button"
      aria-label="Dismiss mode menu"
      tabindex="-1"
      class="absolute inset-0 z-0 cursor-default bg-transparent"
      onclick={() => closeModeMenu(false)}
    ></button>
  {/if}

  <!-- Left: Mode Selector Pill -->
  <div class="relative z-10">
    <button
      bind:this={modeTriggerEl}
      type="button"
      class="tactile-btn hit-target-44 h-10 min-w-[114px] justify-between rounded-full px-3.5 text-[15px] tracking-[-0.01em] tabular-nums"
      aria-haspopup="menu"
      aria-expanded={modeMenuOpen}
      onclick={() => {
        audioBridge.onButtonTap();
        modeMenuOpen = !modeMenuOpen;
      }}
    >
      <span class="truncate">{modeLabel}</span>
      <span class="inline-flex shrink-0 items-center gap-1">
        {#if target.mode === 'daily' && dailyDoneToday}
          <span
            class="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-black text-white"
            title="Completed today"
          >
            ✓
          </span>
        {/if}
        <svg
          class="h-4 w-4 transition-transform duration-150 {modeMenuOpen ? 'rotate-180' : ''}"
          style="transition-timing-function: var(--ease-out);"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M5.5 7.75 10 12.25l4.5-4.5" />
        </svg>
      </span>
    </button>

    <div
      role="menu"
      aria-hidden={!modeMenuOpen}
      inert={!modeMenuOpen}
      data-open={modeMenuOpen ? 'true' : 'false'}
      data-tour-target={modeMenuOpen ? 'top-studio-menu' : undefined}
      class="studio-popover studio-popover-left absolute left-0 top-12 z-50 w-[238px] rounded-[18px] p-1.5"
    >
      <button
        type="button"
        role="menuitem"
        class="press-pill menu-item-hover flex min-h-[44px] w-full items-center justify-between rounded-[12px] px-3 py-2 text-left font-display text-[15px] font-extrabold tabular-nums"
        style:background-color={target.mode === 'daily' ? 'var(--studio-surface-muted)' : 'transparent'}
        onclick={() => handleSelectMode('daily')}
      >
        <span>Daily #{dailyNumber}</span>
        {#if dailyDoneToday}
          <span
            class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-meta text-[11px] font-extrabold tabular-nums"
            style="background-color: #2D6A4F; color: #FAF8F4;"
          >
            ✓ {dailyCompletion ? `${dailyCompletion.score.toFixed(1)}%` : 'Done'}
          </span>
        {:else}
          <span class="text-[11px] font-semibold opacity-60">Today</span>
        {/if}
      </button>

      <button
        type="button"
        role="menuitem"
        class="press-pill menu-item-hover mt-1 flex min-h-[44px] w-full items-center justify-between rounded-[12px] px-3 py-2 text-left font-display text-[15px] font-extrabold"
        style:background-color={target.mode === 'endless' ? 'var(--studio-surface-muted)' : 'transparent'}
        onclick={() => handleSelectMode('endless')}
      >
        <span class="min-w-0">
          <span class="block leading-tight">Endless Studio</span>
          {#if endlessVibe !== 'all'}
            <span class="block truncate font-meta text-[10.5px] font-semibold opacity-60">
              {activeVibeLabel}
            </span>
          {/if}
        </span>
        <span class="text-[11px] font-semibold opacity-60">∞</span>
      </button>

      <!-- Compact Native 3-Segment Endless Difficulty Pill -->
      <div class="mt-1 px-1 pb-0.5">
        <div
          role="radiogroup"
          aria-label="Endless difficulty"
          data-difficulty-control="topbar"
          class="grid grid-cols-3 rounded-full border p-0.5"
          style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
        >
          {#each ENDLESS_DIFFICULTIES as tier (tier.id)}
            {@const isSelected = endlessDifficulty === tier.id}
            <button
              type="button"
              role="radio"
              aria-checked={isSelected}
              data-difficulty-option={tier.id}
              class="press-pill min-h-[30px] whitespace-nowrap rounded-full px-1.5 py-1 font-display text-[11px] font-extrabold tracking-[-0.01em]"
              style={getDifficultyPillStyle(tier.id, isSelected)}
              onclick={() => handleSelectDifficulty(tier.id)}
            >
              {tier.label}
            </button>
          {/each}
        </div>
      </div>

      <button
        type="button"
        role="menuitem"
        class="press-pill menu-item-hover mt-1 flex min-h-[44px] w-full items-center justify-between rounded-[12px] px-3 py-2 text-left font-display text-[14px] font-extrabold"
        style:background-color={target.mode === 'custom' ? 'var(--studio-surface-muted)' : 'transparent'}
        onclick={() => {
          audioBridge.onButtonTap();
          modeMenuOpen = false;
          onOpenPaletteStudio();
        }}
      >
        <span>Vibes &amp; Custom</span>
        <span class="text-[11px] font-semibold opacity-60">✦</span>
      </button>
    </div>
  </div>

  <!-- Right: Vibes/Custom + Swatchbook + Studio Settings -->
  <div class="relative z-10 flex shrink-0 items-center gap-1.5 sm:gap-2">
    <button
      type="button"
      class="tactile-btn hit-target-44 relative h-10 rounded-full px-2.5 text-[13px] tracking-[-0.01em] sm:px-3"
      aria-label="Open Color Studio: Vibes, Custom Color, and Photo Eyedropper"
      title="Color Studio — Vibes, Custom & Photo"
      onclick={() => {
        audioBridge.onButtonTap();
        closeModeMenu(false);
        onOpenPaletteStudio();
      }}
    >
      <svg
        class="h-[16px] w-[16px] shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="m2 22 1-1h3l9-9" />
        <path d="M3 21v-3l9-9" />
        <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />
      </svg>
      <span class="whitespace-nowrap">Vibes</span>
      {#if hasActiveStudioFilter}
        <span
          aria-hidden="true"
          class="h-1.5 w-1.5 shrink-0 rounded-full"
          style="background-color: var(--cta-bg);"
        ></span>
      {/if}
    </button>

    <button
      type="button"
      class="tactile-btn hit-target-44 relative h-10 w-10 rounded-full p-0"
      aria-label="Open Swatchbook ({swatchCount} unlocked)"
      title="Swatchbook"
      onclick={() => {
        audioBridge.onButtonTap();
        closeModeMenu(false);
        onOpenSwatchbook();
      }}
    >
      <svg
        class="h-[19px] w-[19px]"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M5 4h5a1 1 0 0 1 1 1v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1Z" />
        <path d="M11 6.5 16.5 8a1 1 0 0 1 .7 1.2L14 19.5" />
        <path d="M16.2 12.2 20 14.5a1 1 0 0 1 .3 1.4l-2.3 3.4a2 2 0 0 1-1.7.7H9" />
        <circle cx="7.5" cy="16.5" r="0.9" fill="currentColor" stroke="none" />
      </svg>
      {#if swatchCount > 0}
        <span
          class="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border px-1 font-meta text-[10px] font-bold leading-none tabular-nums"
          style="background-color: var(--cta-bg); color: var(--cta-fg); border-color: var(--studio-border);"
        >
          {swatchCount}
        </span>
      {/if}
    </button>

    <button
      type="button"
      class="tactile-btn hit-target-44 h-10 w-10 rounded-full p-0"
      aria-label="Open Studio Settings and Guide"
      title="Settings & Guide"
      aria-haspopup="dialog"
      aria-expanded={settingsOpen}
      onclick={() => {
        audioBridge.onButtonTap();
        closeModeMenu(false);
        onOpenSettings();
      }}
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
        <circle cx="6" cy="12" r="2" />
        <circle cx="12" cy="12" r="2" />
        <circle cx="18" cy="12" r="2" />
      </svg>
    </button>
  </div>
</header>
