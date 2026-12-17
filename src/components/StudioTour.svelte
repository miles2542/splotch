<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { audioBridge } from '../lib/audioBridge';

  interface Props {
    onFinish: () => void;
  }

  let { onFinish }: Props = $props();

  type TourBeatId = 'welcome' | 'mix-zone' | 'action-bar' | 'top-studio';

  interface TourBeat {
    id: TourBeatId;
    targetAttr: string | null;
    title: string;
    padding: number;
    radius: number;
  }

  const BEATS: readonly TourBeat[] = [
    {
      id: 'welcome',
      targetAttr: null,
      title: 'Welcome to the Studio',
      padding: 0,
      radius: 20,
    },
    {
      id: 'mix-zone',
      targetAttr: 'mix-zone',
      title: 'Squeeze & Swirl',
      padding: 6,
      radius: 20,
    },
    {
      id: 'action-bar',
      targetAttr: 'action-bar',
      title: 'Fine Ratios & Quick Clear',
      padding: 6,
      radius: 22,
    },
    {
      id: 'top-studio',
      targetAttr: 'top-studio',
      title: 'Inspect & Explore',
      padding: 6,
      radius: 20,
    },
  ];

  const STUDIO_DOTS = [
    '#E03025',
    '#F4CA16',
    '#15437D',
    '#A8245E',
    '#F7F5EE',
  ] as const;

  let stepIndex = $state(0);
  let isOpen = $state(false);
  let isClosing = $state(false);
  let previousActiveEl: HTMLElement | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  let cardEl: HTMLDivElement | undefined = $state();
  let viewportW = $state(390);
  let viewportH = $state(844);
  let spotRect = $state<{ top: number; left: number; width: number; height: number } | null>(null);
  let cardTopPx = $state(24);

  const currentBeat = $derived(BEATS[stepIndex]);
  const isFirst = $derived(stepIndex === 0);
  const isLast = $derived(stepIndex === BEATS.length - 1);

  function measureSpotlight() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    viewportW = window.innerWidth;
    viewportH = window.innerHeight;

    const beat = BEATS[stepIndex];
    if (!beat.targetAttr) {
      spotRect = null;
      return;
    }

    const nodes = document.querySelectorAll<HTMLElement>(`[data-tour-target="${beat.targetAttr}"]`);
    if (nodes.length === 0) {
      spotRect = null;
      return;
    }

    let minLeft = Infinity;
    let minTop = Infinity;
    let maxRight = -Infinity;
    let maxBottom = -Infinity;

    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.left < minLeft) minLeft = r.left;
      if (r.top < minTop) minTop = r.top;
      if (r.right > maxRight) maxRight = r.right;
      if (r.bottom > maxBottom) maxBottom = r.bottom;
    }

    if (!Number.isFinite(minLeft)) {
      spotRect = null;
      return;
    }

    const pad = beat.padding;
    const left = Math.max(4, minLeft - pad);
    const top = Math.max(4, minTop - pad);
    const right = Math.min(viewportW - 4, maxRight + pad);
    const bottom = Math.min(viewportH - 4, maxBottom + pad);

    spotRect = {
      top,
      left,
      width: Math.max(24, right - left),
      height: Math.max(24, bottom - top),
    };

    positionCard(top, bottom);
  }

  function positionCard(spotTop: number, spotBottom: number) {
    const cardH = cardEl?.offsetHeight ?? 208;
    const margin = 12;
    const minTop = 10;
    const maxTop = Math.max(minTop, viewportH - cardH - 12);

    const spaceAbove = spotTop - minTop - margin;
    const spaceBelow = viewportH - spotBottom - 12 - margin;

    if (currentBeat.id === 'top-studio') {
      // Top studio is at the top of the screen: place cleanly below
      if (spaceBelow >= cardH) {
        cardTopPx = Math.min(maxTop, spotBottom + margin);
      } else {
        cardTopPx = maxTop;
      }
      return;
    }

    if (currentBeat.id === 'action-bar') {
      // Action bar is pinned at the bottom: place cleanly above
      if (spaceAbove >= cardH) {
        cardTopPx = Math.max(minTop, spotTop - cardH - margin);
      } else {
        cardTopPx = minTop;
      }
      return;
    }

    // Mix zone spans middle-to-lower screen: place above when possible, else anchor near top
    if (spaceAbove >= cardH) {
      cardTopPx = Math.max(minTop, spotTop - cardH - margin);
    } else if (spaceBelow >= cardH) {
      cardTopPx = Math.min(maxTop, spotBottom + margin);
    } else {
      cardTopPx = minTop;
    }
  }

  async function syncLayout() {
    await tick();
    measureSpotlight();
    requestAnimationFrame(() => {
      measureSpotlight();
    });
  }

  function finishTour() {
    if (isClosing) return;
    isClosing = true;
    isOpen = false;
    closeTimer = setTimeout(() => {
      closeTimer = null;
      previousActiveEl?.focus?.();
      onFinish();
    }, 180);
  }

  function handleNext() {
    audioBridge.onButtonTap();
    if (isLast) {
      finishTour();
    } else {
      stepIndex += 1;
      void syncLayout();
    }
  }

  function handleBack() {
    if (isFirst) return;
    audioBridge.onButtonTap();
    stepIndex -= 1;
    void syncLayout();
  }

  function handleSkip() {
    audioBridge.onButtonTap();
    finishTour();
  }

  function handleWindowKeyDown(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      finishTour();
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      handleNext();
    } else if (ev.key === 'ArrowLeft' && !isFirst) {
      ev.preventDefault();
      handleBack();
    }
  }

  function handleResize() {
    measureSpotlight();
  }

  onMount(() => {
    if (typeof document !== 'undefined') {
      previousActiveEl = document.activeElement as HTMLElement | null;
    }
    void syncLayout();
    requestAnimationFrame(() => {
      isOpen = true;
    });
  });

  onDestroy(() => {
    if (closeTimer) clearTimeout(closeTimer);
  });
