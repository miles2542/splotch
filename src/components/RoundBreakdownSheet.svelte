<script lang="ts">
  import { onMount } from 'svelte';
  import {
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
    onWatchOptimal: () => void;
    onPlayNext: () => void;
    onRemix: () => void;
    onClose: () => void;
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
    onWatchOptimal,
    onPlayNext,
    onRemix,
    onClose,
  }: Props = $props();

  let displayScore = $state(0);
  let copyFeedback = $state<string | null>(null);
  let challengeFeedback = $state<string | null>(null);
  let renderedCard = $state<RenderedShareCard | null>(null);
  let showCardModal = $state(false);
  let cardLoading = $state(true);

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
  });

  const challengeDelta = $derived(
    target.challenge && target.challenge.challengerScore !== null
      ? Math.round((coaching.score - target.challenge.challengerScore) * 10) / 10
      : null,
  );

  function formatBeadAmt(amount: number): string {
    if (Math.abs(amount - Math.round(amount)) < 0.05) return String(Math.round(amount));
    return amount.toFixed(1);
  }

  function axisLabel(axis: 'lightness' | 'chroma' | 'hue'): string {
    if (axis === 'lightness') return 'Value';
    if (axis === 'chroma') return 'Chroma';
    return 'Hue';
  }

  onMount(() => {
    const startMs = performance.now();
    const durationMs = 620;
    const goal = coaching.score;
    let rafId: number | null = null;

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

    void renderShareCardPng(shareInput).then((card) => {
      renderedCard = card;
      cardLoading = false;
    });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  });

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
    setTimeout(() => {
      copyFeedback = null;
    }, 1800);
  }

  async function handleShareCard() {
    audioBridge.onButtonTap();
    if (!renderedCard) {
      showCardModal = true;
      return;
    }
    const text = buildSpoilerFreeShareText(shareInput);
    if (
      renderedCard.file &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [renderedCard.file] })
    ) {
      try {
        await navigator.share({
          files: [renderedCard.file],
          title: `Splotch · ${target.colorName}`,
          text,
        });
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return;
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
    setTimeout(() => {
      challengeFeedback = null;
    }, 1800);
  }
</script>

<div
  class="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-2.5 backdrop-blur-[2px] sm:items-center sm:p-4"
  role="dialog"
  aria-modal="true"
  aria-label="Round Breakdown"
>
  <div
    class="tactile-card animate-sheet-up flex max-h-[92dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-[26px]"
  >
    <div class="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-3">
      <div class="flex items-start justify-between gap-2">
        <div>
          <div class="font-meta text-[11px] font-bold uppercase tracking-[0.11em] opacity-60">
            {target.mode === 'daily' && target.dailyNumber
              ? `Daily #${target.dailyNumber}`
              : target.mode === 'challenge'
                ? 'Friend Challenge'
                : 'Endless Studio'}
          </div>
          <h2 class="font-display text-[22px] font-black leading-tight">
            {target.colorName}
          </h2>
        </div>

        <button
          type="button"
          class="tactile-btn h-8 w-8 rounded-full p-0 text-sm"
          aria-label="Close breakdown"
          onclick={() => {
            audioBridge.onButtonTap();
            onClose();
          }}
        >
          ✕
        </button>
      </div>

      <!-- Touching-Edge Split Swatch Reveal (ZERO divider line, neutral mat surround) -->
      <div
        class="mt-3 rounded-2xl p-2.5"
        style="background-color: var(--island-mat); border: 1.5px solid var(--studio-border);"
      >
        <div
          class="relative grid h-[120px] w-full grid-cols-2 overflow-hidden rounded-xl border-2"
          style="border-color: var(--studio-border);"
        >
          <div class="relative h-full w-full" style="background-color: {target.hex};">
            <span
              class="absolute left-2 top-2 rounded-full border px-2 py-0.5 font-meta text-[10px] font-bold tracking-wider"
              style="background-color: rgba(250,248,245,0.88); color: #2A2724; border-color: #3A3530;"
            >
              TARGET
            </span>
          </div>
          <div class="relative h-full w-full" style="background-color: {mixHex};">
            <span
              class="absolute right-2 top-2 rounded-full border px-2 py-0.5 font-meta text-[10px] font-bold tracking-wider"
              style="background-color: rgba(250,248,245,0.88); color: #2A2724; border-color: #3A3530;"
            >
              YOURS
            </span>
          </div>
        </div>
      </div>

      <!-- Score, ΔE00 & Tier Stamp -->
      <div class="mt-3.5 flex items-center justify-between gap-3">
        <div>
          <div class="flex items-baseline gap-2">
            <span class="font-display text-[38px] font-black leading-none tabular-nums">
              {displayScore.toFixed(1)}%
            </span>
            <span class="font-meta text-xs font-bold opacity-65 tabular-nums">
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
          class="animate-stamp-pop rounded-xl border-2 px-3 py-1.5 font-display text-sm font-black uppercase tracking-wide"
          style="background-color: var(--studio-surface-muted); border-color: var(--studio-border);"
        >
          {coaching.tier}
        </div>
      </div>

      {#if target.challenge && challengeDelta !== null}
        <div
          class="mt-2.5 rounded-xl border px-3 py-2 text-xs font-semibold"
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

      <!-- OKLCH Artist Coaching -->
      <div
        class="mt-3 rounded-2xl p-3"
        style="background-color: var(--studio-surface-muted);"
      >
        <div class="mb-1.5 font-display text-xs font-extrabold uppercase tracking-wider opacity-65">
          Studio Eye Coaching
        </div>
        {#if coaching.isSpotOn && coaching.summary}
          <p class="text-[13px] font-semibold leading-snug">{coaching.summary}</p>
        {:else if coaching.callouts.length > 0}
          <ul class="space-y-1.5">
            {#each coaching.callouts as callout (callout.axis)}
              <li class="flex items-start gap-2 text-[12.5px] leading-snug">
                <span
                  class="mt-0.5 shrink-0 rounded-md border px-1.5 py-0.5 font-meta text-[10px] font-bold uppercase"
                  style="border-color: var(--studio-border); background-color: var(--studio-surface);"
                >
                  {axisLabel(callout.axis)}
                </span>
                <span class="font-medium">{callout.message}</span>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="text-[13px] font-medium opacity-80">
            Very close — only subtle micro-adjustments separate your mix from the target.
          </p>
        {/if}
      </div>

      <!-- Your Mix vs. Studio Optimal -->
      <div
        class="mt-3 rounded-2xl border-[1.5px] p-3"
        style="border-color: var(--studio-hairline);"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="font-display text-xs font-extrabold uppercase tracking-wider opacity-70">
            Your Mix vs. Studio Optimal
          </span>
          <button
            type="button"
            class="tactile-btn h-7 rounded-full px-2.5 text-[11.5px]"
            onclick={() => {
              audioBridge.onButtonTap();
              onWatchOptimal();
            }}
          >
            ▶ Watch Optimal Mix
          </button>
        </div>

        <div class="mt-2.5 space-y-2">
          <div class="flex items-center gap-2">
            <span class="w-14 shrink-0 font-meta text-[11px] font-bold opacity-65">Yours</span>
            <div class="flex flex-wrap items-center gap-1.5">
              {#each playerBeads as item (item.pigmentId)}
                {@const pig = PIGMENT_BY_ID[item.pigmentId]}
                <span
                  class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold"
                  style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
                >
                  <span
                    class="h-3 w-3 rounded-full border border-black/25"
                    style="background-color: {pig.hex};"
                  ></span>
                  <span>{formatBeadAmt(item.amount)}</span>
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
                  class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold"
                  style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
                >
                  <span
                    class="h-3 w-3 rounded-full border border-black/25"
                    style="background-color: {pig.hex};"
                  ></span>
                  <span>{formatBeadAmt(item.amount)}</span>
                </span>
              {/each}
              <span class="font-meta text-[10.5px] font-semibold opacity-60">
                ({optimal.score.toFixed(1)}%)
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Dual Share Row + Challenge Friend -->
      <div class="mt-3.5 grid grid-cols-2 gap-2">
        <button
          type="button"
          class="tactile-btn h-10 rounded-full px-3 text-[13.5px]"
          onclick={handleCopyResult}
        >
          {copyFeedback ?? 'Copy Result'}
        </button>
        <button
          type="button"
          class="tactile-btn h-10 rounded-full px-3 text-[13.5px]"
          onclick={handleShareCard}
        >
          {cardLoading ? 'Preparing…' : 'Share Card'}
        </button>
      </div>

      <button
        type="button"
        class="tactile-btn mt-2 h-9 w-full rounded-full px-3 text-[13px]"
        onclick={handleChallengeFriend}
      >
        {challengeFeedback ?? 'Challenge a Friend with This Color'}
      </button>
    </div>

    <!-- Pinned Next Round CTA (always visible without scrolling on 375x667) -->
    <div
      class="shrink-0 border-t px-4 py-3"
      style="border-color: var(--studio-hairline); background-color: var(--studio-surface);"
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
  <div
    class="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
    role="dialog"
    aria-modal="true"
    aria-label="Save Visual Share Card"
  >
    <div class="tactile-card flex max-h-[90dvh] w-full max-w-[360px] flex-col items-center rounded-3xl p-4">
      <div class="mb-2 flex w-full items-center justify-between">
        <span class="font-display text-sm font-extrabold">Polaroid Share Card</span>
        <button
          type="button"
          class="tactile-btn h-8 w-8 rounded-full p-0 text-xs"
          onclick={() => (showCardModal = false)}
        >
          ✕
        </button>
      </div>
      <img
        src={renderedCard.dataUrl}
        alt="Splotch match card for {target.colorName}"
        class="max-h-[62dvh] w-auto rounded-2xl border-2 object-contain"
        style="border-color: var(--studio-border); user-select: auto; -webkit-user-select: auto; -webkit-touch-callout: default;"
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
