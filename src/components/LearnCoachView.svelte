<script lang="ts">
  import {
    MAX_CLASSIC_VOLUME,
    PALETTE,
    PIGMENT_BY_ID,
    PIGMENT_IDS,
    RESCUE_MASTERY_SCORE,
    VOLUME_EPSILON,
    buildPainterTakeaway,
    canTossHalf,
    computeColorCompass,
    computePigmentDiff,
    createEmptyAmounts,
    evaluateMatch,
    formatDabCount,
    mixPigments,
    simulateRescueMoves,
    totalVolume,
    type CompassAxisReading,
    type PigmentAmounts,
    type PigmentId,
    type RescueMove,
    type SolverResult,
  } from '../engine/color';
  import type { ActiveTarget } from '../lib/gameState';
  import { audioBridge } from '../lib/audioBridge';

  interface Props {
    target: ActiveTarget;
    mixHex: string;
    mixAmounts: Readonly<PigmentAmounts>;
    optimal: SolverResult;
    initialScore: number;
    initialDeltaE: number;
    onBack: () => void;
    onClose: () => void;
    onScrollContainerChange?: (el: HTMLDivElement | undefined) => void;
    onBodyScroll?: () => void;
  }

  let {
    target,
    mixHex,
    mixAmounts,
    optimal,
    initialScore,
    initialDeltaE,
    onBack,
    onClose,
    onScrollContainerChange,
    onBodyScroll,
  }: Props = $props();

  function cloneAmounts(src: Readonly<PigmentAmounts>): PigmentAmounts {
    const out = createEmptyAmounts();
    for (const id of PIGMENT_IDS) {
      out[id] = src[id] ?? 0;
    }
    return out;
  }

  let sandboxOverride = $state<PigmentAmounts | null>(null);
  let activeRescueKey = $state<string | null>(null);
  let lastSandboxAction = $state<string | null>(null);
  let scrollEl: HTMLDivElement | undefined = $state();

  const sandboxAmounts = $derived(sandboxOverride ?? cloneAmounts(mixAmounts));
  const isSandboxModified = $derived(sandboxOverride !== null);

  $effect(() => {
    onScrollContainerChange?.(scrollEl);
  });

  const targetHexUpper = $derived(target.hex.toUpperCase());
  const originalMixHexUpper = $derived(mixHex.toUpperCase());
  const hasOriginalRecipe = $derived(totalVolume(mixAmounts) > VOLUME_EPSILON);

  const liveMixedColor = $derived(isSandboxModified ? mixPigments(sandboxAmounts) : null);
  const liveHex = $derived(
    isSandboxModified
      ? (liveMixedColor?.toString({ format: 'hex', method: 'map' }).toUpperCase() ??
          originalMixHexUpper)
      : originalMixHexUpper,
  );
  const liveEval = $derived(
    isSandboxModified
      ? evaluateMatch(liveHex, targetHexUpper)
      : { score: initialScore, deltaE: initialDeltaE, hex: originalMixHexUpper },
  );
  const liveScoreDelta = $derived(
    isSandboxModified ? Math.round((liveEval.score - initialScore) * 10) / 10 : 0,
  );

  const liveCompass = $derived(computeColorCompass(liveHex, targetHexUpper));
  const baselineCompass = $derived(computeColorCompass(originalMixHexUpper, targetHexUpper));
  const rescueMoves = $derived(simulateRescueMoves(mixAmounts, targetHexUpper));
  const pigmentDiff = $derived(computePigmentDiff(mixAmounts, optimal.amounts));
  const takeaway = $derived(
    buildPainterTakeaway(baselineCompass, pigmentDiff, initialScore, rescueMoves),
  );

  const sandboxVolume = $derived(totalVolume(sandboxAmounts));
  const sandboxCanAdd = $derived(sandboxVolume + 1 <= MAX_CLASSIC_VOLUME + VOLUME_EPSILON);
  const sandboxCanToss = $derived(canTossHalf(sandboxAmounts));
  const isNearPerfect = $derived(initialScore >= RESCUE_MASTERY_SCORE);

  function dotPercent(position: number): number {
    // Map [-1, +1] into [7%, 93%] so the 14px thumb stays cleanly inside the track caps.
    return 50 + Math.max(-1, Math.min(1, position)) * 43;
  }

  function applyRescueMove(move: RescueMove) {
    audioBridge.onButtonTap();
    const next = cloneAmounts(mixAmounts);
    if (move.needsToss) {
      for (const id of PIGMENT_IDS) {
        const v = next[id] * 0.5;
        next[id] = v > 1e-12 ? v : 0;
      }
    }
    next[move.pigmentId] += 1;
    sandboxOverride = next;
    activeRescueKey = move.actionLabel;
    lastSandboxAction = move.actionLabel;
  }

  function handleSandboxAdd(pigmentId: PigmentId) {
    if (!sandboxCanAdd) return;
    audioBridge.onButtonTap();
    const next = cloneAmounts(sandboxAmounts);
    next[pigmentId] += 1;
    sandboxOverride = next;
    activeRescueKey = null;
    lastSandboxAction = `+1 ${PIGMENT_BY_ID[pigmentId].name}`;
  }

  function handleSandboxTossHalf() {
    if (!sandboxCanToss) return;
    audioBridge.onButtonTap();
    const next = createEmptyAmounts();
    for (const id of PIGMENT_IDS) {
      const v = sandboxAmounts[id] * 0.5;
      next[id] = v > 1e-12 ? v : 0;
    }
    sandboxOverride = next;
    activeRescueKey = null;
    lastSandboxAction = '½ Toss';
  }

  function handleSandboxReset() {
    if (!isSandboxModified) return;
    audioBridge.onButtonTap();
    sandboxOverride = null;
    activeRescueKey = null;
    lastSandboxAction = null;
  }

  function shortPigmentName(name: string): string {
    return name
      .replace(' Light', '')
      .replace(' (GS)', '')
      .replace('Quinacridone ', 'Quin ')
      .replace('Titanium ', 'Tit. ')
      .replace('Ultramarine ', 'Ultra ');
  }