</script>

<svelte:window onkeydown={handleWindowKeyDown} onresize={handleResize} />

<div
  class="fixed inset-0 z-[65] transition-opacity duration-200"
  style="opacity: {isOpen ? 1 : 0};"
  role="dialog"
  aria-modal="true"
  aria-label="Splotch Studio Tour"
>
  {#if spotRect}
    <!-- Dynamic Spotlight Cutout Overlay -->
    <div
      aria-hidden="true"
      class="tour-spotlight-box pointer-events-none fixed z-10"
      style="
        top: {spotRect.top}px;
        left: {spotRect.left}px;
        width: {spotRect.width}px;
        height: {spotRect.height}px;
        border-radius: {currentBeat.radius}px;
        box-shadow: 0 0 0 9999px rgba(18, 16, 14, 0.64), 0 0 0 2px rgba(252, 251, 248, 0.88);
      "
    ></div>
    <!-- Click blocker so taps outside card don't accidentally mix underneath -->
    <div class="fixed inset-0 z-10 bg-transparent" aria-hidden="true"></div>
  {:else}
    <!-- Centered Welcome Scrim -->
    <div
      aria-hidden="true"
      class="fixed inset-0 z-10 bg-black/52 backdrop-blur-[2px]"
    ></div>
  {/if}

  {#if currentBeat.id === 'welcome'}
    <!-- Beat 1: Centered Ceramic Welcome Hero Card -->
    <div class="relative z-20 flex h-full w-full items-center justify-center p-4">
      <div
        bind:this={cardEl}
        class="tactile-card relative w-full max-w-[360px] rounded-[26px] p-5 text-center"
      >
        <div class="flex items-center justify-between">
          <span class="font-meta text-[11px] font-bold tracking-[0.04em] opacity-55 tabular-nums">
            1 / {BEATS.length}
          </span>
          <button
            type="button"
            class="press-pill rounded-full px-2.5 py-1 font-meta text-[12px] font-bold opacity-65 hover:opacity-100"
            onclick={handleSkip}
          >
            Skip
          </button>
        </div>

        <div class="mt-2 flex flex-col items-center">
          <img
            src="/assets/splotch-logo.webp"
            alt="Splotch"
            class="h-11 w-auto object-contain"
            loading="eager"
          />

          <!-- Animated miniature studio pigment dots -->
          <div class="mt-3 flex items-center justify-center gap-2" aria-hidden="true">
            {#each STUDIO_DOTS as dotColor, idx (dotColor)}
              <span
                class="animate-tour-dot h-3.5 w-3.5 rounded-full border shadow-xs"
                style="
                  background-color: {dotColor};
                  border-color: var(--studio-border);
                  animation-delay: {idx * 140}ms;
                "
              ></span>
            {/each}
          </div>

          <h2 class="mt-3.5 font-display text-[22px] font-black leading-tight tracking-[-0.02em]">
            Welcome to the Studio
          </h2>

          <p class="mt-2 font-meta text-[13.5px] font-medium leading-relaxed opacity-80">
            Squeeze real pigments onto the slab and blend them with a palette knife to match the
            target color by eye.
          </p>
        </div>

        <div class="mt-5 flex flex-col gap-2">
          <button
            type="button"
            class="tactile-btn tactile-btn-primary h-11 w-full rounded-full text-[15px]"
            onclick={handleNext}
          >
            Take the 15s Tour
          </button>
          <button
            type="button"
            class="press-pill h-9 w-full rounded-full font-meta text-[12.5px] font-bold opacity-65"
            onclick={handleSkip}
          >
            Skip, jump straight in
          </button>
        </div>
      </div>
    </div>
  {:else}
    <!-- Beats 2–4: Auto-Positioned Ceramic Spotlight Card -->
    <div
      class="fixed left-1/2 z-20 w-[min(368px,calc(100vw-24px))] -translate-x-1/2"
      style="top: {cardTopPx}px;"
    >
      <div
        bind:this={cardEl}
        class="tactile-card max-h-[calc(100dvh-24px)] overflow-y-auto rounded-[22px] p-4"
      >
        <!-- Top Meta Row: Step Dots + Counter + Skip -->
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <div class="flex items-center gap-1" aria-hidden="true">
              {#each BEATS as beat, idx (beat.id)}
                <span
                  class="h-1.5 rounded-full transition-all duration-200"
                  style="
                    width: {idx === stepIndex ? '16px' : '6px'};
                    background-color: {idx === stepIndex
                      ? 'var(--cta-bg)'
                      : 'var(--studio-border)'};
                  "
                ></span>
              {/each}
            </div>
            <span class="font-meta text-[11px] font-bold opacity-60 tabular-nums">
              {stepIndex + 1} / {BEATS.length}
            </span>
          </div>

          <button
            type="button"
            class="press-pill rounded-full px-2 py-0.5 font-meta text-[12px] font-bold opacity-65"
            onclick={handleSkip}
          >
            Skip
          </button>
        </div>

        <!-- Beat Content -->
        <h2 class="mt-2 font-display text-[17.5px] font-black leading-tight tracking-[-0.015em]">
          {currentBeat.title}
        </h2>

        {#if currentBeat.id === 'mix-zone'}
          <p class="mt-1.5 font-meta text-[13px] font-medium leading-snug opacity-85">
            Tap paint dollops to squeeze onto the slab, then drag with your knife to swirl them
            completely smooth.
          </p>
          <div class="mt-2.5 flex flex-wrap items-center gap-1.5 font-meta text-[11px] font-bold">
            <span
              class="rounded-full border px-2.5 py-1"
              style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
            >
              Tap dollop to squeeze
            </span>
            <span
              class="rounded-full border px-2.5 py-1"
              style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
            >
              Drag slab to blend
            </span>
          </div>
        {:else if currentBeat.id === 'action-bar'}
          <div class="mt-2 space-y-2">
            <div
              class="flex items-start gap-2.5 rounded-[14px] border p-2.5"
              style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
            >
              <span
                class="mt-0.5 inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-display text-[11px] font-extrabold whitespace-nowrap"
                style="background-color: var(--studio-surface); border-color: var(--studio-border);"
              >
                ½ Toss Half
              </span>
              <p class="font-meta text-[12px] font-medium leading-snug opacity-90">
                Cut blended paint in half for delicate <strong>0.5</strong> or <strong>0.25</strong>
                dab ratios.
              </p>
            </div>

            <div
              class="flex items-start gap-2.5 rounded-[14px] border p-2.5"
              style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
            >
              <span
                class="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-display text-[11px] font-extrabold whitespace-nowrap"
                style="background-color: var(--studio-surface); border-color: var(--studio-border);"
              >
                <svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 18 18" aria-hidden="true">
                  <circle
                    cx="9"
                    cy="9"
                    r="7"
                    fill="none"
                    stroke="currentColor"
                    stroke-opacity="0.2"
                    stroke-width="2"
                  />
                  <circle
                    cx="9"
                    cy="9"
                    r="7"
                    fill="none"
                    stroke="#E11D48"
                    stroke-width="2"
                    stroke-linecap="round"
                    transform="rotate(-90 9 9)"
                    class="animate-hold-ring"
                  />
                </svg>
                <span>Hold Undo</span>
              </span>
              <p class="font-meta text-[12px] font-medium leading-snug opacity-90">
                Tap Undo to step back one move — or <strong>press and hold Undo</strong> to clear
                the whole slab at once.
              </p>
            </div>
          </div>
        {:else if currentBeat.id === 'top-studio'}
          <p class="mt-1.5 font-meta text-[13px] font-medium leading-snug opacity-85">
            Tap the target smear anytime for HEX &amp; OKLCH specs, or open <strong>Vibes</strong>
            to mix seasonal palettes and colors from your own photos.
          </p>
        {/if}

        <!-- Footer Controls -->
        <div class="mt-3.5 flex items-center justify-between gap-2">
          <button
            type="button"
            class="tactile-btn h-9.5 rounded-full px-3.5 text-[13px]"
            onclick={handleBack}
          >
            Back
          </button>

          <button
            type="button"
            class="tactile-btn tactile-btn-primary h-9.5 flex-1 rounded-full px-4 text-[13.5px]"
            onclick={handleNext}
          >
            {isLast ? 'Start Mixing →' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  {/if}
</div>
