<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { audioBridge } from '../lib/audioBridge';
  import {
    formatBugReportText,
    type RuntimeDiagnosticsReport,
  } from '../lib/diagnostics';
  import type { DarkMatMode, Handedness, LightMatMode, ThemeMode } from '../lib/gameState';

  export type SettingsTab = 'settings' | 'guide';

  interface Props {
    theme: ThemeMode;
    lightMat?: LightMatMode;
    darkMat: DarkMatMode;
    handedness: Handedness;
    muted: boolean;
    volume: number;
    vibrationEnabled: boolean;
    initialTab?: SettingsTab;
    onSelectGround: (theme: ThemeMode, darkMat?: DarkMatMode, lightMat?: LightMatMode) => void;
    onToggleHandedness: (hand: Handedness) => void;
    onToggleMuted: () => void;
    onChangeVolume: (volume: number) => void;
    onPreviewVolume: () => void;
    onToggleVibration: (enabled: boolean) => void;
    onReplayTour: () => void;
    onResetProgress: () => void;
    getDiagnostics?: () => RuntimeDiagnosticsReport;
    onNotify?: (message: string) => void;
    onClose: () => void;
  }

  let {
    theme,
    lightMat = 'ceramic',
    darkMat,
    handedness,
    muted,
    volume,
    vibrationEnabled,
    initialTab = 'settings',
    onSelectGround,
    onToggleHandedness,
    onToggleMuted,
    onChangeVolume,
    onPreviewVolume,
    onToggleVibration,
    onReplayTour,
    onResetProgress,
    getDiagnostics,
    onNotify,
    onClose,
  }: Props = $props();

  const HOLD_RESET_MS = 1200;

  let activeTab = $state<SettingsTab>('settings');
  let isOpen = $state(false);
  let isClosing = $state(false);
  let confirmingReset = $state(false);
  let showBugComposer = $state(false);
  let bugNote = $state('');
  let showDiagnosticsPreview = $state(false);
  let diagnosticsSnapshot = $state<RuntimeDiagnosticsReport | null>(null);
  let holdingReset = $state(false);
  let resetHoldProgress = $state(0);
  let resetHoldRaf: number | null = null;
  let resetHoldStartMs = 0;
  let resetHoldPointerId: number | null = null;
  let resetHoldKeyActive = false;
  let previousActiveEl: HTMLElement | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  const volumePct = $derived(Math.round(Math.min(Math.max(volume, 0), 1) * 100));

  const activeGround = $derived<'light_ceramic' | 'light_n5' | 'dark' | 'dim'>(
    theme === 'light'
      ? lightMat === 'munsell_n5'
        ? 'light_n5'
        : 'light_ceramic'
      : darkMat === 'dim_slate'
        ? 'dim'
        : 'dark',
  );

  const groundOptions: {
    id: 'light_ceramic' | 'light_n5' | 'dark' | 'dim';
    label: string;
    subtitle: string;
    swatch: string;
    theme: ThemeMode;
    lightMat?: LightMatMode;
    darkMat?: DarkMatMode;
  }[] = [
    {
      id: 'light_ceramic',
      label: 'Light',
      subtitle: 'Warm Paper',
      swatch: '#EFECE6',
      theme: 'light',
      lightMat: 'ceramic',
    },
    {
      id: 'light_n5',
      label: 'Light · N5',
      subtitle: 'Neutral Gray',
      swatch: '#777777',
      theme: 'light',
      lightMat: 'munsell_n5',
    },
    {
      id: 'dark',
      label: 'Dark · N5',
      subtitle: 'Neutral Gray',
      swatch: '#777777',
      theme: 'dark',
      darkMat: 'munsell_n5',
    },
    {
      id: 'dim',
      label: 'Dim',
      subtitle: 'Slate',
      swatch: '#535353',
      theme: 'dark',
      darkMat: 'dim_slate',
    },
  ];

  function stopResetHold() {
    if (resetHoldRaf !== null) {
      cancelAnimationFrame(resetHoldRaf);
      resetHoldRaf = null;
    }
    holdingReset = false;
    resetHoldProgress = 0;
    resetHoldPointerId = null;
    resetHoldKeyActive = false;
  }

  function startResetHold() {
    if (holdingReset || isClosing) return;
    audioBridge.unlock();
    holdingReset = true;
    resetHoldStartMs = performance.now();

    const step = (now: number) => {
      if (!holdingReset) return;
      const elapsed = now - resetHoldStartMs;
      resetHoldProgress = Math.min(1, elapsed / HOLD_RESET_MS);
      if (elapsed >= HOLD_RESET_MS) {
        stopResetHold();
        handleConfirmReset();
        return;
      }
      resetHoldRaf = requestAnimationFrame(step);
    };
    resetHoldRaf = requestAnimationFrame(step);
  }

  function handleResetPointerDown(ev: PointerEvent) {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    resetHoldPointerId = ev.pointerId;
    try {
      (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    } catch {
      // Ignore iOS Safari setPointerCapture errors on rapidly canceled touches.
    }
    startResetHold();
  }

  function handleResetPointerEnd(ev: PointerEvent) {
    if (resetHoldPointerId === null || ev.pointerId === resetHoldPointerId) {
      stopResetHold();
    }
  }

  function handleResetKeyDown(ev: KeyboardEvent) {
    if (ev.key !== ' ' && ev.key !== 'Enter') return;
    ev.preventDefault();
    if (ev.repeat || resetHoldKeyActive) return;
    resetHoldKeyActive = true;
    startResetHold();
  }

  function handleResetKeyUp(ev: KeyboardEvent) {
    if ((ev.key === ' ' || ev.key === 'Enter') && resetHoldKeyActive) {
      ev.preventDefault();
      stopResetHold();
    }
  }

  function requestClose(afterClose?: () => void) {
    if (isClosing) return;
    stopResetHold();
    isClosing = true;
    isOpen = false;
    closeTimer = setTimeout(() => {
      closeTimer = null;
      if (afterClose) {
        onClose();
        afterClose();
      } else {
        previousActiveEl?.focus?.();
        onClose();
      }
    }, 220);
  }

  function handleWindowKeyDown(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      requestClose();
    }
  }

  function handleConfirmReset() {
    audioBridge.onHapticTick([16, 26, 20]);
    audioBridge.onClear();
    confirmingReset = false;
    requestClose(() => {
      onResetProgress();
    });
  }

  const canNativeShare = $derived(
    typeof navigator !== 'undefined' && typeof navigator.share === 'function',
  );

  const formattedBugReport = $derived(
    diagnosticsSnapshot ? formatBugReportText(bugNote, diagnosticsSnapshot) : '',
  );

  function openBugComposer() {
    audioBridge.onButtonTap();
    if (!showBugComposer) {
      diagnosticsSnapshot = getDiagnostics?.() ?? null;
      showBugComposer = true;
    } else {
      showBugComposer = false;
      showDiagnosticsPreview = false;
    }
  }

  function refreshDiagnostics(): RuntimeDiagnosticsReport | null {
    const fresh = getDiagnostics?.() ?? diagnosticsSnapshot;
    diagnosticsSnapshot = fresh;
    return fresh;
  }

  async function handleCopyBugReport() {
    audioBridge.onButtonTap();
    const diag = refreshDiagnostics();
    if (!diag) return;
    const text = formatBugReportText(bugNote, diag);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else if (typeof document !== 'undefined') {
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
      }
      onNotify?.('Copied — paste in chat to send');
    } catch {
      onNotify?.('Could not copy — try Download .json');
    }
  }

  async function handleShareBugReport() {
    audioBridge.onButtonTap();
    const diag = refreshDiagnostics();
    if (!diag || typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      return;
    }
    const text = formatBugReportText(bugNote, diag);
    try {
      await navigator.share({
        title: 'Splotch Feedback & Bug Report',
        text,
      });
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        await handleCopyBugReport();
      }
    }
  }

  function handleDownloadDiagnosticsJson() {
    audioBridge.onButtonTap();
    const diag = refreshDiagnostics();
    if (!diag || typeof document === 'undefined' || typeof URL === 'undefined') return;
    const payload = JSON.stringify(
      {
        note: bugNote.trim() || null,
        diagnostics: diag,
      },
      null,
      2,
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = diag.capturedAt.slice(0, 10);
    a.href = url;
    a.download = `splotch-diagnostics-${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify?.('Downloaded diagnostics .json');
  }

  function handleReplayTour() {
    audioBridge.onButtonTap();
    requestClose(() => {
      onReplayTour();
    });
  }

  onMount(() => {
    activeTab = initialTab;
    if (typeof document !== 'undefined') {
      previousActiveEl = document.activeElement as HTMLElement | null;
    }
    requestAnimationFrame(() => {
      isOpen = true;
    });
  });

  onDestroy(() => {
    stopResetHold();
    if (closeTimer) clearTimeout(closeTimer);
  });
</script>

<svelte:window onkeydown={handleWindowKeyDown} onblur={stopResetHold} />

<div
  class="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
  role="dialog"
  aria-modal="true"
  aria-label="Studio Settings and Guide"
>
  <div
    data-open={isOpen ? 'true' : 'false'}
    class="studio-backdrop fixed inset-0 bg-black/42 backdrop-blur-[2px]"
    aria-hidden="true"
    onclick={() => requestClose()}
  ></div>

  <div
    data-open={isOpen ? 'true' : 'false'}
    data-closing={isClosing ? 'true' : 'false'}
    class="tactile-sheet studio-sheet relative z-10 flex max-h-[90dvh] w-full max-w-[436px] flex-col overflow-hidden rounded-t-[26px] sm:rounded-[26px]"
  >
    <!-- Header -->
    <div
      class="flex items-center justify-between gap-3 border-b px-4 py-3"
      style="border-color: var(--studio-hairline);"
    >
      <div class="flex min-w-0 items-center gap-2.5">
        <img
          src="/assets/splotch-logo.webp"
          alt="Splotch"
          class="h-8 w-auto shrink-0 object-contain"
          loading="eager"
        />
        <div class="min-w-0">
          <h2 class="truncate font-display text-[17.5px] font-black leading-tight tracking-[-0.015em]">
            Studio Settings
          </h2>
          <p class="truncate font-meta text-[11px] font-semibold opacity-60">
            Real pigment mixing studio
          </p>
        </div>
      </div>

      <button
        type="button"
        class="tactile-btn hit-target-44 h-8 w-8 shrink-0 rounded-full p-0 text-sm"
        aria-label="Close Studio Settings"
        onclick={() => {
          audioBridge.onButtonTap();
          requestClose();
        }}
      >
        <span class="translate-y-[-0.5px]">✕</span>
      </button>
    </div>

    <!-- 2-Tab Segmented Bar -->
    <div class="px-4 pt-3">
      <div
        role="tablist"
        aria-label="Settings and Studio Guide"
        class="grid grid-cols-2 rounded-full border p-1"
        style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'settings'}
          class="press-pill min-h-[36px] rounded-full px-3 py-1.5 font-display text-[13px] font-extrabold tracking-[-0.01em]"
          style:background-color={activeTab === 'settings' ? 'var(--cta-bg)' : 'transparent'}
          style:color={activeTab === 'settings' ? 'var(--cta-fg)' : 'var(--studio-ink)'}
          onclick={() => {
            audioBridge.onButtonTap();
            activeTab = 'settings';
          }}
        >
          Settings
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'guide'}
          class="press-pill min-h-[36px] rounded-full px-3 py-1.5 font-display text-[13px] font-extrabold tracking-[-0.01em]"
          style:background-color={activeTab === 'guide' ? 'var(--cta-bg)' : 'transparent'}
          style:color={activeTab === 'guide' ? 'var(--cta-fg)' : 'var(--studio-ink)'}
          onclick={() => {
            audioBridge.onButtonTap();
            stopResetHold();
            confirmingReset = false;
            activeTab = 'guide';
          }}
        >
          Studio Guide
        </button>
      </div>
    </div>

    <!-- Scrollable Body -->
    <div
      class="overflow-y-auto overscroll-contain px-4 pt-3.5"
      style="padding-bottom: max(18px, env(safe-area-inset-bottom));"
    >
      {#if activeTab === 'settings'}
        <div class="space-y-4">
          <!-- 1. Studio Ground (Theme) -->
          <section>
            <div class="mb-1.5 flex items-baseline justify-between gap-2">
              <h3 class="font-display text-[14px] font-black tracking-[-0.01em]">
                Studio Ground
              </h3>
              <span class="font-meta text-[10.5px] font-semibold opacity-55">
                Color-neutral mat
              </span>
            </div>

            <div class="grid grid-cols-2 gap-2">
              {#each groundOptions as opt (opt.id)}
                {@const selected = activeGround === opt.id}
                <button
                  type="button"
                  data-ground-option={opt.id}
                  aria-pressed={selected}
                  class="press-pill flex items-center gap-2.5 rounded-[15px] border px-2.5 py-2 text-left"
                  style:background-color={selected
                    ? 'var(--studio-surface-muted)'
                    : 'var(--studio-surface)'}
                  style:border-color={selected ? 'var(--studio-ink)' : 'var(--studio-hairline)'}
                  onclick={() => {
                    audioBridge.onButtonTap();
                    onSelectGround(opt.theme, opt.darkMat, opt.lightMat);
                  }}
                >
                  <span
                    class="flex h-7 w-9 shrink-0 items-center justify-center rounded-[8px] border shadow-xs"
                    style="background-color: {opt.swatch}; border-color: var(--studio-border);"
                  >
                    {#if selected}
                      <span
                        class="inline-flex h-4 w-4 items-center justify-center rounded-full text-[9.5px] font-black"
                        style="background-color: {opt.id === 'light_ceramic'
                          ? '#2B2622'
                          : '#FAF8F4'}; color: {opt.id === 'light_ceramic' ? '#FAF8F4' : '#1C1A18'};"
                      >
                        ✓
                      </span>
                    {/if}
                  </span>
                  <div class="min-w-0 leading-tight">
                    <div class="truncate font-display text-[12.5px] font-black">{opt.label}</div>
                    <div class="truncate font-meta text-[10px] font-semibold opacity-60">{opt.subtitle}</div>
                  </div>
                </button>
              {/each}
            </div>

            <p class="mt-1.5 font-meta text-[11px] font-medium leading-snug opacity-65">
              Neutral studio grounds prevent surrounding color cast from tricking your eye.
            </p>
          </section>

          <!-- 2. Palette Knife Hand -->
          <section
            class="flex items-center justify-between gap-3 border-t pt-3.5"
            style="border-color: var(--studio-hairline);"
          >
            <div class="min-w-0">
              <h3 class="font-display text-[14px] font-black leading-tight">Palette Knife Hand</h3>
              <p class="mt-0.5 font-meta text-[11px] font-medium opacity-60">
                Mirrors blade resting side &amp; angle
              </p>
            </div>
            <div
              class="grid shrink-0 grid-cols-2 rounded-full border p-0.5"
              style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
            >
              <button
                type="button"
                aria-pressed={handedness === 'right'}
                class="press-pill whitespace-nowrap rounded-full px-2.5 py-1.5 font-display text-[11.5px] font-extrabold"
                style:background-color={handedness === 'right' ? 'var(--cta-bg)' : 'transparent'}
                style:color={handedness === 'right' ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                onclick={() => {
                  audioBridge.onButtonTap();
                  onToggleHandedness('right');
                }}
              >
                Right-handed
              </button>
              <button
                type="button"
                aria-pressed={handedness === 'left'}
                class="press-pill whitespace-nowrap rounded-full px-2.5 py-1.5 font-display text-[11.5px] font-extrabold"
                style:background-color={handedness === 'left' ? 'var(--cta-bg)' : 'transparent'}
                style:color={handedness === 'left' ? 'var(--cta-fg)' : 'var(--studio-ink)'}
                onclick={() => {
                  audioBridge.onButtonTap();
                  onToggleHandedness('left');
                }}
              >
                Left-handed
              </button>
            </div>
          </section>

          <!-- 3. Sound & Touch -->
          <section
            class="space-y-3 border-t pt-3.5"
            style="border-color: var(--studio-hairline);"
          >
            <div class="font-meta text-[10.5px] font-bold uppercase tracking-[0.07em] opacity-55">
              Sound &amp; Touch
            </div>

            <!-- Studio Sound -->
            <div class="space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <span class="font-display text-[14px] font-black">Studio Sound</span>
                <div
                  class="grid grid-cols-2 rounded-full border p-0.5"
                  style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
                >
                  <button
                    type="button"
                    aria-pressed={!muted}
                    class="press-pill min-w-[66px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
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
                    aria-pressed={muted}
                    class="press-pill min-w-[66px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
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
                <div
                  class="flex items-center gap-3 rounded-[14px] border px-3 py-2"
                  style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
                >
                  <label
                    for="settings-volume-slider"
                    class="shrink-0 font-meta text-[11.5px] font-bold opacity-70"
                  >
                    Volume
                  </label>
                  <input
                    id="settings-volume-slider"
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

            <!-- Vibration -->
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <span class="font-display text-[14px] font-black">Vibration</span>
                <p class="font-meta text-[11px] font-medium opacity-60">
                  Subtle haptic taps on supported devices
                </p>
              </div>
              <div
                class="grid shrink-0 grid-cols-2 rounded-full border p-0.5"
                style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
              >
                <button
                  type="button"
                  aria-pressed={vibrationEnabled}
                  class="press-pill min-w-[66px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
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
                  aria-pressed={!vibrationEnabled}
                  class="press-pill min-w-[66px] rounded-full px-2.5 py-1.5 font-display text-xs font-extrabold"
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
          </section>

          <!-- 4. Quick Tour -->
          <section
            class="flex items-center justify-between gap-3 border-t pt-3.5"
            style="border-color: var(--studio-hairline);"
          >
            <div class="min-w-0">
              <h3 class="font-display text-[14px] font-black leading-tight">Quick Tour</h3>
              <p class="mt-0.5 font-meta text-[11px] font-medium opacity-60">
                Interactive 15-second walkthrough
              </p>
            </div>
            <button
              type="button"
              class="tactile-btn h-9 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[12.5px]"
              onclick={handleReplayTour}
            >
              Replay Studio Tour
            </button>
          </section>

          <!-- 5. Feedback & Bug Report -->
          {#if getDiagnostics}
            <section
              class="rounded-[18px] border p-3.5"
              style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
            >
              <div class="flex items-center justify-between gap-2.5">
                <div class="min-w-0">
                  <h3 class="font-display text-[14px] font-black leading-tight">
                    Feedback &amp; Bug Report
                  </h3>
                  <p class="mt-0.5 font-meta text-[11px] font-medium leading-snug opacity-65">
                    Share an idea or attach session logs to help fix device issues
                  </p>
                </div>
                <button
                  type="button"
                  data-bug-report-toggle="true"
                  aria-expanded={showBugComposer}
                  class="tactile-btn h-9 shrink-0 whitespace-nowrap rounded-full px-3 text-[12px]"
                  onclick={openBugComposer}
                >
                  {showBugComposer ? 'Hide' : 'Report a Bug / Send Feedback'}
                </button>
              </div>

              {#if showBugComposer}
                <div class="mt-3 space-y-2.5">
                  <textarea
                    bind:value={bugNote}
                    rows="3"
                    placeholder="Describe what went wrong or share feedback…"
                    aria-label="Describe what went wrong or share feedback"
                    class="w-full resize-none rounded-[14px] border px-3 py-2 font-meta text-[12.5px] leading-snug focus:outline-none"
                    style="background-color: var(--studio-surface); border-color: var(--studio-hairline); color: var(--studio-ink);"
                  ></textarea>

                  {#if diagnosticsSnapshot}
                    <div
                      class="rounded-[12px] border"
                      style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
                    >
                      <button
                        type="button"
                        aria-expanded={showDiagnosticsPreview}
                        class="flex w-full items-center justify-between gap-2 px-3 py-2 text-left font-meta text-[11px] font-bold opacity-80"
                        onclick={() => {
                          audioBridge.onButtonTap();
                          refreshDiagnostics();
                          showDiagnosticsPreview = !showDiagnosticsPreview;
                        }}
                      >
                        <span class="truncate">
                          Attached session diagnostics ({diagnosticsSnapshot.events.length} events ·
                          device &amp; WebGL info)
                        </span>
                        <span class="shrink-0 opacity-65">
                          {showDiagnosticsPreview ? '▲' : '▼'}
                        </span>
                      </button>

                      {#if showDiagnosticsPreview}
                        <pre
                          class="max-h-40 overflow-auto border-t px-3 py-2 font-mono text-[10px] leading-relaxed opacity-80 whitespace-pre-wrap break-words"
                          style="border-color: var(--studio-hairline);"
                        >{formattedBugReport}</pre>
                      {/if}
                    </div>
                  {/if}

                  <div class="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      class="tactile-btn tactile-btn-primary h-9 rounded-full px-3.5 text-[12px]"
                      onclick={handleCopyBugReport}
                    >
                      Copy Report
                    </button>
                    {#if canNativeShare}
                      <button
                        type="button"
                        class="tactile-btn h-9 rounded-full px-3.5 text-[12px]"
                        onclick={handleShareBugReport}
                      >
                        Share
                      </button>
                    {/if}
                    <button
                      type="button"
                      class="tactile-btn h-9 rounded-full px-3 text-[12px]"
                      onclick={handleDownloadDiagnosticsJson}
                    >
                      Download .json
                    </button>
                  </div>
                </div>
              {/if}
            </section>
          {/if}

          <!-- 6. Progress & Data (Two-Step Inline Reset) -->
          <section
            class="rounded-[18px] border p-3.5"
            style="border-color: rgba(225, 29, 72, 0.24); background-color: rgba(225, 29, 72, 0.05);"
          >
            <div class="font-display text-[13.5px] font-black text-rose-700 dark:text-rose-300">
              Progress &amp; Data
            </div>
            <p class="mt-0.5 font-meta text-[11.5px] font-medium leading-snug opacity-75">
              Clears your daily streak, round history, swatchbook, and current slab mix. Your
              studio ground, sound, and knife settings stay saved.
            </p>

            {#if !confirmingReset}
              <button
                type="button"
                class="press-pill mt-2.5 inline-flex h-9 items-center justify-center rounded-full border border-rose-500/35 bg-rose-500/10 px-3.5 font-display text-[12.5px] font-extrabold text-rose-700 dark:text-rose-300"
                onclick={() => {
                  audioBridge.onButtonTap();
                  confirmingReset = true;
                }}
              >
                Reset All Progress
              </button>
            {:else}
              <div class="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-hold-reset-btn="true"
                  aria-label="Press and hold to erase all progress"
                  class="hold-reset-btn relative inline-flex h-9 items-center justify-center overflow-hidden rounded-full border border-rose-600/45 bg-rose-600/14 px-4 font-display text-[12.5px] font-extrabold shadow-xs {resetHoldProgress > 0.42 ? 'text-white' : 'text-rose-700 dark:text-rose-200'}"
                  style="-webkit-touch-callout: none; user-select: none; -webkit-user-select: none; touch-action: none;"
                  onpointerdown={handleResetPointerDown}
                  onpointerup={handleResetPointerEnd}
                  onpointerleave={stopResetHold}
                  onpointercancel={stopResetHold}
                  onlostpointercapture={stopResetHold}
                  onkeydown={handleResetKeyDown}
                  onkeyup={handleResetKeyUp}
                  onblur={stopResetHold}
                  oncontextmenu={(ev) => ev.preventDefault()}
                >
                  <span
                    aria-hidden="true"
                    class="hold-reset-fill pointer-events-none absolute inset-0 origin-left"
                    style="transform: scaleX({resetHoldProgress > 0.01 ? resetHoldProgress.toFixed(3) : 0}); transition: {holdingReset ? 'none' : 'transform 220ms var(--ease-out)'};"
                  ></span>
                  <span class="relative z-10 whitespace-nowrap">
                    {holdingReset ? 'Hold to Erase…' : 'Hold to Erase'}
                  </span>
                </button>
                <button
                  type="button"
                  class="tactile-btn h-9 rounded-full px-3.5 text-[12.5px]"
                  onclick={() => {
                    audioBridge.onButtonTap();
                    stopResetHold();
                    confirmingReset = false;
                  }}
                >
                  Cancel
                </button>
              </div>
            {/if}
          </section>
        </div>
      {:else}
        <!-- STUDIO GUIDE TAB: 4 Calm Scannable Studio Cards -->
        <div class="space-y-3">
          <!-- Card 1: Real Pigment Physics -->
          <article
            class="rounded-[18px] border p-3.5"
            style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
          >
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-display text-[14.5px] font-black leading-tight">
                Real Pigment Physics
              </h3>
              <div class="flex shrink-0 items-center gap-1" aria-hidden="true">
                <span
                  class="h-4 w-4 rounded-full border"
                  style="background-color: #15437D; border-color: var(--studio-border);"
                ></span>
                <span class="font-meta text-[10px] font-bold opacity-55">+</span>
                <span
                  class="h-4 w-4 rounded-full border"
                  style="background-color: #F4CA16; border-color: var(--studio-border);"
                ></span>
                <span class="font-meta text-[10px] font-bold opacity-55">→</span>
                <span
                  class="h-4 w-4 rounded-full border"
                  style="background-color: #2E7A48; border-color: var(--studio-border);"
                ></span>
              </div>
            </div>
            <p class="mt-1.5 font-meta text-[12px] font-medium leading-relaxed opacity-85">
              Splotch uses <strong>Kubelka-Munk</strong> paint physics to simulate real light
              absorption and scattering in opaque pigment. That is why Blue + Yellow mixes into a
              vivid green instead of digital screen gray—and why high-tinting pigments like
              <strong>Mars Black</strong> and <strong>Phthalo Blue</strong> shift a mix rapidly
              even in tiny amounts.
            </p>
          </article>

          <!-- Card 2: Match Score & ΔE00 -->
          <article
            class="rounded-[18px] border p-3.5"
            style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
          >
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-display text-[14.5px] font-black leading-tight">
                Match Score &amp; ΔE00
              </h3>
              <span
                class="rounded-full border px-2 py-0.5 font-meta text-[10px] font-bold uppercase tracking-[0.05em] opacity-75"
                style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
              >
                CIEDE2000
              </span>
            </div>
            <p class="mt-1.5 font-meta text-[12px] font-medium leading-relaxed opacity-85">
              Accuracy is scored with <strong>ΔE00</strong>, the studio standard for how far apart
              two colors look to the human eye (lower is closer).
            </p>
            <div class="mt-2.5 space-y-1.5 font-meta text-[11.5px]">
              <div
                class="flex items-center justify-between gap-2 rounded-[11px] border px-2.5 py-1.5"
                style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
              >
                <span class="flex items-center gap-1.5 font-bold tabular-nums">
                  <span class="h-2.5 w-2.5 rounded-full bg-emerald-500"></span>
                  ΔE ≤ 1 · 98–100%
                </span>
                <span class="text-right font-medium opacity-75">Virtually identical to the eye</span>
              </div>
              <div
                class="flex items-center justify-between gap-2 rounded-[11px] border px-2.5 py-1.5"
                style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
              >
                <span class="flex items-center gap-1.5 font-bold tabular-nums">
                  <span class="h-2.5 w-2.5 rounded-full bg-amber-500"></span>
                  ΔE 1–2.5 · 92–97%
                </span>
                <span class="text-right font-medium opacity-75">Close gallery match</span>
              </div>
              <div
                class="flex items-center justify-between gap-2 rounded-[11px] border px-2.5 py-1.5"
                style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
              >
                <span class="flex items-center gap-1.5 font-bold tabular-nums">
                  <span class="h-2.5 w-2.5 rounded-full bg-rose-500"></span>
                  ΔE &gt; 5 · &lt; 79%
                </span>
                <span class="text-right font-medium opacity-75">Clearly distinct</span>
              </div>
            </div>
          </article>

          <!-- Card 3: Reading Eye Tips -->
          <article
            class="rounded-[18px] border p-3.5"
            style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
          >
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-display text-[14.5px] font-black leading-tight">
                Reading Eye Tips
              </h3>
              <span class="font-meta text-[10.5px] font-bold opacity-60">Hue · Value · Chroma</span>
            </div>
            <p class="mt-1.5 font-meta text-[12px] font-medium leading-relaxed opacity-85">
              After each round, OKLCH coaching breaks down how to steer your next mix:
            </p>
            <ul class="mt-2 space-y-1.5 font-meta text-[12px] leading-snug">
              <li class="flex items-start gap-2">
                <span
                  class="mt-0.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style="background: conic-gradient(#E03025, #F4CA16, #2E7A48, #15437D, #A8245E, #E03025);"
                ></span>
                <span><strong>Hue:</strong> Warmer or cooler direction around the color wheel.</span>
              </li>
              <li class="flex items-start gap-2">
                <span
                  class="mt-0.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full border"
                  style="background: linear-gradient(135deg, #FAF8F4 45%, #232120 55%); border-color: var(--studio-border);"
                ></span>
                <span><strong>Value:</strong> Lighter or darker tone (White &amp; Black shift value fastest).</span>
              </li>
              <li class="flex items-start gap-2">
                <span
                  class="mt-0.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style="background: linear-gradient(90deg, #9A958E 0%, #D94F3D 100%);"
                ></span>
                <span><strong>Chroma:</strong> Richer or softer saturation (complementary pigments mute chroma).</span>
              </li>
            </ul>
          </article>

          <!-- Card 4: Studio Gestures & Screen Tip -->
          <article
            class="rounded-[18px] border p-3.5"
            style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
          >
            <h3 class="font-display text-[14.5px] font-black leading-tight">
              Studio Gestures &amp; Screen Tip
            </h3>
            <ul class="mt-2 space-y-1.5 font-meta text-[12px] leading-snug opacity-90">
              <li>
                <strong>Tap</strong> any dollop to squeeze paint onto the slab (up to 10 dabs).
              </li>
              <li>
                <strong>Drag</strong> across the slab with your knife to swirl pigments smooth.
              </li>
              <li>
                <strong>Auto-Mix</strong> swirls unblended paint smooth in one tap—keep tapping
                dollops to queue your next dab.
              </li>
              <li>
                <strong>½ Toss Half</strong> halves blended paint so you can dial in delicate
                <code>0.5</code> or <code>0.25</code> ratios.
              </li>
              <li>
                <strong>Hold Flat</strong> in the slab corner to peek at raw unlit color without gloss.
              </li>
              <li>
                <strong>Hold Undo</strong> to clear the entire slab in one move.
              </li>
            </ul>
            <div
              class="mt-2.5 rounded-[12px] border px-2.5 py-2 font-meta text-[11.5px] font-medium leading-snug"
              style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
            >
              <strong class="font-display font-extrabold">Screen tip:</strong>
              Pause <strong>True Tone</strong>, <strong>Night Shift</strong>, or
              <strong>Eye Comfort</strong> (and use <strong>Normal / sRGB</strong> instead of Vivid on Android) so display filters don't skew neutrals.
            </div>
          </article>
        </div>
      {/if}
    </div>
  </div>
</div>
