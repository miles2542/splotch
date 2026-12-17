<script lang="ts">
  import type { ActiveTarget, DarkMatMode, GameMode, Handedness, ThemeMode } from '../lib/gameState';
  import { audioBridge } from '../lib/audioBridge';

  interface Props {
    target: ActiveTarget;
    dailyNumber: number;
    dailyDoneToday: boolean;
    theme: ThemeMode;
    darkMat: DarkMatMode;
    handedness: Handedness;
    muted: boolean;
    swatchCount: number;
    onSelectMode: (mode: Exclude<GameMode, 'challenge'>) => void;
    onOpenSwatchbook: () => void;
    onToggleTheme: (theme: ThemeMode) => void;
    onToggleDarkMat: (mat: DarkMatMode) => void;
    onToggleHandedness: (hand: Handedness) => void;
    onToggleMuted: () => void;
  }

  let {
    target,
    dailyNumber,
    dailyDoneToday,
    theme,
    darkMat,
    handedness,
    muted,
    swatchCount,
    onSelectMode,
    onOpenSwatchbook,
    onToggleTheme,
    onToggleDarkMat,
    onToggleHandedness,
    onToggleMuted,
  }: Props = $props();

  let modeMenuOpen = $state(false);
  let studioMenuOpen = $state(false);

  const modeLabel = $derived(
    target.mode === 'daily'
      ? `Daily #${target.dailyNumber ?? dailyNumber}`
      : target.mode === 'challenge'
        ? 'Challenge'
        : 'Endless',
  );

  function closeAll() {
    modeMenuOpen = false;
    studioMenuOpen = false;
  }

  function handleSelectMode(mode: Exclude<GameMode, 'challenge'>) {
    audioBridge.onButtonTap();
    modeMenuOpen = false;
    onSelectMode(mode);
  }
</script>