</script>

{#snippet compassTrack(title: string, axis: CompassAxisReading, isNeutral?: boolean)}
  <div class="learn-compass-row" data-axis={title.toLowerCase()} data-status={axis.status}>
    <div class="flex items-center justify-between gap-2">
      <div class="flex min-w-0 items-center gap-1.5">
        <span
          class="font-meta text-[11px] font-extrabold uppercase tracking-[0.06em]"
          style="color: var(--studio-ink);"
        >
          {title}
        </span>
        <span class="learn-status-pill" data-status={isNeutral ? 'neutral' : axis.status}>
          {axis.label}
        </span>
      </div>
      <div
        class="flex shrink-0 items-center gap-1 font-meta text-[10px] font-semibold"
        style="color: var(--studio-ink-muted);"
      >
        <span>{axis.leftLabel}</span>
        <span aria-hidden="true">↔</span>
        <span>{axis.rightLabel}</span>
      </div>
    </div>

    <div class="learn-track mt-1.5" data-neutral={isNeutral ? 'true' : 'false'}>
      <div class="learn-track-bullseye" aria-hidden="true"></div>
      {#if !isNeutral}
        <div
          class="learn-track-dot"
          data-status={axis.status}
          data-position={axis.position.toFixed(3)}
          style="left: {dotPercent(axis.position).toFixed(2)}%;"
        ></div>
      {/if}
    </div>

    {#if axis.status !== 'on-target' || isNeutral}
      <p
        class="mt-1 font-meta text-[11px] leading-snug"
        style="color: var(--studio-ink-muted);"
      >
        {axis.hint}
      </p>
    {/if}
  </div>
{/snippet}

<div class="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="learn-coach-view">
  <!-- Pinned Studio Coach Header + Live Split Swatch Bar -->
  <div
    class="shrink-0 border-b px-4 pt-1 pb-2.5"
    style="border-color: var(--studio-hairline); background-color: var(--studio-surface);"
  >
    <!-- Header Row -->
    <div class="flex items-center justify-between gap-2" data-sheet-handle>
      <button
        type="button"
        data-testid="learn-back-btn"
        class="tactile-btn hit-target-44 h-8 shrink-0 whitespace-nowrap rounded-full px-2.5 text-[12px]"
        aria-label="Back to round results"
        onclick={() => {
          audioBridge.onButtonTap();
          onBack();
        }}
      >
        <span aria-hidden="true">←</span>
        <span>Results</span>
      </button>

      <div class="min-w-0 text-center">
        <div
          class="font-meta text-[10px] font-extrabold uppercase tracking-[0.09em]"
          style="color: var(--studio-ink-muted);"
        >
          Mix Coach
        </div>
        <div class="truncate font-display text-[14px] font-extrabold leading-tight">
          {target.colorName}
        </div>
      </div>

      <button
        type="button"
        class="tactile-btn hit-target-44 h-8 w-8 shrink-0 rounded-full p-0 text-xs"
        aria-label="Close breakdown"
        onclick={() => {
          audioBridge.onButtonTap();
          onClose();
        }}
      >
        <span class="translate-y-[-0.5px]">✕</span>
      </button>
    </div>

    <!-- Pinned Split Swatch Bar (Target vs Your Mix / Sandbox) -->
    <div
      class="learn-pinned-bar mt-2.5 rounded-[16px] p-1.5"
      style="background-color: var(--island-mat); border: 1px solid var(--studio-hairline);"
      data-testid="learn-pinned-swatch"
    >
      <div
        class="grid h-[54px] w-full grid-cols-2 overflow-hidden rounded-[11px] border"
        style="border-color: var(--studio-border);"
      >
        <div class="relative h-full w-full" style="background-color: {targetHexUpper};">
          <span
            class="swatch-hex-pill absolute left-2 top-1.5 rounded-full px-2 py-0.5 font-meta text-[9px] font-extrabold uppercase tracking-[0.07em]"
          >
            Target
          </span>
        </div>
        <div
          class="relative h-full w-full transition-[background-color] duration-200"
          data-testid="learn-sandbox-swatch"
          data-hex={liveHex}
          style="background-color: {liveHex};"
        >
          <span
            class="swatch-hex-pill absolute right-2 top-1.5 rounded-full px-2 py-0.5 font-meta text-[9px] font-extrabold uppercase tracking-[0.07em]"
          >
            {isSandboxModified ? 'Sandbox' : 'Your Mix'}
          </span>
        </div>
      </div>

      <div class="mt-1.5 flex items-center justify-between gap-2 px-1">
        <div class="flex min-w-0 items-center gap-1.5 font-display text-[13px] font-extrabold tabular-nums">
          {#if isSandboxModified}
            <span class="opacity-65" style="color: var(--island-ink);">{initialScore.toFixed(1)}%</span>
            <span class="opacity-55" style="color: var(--island-ink);" aria-hidden="true">→</span>
            <span data-testid="learn-live-score" style="color: var(--island-ink);">
              {liveEval.score.toFixed(1)}%
            </span>
            <span
              data-testid="learn-score-delta"
              class="learn-delta-pill"
              data-dir={liveScoreDelta > 0 ? 'up' : liveScoreDelta < 0 ? 'down' : 'flat'}
            >
              {liveScoreDelta > 0 ? '+' : ''}{liveScoreDelta.toFixed(1)}%
            </span>
          {:else}
            <span data-testid="learn-live-score" style="color: var(--island-ink);">
              {initialScore.toFixed(1)}%
            </span>
            <span
              class="font-meta text-[11px] font-semibold"
              style="color: var(--island-ink-muted);"
            >
              · ΔE00 {initialDeltaE.toFixed(1)}
            </span>
          {/if}
        </div>

        {#if isSandboxModified && lastSandboxAction}
          <span
            class="truncate font-meta text-[10.5px] font-bold"
            style="color: var(--island-ink-muted);"
          >
            {lastSandboxAction}
          </span>
        {:else}
          <span
            class="font-meta text-[10.5px] font-semibold tabular-nums"
            style="color: var(--island-ink-muted);"
          >
            {liveHex}
          </span>
        {/if}
      </div>
    </div>
  </div>

  <!-- Scrollable 4 Studio Coach Modules -->
  <div
    bind:this={scrollEl}
    onscroll={onBodyScroll}
    class="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3"
  >
    <!-- Module 1: Value · Chroma · Hue Compass -->
    <section
      data-testid="learn-compass"
      class="rounded-[16px] border p-3"
      style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
    >
      <div class="mb-2 flex items-center justify-between gap-2">
        <h3
          class="font-meta text-[10.5px] font-extrabold uppercase tracking-[0.08em]"
          style="color: var(--studio-ink-muted);"
        >
          Color Compass
        </h3>
        <span
          class="font-meta text-[10px] font-semibold"
          style="color: var(--studio-ink-muted);"
        >
          Center = Target
        </span>
      </div>

      <div class="space-y-2.5">
        {@render compassTrack('Value', liveCompass.value, false)}
        {@render compassTrack('Chroma', liveCompass.chroma, false)}
        {@render compassTrack('Hue', liveCompass.hue, liveCompass.hue.isNeutral)}
      </div>
    </section>

    <!-- Module 2: Rescue Moves & Live Pigment Sandbox -->
    <section
      data-testid="learn-sandbox"
      class="rounded-[16px] border p-3"
      style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
    >
      <div class="flex items-center justify-between gap-2">
        <h3
          class="font-meta text-[10.5px] font-extrabold uppercase tracking-[0.08em]"
          style="color: var(--studio-ink-muted);"
        >
          Try a Rescue Move
        </h3>
        <span
          class="font-meta text-[10.5px] font-bold tabular-nums"
          style="color: var(--studio-ink-muted);"
        >
          {formatDabCount(sandboxVolume)} / {MAX_CLASSIC_VOLUME} dabs
        </span>
      </div>

      {#if isNearPerfect}
        <p
          class="mt-2 rounded-[12px] border px-2.5 py-2 font-meta text-[12px] font-semibold leading-snug"
          style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline); color: var(--studio-ink);"
        >
          Near-perfect mix ({initialScore.toFixed(1)}%) — no rescue needed. Tap any pigment below to experiment freely.
        </p>
      {:else if rescueMoves.length > 0}
        <div class="mt-2 space-y-1.5">
          {#each rescueMoves as move (move.actionLabel)}
            <button
              type="button"
              data-testid="rescue-move-btn"
              data-active={activeRescueKey === move.actionLabel ? 'true' : 'false'}
              class="learn-rescue-chip press-pill flex w-full items-center gap-2.5 rounded-[13px] border px-2.5 py-2 text-left"
              onclick={() => applyRescueMove(move)}
            >
              <span
                class="h-7 w-7 shrink-0 rounded-full border border-black/18 shadow-[inset_0_1px_2px_rgba(255,255,255,0.35)]"
                style="background-color: {move.resultingHex};"
                aria-hidden="true"
              ></span>
              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-1.5">
                  <span class="truncate font-display text-[12.5px] font-extrabold">
                    {move.actionLabel}
                  </span>
                  <span class="learn-delta-pill shrink-0" data-dir="up">
                    +{move.scoreDelta.toFixed(1)}%
                  </span>
                </div>
                <p
                  class="mt-0.5 truncate font-meta text-[11px]"
                  style="color: var(--studio-ink-muted);"
                >
                  {move.reason}
                </p>
              </div>
            </button>
          {/each}
        </div>
      {:else}
        <p
          class="mt-2 font-meta text-[11.5px]"
          style="color: var(--studio-ink-muted);"
        >
          {hasOriginalRecipe
            ? 'No single-dab rescue jumps the score by 0.5%+. Experiment with the sandbox pigments below.'
            : 'Tap pigments below to test how each one shifts toward the target.'}
        </p>
      {/if}

      <!-- Live 9-Pigment Sandbox Dot Strip -->
      <div
        class="mt-3 border-t pt-2.5"
        style="border-color: var(--studio-hairline);"
      >
        <div class="mb-1.5 flex items-center justify-between gap-2">
          <span
            class="font-meta text-[10px] font-bold uppercase tracking-[0.07em]"
            style="color: var(--studio-ink-muted);"
          >
            Live Pigment Sandbox
          </span>
          <span
            class="font-meta text-[10px] font-semibold"
            style="color: var(--studio-ink-muted);"
          >
            Never alters round score
          </span>
        </div>

        <div class="grid grid-cols-9 gap-1">
          {#each PALETTE as pigment (pigment.id)}
            <button
              type="button"
              data-testid="sandbox-pigment-{pigment.id}"
              disabled={!sandboxCanAdd}
              title={sandboxCanAdd
                ? `Add +1 ${pigment.name}`
                : 'Sandbox full (10 dabs) — tap ½ Toss or Reset'}
              aria-label="Add {pigment.name} to sandbox"
              class="press-pill flex h-8 w-full items-center justify-center rounded-full border disabled:cursor-not-allowed disabled:opacity-35"
              style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
              onclick={() => handleSandboxAdd(pigment.id)}
            >
              <span
                class="h-5 w-5 rounded-full border border-black/20 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.42)]"
                style="background-color: {pigment.hex};"
              ></span>
            </button>
          {/each}
        </div>

        <div class="mt-2 flex items-center gap-2">
          <button
            type="button"
            data-testid="sandbox-toss-btn"
            disabled={!sandboxCanToss}
            class="tactile-btn h-8 flex-1 whitespace-nowrap rounded-full px-2.5 text-[11.5px]"
            onclick={handleSandboxTossHalf}
          >
            ½ Toss
          </button>
          <button
            type="button"
            data-testid="sandbox-reset-btn"
            disabled={!isSandboxModified}
            class="tactile-btn h-8 flex-1 whitespace-nowrap rounded-full px-2.5 text-[11.5px]"
            onclick={handleSandboxReset}
          >
            Reset
          </button>
        </div>
      </div>
    </section>

    <!-- Module 3: Normalized Pigment Share Comparison -->
    <section
      data-testid="learn-pigment-diff"
      class="rounded-[16px] border p-3"
      style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
    >
      <h3
        class="font-meta text-[10.5px] font-extrabold uppercase tracking-[0.08em]"
        style="color: var(--studio-ink-muted);"
      >
        Pigment Share (Normalized 100%)
      </h3>

      <!-- Yours Bar -->
      <div class="mt-2">
        <div class="flex items-center justify-between text-[11px] font-bold">
          <span>Yours</span>
          <span class="font-meta font-semibold" style="color: var(--studio-ink-muted);">
            {pigmentDiff.yours.length} {pigmentDiff.yours.length === 1 ? 'pigment' : 'pigments'}
          </span>
        </div>
        {#if pigmentDiff.yours.length > 0}
          <div
            class="mt-1 flex h-3.5 w-full overflow-hidden rounded-full border"
            style="border-color: var(--studio-border); background-color: var(--studio-surface-muted);"
          >
            {#each pigmentDiff.yours as entry (entry.pigmentId)}
              <div
                title="{entry.name}: {Math.round(entry.share * 100)}%"
                class="h-full border-r border-black/15 last:border-r-0"
                style="width: {(entry.share * 100).toFixed(2)}%; background-color: {entry.hex};"
              ></div>
            {/each}
          </div>
          <div class="mt-1.5 flex flex-wrap gap-1">
            {#each pigmentDiff.yours as entry (entry.pigmentId)}
              <span
                class="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-meta text-[10px] font-bold tabular-nums"
                style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
              >
                <span
                  class="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                  style="background-color: {entry.hex};"
                ></span>
                <span>{shortPigmentName(entry.name)} {Math.round(entry.share * 100)}%</span>
              </span>
            {/each}
          </div>
        {:else}
          <p class="mt-1 font-meta text-[11px]" style="color: var(--studio-ink-muted);">
            Recipe breakdown wasn't stored for this older completed Daily round.
          </p>
        {/if}
      </div>

      <!-- Optimal Bar -->
      <div class="mt-3">
        <div class="flex items-center justify-between text-[11px] font-bold">
          <span>Optimal</span>
          <span class="font-meta font-semibold tabular-nums" style="color: var(--studio-ink-muted);">
            {optimal.score.toFixed(1)}%
          </span>
        </div>
        <div
          class="mt-1 flex h-3.5 w-full overflow-hidden rounded-full border"
          style="border-color: var(--studio-border); background-color: var(--studio-surface-muted);"
        >
          {#each pigmentDiff.optimal as entry (entry.pigmentId)}
            <div
              title="{entry.name}: {Math.round(entry.share * 100)}%"
              class="h-full border-r border-black/15 last:border-r-0"
              style="width: {(entry.share * 100).toFixed(2)}%; background-color: {entry.hex};"
            ></div>
          {/each}
        </div>
        <div class="mt-1.5 flex flex-wrap gap-1">
          {#each pigmentDiff.optimal as entry (entry.pigmentId)}
            <span
              class="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-meta text-[10px] font-bold tabular-nums"
              style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
            >
              <span
                class="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                style="background-color: {entry.hex};"
              ></span>
              <span>{shortPigmentName(entry.name)} {Math.round(entry.share * 100)}%</span>
            </span>
          {/each}
        </div>
      </div>

      <!-- Missing / Extra / Tinting-Strength Callout Pills -->
      {#if hasOriginalRecipe && (pigmentDiff.missingPigments.length > 0 || pigmentDiff.extraPigments.length > 0 || pigmentDiff.overpoweredPigments.length > 0)}
        <div
          class="mt-2.5 flex flex-wrap gap-1.5 border-t pt-2.5"
          style="border-color: var(--studio-hairline);"
        >
          {#each pigmentDiff.overpoweredPigments as over (over.pigmentId)}
            <span class="learn-diff-pill" data-kind="overpower">
              Heavy tint: {shortPigmentName(over.name)} ({over.tintingStrength}×)
            </span>
          {/each}
          {#each pigmentDiff.missingPigments as miss (miss.pigmentId)}
            <span class="learn-diff-pill" data-kind="missing">
              Missing: {shortPigmentName(miss.name)} ({Math.round(miss.share * 100)}%)
            </span>
          {/each}
          {#each pigmentDiff.extraPigments as extra (extra.pigmentId)}
            <span class="learn-diff-pill" data-kind="extra">
              Extra: {shortPigmentName(extra.name)} ({Math.round(extra.share * 100)}%)
            </span>
          {/each}
        </div>
      {/if}
    </section>

    <!-- Module 4: Painter's Tip -->
    <section
      data-testid="learn-takeaway"
      class="learn-takeaway-card rounded-[15px] border px-3 py-2.5"
    >
      <div
        class="font-meta text-[10px] font-extrabold uppercase tracking-[0.08em]"
        style="color: var(--studio-ink-muted);"
      >
        Painter's Tip
      </div>
      <p class="mt-1 font-display text-[13px] font-bold leading-snug">
        {takeaway}
      </p>
    </section>
  </div>
</div>
