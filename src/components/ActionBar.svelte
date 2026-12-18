<script lang="ts">
  import { onDestroy } from 'svelte';

  interface Props {
    canUndo: boolean;
    canTossHalf: boolean;
    belowTossMin?: boolean;
    canDone: boolean;
    busy: boolean;
    onUndo: () => void;
    onClear: () => void;
    onTossHalf: () => void;
    onDone: () => void;
  }

  let {
    canUndo,
    canTossHalf,
    belowTossMin = false,
    canDone,
    busy,
    onUndo,
    onClear,
    onTossHalf,
    onDone,
  }: Props = $props();

  const HOLD_CLEAR_MS = 600;
  let holdProgress = $state(0);
  let holdingUndo = $state(false);
  let holdRaf: number | null = null;
  let holdStartMs = 0;
  let didTriggerClear = false;
  let activeUndoPointerId: number | null = null;

  function stopHoldTimer() {
    if (holdRaf !== null) {
      cancelAnimationFrame(holdRaf);
      holdRaf = null;
    }
    holdingUndo = false;
    holdProgress = 0;
    activeUndoPointerId = null;
  }

  onDestroy(() => {
    if (holdRaf !== null) {
      cancelAnimationFrame(holdRaf);
      holdRaf = null;
    }
  });

  function startUndoPress(ev: PointerEvent) {
    if (!canUndo || busy) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (activeUndoPointerId !== null) return;
    activeUndoPointerId = ev.pointerId;
    try {
      (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    } catch {
      // Ignore iOS Safari setPointerCapture errors on rapidly canceled touches.
    }
    didTriggerClear = false;
    holdingUndo = true;
    holdStartMs = performance.now();

    const step = (now: number) => {
      if (!holdingUndo) return;
      const elapsed = now - holdStartMs;
      holdProgress = Math.min(1, elapsed / HOLD_CLEAR_MS);
      if (elapsed >= HOLD_CLEAR_MS) {
        didTriggerClear = true;
        stopHoldTimer();
        onClear();
        return;
      }
      holdRaf = requestAnimationFrame(step);
    };
    holdRaf = requestAnimationFrame(step);
  }

  function endUndoPress(ev: PointerEvent) {
    if (activeUndoPointerId !== null && ev.pointerId !== activeUndoPointerId) return;
    const wasHolding = holdingUndo;
    stopHoldTimer();
    if (wasHolding && !didTriggerClear && canUndo && !busy) {
      onUndo();
    }
    didTriggerClear = false;
  }

  function cancelUndoPress(ev: PointerEvent) {
    if (activeUndoPointerId !== null && ev.pointerId !== activeUndoPointerId) return;
    stopHoldTimer();
  }

  function handleUndoKeyDown(ev: KeyboardEvent) {
    if (!canUndo || busy || ev.repeat) return;
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      onUndo();
    }
  }

  function handleVisibilityChange() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      stopHoldTimer();
    }
  }
</script>

<svelte:window onblur={stopHoldTimer} />
<svelte:document onvisibilitychange={handleVisibilityChange} />

<footer
  data-tour-target="action-bar"
  class="flex items-center gap-2 px-3 pt-1.5 sm:gap-2.5 sm:px-3.5"
  style="padding-bottom: max(12px, env(safe-area-inset-bottom));"
>
  <!-- Undo (tap) / Clear Slab (press-and-hold 600ms) -->
  <button
    type="button"
    class="tactile-btn h-12 flex-[0.92] overflow-hidden whitespace-nowrap rounded-full px-2.5 text-[14px] sm:px-3 sm:text-[15px]"
    disabled={!canUndo || busy}
    aria-label="Undo last move, or press and hold to clear the slab"
    title="Tap to undo · Hold to clear slab"
    onpointerdown={startUndoPress}
    onpointerup={endUndoPress}
    onpointerleave={cancelUndoPress}
    onpointercancel={cancelUndoPress}
    onlostpointercapture={cancelUndoPress}
    onkeydown={handleUndoKeyDown}
    oncontextmenu={(e) => e.preventDefault()}
  >
    <span
      class="pointer-events-none absolute inset-0 origin-left bg-rose-500/22"
      style="transform: scaleX({holdProgress > 0.03 ? holdProgress.toFixed(3) : 0}); transition: {holdingUndo ? 'none' : 'transform 200ms var(--ease-out)'};"
    ></span>
    <svg
      class="relative z-10 h-4 w-4 shrink-0 -translate-y-[0.5px] sm:h-[17px] sm:w-[17px]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
    <span class="relative z-10 min-w-[38px] text-center whitespace-nowrap">{holdProgress > 0.25 ? 'Clear…' : 'Undo'}</span>
  </button>

  <!-- ½ Toss Half (gated on blend homogeneity and >= 0.25 dab floor) -->
  <button
    type="button"
    class="tactile-btn h-12 flex-[1.32] gap-1 whitespace-nowrap rounded-full px-2.5 text-[14px] sm:gap-1.5 sm:px-3 sm:text-[15px]"
    disabled={!canTossHalf || busy}
    aria-label={canTossHalf
      ? 'Toss half of the blended paint'
      : belowTossMin
        ? 'Minimum paint reached'
        : 'Swirl paint smooth before tossing half'}
    title={canTossHalf
      ? 'Toss half the blended paint for finer ratios'
      : belowTossMin
        ? 'Minimum paint amount reached'
        : 'Swirl paint smooth before tossing half'}
    onclick={onTossHalf}
  >
    <span class="font-meta text-[14px] font-bold sm:text-[15px]">½</span>
    <span class="whitespace-nowrap">Toss Half</span>
  </button>

  <!-- Primary Done CTA -->
  <button
    type="button"
    class="tactile-btn tactile-btn-primary h-12 flex-[1.0] whitespace-nowrap rounded-full px-3 text-[14.5px] sm:px-3.5 sm:text-[15.5px]"
    disabled={!canDone || busy}
    aria-label="Submit your mix and see match score"
    title="Check your match"
    onclick={onDone}
  >
    <svg
      class="h-[17px] w-[17px] shrink-0 sm:h-[18px] sm:w-[18px]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.6"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
    <span class="whitespace-nowrap">Done</span>
  </button>
</footer>