{#if modeMenuOpen || studioMenuOpen}
  <button
    type="button"
    aria-label="Close menu"
    class="fixed inset-0 z-30 bg-black/20 backdrop-blur-[1px]"
    onclick={closeAll}
  ></button>
{/if}

<header class="relative z-40 flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-1.5">
  {#if modeMenuOpen || studioMenuOpen}
    <button
      type="button"
      aria-label="Dismiss open menu"
      class="absolute inset-0 z-0 cursor-default bg-transparent"
      onclick={closeAll}
    ></button>
  {/if}
  <!-- Left: Mode Selector Pill -->
  <div class="relative z-10">
    <button
      type="button"
      class="tactile-btn h-10 rounded-full px-3.5 text-[15px] tracking-[-0.01em]"
      aria-haspopup="menu"
      aria-expanded={modeMenuOpen}
      onclick={() => {
        audioBridge.onButtonTap();
        studioMenuOpen = false;
        modeMenuOpen = !modeMenuOpen;
      }}
    >
      <span>{modeLabel}</span>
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
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        stroke-width="2.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M5.5 7.75 10 12.25l4.5-4.5" />
      </svg>
    </button>

    {#if modeMenuOpen}
      <div
        role="menu"
        class="tactile-card absolute left-0 top-12 z-50 w-52 rounded-2xl p-1.5"
      >
        <button
          type="button"
          role="menuitem"
          class="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left font-display text-[15px] font-extrabold transition-colors hover:bg-black/5 dark:hover:bg-white/10"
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
          class="mt-1 flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left font-display text-[15px] font-extrabold transition-colors hover:bg-black/5 dark:hover:bg-white/10"
          style:background-color={target.mode === 'endless' ? 'var(--studio-surface-muted)' : 'transparent'}
          onclick={() => handleSelectMode('endless')}
        >
          <span>Endless Studio</span>
          <span class="text-[11px] font-semibold opacity-60">∞</span>
        </button>
      </div>
    {/if}
  </div>

  <!-- Right: Swatchbook + Studio Menu -->
  <div class="relative z-10 flex items-center gap-2">
    <button
      type="button"
      class="tactile-btn relative h-10 w-10 rounded-full p-0"
      aria-label="Open Swatchbook"
      title="Swatchbook"
      onclick={() => {
        audioBridge.onButtonTap();
        closeAll();
        onOpenSwatchbook();
      }}
    >
      <svg
        class="h-[19px] w-[19px]"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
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
          class="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-[1.5px] px-1 font-meta text-[10px] font-bold leading-none"
          style="background-color: var(--cta-bg); color: var(--cta-fg); border-color: var(--studio-border);"
        >
          {swatchCount}
        </span>
      {/if}
    </button>

    <div class="relative">
      <button
        type="button"
        class="tactile-btn h-10 w-10 rounded-full p-0"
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

      {#if studioMenuOpen}
        <div
          role="dialog"
          aria-label="Splotch Studio Menu"
          class="tactile-card absolute right-0 top-12 z-50 w-[min(300px,calc(100vw-28px))] max-h-[82dvh] overflow-y-auto rounded-3xl p-3"
        >
          <!-- Splotch Logo Header (cleanly placed in menu, never crowding active play) -->
          <div class="flex flex-col items-center pb-2">
            <img
              src="/assets/splotch-logo.webp"
              alt="Splotch"
              class="h-10 w-auto object-contain"
              loading="eager"
            />
            <p class="mt-0.5 text-[10px] font-semibold tracking-wide opacity-65">
              REAL PIGMENT STUDIO
            </p>
          </div>

          <div class="space-y-2 border-t pt-2.5" style="border-color: var(--studio-hairline);">
            <!-- Theme -->
            <div class="flex items-center justify-between gap-2">
              <span class="font-display text-sm font-extrabold">Studio Light</span>
              <div
                class="grid grid-cols-2 rounded-full border-2 p-0.5"
                style="border-color: var(--studio-border); background-color: var(--studio-surface-muted);"
              >
                <button
                  type="button"
                  class="rounded-full px-2.5 py-1 font-display text-xs font-extrabold transition-colors"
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
                  class="rounded-full px-2.5 py-1 font-display text-xs font-extrabold transition-colors"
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
            <div class="flex items-center justify-between gap-2">
              <div>
                <div class="font-display text-sm font-extrabold">Dark Mat</div>
                <div class="text-[11px] opacity-65">Neutral color-check surround</div>
              </div>
              <div
                class="grid grid-cols-2 rounded-full border-2 p-0.5"
                style="border-color: var(--studio-border); background-color: var(--studio-surface-muted);"
              >
                <button
                  type="button"
                  class="rounded-full px-2.5 py-1 font-display text-xs font-extrabold transition-colors"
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
                  class="rounded-full px-2.5 py-1 font-display text-xs font-extrabold transition-colors"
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
              <span class="font-display text-sm font-extrabold">Palette Knife</span>
              <div
                class="grid grid-cols-2 rounded-full border-2 p-0.5"
                style="border-color: var(--studio-border); background-color: var(--studio-surface-muted);"
              >
                <button
                  type="button"
                  class="rounded-full px-2.5 py-1 font-display text-xs font-extrabold transition-colors"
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
                  class="rounded-full px-2.5 py-1 font-display text-xs font-extrabold transition-colors"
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

            <!-- Sound Toggle -->
            <div class="flex items-center justify-between gap-2">
              <span class="font-display text-sm font-extrabold">Studio Sound</span>
              <button
                type="button"
                class="tactile-btn h-8 rounded-full px-3 text-xs"
                onclick={() => {
                  onToggleMuted();
                }}
              >
                {muted ? 'Muted' : 'Sound On'}
              </button>
            </div>
          </div>

          <!-- Night Shift / True Tone Tip -->
          <div
            class="mt-2.5 rounded-2xl p-2 text-[11px] leading-snug"
            style="background-color: var(--studio-surface-muted);"
          >
            <span class="font-display font-extrabold">Color tip:</span>
            Night Shift &amp; True Tone warm your display and shift blues toward amber—pause them for
            pro-level matching.
          </div>

          <!-- Concise Rules -->
          <div class="mt-2 border-t pt-2 text-[11.5px] leading-snug" style="border-color: var(--studio-hairline);">
            <div class="mb-1 font-display text-[11px] font-extrabold uppercase tracking-wider opacity-70">
              How to Mix
            </div>
            <ul class="space-y-0.5 opacity-85">
              <li>• Tap dollops to drop up to <strong>10 dabs</strong> onto the slab.</li>
              <li>• Drag to swirl real Kubelka-Munk pigment, then tap <strong>Done</strong>.</li>
              <li>• Use <strong>½ Toss Half</strong> for micro-tints; hold <strong>Undo</strong> to clear.</li>
            </ul>
          </div>
        </div>
      {/if}
    </div>
  </div>
</header>
