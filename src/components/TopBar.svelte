<script lang="ts">
  import { STUDIO_VIBE_BY_ID, type StudioVibe } from '../engine/color';
  import type { ActiveTarget, DarkMatMode, GameMode, Handedness, ThemeMode } from '../lib/gameState';
  import { audioBridge } from '../lib/audioBridge';

  interface Props {
    target: ActiveTarget;
    dailyNumber: number;
    dailyDoneToday: boolean;
    endlessVibe: StudioVibe;
    theme: ThemeMode;
    darkMat: DarkMatMode;
    handedness: Handedness;
    muted: boolean;
    volume: number;
    vibrationEnabled: boolean;
    swatchCount: number;
    onSelectMode: (mode: Exclude<GameMode, 'challenge' | 'custom'>) => void;
    onOpenPaletteStudio: () => void;
    onOpenSwatchbook: () => void;
    onToggleTheme: (theme: ThemeMode) => void;
    onToggleDarkMat: (mat: DarkMatMode) => void;
    onToggleHandedness: (hand: Handedness) => void;
    onToggleMuted: () => void;
    onChangeVolume: (volume: number) => void;
    onPreviewVolume: () => void;
    onToggleVibration: (enabled: boolean) => void;
  }

  let {
    target,
    dailyNumber,
    dailyDoneToday,
    endlessVibe,
    theme,
    darkMat,
    handedness,
    muted,
    volume,
    vibrationEnabled,
    swatchCount,
    onSelectMode,
    onOpenPaletteStudio,
    onOpenSwatchbook,
    onToggleTheme,
    onToggleDarkMat,
    onToggleHandedness,
    onToggleMuted,
    onChangeVolume,
    onPreviewVolume,
    onToggleVibration,
  }: Props = $props();

  const volumePct = $derived(Math.round(Math.min(Math.max(volume, 0), 1) * 100));

  let modeMenuOpen = $state(false);
  let studioMenuOpen = $state(false);

  let modeTriggerEl: HTMLButtonElement | undefined = $state();
  let studioTriggerEl: HTMLButtonElement | undefined = $state();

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

  function closeAll(restoreFocus = false) {
    const wasMode = modeMenuOpen;
    const wasStudio = studioMenuOpen;
    modeMenuOpen = false;
    studioMenuOpen = false;
    if (restoreFocus) {
      if (wasMode) modeTriggerEl?.focus();
      else if (wasStudio) studioTriggerEl?.focus();
    }
  }

  function handleSelectMode(mode: Exclude<GameMode, 'challenge' | 'custom'>) {
    audioBridge.onButtonTap();
    modeMenuOpen = false;
    onSelectMode(mode);
    modeTriggerEl?.focus();
  }

  function handleWindowKeyDown(ev: KeyboardEvent) {
    if (ev.key === 'Escape' && (modeMenuOpen || studioMenuOpen)) {
      ev.preventDefault();
      ev.stopPropagation();
      closeAll(true);
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<button
  type="button"
  aria-label="Close menu"
  tabindex={modeMenuOpen || studioMenuOpen ? 0 : -1}
  data-open={modeMenuOpen || studioMenuOpen ? 'true' : 'false'}
  class="studio-backdrop fixed inset-0 z-30 bg-black/18 backdrop-blur-[1px]"
  onclick={() => closeAll(false)}
></button>

<header
  class="relative z-40 flex items-center justify-between gap-2 px-3.5 pb-1.5"
  style="padding-top: max(10px, env(safe-area-inset-top));"
>
  {#if modeMenuOpen || studioMenuOpen}
    <button
      type="button"
      aria-label="Dismiss open menu"
      tabindex="-1"
      class="absolute inset-0 z-0 cursor-default bg-transparent"
      onclick={() => closeAll(false)}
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
        studioMenuOpen = false;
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
      class="studio-popover studio-popover-left absolute left-0 top-12 z-50 w-52 rounded-[18px] p-1.5"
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
          <span class="text-xs font-bold text-emerald-600 dark:text-emerald-400">Done</span>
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

  <!-- Right: Vibes/Custom + Swatchbook + Studio Menu -->
  <div class="relative z-10 flex shrink-0 items-center gap-1.5 sm:gap-2">
    <button
      type="button"
      class="tactile-btn hit-target-44 relative h-10 rounded-full px-2.5 text-[13px] tracking-[-0.01em] sm:px-3"
      aria-label="Open Color Studio: Vibes, Custom Color, and Photo Eyedropper"
      title="Vibes & Custom Color"
      onclick={() => {
        audioBridge.onButtonTap();
        closeAll(false);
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
      aria-label="Open Swatchbook"
      title="Swatchbook"
      onclick={() => {
        audioBridge.onButtonTap();
        closeAll(false);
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

    <div class="relative">
      <button
        bind:this={studioTriggerEl}
        type="button"
        class="tactile-btn hit-target-44 h-10 w-10 rounded-full p-0"
        aria-label="Studio settings and rules"
        aria-haspopup="dialog"
        aria-expanded={studioMenuOpen}
        onclick={() => {
          audioBridge.onButtonTap();
          modeMenuOpen = false;
          studioMenuOpen = !studioMenuOpen;
        }}
      >
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="6" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="18" cy="12" r="2" />
        </svg>
      </button>

      <div
        role="dialog"
        aria-label="Splotch Studio Menu"
        aria-hidden={!studioMenuOpen}
        inert={!studioMenuOpen}
        data-open={studioMenuOpen ? 'true' : 'false'}
        class="studio-popover studio-popover-right absolute right-0 top-12 z-50 max-h-[82dvh] w-[min(308px,calc(100vw-28px))] overflow-y-auto rounded-[24px] p-3.5"
      >
        <!-- Splotch Logo Header -->
        <div class="flex flex-col items-center pb-2.5">
          <img
            src="/assets/splotch-logo.webp"
            alt="Splotch"
            class="h-9 w-auto object-contain"
            loading="eager"
          />
          <p class="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] opacity-55">
            Real Pigment Studio
          </p>
        </div>

        <div class="space-y-2.5 border-t pt-3" style="border-color: var(--studio-hairline);">
          <!-- Theme -->
          <div class="flex items-center justify-between gap-2">
            <span class="font-display text-[13.5px] font-extrabold">Studio Light</span>
            <div
              class="grid grid-cols-2 rounded-full border p-0.5"
              style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
            >
              <button
                type="button"
                class="press-pill min-w-[60px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
                style:background-color={theme === 'light' ? 'var(--cta-bg)' : 'transparent'}
                style:color={theme === 'light' ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                onclick={() => {
                  audioBridge.onButtonTap();
                  onToggleTheme('light');
                }}
              >
                Light
              </button>
              <button
                type="button"
                class="press-pill min-w-[60px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
                style:background-color={theme === 'dark' ? 'var(--cta-bg)' : 'transparent'}
                style:color={theme === 'dark' ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                onclick={() => {
                  audioBridge.onButtonTap();
                  onToggleTheme('dark');
                }}
              >
                Dark
              </button>
            </div>
          </div>

          <!-- Dark Mat Neutrality Toggle (1-tap N5 vs Dim Slate) -->
          <div
            class="flex items-center justify-between gap-2 transition-opacity duration-150"
            style:opacity={theme === 'dark' ? 1 : 0.62}
          >
            <div class="min-w-0">
              <div class="font-display text-[13.5px] font-extrabold leading-tight">Dark Mat</div>
              <div class="text-[10.5px] opacity-65">Neutral surround</div>
            </div>
            <div
              class="grid shrink-0 grid-cols-2 rounded-full border p-0.5"
              style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
            >
              <button
                type="button"
                class="press-pill whitespace-nowrap rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
                style:background-color={darkMat === 'munsell_n5' ? 'var(--cta-bg)' : 'transparent'}
                style:color={darkMat === 'munsell_n5' ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                onclick={() => {
                  audioBridge.onButtonTap();
                  onToggleDarkMat('munsell_n5');
                }}
              >
                N5 Gray
              </button>
              <button
                type="button"
                class="press-pill whitespace-nowrap rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
                style:background-color={darkMat === 'dim_slate' ? 'var(--cta-bg)' : 'transparent'}
                style:color={darkMat === 'dim_slate' ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                onclick={() => {
                  audioBridge.onButtonTap();
                  onToggleDarkMat('dim_slate');
                }}
              >
                Dim Slate
              </button>
            </div>
          </div>

          <!-- Knife Handedness -->
          <div class="flex items-center justify-between gap-2">
            <span class="font-display text-[13.5px] font-extrabold">Palette Knife</span>
            <div
              class="grid grid-cols-2 rounded-full border p-0.5"
              style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
            >
              <button
                type="button"
                class="press-pill min-w-[60px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
                style:background-color={handedness === 'left' ? 'var(--cta-bg)' : 'transparent'}
                style:color={handedness === 'left' ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                onclick={() => {
                  audioBridge.onButtonTap();
                  onToggleHandedness('left');
                }}
              >
                Left
              </button>
              <button
                type="button"
                class="press-pill min-w-[60px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
                style:background-color={handedness === 'right' ? 'var(--cta-bg)' : 'transparent'}
                style:color={handedness === 'right' ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                onclick={() => {
                  audioBridge.onButtonTap();
                  onToggleHandedness('right');
                }}
              >
                Right
              </button>
            </div>
          </div>

          <!-- Sound Toggle (uniform studio segmented control) -->
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="font-display text-[13.5px] font-extrabold">Studio Sound</span>
              <div
                class="grid grid-cols-2 rounded-full border p-0.5"
                style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
              >
                <button
                  type="button"
                  class="press-pill min-w-[60px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
                  style:background-color={!muted ? 'var(--cta-bg)' : 'transparent'}
                  style:color={!muted ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                  onclick={() => {
                    if (muted) onToggleMuted();
                  }}
                >
                  On
                </button>
                <button
                  type="button"
                  class="press-pill min-w-[60px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
                  style:background-color={muted ? 'var(--cta-bg)' : 'transparent'}
                  style:color={muted ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                  onclick={() => {
                    if (!muted) onToggleMuted();
                  }}
                >
                  Muted
                </button>
              </div>
            </div>

            {#if !muted}
              <div class="flex items-center gap-2.5 pl-0.5 pt-0.5">
                <label
                  for="studio-volume-slider"
                  class="shrink-0 font-meta text-[11px] font-bold opacity-65"
                >
                  Volume
                </label>
                <input
                  id="studio-volume-slider"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={volumePct}
                  aria-label="Studio sound volume"
                  class="studio-slider min-w-0 flex-1"
                  style="--slider-pct: {volumePct}%;"
                  oninput={(ev) => {
                    const nextPct = Number((ev.currentTarget as HTMLInputElement).value);
                    onChangeVolume(nextPct / 100);
                  }}
                  onchange={() => {
                    onPreviewVolume();
                  }}
                />
                <span class="w-9 shrink-0 text-right font-meta text-[11.5px] font-bold tabular-nums opacity-75">
                  {volumePct}%
                </span>
              </div>
            {/if}
          </div>

          <!-- Vibration Toggle -->
          <div class="flex items-center justify-between gap-2">
            <span class="font-display text-[13.5px] font-extrabold">Vibration</span>
            <div
              class="grid grid-cols-2 rounded-full border p-0.5"
              style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
            >
              <button
                type="button"
                class="press-pill min-w-[60px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
                style:background-color={vibrationEnabled ? 'var(--cta-bg)' : 'transparent'}
                style:color={vibrationEnabled ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                onclick={() => {
                  if (!vibrationEnabled) onToggleVibration(true);
                }}
              >
                On
              </button>
              <button
                type="button"
                class="press-pill min-w-[60px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
                style:background-color={!vibrationEnabled ? 'var(--cta-bg)' : 'transparent'}
                style:color={!vibrationEnabled ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                onclick={() => {
                  if (vibrationEnabled) onToggleVibration(false);
                }}
              >
                Off
              </button>
            </div>
          </div>
        </div>

        <!-- Night Shift / True Tone Tip -->
        <div
          class="mt-3 rounded-[14px] border p-2.5 text-[11px] leading-snug"
          style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
        >
          <span class="font-display font-extrabold">Color tip:</span>
          Night Shift &amp; True Tone warm your display and shift blues toward amber—pause them for
          pro-level matching.
        </div>

        <!-- Concise Rules -->
        <div class="mt-3 border-t pt-2.5 text-[11.5px] leading-snug" style="border-color: var(--studio-hairline);">
          <div class="mb-1 font-display text-[10.5px] font-extrabold uppercase tracking-[0.07em] opacity-60">
            How to Mix
          </div>
          <ul class="space-y-1 opacity-85">
            <li>• Tap dollops to drop up to <strong>10 dabs</strong> onto the slab.</li>
            <li>• Drag to swirl real Kubelka-Munk pigment, then tap <strong>Done</strong>.</li>
            <li>• Blend before <strong>½ Toss Half</strong>; hold <strong>Undo</strong> to clear.</li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</header>
