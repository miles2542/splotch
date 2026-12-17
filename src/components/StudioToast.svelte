<script lang="ts">
  import { onDestroy, onMount } from 'svelte';

  export interface ToastItem {
    id: number;
    message: string;
    actionLabel?: string;
    onAction?: () => void;
    durationMs?: number;
  }

  interface Props {
    toast: ToastItem | null;
    onDismiss: () => void;
  }

  let { toast, onDismiss }: Props = $props();

  let renderedToast = $state<ToastItem | null>(null);
  let visible = $state(false);
  let dragging = $state(false);
  let pillEl: HTMLDivElement | undefined = $state();

  let remainingMs = 0;
  let timerStartedAt = 0;
  let dismissTimer: ReturnType<typeof setTimeout> | null = null;
  let exitTimer: ReturnType<typeof setTimeout> | null = null;
  let pausedByInteraction = false;

  let activePointerId: number | null = null;
  let dragStartY = 0;
  let dragStartMs = 0;
  let lastY = 0;
  let lastMs = 0;
  let currentDy = 0;

  function clearDismissTimer() {
    if (dismissTimer) {
      clearTimeout(dismissTimer);
      dismissTimer = null;
    }
  }

  function clearExitTimer() {
    if (exitTimer) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }
  }

  function startAutoDismiss(ms: number) {
    clearDismissTimer();
    remainingMs = Math.max(0, ms);
    if (remainingMs <= 0) {
      beginDismiss();
      return;
    }
    if (pausedByInteraction || (typeof document !== 'undefined' && document.hidden)) {
      return;
    }
    timerStartedAt = performance.now();
    dismissTimer = setTimeout(() => {
      dismissTimer = null;
      remainingMs = 0;
      beginDismiss();
    }, remainingMs);
  }

  function pauseAutoDismiss() {
    if (!dismissTimer) return;
    const elapsed = performance.now() - timerStartedAt;
    remainingMs = Math.max(250, remainingMs - elapsed);
    clearDismissTimer();
  }

  function resumeAutoDismiss() {
    if (!visible || dragging || pausedByInteraction || remainingMs <= 0) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    startAutoDismiss(remainingMs);
  }

  function beginDismiss() {
    clearDismissTimer();
    visible = false;
    dragging = false;
    activePointerId = null;
    if (pillEl) {
      pillEl.style.transform = '';
      pillEl.style.opacity = '';
    }
    clearExitTimer();
    exitTimer = setTimeout(() => {
      exitTimer = null;
      renderedToast = null;
      onDismiss();
    }, 200);
  }

  function handleVisibilityChange() {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      pauseAutoDismiss();
    } else {
      resumeAutoDismiss();
    }
  }

  onMount(() => {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  });

  onDestroy(() => {
    clearDismissTimer();
    clearExitTimer();
  });

  $effect(() => {
    const next = toast;
    if (next) {
      clearExitTimer();
      renderedToast = next;
      dragging = false;
      activePointerId = null;
      if (pillEl) {
        pillEl.style.transform = '';
        pillEl.style.opacity = '';
      }
      requestAnimationFrame(() => {
        visible = true;
      });
      startAutoDismiss(next.durationMs ?? 2400);
    } else if (renderedToast) {
      clearDismissTimer();
      visible = false;
      clearExitTimer();
      exitTimer = setTimeout(() => {
        exitTimer = null;
        renderedToast = null;
      }, 200);
    }
  });

  function handlePointerDown(ev: PointerEvent) {
    if (activePointerId !== null) return;
    if ((ev.target as HTMLElement | null)?.closest('button')) return;
    activePointerId = ev.pointerId;
    dragStartY = ev.clientY;
    lastY = ev.clientY;
    dragStartMs = performance.now();
    lastMs = dragStartMs;
    currentDy = 0;
    dragging = true;
    pauseAutoDismiss();
    pillEl?.setPointerCapture?.(ev.pointerId);
  }

  function handlePointerMove(ev: PointerEvent) {
    if (!dragging || activePointerId !== ev.pointerId || !pillEl) return;
    const dy = ev.clientY - dragStartY;
    currentDy = dy;
    lastY = ev.clientY;
    lastMs = performance.now();

    const visualY = dy < 0 ? -Math.sqrt(Math.abs(dy)) * 2.4 : dy;
    pillEl.style.transform = `translateY(${visualY.toFixed(1)}px)`;
    if (dy > 0) {
      pillEl.style.opacity = String(Math.max(0.25, 1 - dy / 96));
    } else {
      pillEl.style.opacity = '1';
    }
  }

  function handlePointerEnd(ev: PointerEvent) {
    if (!dragging || activePointerId !== ev.pointerId) return;
    const now = performance.now();
    const totalDt = Math.max(1, now - dragStartMs);
    const overallVelocity = currentDy / totalDt;
    const recentDt = Math.max(1, now - lastMs);
    const recentVelocity = (ev.clientY - lastY) / recentDt;
    const velocity = Math.max(overallVelocity, recentVelocity);

    activePointerId = null;
    dragging = false;

    if (currentDy > 30 || (currentDy > 10 && velocity > 0.11)) {
      beginDismiss();
    } else {
      if (pillEl) {
        pillEl.style.transform = '';
        pillEl.style.opacity = '';
      }
      resumeAutoDismiss();
    }
  }
</script>

{#if renderedToast}
  <div
    class="pointer-events-none fixed inset-x-0 z-[70] flex justify-center px-4"
    style="bottom: calc(max(12px, env(safe-area-inset-bottom)) + 64px);"
  >
    <div
      bind:this={pillEl}
      role="status"
      aria-live="polite"
      data-visible={visible ? 'true' : 'false'}
      data-dragging={dragging ? 'true' : 'false'}
      class="studio-toast-pill pointer-events-auto flex max-w-[360px] touch-none items-center gap-3 rounded-full px-3.5 py-2 text-xs font-bold"
      onpointerenter={() => {
        pausedByInteraction = true;
        pauseAutoDismiss();
      }}
      onpointerleave={() => {
        pausedByInteraction = false;
        resumeAutoDismiss();
      }}
      onfocusin={() => {
        pausedByInteraction = true;
        pauseAutoDismiss();
      }}
      onfocusout={() => {
        pausedByInteraction = false;
        resumeAutoDismiss();
      }}
      onpointerdown={handlePointerDown}
      onpointermove={handlePointerMove}
      onpointerup={handlePointerEnd}
      onpointercancel={handlePointerEnd}
      onlostpointercapture={handlePointerEnd}
    >
      <span class="font-display text-[12.5px] font-extrabold">{renderedToast.message}</span>
      {#if renderedToast.actionLabel && renderedToast.onAction}
        <button
          type="button"
          class="press-pill hit-target-44 rounded-full px-2 py-0.5 font-display text-[12px] font-black underline underline-offset-2"
          onclick={() => {
            const action = renderedToast?.onAction;
            beginDismiss();
            action?.();
          }}
        >
          {renderedToast.actionLabel}
        </button>
      {/if}
    </div>
  </div>
{/if}
