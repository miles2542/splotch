<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    formatDabCount,
    PIGMENT_BY_ID,
    type CoachingResult,
    type PigmentAmounts,
    type SolverResult,
  } from '../engine/color';
  import {
    buildChallengeUrl,
    countActivePigmentBeads,
    type ActiveTarget,
  } from '../lib/gameState';
  import {
    buildSpoilerFreeShareText,
    renderShareCardPng,
    type RenderedShareCard,
    type ShareCardInput,
  } from '../lib/shareCard';
  import { audioBridge } from '../lib/audioBridge';

  interface Props {
    target: ActiveTarget;
    mixHex: string;
    mixAmounts: Readonly<PigmentAmounts>;
    dabsUsed: number;
    closenessArc: readonly number[];
    coaching: CoachingResult;
    optimal: SolverResult;
    newlyUnlockedSwatch: boolean;
    playerName: string;
    returnFocusTo?: HTMLElement | null;
    onWatchOptimal: () => void;
    onPlayNext: () => void;
    onRemix: () => void;
    onClose: () => void;
    onNotify?: (message: string) => void;
  }

  let {
    target,
    mixHex,
    mixAmounts,
    dabsUsed,
    closenessArc,
    coaching,
    optimal,
    newlyUnlockedSwatch,
    playerName,
    returnFocusTo = null,
    onWatchOptimal,
    onPlayNext,
    onRemix,
    onClose,
    onNotify,
  }: Props = $props();

  let displayScore = $state(0);
  let copyFeedback = $state<string | null>(null);
  let challengeFeedback = $state<string | null>(null);
  let renderedCard = $state<RenderedShareCard | null>(null);
  let showCardModal = $state(false);
  let cardLoading = $state(true);

  let isOpen = $state(false);
  let isClosing = $state(false);
  let isDragging = $state(false);

  let sheetEl: HTMLDivElement | undefined = $state();
  let backdropEl: HTMLDivElement | undefined = $state();
  let scrollEl: HTMLDivElement | undefined = $state();

  let previousActiveEl: HTMLElement | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let challengeTimer: ReturnType<typeof setTimeout> | null = null;

  // Vaul-grade drag state (direct DOM transform mutation, never CSS variables)
  let dragPointerId: number | null = null;
  let pointerStartY = 0;
  let dragStartY = 0;
  let dragStartTime = 0;
  let lastY = 0;
  let lastTime = 0;
  let currentDy = 0;
  let startedOnHandle = false;
  let lastScrollTop = 0;
  let scrollHitTopMs = 0;

  const SCROLL_TOP_LOCKOUT_MS = 100;
  const VELOCITY_DISMISS_THRESHOLD = 0.11;

  const playerBeads = $derived(countActivePigmentBeads(mixAmounts));
  const optimalBeads = $derived(countActivePigmentBeads(optimal.amounts));

  const shareUrl = $derived(
    typeof window !== 'undefined'
      ? buildChallengeUrl(`${window.location.origin}${window.location.pathname}`, {
          hex: target.hex,
          by: playerName || undefined,
          score: coaching.score,
          dabs: dabsUsed,
        })
      : 'https://splotch.app',
  );

  const shareInput = $derived<ShareCardInput>({
    target,
    mixHex,
    score: coaching.score,
    deltaE: coaching.deltaE,
    tier: coaching.tier,
    dabsUsed,
    closenessArc,
    shareUrl,
    mixAmounts,
    quip: coaching.summary,
  });

  const challengeDelta = $derived(
    target.challenge && target.challenge.challengerScore !== null
      ? Math.round((coaching.score - target.challenge.challengerScore) * 10) / 10
      : null,
  );

  function axisLabel(axis: 'lightness' | 'chroma' | 'hue'): string {
    if (axis === 'lightness') return 'Value';
    if (axis === 'chroma') return 'Chroma';
    return 'Hue';
  }

  function prefersReducedMotion(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function cancelPendingClose() {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    isClosing = false;
  }

  function requestClose() {
    if (isClosing) return;
    isClosing = true;
    isOpen = false;
    isDragging = false;
    dragPointerId = null;
    if (sheetEl) sheetEl.style.transform = '';
    if (backdropEl) backdropEl.style.opacity = '';

    const exitMs = prefersReducedMotion() ? 170 : 220;
    closeTimer = setTimeout(() => {
      closeTimer = null;
      previousActiveEl?.focus?.();
      onClose();
    }, exitMs);
  }

  onMount(() => {
    if (typeof document !== 'undefined') {
      const active = document.activeElement as HTMLElement | null;
      previousActiveEl = returnFocusTo ?? (active && active !== document.body ? active : null);
    }

    requestAnimationFrame(() => {
      isOpen = true;
      sheetEl?.focus({ preventScroll: true });
    });

    const goal = coaching.score;
    let rafId: number | null = null;

    if (prefersReducedMotion()) {
      displayScore = goal;
    } else {
      const startMs = performance.now();
      const durationMs = 540;
      const tick = (now: number) => {
        const t = Math.min(1, (now - startMs) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        displayScore = goal * eased;
        if (t < 1) {
          rafId = requestAnimationFrame(tick);
        } else {
          displayScore = goal;
        }
      };
      rafId = requestAnimationFrame(tick);
    }

    void renderShareCardPng(shareInput).then((card) => {
      renderedCard = card;
      cardLoading = false;
    });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  });

  onDestroy(() => {
    if (closeTimer) clearTimeout(closeTimer);
    if (copyTimer) clearTimeout(copyTimer);
    if (challengeTimer) clearTimeout(challengeTimer);
  });

  function handleWindowKeyDown(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (showCardModal) {
        showCardModal = false;
      } else {
        requestClose();
      }
    }
  }

  function handleBodyScroll() {
    if (!scrollEl) return;
    const st = scrollEl.scrollTop;
    if (lastScrollTop > 0 && st <= 0) {
      scrollHitTopMs = performance.now();
    }
    lastScrollTop = st;
  }

  function handleSheetPointerDown(ev: PointerEvent) {
    if (showCardModal) return;
    // Multi-touch guard: ignore secondary touches while a pointer is tracked
    if (dragPointerId !== null) return;
    // Do not hijack taps on interactive buttons/links
    const targetEl = ev.target as HTMLElement | null;
    if (targetEl?.closest('button, a, input, textarea, select')) return;

    const onHandle = Boolean(targetEl?.closest('[data-sheet-handle]'));
    if (!onHandle && scrollEl) {
      if (scrollEl.scrollTop > 0) return;
      if (performance.now() - scrollHitTopMs < SCROLL_TOP_LOCKOUT_MS) return;
    }

    // Instant catch if user grabs the sheet mid-open or mid-close
    cancelPendingClose();
    isOpen = true;

    dragPointerId = ev.pointerId;
    startedOnHandle = onHandle;
    pointerStartY = ev.clientY;
    dragStartY = ev.clientY;
    dragStartTime = performance.now();
    lastY = ev.clientY;
    lastTime = dragStartTime;
    currentDy = 0;

    if (onHandle) {
      isDragging = true;
      sheetEl?.setPointerCapture?.(ev.pointerId);
    }
  }

  function handleSheetPointerMove(ev: PointerEvent) {
    if (dragPointerId !== ev.pointerId || !sheetEl) return;

    const rawDelta = ev.clientY - pointerStartY;

    if (!isDragging) {
      // Wait for intentional downward drag when starting inside scrollable content
      if (!startedOnHandle) {
        if (scrollEl && scrollEl.scrollTop > 0) {
          dragPointerId = null;
          return;
        }
        if (performance.now() - scrollHitTopMs < SCROLL_TOP_LOCKOUT_MS) {
          dragPointerId = null;
          return;
        }
        if (rawDelta < 7) {
          if (rawDelta < -6) dragPointerId = null;
          return;
        }
      }
      isDragging = true;
      dragStartY = ev.clientY;
      dragStartTime = performance.now();
      lastY = ev.clientY;
      lastTime = dragStartTime;
      sheetEl.setPointerCapture?.(ev.pointerId);
    }

    const dy = ev.clientY - dragStartY;
    currentDy = dy;
    lastY = ev.clientY;
    lastTime = performance.now();

    // Rubber-band damping on upward over-drag, 1:1 tracking downward
    const visualY = dy < 0 ? -Math.sqrt(Math.abs(dy)) * 3.5 : dy;
    sheetEl.style.transform = `translateY(${visualY.toFixed(1)}px)`;

    if (backdropEl && dy > 0) {
      const h = Math.max(240, sheetEl.getBoundingClientRect().height);
      const progress = Math.min(1, dy / (h * 0.85));
      backdropEl.style.opacity = String(Math.max(0.12, 1 - progress * 0.85));
    }
  }

  function handleSheetPointerEnd(ev: PointerEvent) {
    if (dragPointerId !== ev.pointerId) return;
    const wasDragging = isDragging;
    dragPointerId = null;
    startedOnHandle = false;

    if (!wasDragging) return;

    const now = performance.now();
    const totalDt = Math.max(1, now - dragStartTime);
    const overallVelocity = currentDy / totalDt;
    const recentDt = Math.max(1, now - lastTime);
    const recentVelocity = (ev.clientY - lastY) / recentDt;
    const velocity = Math.max(overallVelocity, recentVelocity);

    const sheetHeight = sheetEl?.getBoundingClientRect().height ?? 480;
    const dismissThreshold = Math.min(140, sheetHeight * 0.28);

    isDragging = false;

    if (currentDy >= dismissThreshold || (currentDy > 18 && velocity > VELOCITY_DISMISS_THRESHOLD)) {
      requestClose();
    } else {
      // Snap cleanly back to resting 0px
      if (sheetEl) sheetEl.style.transform = '';
      if (backdropEl) backdropEl.style.opacity = '';
    }
  }

  async function copyTextSafe(text: string): Promise<boolean> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }

  async function handleCopyResult() {
    audioBridge.onButtonTap();
    const text = buildSpoilerFreeShareText(shareInput);
    const ok = await copyTextSafe(text);
    copyFeedback = ok ? 'Copied!' : 'Copy failed';
    if (ok) onNotify?.('Copied!');
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copyFeedback = null;
    }, 1800);
  }

  async function handleShareCard() {
    audioBridge.onButtonTap();
    let card = renderedCard;
    if (!card) {
      cardLoading = true;
      card = await renderShareCardPng(shareInput);
      renderedCard = card;
      cardLoading = false;
    }
    if (!card) {
      showCardModal = true;
      return;
    }
    const text = buildSpoilerFreeShareText(shareInput);
    if (
      card.file &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      let canShareFiles = false;
      try {
        canShareFiles =
          typeof navigator.canShare === 'function' &&
          navigator.canShare({ files: [card.file] });
      } catch {
        canShareFiles = false;
      }
      if (canShareFiles) {
        try {
          await navigator.share({
            files: [card.file],
            title: `Splotch · ${target.colorName}`,
            text,
          });
          return;
        } catch (err) {
          if ((err as DOMException)?.name === 'AbortError') return;
        }
      }
    }
    showCardModal = true;
  }

  async function handleChallengeFriend() {
    audioBridge.onButtonTap();
    const msg = `Can you beat my ${coaching.score.toFixed(1)}% match on ${target.colorName}?\n${shareUrl}`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Splotch Challenge · ${target.colorName}`,
          text: msg,
        });
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return;
      }
    }
    const ok = await copyTextSafe(msg);
    challengeFeedback = ok ? 'Link copied!' : 'Copy failed';
    if (ok) onNotify?.('Copied!');
    if (challengeTimer) clearTimeout(challengeTimer);
    challengeTimer = setTimeout(() => {
      challengeFeedback = null;
    }, 1800);
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<div class="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
  <!-- Backdrop -->
  <div
    bind:this={backdropEl}
    data-open={isOpen ? 'true' : 'false'}
    class="studio-backdrop fixed inset-0 bg-black/42 backdrop-blur-[2px]"
    aria-hidden="true"
    onclick={requestClose}
  ></div>

  <!-- Vaul-inspired Sheet -->
  <div
    bind:this={sheetEl}
    role="dialog"
    aria-modal="true"
    aria-label="Round Breakdown"
    tabindex="-1"
    data-open={isOpen ? 'true' : 'false'}
    data-closing={isClosing ? 'true' : 'false'}
    data-dragging={isDragging ? 'true' : 'false'}
    class="tactile-sheet studio-sheet relative z-10 flex max-h-[92dvh] w-full max-w-[436px] flex-col overflow-hidden rounded-t-[26px] sm:rounded-[26px]"
    onpointerdown={handleSheetPointerDown}
    onpointermove={handleSheetPointerMove}
    onpointerup={handleSheetPointerEnd}
    onpointercancel={handleSheetPointerEnd}
    onlostpointercapture={handleSheetPointerEnd}
  >
    <!-- Tactile Drag Handle (>=44px vertical touch zone) -->
    <div
      data-sheet-handle
      class="flex h-7 shrink-0 cursor-grab items-center justify-center pt-1.5 active:cursor-grabbing"
      style="touch-action: none;"
    >
      <span
        class="hit-target-44 block h-1 w-10 rounded-full opacity-30"
        style="background-color: var(--studio-ink);"
      ></span>
    </div>

    <div
      bind:this={scrollEl}
      onscroll={handleBodyScroll}
      class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-3"
    >
      <div class="flex items-start justify-between gap-2" data-sheet-handle>
        <div class="min-w-0">
          <div class="font-meta text-[10.5px] font-bold uppercase tracking-[0.07em] opacity-60 tabular-nums">
            {target.mode === 'daily' && target.dailyNumber
              ? `Daily #${target.dailyNumber}`
              : target.mode === 'challenge'
                ? 'Friend Challenge'
                : 'Endless Studio'}
          </div>
          <h2 class="truncate font-display text-[22px] font-black leading-tight tracking-[-0.015em]">
            {target.colorName}
          </h2>
        </div>

        <button
          type="button"
          class="tactile-btn hit-target-44 h-8 w-8 shrink-0 rounded-full p-0 text-sm"
          aria-label="Close breakdown"
          onclick={() => {
            audioBridge.onButtonTap();
            requestClose();
          }}
        >
          <span class="translate-y-[-0.5px]">✕</span>
        </button>
      </div>

      <!-- Touching-Edge Split Swatch Reveal (ZERO divider line, neutral mat surround, concentric radii) -->
      <div
        class="mt-2.5 rounded-[18px] p-2"
        style="background-color: var(--island-mat); border: 1px solid var(--studio-hairline);"
      >
        <div
          class="relative grid h-[112px] w-full grid-cols-2 overflow-hidden rounded-[11px] border"
          style="border-color: var(--studio-border);"
        >
          <div class="relative h-full w-full" style="background-color: {target.hex};">
            <span
              class="absolute left-2 top-2 rounded-full border px-2 py-0.5 font-meta text-[10px] font-bold uppercase tracking-[0.06em]"
              style="background-color: rgba(252,251,248,0.88); color: #2B2723; border-color: rgba(58,50,42,0.18);"
            >
              Target
            </span>
          </div>
          <div class="relative h-full w-full" style="background-color: {mixHex};">
            <span
              class="absolute right-2 top-2 rounded-full border px-2 py-0.5 font-meta text-[10px] font-bold uppercase tracking-[0.06em]"
              style="background-color: rgba(252,251,248,0.88); color: #2B2723; border-color: rgba(58,50,42,0.18);"
            >
              Yours
            </span>
          </div>
        </div>
      </div>

      <!-- Score, ΔE00 & Tier Stamp -->
      <div class="mt-3 flex items-center justify-between gap-3">
        <div>
          <div class="flex items-baseline gap-2">
            <span class="min-w-[104px] font-display text-[36px] font-black leading-none tracking-[-0.02em] tabular-nums">
              {displayScore.toFixed(1)}%
            </span>
            <span class="font-meta text-xs font-bold opacity-60 tabular-nums">
              ΔE00 {coaching.deltaE.toFixed(1)}
            </span>
          </div>
          {#if newlyUnlockedSwatch}
            <div class="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-600/15 px-2 py-0.5 font-meta text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
              ★ Unlocked in Swatchbook
            </div>
          {/if}
        </div>

        <div
          class="animate-stamp-pop rounded-[12px] border px-3 py-1.5 font-display text-[13px] font-black uppercase tracking-[0.06em]"
          style="background-color: var(--studio-surface-muted); border-color: var(--studio-border);"
        >
          {coaching.tier}
        </div>
      </div>

      {#if target.challenge && challengeDelta !== null}
        <div
          class="mt-2.5 rounded-[12px] border px-3 py-2 text-xs font-semibold tabular-nums"
          style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
        >
          {#if challengeDelta > 0}
            You beat <strong>{target.challenge.challengerName}</strong> by
            <strong>+{challengeDelta.toFixed(1)}%</strong>!
          {:else if challengeDelta < 0}
            <strong>{target.challenge.challengerName}</strong> edged ahead by
            <strong>{Math.abs(challengeDelta).toFixed(1)}%</strong> ({target.challenge.challengerScore?.toFixed(1)}%).
          {:else}
            Dead tie with <strong>{target.challenge.challengerName}</strong> at {coaching.score.toFixed(1)}%!
          {/if}
        </div>
      {/if}

      <!-- Painter-Voiced Studio Quip & OKLCH Artist Coaching -->
      <div
        class="mt-3 rounded-[16px] border p-3"
        style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
      >
        <div class="mb-1.5 font-display text-[10.5px] font-extrabold uppercase tracking-[0.08em] opacity-60">
          Studio Eye Coaching
        </div>
        {#if coaching.summary}
          <p class="font-display text-[13.5px] font-extrabold leading-snug tracking-[-0.005em]">
            {coaching.summary}
          </p>
        {/if}
        {#if coaching.score < 99.5 && coaching.callouts.length > 0}
          <ul
            class="space-y-1.5 {coaching.summary ? 'mt-2.5 border-t pt-2.5' : ''}"
            style="border-color: var(--studio-hairline);"
          >
            {#each coaching.callouts as callout (callout.axis)}
              <li class="flex items-start gap-2 text-[12.5px] leading-snug">
                <span
                  class="mt-0.5 shrink-0 rounded-md border px-1.5 py-0.5 font-meta text-[10px] font-bold uppercase tracking-[0.04em]"
                  style="border-color: var(--studio-hairline); background-color: var(--studio-surface);"
                >
                  {axisLabel(callout.axis)}
                </span>
                <span class="font-medium">{callout.message}</span>
              </li>
            {/each}
          </ul>
        {:else if !coaching.summary}
          <p class="text-[13px] font-medium opacity-80">
            Very close — only subtle micro-adjustments separate your mix from the target.
          </p>
        {/if}
      </div>

      <!-- Your Mix vs. Studio Optimal -->
      <div
        class="mt-2.5 rounded-[16px] border p-3"
        style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="min-w-0 font-display text-[10.5px] font-extrabold uppercase tracking-[0.08em] opacity-65">
            Your Mix vs. Studio Optimal
          </span>
          <button
            type="button"
            class="tactile-btn hit-target-44 h-7.5 shrink-0 whitespace-nowrap rounded-full px-3 text-[11.5px]"
            onclick={() => {
              audioBridge.onButtonTap();
              onWatchOptimal();
            }}
          >
            <span class="translate-x-[0.5px] text-[9px]">▶</span>
            <span>Watch Optimal</span>
          </button>
        </div>

        <div class="mt-2.5 space-y-2">
          <div class="flex items-center gap-2">
            <span class="w-14 shrink-0 font-meta text-[11px] font-bold opacity-65">Yours</span>
            <div class="flex flex-wrap items-center gap-1.5">
              {#each playerBeads as item (item.pigmentId)}
                {@const pig = PIGMENT_BY_ID[item.pigmentId]}
                <span
                  class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums"
                  style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
                >
                  <span
                    class="h-3 w-3 rounded-full border border-black/25"
                    style="background-color: {pig.hex};"
                  ></span>
                  <span>{formatDabCount(item.amount)}</span>
                </span>
              {/each}
            </div>
          </div>

          <div class="flex items-center gap-2">
            <span class="w-14 shrink-0 font-meta text-[11px] font-bold opacity-65">
              Optimal
            </span>
            <div class="flex flex-wrap items-center gap-1.5">
              {#each optimalBeads as item (item.pigmentId)}
                {@const pig = PIGMENT_BY_ID[item.pigmentId]}
                <span
                  class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums"
                  style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
                >
                  <span
                    class="h-3 w-3 rounded-full border border-black/25"
                    style="background-color: {pig.hex};"
                  ></span>
                  <span>{formatDabCount(item.amount)}</span>
                </span>
              {/each}
              <span class="font-meta text-[10.5px] font-semibold opacity-60 tabular-nums">
                ({optimal.score.toFixed(1)}%)
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Dual Share Row + Challenge Friend -->
      <div class="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          class="tactile-btn h-10 min-w-0 whitespace-nowrap rounded-full px-3 text-[13px]"
          onclick={handleCopyResult}
        >
          <span class="min-w-[80px] text-center">{copyFeedback ?? 'Copy Result'}</span>
        </button>
        <button
          type="button"
          class="tactile-btn h-10 min-w-0 whitespace-nowrap rounded-full px-3 text-[13px]"
          onclick={handleShareCard}
        >
          <span class="min-w-[80px] text-center">{cardLoading ? 'Preparing…' : 'Share Card'}</span>
        </button>
      </div>

      <button
        type="button"
        class="tactile-btn mt-2 h-10 w-full whitespace-nowrap rounded-full px-3 text-[13px]"
        onclick={handleChallengeFriend}
      >
        {challengeFeedback ?? 'Challenge a Friend with This Color'}
      </button>
    </div>

    <!-- Pinned Next Round CTA (always visible without scrolling on 375x667) -->
    <div
      class="shrink-0 border-t px-4 pt-3"
      style="border-color: var(--studio-hairline); background-color: var(--studio-surface); padding-bottom: max(12px, env(safe-area-inset-bottom));"
    >
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="tactile-btn h-11 flex-1 rounded-full px-3 text-[14px]"
          onclick={() => {
            audioBridge.onButtonTap();
            onRemix();
          }}
        >
          {target.mode === 'daily' ? 'Remix Daily' : 'Remix'}
        </button>
        <button
          type="button"
          class="tactile-btn tactile-btn-primary h-11 flex-[1.4] rounded-full px-4 text-[15px]"
          onclick={() => {
            audioBridge.onButtonTap();
            onPlayNext();
          }}
        >
          {target.mode === 'daily' ? 'Play Endless →' : 'Next Color →'}
        </button>
      </div>
    </div>
  </div>
</div>

<!-- In-Modal Visual Polaroid Fallback ("Press & hold to save") -->
{#if showCardModal && renderedCard}
  <div class="fixed inset-0 z-[60] flex items-center justify-center p-4">
    <button
      type="button"
      aria-label="Close share card"
      class="fixed inset-0 bg-black/70 backdrop-blur-xs"
      onclick={() => (showCardModal = false)}
    ></button>
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Save Visual Share Card"
      class="tactile-card relative z-10 flex max-h-[90dvh] w-full max-w-[360px] flex-col items-center rounded-[24px] p-4"
    >
      <div class="mb-2 flex w-full items-center justify-between">
        <span class="font-display text-sm font-extrabold">Polaroid Share Card</span>
        <button
          type="button"
          class="tactile-btn hit-target-44 h-8 w-8 rounded-full p-0 text-xs"
          aria-label="Close share card"
          onclick={() => (showCardModal = false)}
        >
          <span class="translate-y-[-0.5px]">✕</span>
        </button>
      </div>
      <img
        src={renderedCard.dataUrl}
        alt="Splotch match card for {target.colorName}"
        class="max-h-[62dvh] w-auto rounded-[16px] border object-contain"
        style="border-color: var(--studio-hairline); user-select: auto; -webkit-user-select: auto; -webkit-touch-callout: default;"
      />
      <p class="mt-2.5 text-center font-meta text-xs font-semibold opacity-75">
        Press &amp; hold image to save to Photos
      </p>
      <a
        href={renderedCard.dataUrl}
        download="splotch-{target.colorName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png"
        class="tactile-btn tactile-btn-primary mt-2.5 h-10 w-full rounded-full text-sm no-underline"
      >
        Download PNG
      </a>
    </div>
  </div>
{/if}
