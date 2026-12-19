<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { audioBridge } from '../lib/audioBridge';

  export type TourBeatId = 'welcome' | 'mix-zone' | 'action-bar' | 'top-studio';

  interface Props {
    onFinish: () => void;
    onBeatChange?: (beat: TourBeatId) => void;
    dabsAdded?: number;
    didBlend?: boolean;
    didFlatCheck?: boolean;
    didToss?: boolean;
    didUndo?: boolean;
    doneNotice?: boolean;
    /** Increment or toggle whenever an expanded popover inside the spotlight changes size. */
    layoutKey?: number;
  }

  let {
    onFinish,
    onBeatChange,
    dabsAdded = 0,
    didBlend = false,
    didFlatCheck = false,
    didToss = false,
    didUndo = false,
    doneNotice = false,
    layoutKey = 0,
  }: Props = $props();

  interface TourBeat {
    id: TourBeatId;
    targetSelectors: readonly string[];
    title: string;
    eyebrow: string;
    padding: number;
    radius: number;
    scrimAlpha: number;
  }

  const BEATS: readonly TourBeat[] = [
    {
      id: 'welcome',
      targetSelectors: [],
      title: 'Mix paint to match',
      eyebrow: 'Welcome',
      padding: 0,
      radius: 20,
      scrimAlpha: 0.52,
    },
    {
      id: 'mix-zone',
      targetSelectors: ['[data-tour-target="mix-zone"]'],
      title: 'Tap paint & blend',
      eyebrow: 'Try it live',
      padding: 6,
      radius: 20,
      scrimAlpha: 0.58,
    },
    {
      id: 'action-bar',
      targetSelectors: ['[data-tour-target="action-bar"]'],
      title: 'Halve, undo & submit',
      eyebrow: 'Try these buttons',
      padding: 6,
      radius: 22,
      scrimAlpha: 0.42,
    },
    {
      id: 'top-studio',
      targetSelectors: [
        '[data-tour-target="top-studio"]',
        '[data-tour-target="top-studio-menu"]',
      ],
      title: 'Modes, vibes & hints',
      eyebrow: 'Menu preview',
      padding: 6,
      radius: 20,
      scrimAlpha: 0.58,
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
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  let cardEl: HTMLDivElement | undefined = $state();
  let viewportW = $state(390);
  let viewportH = $state(844);
  let spotRect = $state<{ top: number; left: number; width: number; height: number } | null>(null);
  let cardTopPx = $state(12);

  const currentBeat = $derived(BEATS[stepIndex]);
  const isFirst = $derived(stepIndex === 0);
  const isLast = $derived(stepIndex === BEATS.length - 1);
  const droppedEnough = $derived(dabsAdded >= 2);

  function measureSpotlight() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    viewportW = window.innerWidth;
    viewportH = window.innerHeight;

    const beat = BEATS[stepIndex];
    if (beat.targetSelectors.length === 0) {
      spotRect = null;
      return;
    }

    const selector = beat.targetSelectors.join(', ');
    const nodes = document.querySelectorAll<HTMLElement>(selector);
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
    const cardH = cardEl?.offsetHeight ?? 186;
    const margin = 10;
    const minTop = 8;
    const maxTop = Math.max(minTop, viewportH - cardH - 10);

    const spaceAbove = spotTop - minTop - margin;
    const spaceBelow = viewportH - spotBottom - 10 - margin;

    if (currentBeat.id === 'top-studio') {
      if (spaceBelow >= cardH) {
        cardTopPx = Math.min(maxTop, spotBottom + margin);
      } else {
        cardTopPx = maxTop;
      }
      return;
    }

    if (currentBeat.id === 'action-bar') {
      if (spaceAbove >= cardH) {
        cardTopPx = Math.max(minTop, spotTop - cardH - margin);
      } else {
        cardTopPx = minTop;
      }
      return;
    }

    // Mix zone: anchor near the top so the center of the mixing slab + dollops stay uncovered & playable
    if (spaceAbove >= cardH) {
      cardTopPx = Math.max(minTop, spotTop - cardH - margin);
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
    if (settleTimer) clearTimeout(settleTimer);
    // Re-measure once popover open/close transitions finish (~180ms)
    settleTimer = setTimeout(() => {
      settleTimer = null;
      measureSpotlight();
    }, 190);
  }

  $effect(() => {
    // React to layoutKey changes (e.g., expanded TopBar dropdown or Color Inspector)
    void layoutKey;
    void doneNotice;
    if (isOpen && !isClosing) {
      untrack(() => {
        void syncLayout();
      });
    }
  });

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

  function goToStep(nextIndex: number) {
    stepIndex = nextIndex;
    onBeatChange?.(BEATS[nextIndex].id);
    void syncLayout();
  }

  function handleNext() {
    audioBridge.onButtonTap();
    if (isLast) {
      finishTour();
    } else {
      goToStep(stepIndex + 1);
    }
  }

  function handleBack() {
    if (isFirst) return;
    audioBridge.onButtonTap();
    goToStep(stepIndex - 1);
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
    onBeatChange?.(BEATS[0].id);
    void syncLayout();
    requestAnimationFrame(() => {
      isOpen = true;
    });
  });

  onDestroy(() => {
    if (closeTimer) clearTimeout(closeTimer);
    if (settleTimer) clearTimeout(settleTimer);
  });
</script>

<svelte:window onkeydown={handleWindowKeyDown} onresize={handleResize} />

<div
  class="pointer-events-none fixed inset-0 z-[65] transition-opacity duration-200"
  style="opacity: {isOpen ? 1 : 0};"
  role="dialog"
  aria-modal="false"
  aria-label="Splotch Studio Tour"
  data-tour-beat={currentBeat.id}
>
  {#if spotRect}
    <!-- Dynamic Visual Spotlight Ring (pointer-events-none so the cutout stays 100% interactive) -->
    <div
      aria-hidden="true"
      class="tour-spotlight-box pointer-events-none fixed z-10"
      style="
        top: {spotRect.top}px;
        left: {spotRect.left}px;
        width: {spotRect.width}px;
        height: {spotRect.height}px;
        border-radius: {currentBeat.radius}px;
        box-shadow: 0 0 0 9999px rgba(18, 16, 14, {currentBeat.scrimAlpha}), 0 0 0 2px rgba(252, 251, 248, 0.9);
      "
    ></div>

    <!-- 4 Perimeter Interaction Guards: block stray taps outside spotlight while keeping inside live -->
    <div
      aria-hidden="true"
      class="pointer-events-auto fixed left-0 right-0 top-0 z-10 bg-transparent"
      style="height: {Math.max(0, spotRect.top)}px;"
    ></div>
    <div
      aria-hidden="true"
      class="pointer-events-auto fixed bottom-0 left-0 right-0 z-10 bg-transparent"
      style="top: {Math.max(0, spotRect.top + spotRect.height)}px;"
    ></div>
    <div
      aria-hidden="true"
      class="pointer-events-auto fixed left-0 z-10 bg-transparent"
      style="top: {spotRect.top}px; height: {spotRect.height}px; width: {Math.max(0, spotRect.left)}px;"
    ></div>
    <div
      aria-hidden="true"
      class="pointer-events-auto fixed right-0 z-10 bg-transparent"
      style="top: {spotRect.top}px; height: {spotRect.height}px; left: {spotRect.left + spotRect.width}px;"
    ></div>
  {:else}
    <!-- Centered Welcome Scrim -->
    <div
      aria-hidden="true"
      class="pointer-events-auto fixed inset-0 z-10 bg-black/52 backdrop-blur-[2px]"
    ></div>
  {/if}

  {#if currentBeat.id === 'welcome'}
    <!-- Beat 1: Centered Ceramic Welcome Hero Card -->
    <div class="pointer-events-none relative z-20 flex h-full w-full items-center justify-center p-4">
      <div
        bind:this={cardEl}
        class="tactile-card pointer-events-auto relative w-full max-w-[360px] rounded-[26px] p-5 text-center"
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
            {currentBeat.title}
          </h2>

          <p class="mt-2 font-meta text-[13.5px] font-medium leading-relaxed opacity-80">
            Blend real paint colors by eye to match the target swatch. Play a fresh Daily color
            every day, or practice anytime in Endless.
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
    <!-- Beats 2–4: Auto-Positioned Interactive Spotlight Card -->
    <div
      class="pointer-events-none fixed left-1/2 z-30 w-[min(368px,calc(100vw-20px))] -translate-x-1/2 transition-[top] duration-200"
      style="top: {cardTopPx}px;"
    >
      <div
        bind:this={cardEl}
        class="tactile-card pointer-events-auto max-h-[calc(100dvh-20px)] overflow-y-auto rounded-[22px] p-3.5 sm:p-4"
      >
        <!-- Top Meta Row: Step Dots + Interactive Eyebrow + Skip -->
        <div class="flex items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <div class="flex shrink-0 items-center gap-1" aria-hidden="true">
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
            <span class="shrink-0 font-meta text-[10.5px] font-bold opacity-55 tabular-nums">
              {stepIndex + 1} / {BEATS.length}
            </span>
            <span
              class="truncate rounded-full px-2 py-0.5 font-meta text-[9.5px] font-extrabold uppercase tracking-[0.06em]"
              style="background-color: var(--studio-surface-muted); color: var(--studio-ink-muted);"
            >
              {currentBeat.eyebrow}
            </span>
          </div>

          <button
            type="button"
            class="press-pill shrink-0 rounded-full px-2 py-0.5 font-meta text-[12px] font-bold opacity-65"
            onclick={handleSkip}
          >
            Skip
          </button>
        </div>

        <!-- Beat Content -->
        <h2 class="mt-1.5 font-display text-[17px] font-black leading-tight tracking-[-0.015em]">
          {currentBeat.title}
        </h2>

        {#if currentBeat.id === 'mix-zone'}
          <p class="mt-1 font-meta text-[12.5px] font-medium leading-snug opacity-85">
            Tap colors below to drop paint, then swirl with your knife — or tap
            <strong>Auto-Mix</strong>. Hold <strong>Flat</strong> anytime to check the color
            without shine.
          </p>
          <div class="mt-2 flex flex-wrap items-center gap-1.5 font-meta text-[10.5px] font-bold">
            <span
              data-tour-check="drop"
              data-done={droppedEnough ? 'true' : 'false'}
              class="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 transition-colors duration-150"
              style={droppedEnough
                ? 'background-color: rgba(45, 106, 79, 0.16); border-color: rgba(45, 106, 79, 0.35); color: var(--studio-ink);'
                : 'background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);'}
            >
              {#if droppedEnough}<span class="text-emerald-600 dark:text-emerald-400">✓</span>{/if}
              <span>{droppedEnough ? 'Dropped paint' : 'Tap 2 colors'}</span>
            </span>
            <span
              data-tour-check="blend"
              data-done={didBlend ? 'true' : 'false'}
              class="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 transition-colors duration-150"
              style={didBlend
                ? 'background-color: rgba(45, 106, 79, 0.16); border-color: rgba(45, 106, 79, 0.35); color: var(--studio-ink);'
                : 'background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);'}
            >
              {#if didBlend}<span class="text-emerald-600 dark:text-emerald-400">✓</span>{/if}
              <span>{didBlend ? 'Blended' : 'Swirl / Auto-Mix'}</span>
            </span>
            <span
              data-tour-check="flat"
              data-done={didFlatCheck ? 'true' : 'false'}
              class="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 transition-colors duration-150"
              style={didFlatCheck
                ? 'background-color: rgba(45, 106, 79, 0.16); border-color: rgba(45, 106, 79, 0.35); color: var(--studio-ink);'
                : 'background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);'}
            >
              {#if didFlatCheck}<span class="text-emerald-600 dark:text-emerald-400">✓</span>{/if}
              <span>{didFlatCheck ? 'Peeked flat' : 'Hold Flat'}</span>
            </span>
          </div>
        {:else if currentBeat.id === 'action-bar'}
          <div class="mt-1.5 space-y-1.5">
            <div
              class="flex items-start gap-2 rounded-[13px] border px-2.5 py-2"
              style={didToss
                ? 'background-color: rgba(45, 106, 79, 0.12); border-color: rgba(45, 106, 79, 0.32);'
                : 'background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);'}
            >
              <span
                class="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-display text-[11px] font-extrabold whitespace-nowrap"
                style="background-color: var(--studio-surface); border-color: var(--studio-border);"
              >
                {#if didToss}<span class="text-emerald-600 dark:text-emerald-400">✓</span>{/if}
                <span>½ Toss Half</span>
              </span>
              <p class="font-meta text-[12px] font-medium leading-snug opacity-90">
                Need a gentler shift or more space? Slice half your blended paint away.
              </p>
            </div>

            <div
              class="flex items-start gap-2 rounded-[13px] border px-2.5 py-2"
              style={didUndo
                ? 'background-color: rgba(45, 106, 79, 0.12); border-color: rgba(45, 106, 79, 0.32);'
                : 'background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);'}
            >
              <span
                class="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-display text-[11px] font-extrabold whitespace-nowrap"
                style="background-color: var(--studio-surface); border-color: var(--studio-border);"
              >
                {#if didUndo}
                  <span class="text-emerald-600 dark:text-emerald-400">✓</span>
                {:else}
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
                {/if}
                <span>Hold Undo</span>
              </span>
              <p class="font-meta text-[12px] font-medium leading-snug opacity-90">
                Tap to step back one drop — or <strong>press &amp; hold</strong> to wipe the palette
                clean.
              </p>
            </div>

            {#if doneNotice}
              <p
                data-tour-done-notice="true"
                class="rounded-[10px] border px-2.5 py-1.5 font-meta text-[11.5px] font-bold"
                style="background-color: rgba(45, 106, 79, 0.14); border-color: rgba(45, 106, 79, 0.34);"
              >
                ✓ <strong>Done</strong> scores your real match once you finish the tour!
              </p>
            {/if}
          </div>
        {:else if currentBeat.id === 'top-studio'}
          <p class="mt-1 font-meta text-[12.5px] font-medium leading-snug opacity-85">
            Switch between <strong>Daily</strong>, <strong>Endless</strong> (Standard to Impossible),
            or open <strong>Vibes</strong> to mix colors from your own photos. Tap the target paint
            smear anytime for a quick color hint.
          </p>
          <p class="mt-1.5 font-meta text-[11px] font-semibold opacity-60">
            Your practice paint clears automatically when you start.
          </p>
        {/if}

        <!-- Footer Controls -->
        <div class="mt-3 flex items-center justify-between gap-2">
          <button
            type="button"
            class="tactile-btn h-9 rounded-full px-3.5 text-[13px]"
            onclick={handleBack}
          >
            Back
          </button>

          <button
            type="button"
            class="tactile-btn tactile-btn-primary h-9 flex-1 rounded-full px-4 text-[13.5px]"
            onclick={handleNext}
          >
            {isLast ? 'Start Mixing →' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  {/if}
</div>
