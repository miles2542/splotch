<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    formatDabCount,
    PIGMENT_BY_ID,
    STUDIO_VIBE_BY_ID,
    type CoachingAxis,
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
    type ShareCardTheme,
  } from '../lib/shareCard';
  import { audioBridge } from '../lib/audioBridge';
  import LearnCoachView from './LearnCoachView.svelte';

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
    theme?: ShareCardTheme;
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
    theme = 'light',
    returnFocusTo = null,
    onWatchOptimal,
    onPlayNext,
    onRemix,
    onClose,
    onNotify,
  }: Props = $props();

  let displayScore = $state(0);
  let activeView = $state<'results' | 'learn'>('results');
  let copyFeedback = $state<string | null>(null);
  let challengeFeedback = $state<string | null>(null);
  let copiedHexSide = $state<'target' | 'yours' | null>(null);
  let renderedCard = $state<RenderedShareCard | null>(null);
  let showCardModal = $state(false);
  let cardLoading = $state(true);

  let isOpen = $state(false);
  let isClosing = $state(false);
  let isDragging = $state(false);

  let sheetEl: HTMLDivElement | undefined = $state();
  let backdropEl: HTMLDivElement | undefined = $state();
  let scrollEl: HTMLDivElement | undefined = $state();
  let learnScrollEl: HTMLDivElement | undefined = $state();

  function activeScrollContainer(): HTMLDivElement | undefined {
    return activeView === 'learn' ? learnScrollEl : scrollEl;
  }

  let previousActiveEl: HTMLElement | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let challengeTimer: ReturnType<typeof setTimeout> | null = null;
  let hexCopyTimer: ReturnType<typeof setTimeout> | null = null;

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
  const formattedDabsUsed = $derived(formatDabCount(dabsUsed));
  const targetHexUpper = $derived(target.hex.toUpperCase());
  const mixHexUpper = $derived(mixHex.toUpperCase());

  const studioStamp = $derived.by(() => {
    if (coaching.score >= 99.5 || coaching.deltaE <= 0.5) {
      return { label: 'PERFECT', tier: 'perfect' as const };
    }
    if (coaching.score >= 95.0 || coaching.deltaE <= 1.5) {
      return { label: 'MASTER EYE', tier: 'master' as const };
    }
    if (coaching.score >= 86.0 || coaching.deltaE <= 3.5) {
      return { label: 'GREAT EYE', tier: 'great' as const };
    }
    if (coaching.score >= 70.0) {
      return { label: 'CLOSE MATCH', tier: 'close' as const };
    }
    return { label: 'WARMING UP', tier: 'warm' as const };
  });

  const modePillLabel = $derived.by(() => {
    if (target.mode === 'daily' && target.dailyNumber) {
      return `Daily #${target.dailyNumber}`;
    }
    if (target.mode === 'challenge') return 'Challenge';
    if (target.mode === 'custom') return 'Custom Mix';
    const tierLabel =
      target.difficulty === 'hard'
        ? 'Hard'
        : target.difficulty === 'impossible'
          ? 'Impossible'
          : null;
    if (target.vibe && target.vibe !== 'all') {
      const vibeLabel = STUDIO_VIBE_BY_ID[target.vibe].label;
      return tierLabel ? `${vibeLabel} · ${tierLabel}` : vibeLabel;
    }
    return tierLabel ? `Endless · ${tierLabel}` : 'Endless';
  });

  const shareUrl = $derived(
    typeof window !== 'undefined'
      ? buildChallengeUrl(`${window.location.origin}/`, {
          hex: target.hex,
          by: playerName || undefined,
          score: coaching.score,
          dabs: dabsUsed,
        })
      : 'https://splotch.weecee.dpdns.org/',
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
    theme,
  });

  const challengeDelta = $derived(
    target.challenge && target.challenge.challengerScore !== null
      ? Math.round((coaching.score - target.challenge.challengerScore) * 10) / 10
      : null,
  );

  function axisMeta(axis: CoachingAxis): { label: string; cue: string } {
    if (axis === 'lightness') {
      return {
        label: 'Value',
        cue: coaching.deltas.dL < 0 ? '↑' : '↓',
      };
    }
    if (axis === 'chroma') {
      return {
        label: 'Chroma',
        cue: coaching.deltas.dC < 0 ? '↗' : '↘',
      };
    }
    return {
      label: 'Hue',
      cue: coaching.deltas.dHDeg < 0 ? '↻' : '↺',
    };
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
    if (hexCopyTimer) clearTimeout(hexCopyTimer);
  });

  function handleWindowKeyDown(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (showCardModal) {
        showCardModal = false;
      } else if (activeView === 'learn') {
        activeView = 'results';
      } else {
        requestClose();
      }
    }
  }

  function handleBodyScroll() {
    const scroller = activeScrollContainer();
    if (!scroller) return;
    const st = scroller.scrollTop;
    if (lastScrollTop > 0 && st <= 0) {
      scrollHitTopMs = performance.now();
    }
    lastScrollTop = st;
  }

  function handleSheetPointerDown(ev: PointerEvent) {
    if (showCardModal) return;
    if (dragPointerId !== null) return;
    const targetEl = ev.target as HTMLElement | null;
    if (targetEl?.closest('button, a, input, textarea, select')) return;

    const scroller = activeScrollContainer();
    const onHandle = Boolean(targetEl?.closest('[data-sheet-handle]'));
    if (!onHandle && scroller) {
      if (scroller.scrollTop > 0) return;
      if (performance.now() - scrollHitTopMs < SCROLL_TOP_LOCKOUT_MS) return;
    }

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
      try {
        sheetEl?.setPointerCapture?.(ev.pointerId);
      } catch {
        // Ignore iOS Safari setPointerCapture errors on rapidly canceled touches.
      }
    }
  }

  function handleSheetPointerMove(ev: PointerEvent) {
    if (dragPointerId !== ev.pointerId || !sheetEl) return;

    const rawDelta = ev.clientY - pointerStartY;

    if (!isDragging) {
      if (!startedOnHandle) {
        const scroller = activeScrollContainer();
        if (scroller && scroller.scrollTop > 0) {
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
      try {
        sheetEl.setPointerCapture?.(ev.pointerId);
      } catch {
        // Ignore iOS Safari setPointerCapture errors on rapidly canceled touches.
      }
    }

    const dy = ev.clientY - dragStartY;
    currentDy = dy;
    lastY = ev.clientY;
    lastTime = performance.now();

    const visualY = dy < 0 ? -Math.sqrt(Math.abs(dy)) * 3.5 : dy;
    sheetEl.style.transform = `translateY(${visualY.toFixed(1)}px)`;

    if (backdropEl && dy > 0) {
      const h = Math.max(240, sheetEl.getBoundingClientRect().height);
      const progress = Math.min(1, dy / (h * 0.85));
      backdropEl.style.opacity = String(Math.max(0.12, 1 - progress * 0.85));
    }
  }

  function resetSheetDrag() {
    if (dragPointerId === null && !isDragging) return;
    dragPointerId = null;
    startedOnHandle = false;
    isDragging = false;
    currentDy = 0;
    if (sheetEl) sheetEl.style.transform = '';
    if (backdropEl) backdropEl.style.opacity = '';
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
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }

  async function handleCopyHex(side: 'target' | 'yours') {
    audioBridge.onButtonTap();
    const hex = side === 'target' ? targetHexUpper : mixHexUpper;
    const ok = await copyTextSafe(hex);
    if (ok) {
      copiedHexSide = side;
      onNotify?.(`Copied ${hex}`);
      if (hexCopyTimer) clearTimeout(hexCopyTimer);
      hexCopyTimer = setTimeout(() => {
        copiedHexSide = null;
      }, 1500);
    }
  }

  async function handleCopyResult() {
    audioBridge.onButtonTap();
    const text = buildSpoilerFreeShareText(shareInput);
    const ok = await copyTextSafe(text);
    copyFeedback = ok ? 'Copied!' : 'Failed';
    if (ok) onNotify?.('Copied result!');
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
    const prompt = `Can you beat my ${coaching.score.toFixed(1)}% match on ${target.colorName}?`;
    const copyMsg = `${prompt}\n${shareUrl}`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Splotch Challenge · ${target.colorName}`,
          text: prompt,
          url: shareUrl,
        });
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return;
      }
    }
    const ok = await copyTextSafe(copyMsg);
    challengeFeedback = ok ? 'Copied!' : 'Failed';
    if (ok) onNotify?.('Challenge link copied!');
    if (challengeTimer) clearTimeout(challengeTimer);
    challengeTimer = setTimeout(() => {
      challengeFeedback = null;
    }, 1800);
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} onblur={resetSheetDrag} />

<div class="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
  <!-- Backdrop -->
  <div
    bind:this={backdropEl}
    data-open={isOpen ? 'true' : 'false'}
    class="studio-backdrop fixed inset-0 bg-black/42 backdrop-blur-[2px]"
    aria-hidden="true"
    onclick={requestClose}
  ></div>

  <!-- Warm Ceramic Gallery Critique Sheet -->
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
      class="flex h-6 shrink-0 cursor-grab items-center justify-center pt-1.5 active:cursor-grabbing"
      style="touch-action: none;"
    >
      <span
        class="hit-target-44 block h-1 w-10 rounded-full opacity-25"
        style="background-color: var(--studio-ink);"
      ></span>
    </div>

    {#if activeView === 'learn'}
      <LearnCoachView
        {target}
        {mixHex}
        {mixAmounts}
        {optimal}
        initialScore={coaching.score}
        initialDeltaE={coaching.deltaE}
        onBack={() => {
          activeView = 'results';
          lastScrollTop = 0;
          if (scrollEl) scrollEl.scrollTop = 0;
        }}
        onClose={requestClose}
        onScrollContainerChange={(el) => {
          learnScrollEl = el;
          lastScrollTop = 0;
        }}
        onBodyScroll={handleBodyScroll}
      />
    {:else}
    <!-- Scrollable Critique Body -->
    <div
      bind:this={scrollEl}
      onscroll={handleBodyScroll}
      class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-3.5"
    >
      <!-- 1. Compact Studio Header (stacked eyebrow keeps full color name legible on narrow phones) -->
      <div class="flex items-start justify-between gap-2" data-sheet-handle>
        <div class="min-w-0 flex-1">
          <span
            class="inline-block max-w-full truncate rounded-full border px-2 py-0.5 font-meta text-[9.5px] font-bold uppercase tracking-[0.06em] tabular-nums"
            style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline); color: var(--studio-ink-muted);"
          >
            {modePillLabel}
          </span>
          <h2 class="mt-0.5 truncate font-display text-[20px] font-black leading-tight tracking-[-0.015em] sm:text-[21px]">
            {target.colorName}
          </h2>
        </div>

        <div class="flex shrink-0 items-center gap-1.5 pt-0.5">
          <button
            type="button"
            data-testid="learn-open-btn"
            class="tactile-btn hit-target-44 h-8 shrink-0 whitespace-nowrap rounded-full px-2.5 text-[11.5px]"
            aria-label="Open Mix Coach"
            onclick={() => {
              audioBridge.onButtonTap();
              activeView = 'learn';
              lastScrollTop = 0;
            }}
          >
            <svg
              class="h-3.5 w-3.5 shrink-0 opacity-80"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
            </svg>
            <span>Learn</span>
          </button>

          <button
            type="button"
            class="tactile-btn hit-target-44 h-8 w-8 shrink-0 rounded-full p-0 text-xs"
            aria-label="Close breakdown"
            onclick={() => {
              audioBridge.onButtonTap();
              requestClose();
            }}
          >
            <span class="translate-y-[-0.5px]">✕</span>
          </button>
        </div>
      </div>

      <!-- 2. Zero-Gap Gallery Split-Swatch Hero (target backing prevents subpixel pinch-zoom seams) -->
      <div
        class="mt-3 rounded-[20px] p-2"
        style="background-color: var(--island-mat); border: 1px solid var(--studio-hairline);"
      >
        <div
          class="relative h-[126px] w-full overflow-hidden rounded-[13px] border sm:h-[134px]"
          style="border-color: var(--studio-border); background-color: {targetHexUpper};"
        >
          <!-- TARGET Half (full-width backing underneath) -->
          <span
            class="swatch-hex-pill pointer-events-none absolute left-2 top-2 z-10 rounded-full px-2 py-0.5 font-meta text-[9.5px] font-extrabold uppercase tracking-[0.07em]"
          >
            Target
          </span>
          <button
            type="button"
            class="swatch-hex-pill press-pill absolute bottom-2 left-2 z-10 inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-meta text-[10.5px] font-bold tracking-[0.03em] tabular-nums"
            aria-label="Copy target hex {targetHexUpper}"
            title="Tap to copy {targetHexUpper}"
            onclick={() => handleCopyHex('target')}
          >
            <span>{copiedHexSide === 'target' ? 'Copied' : targetHexUpper}</span>
          </button>

          <!-- YOURS Half (zero border/gap against TARGET, immune to subpixel zoom hairlines) -->
          <div
            class="absolute inset-y-0 right-0 w-1/2"
            style="background-color: {mixHexUpper};"
          >
            <span
              class="swatch-hex-pill pointer-events-none absolute right-2 top-2 rounded-full px-2 py-0.5 font-meta text-[9.5px] font-extrabold uppercase tracking-[0.07em]"
            >
              Yours
            </span>
            <button
              type="button"
              class="swatch-hex-pill press-pill absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-meta text-[10.5px] font-bold tracking-[0.03em] tabular-nums"
              aria-label="Copy your mix hex {mixHexUpper}"
              title="Tap to copy {mixHexUpper}"
              onclick={() => handleCopyHex('yours')}
            >
              <span>{copiedHexSide === 'yours' ? 'Copied' : mixHexUpper}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 3. Monumental Score + Studio Tier Stamp + Quiet Metadata -->
      <div class="mt-3.5 flex items-center justify-between gap-3">
        <div class="min-w-0">
          <div class="font-display text-[40px] font-black leading-[0.95] tracking-[-0.03em] tabular-nums">
            {displayScore.toFixed(1)}<span class="text-[26px] opacity-75">%</span>
          </div>
          <div class="mt-1.5 flex flex-wrap items-center gap-1.5 font-meta text-[11px] font-semibold tabular-nums">
            <span
              class="rounded-full border px-2 py-0.5"
              style="border-color: var(--studio-hairline); color: var(--studio-ink-muted);"
            >
              ΔE00 {coaching.deltaE.toFixed(1)}
            </span>
            <span
              class="rounded-full border px-2 py-0.5"
              style="border-color: var(--studio-hairline); color: var(--studio-ink-muted);"
            >
              {formattedDabsUsed} {formattedDabsUsed === '1' ? 'dab' : 'dabs'}
            </span>
            {#if newlyUnlockedSwatch}
              <span class="inline-flex items-center gap-0.5 rounded-full bg-emerald-600/15 px-2 py-0.5 font-bold text-emerald-700 dark:text-emerald-300">
                ★ Swatchbook
              </span>
            {/if}
          </div>
        </div>

        <div
          data-tier={studioStamp.tier}
          class="gallery-stamp animate-stamp-pop shrink-0 px-3 py-1.5 font-display text-[12px] font-black uppercase tracking-[0.08em]"
        >
          {studioStamp.label}
        </div>
      </div>

      {#if target.challenge && challengeDelta !== null}
        <div
          class="mt-3 rounded-[12px] border px-3 py-2 text-[12px] font-semibold tabular-nums"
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

      <!-- Painter-Voiced Editorial Studio Note (the emotional punchline) -->
      {#if coaching.summary}
        <p class="studio-quip-note mt-3.5 font-display text-[14px] font-bold leading-snug tracking-[-0.005em]">
          {coaching.summary}
        </p>
      {/if}

      <!-- 4. Scannable OKLCH Eye Coaching Pills (when < 99.5%) -->
      {#if coaching.score < 99.5 && coaching.callouts.length > 0}
        <div class="mt-3 flex flex-col gap-1.5">
          {#each coaching.callouts as callout (callout.axis)}
            {@const meta = axisMeta(callout.axis)}
            <div
              class="flex items-start gap-2 rounded-[13px] border px-2.5 py-2 text-[12px] leading-snug"
              style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
            >
              <span
                class="mt-[1px] inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-meta text-[10px] font-extrabold uppercase tracking-[0.05em]"
                style="background-color: var(--studio-surface); border-color: var(--studio-hairline); color: var(--studio-ink);"
              >
                <span aria-hidden="true">{meta.cue}</span>
                <span>{meta.label}</span>
              </span>
              <span class="min-w-0 font-medium opacity-90">{callout.message}</span>
            </div>
          {/each}
        </div>
      {/if}

      <!-- 5. Studio Recipe Diff (Your Mix vs Studio Optimal + Watch Optimal) -->
      <div
        class="mt-3.5 overflow-hidden rounded-[16px] border"
        style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
      >
        <!-- Your Mix Row -->
        <div class="px-3 py-2.5">
          <div class="flex items-center justify-between gap-2">
            <span
              class="font-meta text-[10.5px] font-bold uppercase tracking-[0.07em]"
              style="color: var(--studio-ink-muted);"
            >
              Your Mix
            </span>
            <span
              class="font-meta text-[11px] font-bold tabular-nums"
              style="color: var(--studio-ink-muted);"
            >
              {coaching.score.toFixed(1)}%
            </span>
          </div>
          <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
            {#if playerBeads.length > 0}
              {#each playerBeads as item (item.pigmentId)}
                {@const pig = PIGMENT_BY_ID[item.pigmentId]}
                <span
                  title="{pig.name} ({formatDabCount(item.amount)})"
                  class="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-meta text-[11.5px] font-bold tabular-nums"
                  style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
                >
                  <span
                    class="h-3 w-3 shrink-0 rounded-full border border-black/20 shadow-[inset_0_1px_1px_rgba(255,255,255,0.4)]"
                    style="background-color: {pig.hex};"
                  ></span>
                  <span>{formatDabCount(item.amount)}</span>
                </span>
              {/each}
            {:else}
              <span
                class="font-meta text-[11.5px] font-semibold"
                style="color: var(--studio-ink-muted);"
              >
                Completed in {formattedDabsUsed} {formattedDabsUsed === '1' ? 'dab' : 'dabs'}
              </span>
            {/if}
          </div>
        </div>

        <!-- Studio Optimal Row -->
        <div
          class="border-t px-3 py-2.5"
          style="border-color: var(--studio-hairline); background-color: color-mix(in srgb, var(--studio-surface-muted) 42%, var(--studio-surface));"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span
                class="whitespace-nowrap font-meta text-[10.5px] font-bold uppercase tracking-[0.07em]"
                style="color: var(--studio-ink-muted);"
              >
                Studio Optimal
              </span>
              <span
                class="whitespace-nowrap font-meta text-[11px] font-bold tabular-nums"
                style="color: var(--studio-ink-muted);"
              >
                · {optimal.score.toFixed(1)}%
              </span>
            </div>

            <button
              type="button"
              class="tactile-btn hit-target-44 h-7.5 shrink-0 whitespace-nowrap rounded-full px-3 text-[11.5px]"
              aria-label="Watch optimal pigment mix replay"
              onclick={() => {
                audioBridge.onButtonTap();
                onWatchOptimal();
              }}
            >
              <span class="translate-x-[0.5px] text-[9px]" aria-hidden="true">▶</span>
              <span>Watch Optimal</span>
            </button>
          </div>

          <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
            {#each optimalBeads as item (item.pigmentId)}
              {@const pig = PIGMENT_BY_ID[item.pigmentId]}
              <span
                title="{pig.name} ({formatDabCount(item.amount)})"
                class="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-meta text-[11.5px] font-bold tabular-nums"
                style="border-color: var(--studio-hairline); background-color: var(--studio-surface);"
              >
                <span
                  class="h-3 w-3 shrink-0 rounded-full border border-black/20 shadow-[inset_0_1px_1px_rgba(255,255,255,0.4)]"
                  style="background-color: {pig.hex};"
                ></span>
                <span>{formatDabCount(item.amount)}</span>
              </span>
            {/each}
          </div>
        </div>
      </div>

      <!-- 6. Low-Friction 3-Button Social Strip -->
      <div class="mt-3 grid grid-cols-3 gap-2">
        <button
          type="button"
          class="tactile-btn h-10 min-w-0 whitespace-nowrap rounded-full px-2 text-[12.5px]"
          aria-label="Share Studio match card"
          onclick={handleShareCard}
        >
          <svg
            class="h-3.5 w-3.5 shrink-0 opacity-75"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <path d="m21 15-5-5L5 21" />
          </svg>
          <span class="truncate">{cardLoading ? 'Card…' : 'Share Card'}</span>
        </button>

        <button
          type="button"
          class="tactile-btn h-10 min-w-0 whitespace-nowrap rounded-full px-2 text-[12.5px]"
          aria-label="Copy spoiler-free match result"
          onclick={handleCopyResult}
        >
          <svg
            class="h-3.5 w-3.5 shrink-0 opacity-75"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
          <span class="truncate">{copyFeedback ?? 'Copy'}</span>
        </button>

        <button
          type="button"
          class="tactile-btn h-10 min-w-0 whitespace-nowrap rounded-full px-2 text-[12.5px]"
          aria-label="Share friend challenge link"
          onclick={handleChallengeFriend}
        >
          <svg
            class="h-3.5 w-3.5 shrink-0 opacity-75"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
          </svg>
          <span class="truncate">{challengeFeedback ?? 'Challenge'}</span>
        </button>
      </div>
    </div>
    {/if}

    <!-- Pinned Thumb-Zone Primary Footer (never clipped on 375x667 iPhone SE) -->
    <div
      class="shrink-0 border-t px-4 pt-3"
      style="border-color: var(--studio-hairline); background-color: var(--studio-surface); padding-bottom: max(14px, env(safe-area-inset-bottom));"
    >
      <div class="flex items-center gap-2.5">
        {#if target.mode !== 'daily'}
          <button
            type="button"
            class="tactile-btn h-11.5 flex-1 whitespace-nowrap rounded-full px-3 text-[14px]"
            onclick={() => {
              audioBridge.onButtonTap();
              onRemix();
            }}
          >
            Remix
          </button>
        {/if}
        <button
          type="button"
          class="tactile-btn tactile-btn-primary h-11.5 {target.mode === 'daily' ? 'w-full' : 'flex-[1.45]'} whitespace-nowrap rounded-full px-4 text-[15px]"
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

<!-- In-Modal Visual Share Card Fallback ("Press & hold to save") -->
{#if showCardModal && renderedCard}
  <div class="fixed inset-0 z-[60] flex items-center justify-center p-3">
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
      class="tactile-card relative z-10 flex max-h-[92dvh] w-full max-w-[440px] flex-col items-center rounded-[24px] p-3.5"
    >
      <div class="mb-2.5 flex w-full items-center justify-between px-0.5">
        <span class="font-display text-sm font-extrabold">Studio Share Card</span>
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
        alt="Splotch specimen card for {target.colorName}"
        class="aspect-[5/3] w-full rounded-[10px] object-contain shadow-[0_14px_34px_rgba(24,20,16,0.22)]"
        style="border: 1px solid var(--studio-hairline); user-select: auto; -webkit-user-select: auto; -webkit-touch-callout: default;"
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
