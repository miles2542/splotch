<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    addDab,
    canAddDab,
    clearMix,
    createPigmentMix,
    getArtistCoaching,
    hexToSRGB,
    isEmptyMix,
    mixPigmentsToHex,
    PIGMENT_BY_ID,
    solveRecipe,
    tossHalf,
    totalVolume,
    undo,
    type CoachingResult,
    type PigmentDef,
    type PigmentId,
    type PigmentMix,
    type SolverResult,
  } from './engine/color';
  import { SlabEngine, type SwirlReplayFrame } from './engine/slab';
  import { audioBridge, mountAudioEngine } from './lib/audioBridge';
  import { STUDIO_ASSETS } from './lib/studioAssets';
  import {
    computeClosenessArc,
    createEndlessTarget,
    getDailyNumber,
    getDailyTarget,
    getIslandSurfaceHex,
    getTodayDateKey,
    loadPersistedState,
    parseChallengeFromSearch,
    recordRoundResult,
    savePersistedState,
    type ActiveTarget,
    type DarkMatMode,
    type GameMode,
    type Handedness,
    type PersistedSplotchState,
    type ThemeMode,
  } from './lib/gameState';
  import ActionBar from './components/ActionBar.svelte';
  import MixingSlab, { type SlabPlopEvent } from './components/MixingSlab.svelte';
  import PigmentTray from './components/PigmentTray.svelte';
  import RoundBreakdownSheet from './components/RoundBreakdownSheet.svelte';
  import StudioToast, { type ToastItem } from './components/StudioToast.svelte';
  import SwatchbookModal from './components/SwatchbookModal.svelte';
  import TargetSwatchStrip from './components/TargetSwatchStrip.svelte';
  import TopBar from './components/TopBar.svelte';

  const todayKey = getTodayDateKey();
  const dailyNumber = getDailyNumber(todayKey);

  function resolveInitialTarget(): ActiveTarget {
    if (typeof window !== 'undefined') {
      const challenge = parseChallengeFromSearch(window.location.search);
      if (challenge) return challenge;
    }
    return getDailyTarget(todayKey);
  }

  let persisted = $state<PersistedSplotchState>(loadPersistedState());
  let target = $state<ActiveTarget>(resolveInitialTarget());
  let mix = $state<PigmentMix>(createPigmentMix('classic_10dab'));
  let isBlended = $state(false);

  let showBreakdown = $state(false);
  let showSwatchbook = $state(false);
  let isFinishing = $state(false);
  let isReplayingOptimal = $state(false);
  let replayKnifePose = $state<SwirlReplayFrame | null>(null);
  let tossPulseKey = $state(0);

  let fullShakeKey = $state(0);

  interface ExtrudeDrop {
    id: number;
    x: number;
    y: number;
    dx: number;
    dy: number;
    hex: string;
  }
  let extrudeDrops = $state<ExtrudeDrop[]>([]);
  let plopEvents = $state<SlabPlopEvent[]>([]);
  let dropSeq = 0;
  let plopSeq = 0;
  let dropTimers: ReturnType<typeof setTimeout>[] = [];
  let islandEl: HTMLElement | undefined = $state();
  let slabEl: HTMLDivElement | null = null;

  let activeToast = $state<ToastItem | null>(null);
  let toastSeq = 0;
  let replayTimers: ReturnType<typeof setTimeout>[] = [];
  let replayToken = 0;
  let finishTimer: ReturnType<typeof setTimeout> | null = null;
  let breakdownOpenerEl = $state.raw<HTMLElement | null>(null);

  let roundBreakdown = $state<{
    mixHex: string;
    coaching: CoachingResult;
    optimal: SolverResult;
    dabsUsed: number;
    newlyUnlockedSwatch: boolean;
  } | null>(null);

  const slab = new SlabEngine();

  const volume = $derived(totalVolume(mix));
  const isEmpty = $derived(isEmptyMix(mix));
  const dabCount = $derived(
    mix.history.reduce((acc, a) => (a.type === 'ADD_DAB' ? acc + 1 : a.type === 'CLEAR' ? 0 : acc), 0),
  );
  const isTrayFull = $derived(!canAddDab(mix, 1.0) && !isFinishing && !isReplayingOptimal);
  const canDab = $derived(canAddDab(mix, 1.0) && !isFinishing && !isReplayingOptimal);
  const closenessArc = $derived(computeClosenessArc(mix.history, target.hex));
  const surfaceHex = $derived(
    getIslandSurfaceHex(persisted.settings.theme, persisted.settings.darkMat),
  );
  const dailyDoneToday = $derived(Boolean(persisted.dailyCompleted[todayKey]));
  const swatchCount = $derived(Object.keys(persisted.swatchbook).length);

  let unmountAudio: (() => void) | null = null;

  onMount(() => {
    unmountAudio = mountAudioEngine({ initialMuted: persisted.settings.muted });
    audioBridge.setMuted(persisted.settings.muted);
  });

  onDestroy(() => {
    clearPendingTimers();
    unmountAudio?.();
    unmountAudio = null;
  });

  $effect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.theme = persisted.settings.theme;
    document.documentElement.dataset.darkMat = persisted.settings.darkMat;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute(
        'content',
        persisted.settings.theme === 'dark' ? '#1B1A19' : '#F3EFE8',
      );
    }
  });

  function showToast(
    message: string,
    opts?: { actionLabel?: string; onAction?: () => void; durationMs?: number },
  ) {
    activeToast = {
      id: ++toastSeq,
      message,
      actionLabel: opts?.actionLabel,
      onAction: opts?.onAction,
      durationMs: opts?.durationMs ?? 2200,
    };
  }

  function clearPendingTimers() {
    replayToken += 1;
    slab.cancelSwirlMix();
    replayKnifePose = null;
    audioBridge.onKnifeEnd();
    if (finishTimer) {
      clearTimeout(finishTimer);
      finishTimer = null;
    }
    for (const id of replayTimers) clearTimeout(id);
    for (const id of dropTimers) clearTimeout(id);
    replayTimers = [];
    dropTimers = [];
    extrudeDrops = [];
    plopEvents = [];
  }

  function syncBlendFromSlab() {
    isBlended = slab.isBlended();
  }

  function updateSettings(patch: Partial<PersistedSplotchState['settings']>) {
    persisted = {
      ...persisted,
      settings: {
        ...persisted.settings,
        ...patch,
      },
    };
    savePersistedState(persisted);
  }

  function markOnboardingSeen() {
    if (!persisted.settings.hasSeenOnboarding) {
      updateSettings({ hasSeenOnboarding: true });
    }
  }

  function syncTargetColorToSlab(nextMix: PigmentMix) {
    const hex = mixPigmentsToHex(nextMix);
    slab.setTargetColor(hex ? hexToSRGB(hex) : null);
    return hex;
  }

  function rebuildSlabFromMix(nextMix: PigmentMix) {
    slab.clear();
    const hex = syncTargetColorToSlab(nextMix);

    for (const action of nextMix.history) {
      if (action.type === 'ADD_DAB') {
        const rgb = hexToSRGB(PIGMENT_BY_ID[action.pigmentId].hex);
        slab.dropDab(rgb);
      } else if (action.type === 'TOSS_HALF') {
        slab.tossHalf();
      } else if (action.type === 'CLEAR') {
        slab.clear();
      }
    }

    if (hex) {
      slab.setTargetColor(hexToSRGB(hex));
    }
    syncBlendFromSlab();
  }

  function resetRound(nextTarget: ActiveTarget) {
    clearPendingTimers();
    isFinishing = false;
    isReplayingOptimal = false;
    showBreakdown = false;
    roundBreakdown = null;
    target = nextTarget;
    mix = createPigmentMix('classic_10dab');
    activeToast = null;
    slab.clear();
    isBlended = false;
  }

  function handleSelectMode(mode: Exclude<GameMode, 'challenge'>) {
    if (mode === 'daily') {
      resetRound(getDailyTarget(todayKey));
    } else {
      resetRound(createEndlessTarget());
    }
  }

  function prefersReducedMotion(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function spawnSlabPlop(hex: string, normX: number, normY: number) {
    if (prefersReducedMotion()) return;
    const id = ++plopSeq;
    plopEvents = [...plopEvents, { id, x: normX, y: normY, hex }];
    const t = setTimeout(() => {
      plopEvents = plopEvents.filter((p) => p.id !== id);
    }, 260);
    dropTimers.push(t);
  }

  function spawnExtrudeAndPlop(
    hex: string,
    normX: number,
    normY: number,
    origin?: { x: number; y: number },
  ) {
    if (prefersReducedMotion()) return;
    const targetRect = slabEl?.getBoundingClientRect() ?? islandEl?.getBoundingClientRect();
    if (origin && targetRect) {
      const targetX = targetRect.left + targetRect.width * normX;
      const targetY = targetRect.top + targetRect.height * normY;
      const id = ++dropSeq;
      const drop: ExtrudeDrop = {
        id,
        x: origin.x,
        y: origin.y,
        dx: targetX - origin.x,
        dy: targetY - origin.y,
        hex,
      };
      extrudeDrops = [...extrudeDrops, drop];
      const clearDrop = setTimeout(() => {
        extrudeDrops = extrudeDrops.filter((d) => d.id !== id);
      }, 240);
      const triggerPlop = setTimeout(() => {
        spawnSlabPlop(hex, normX, normY);
      }, 150);
      dropTimers.push(clearDrop, triggerPlop);
    } else {
      spawnSlabPlop(hex, normX, normY);
    }
  }

  function handleFullTrayTap() {
    audioBridge.unlock();
    audioBridge.onErrorBonk();
    fullShakeKey += 1;
    showToast('Full! Tap Toss Half or Done', { durationMs: 1900 });
  }

  function handleAddDab(pigment: PigmentDef, index: number, origin?: { x: number; y: number }) {
    if (!canDab) {
      if (isTrayFull) handleFullTrayTap();
      return;
    }
    audioBridge.unlock();
    markOnboardingSeen();

    const nextMix = addDab(mix, pigment.id, 1.0);
    if (nextMix === mix) return;
    mix = nextMix;

    syncTargetColorToSlab(nextMix);
    const placement = slab.dropDab(hexToSRGB(pigment.hex));
    syncBlendFromSlab();
    spawnExtrudeAndPlop(pigment.hex, placement.x, placement.y, origin);

    audioBridge.onDab(index, totalVolume(nextMix));
  }

  function handleUndo() {
    if (mix.history.length === 0 || isFinishing || isReplayingOptimal) return;
    audioBridge.unlock();
    activeToast = null;

    const nextMix = undo(mix);
    mix = nextMix;
    rebuildSlabFromMix(nextMix);
    audioBridge.onUndo();
  }

  function handleClearSlab() {
    if (isEmpty || isFinishing || isReplayingOptimal) return;
    audioBridge.unlock();

    const nextMix = clearMix(mix);
    mix = nextMix;
    slab.clear();
    isBlended = false;
    audioBridge.onClear();

    showToast('Slab cleared', {
      actionLabel: 'Undo',
      onAction: handleUndo,
      durationMs: 3200,
    });
  }

  function handleTossHalf() {
    if (isEmpty || dabCount === 0 || !isBlended || isFinishing || isReplayingOptimal) return;
    audioBridge.unlock();
    activeToast = null;

    const nextMix = tossHalf(mix);
    mix = nextMix;
    syncTargetColorToSlab(nextMix);
    slab.tossHalf();
    syncBlendFromSlab();
    tossPulseKey += 1;
    audioBridge.onTossHalf();
  }

  function finalizeAndReveal() {
    const finalHex = mixPigmentsToHex(mix);
    if (!finalHex) {
      isFinishing = false;
      return;
    }

    const coaching = getArtistCoaching(finalHex, target.hex);
    const optimal = solveRecipe(target.hex, { maxDabs: 10 });
    const dabsUsed = totalVolume(mix);

    const { state: nextPersisted, newlyUnlockedSwatch } = recordRoundResult(persisted, {
      target,
      mixHex: finalHex,
      score: coaching.score,
      deltaE: coaching.deltaE,
      dabsUsed,
    });
    persisted = nextPersisted;
    savePersistedState(persisted);

    roundBreakdown = {
      mixHex: finalHex.toUpperCase(),
      coaching,
      optimal,
      dabsUsed,
      newlyUnlockedSwatch,
    };
    isFinishing = false;
    showBreakdown = true;
    audioBridge.onReveal(coaching.score);
  }

  function handleDone() {
    if (isEmpty || isFinishing || isReplayingOptimal) return;
    audioBridge.unlock();
    activeToast = null;
    if (typeof document !== 'undefined') {
      const active = document.activeElement as HTMLElement | null;
      breakdownOpenerEl = active && active !== document.body ? active : null;
    }
    isFinishing = true;

    const currentMixHex = mixPigmentsToHex(mix);
    if (currentMixHex) {
      slab.setTargetColor(hexToSRGB(currentMixHex));
    }

    if (slab.getMixProgress() < 0.95) {
      slab.smoothFinishBlend();
      syncBlendFromSlab();
      audioBridge.onFinishBlend();
      finishTimer = setTimeout(() => {
        finalizeAndReveal();
      }, 240);
    } else {
      finalizeAndReveal();
    }
  }

  function handleWatchOptimal() {
    if (!roundBreakdown) return;
    const optimal = roundBreakdown.optimal;
    clearPendingTimers();
    const myToken = replayToken;
    showBreakdown = false;
    isReplayingOptimal = true;

    slab.clear();
    slab.setTargetColor(hexToSRGB(optimal.hex));
    syncBlendFromSlab();

    const dabQueue: PigmentId[] = [];
    for (const [id, count] of Object.entries(optimal.amounts) as [PigmentId, number][]) {
      const n = Math.round(count);
      for (let i = 0; i < n; i++) dabQueue.push(id);
    }

    // Slower, legible dab-by-dab drop (~260-340ms cadence)
    const stepMs =
      dabQueue.length <= 5
        ? 320
        : Math.max(260, Math.min(340, Math.round(1900 / Math.max(1, dabQueue.length))));
    const initialBeatMs = 150;

    dabQueue.forEach((pid, idx) => {
      const t = setTimeout(() => {
        if (myToken !== replayToken) return;
        const pigHex = PIGMENT_BY_ID[pid].hex;
        const placement = slab.dropDab(hexToSRGB(pigHex));
        spawnSlabPlop(pigHex, placement.x, placement.y);
        syncBlendFromSlab();
        audioBridge.onDab(idx % 9, idx + 1);
      }, initialBeatMs + idx * stepMs);
      replayTimers.push(t);
    });

    const swirlStartMs = initialBeatMs + dabQueue.length * stepMs + 220;
    replayTimers.push(
      setTimeout(() => {
        if (myToken !== replayToken) return;
        audioBridge.onKnifeStart();
        let lastAudioMs = 0;
        const swirlDurationMs = prefersReducedMotion() ? 420 : 1350;

        void slab
          .animateSwirlMix(swirlDurationMs, (frame) => {
            if (myToken !== replayToken) return;
            replayKnifePose = frame;
            isBlended = frame.isBlended;
            const now = performance.now();
            if (now - lastAudioMs >= 65) {
              lastAudioMs = now;
              audioBridge.onKnifeMove(0.52, true);
            }
          })
          .then(() => {
            if (myToken !== replayToken) return;
            replayKnifePose = null;
            audioBridge.onKnifeEnd();
            audioBridge.onFinishBlend();
            syncBlendFromSlab();

            replayTimers.push(
              setTimeout(() => {
                if (myToken !== replayToken) return;
                isReplayingOptimal = false;
                showBreakdown = true;
              }, 380),
            );
          });
      }, swirlStartMs),
    );
  }

  function handleToggleTheme(theme: ThemeMode) {
    updateSettings({ theme });
  }

  function handleToggleDarkMat(darkMat: DarkMatMode) {
    updateSettings({ darkMat });
  }

  function handleToggleHandedness(handedness: Handedness) {
    updateSettings({ handedness });
  }

  function handleToggleMuted() {
    const nextMuted = !persisted.settings.muted;
    audioBridge.setMuted(nextMuted);
    updateSettings({ muted: nextMuted });
    if (!nextMuted) {
      audioBridge.unlock();
      audioBridge.onButtonTap();
    }
  }
</script>

<main
  class="mx-auto flex h-[100dvh] w-full max-w-[460px] flex-col overflow-hidden"
  style="background-color: var(--studio-bg); color: var(--studio-ink);"
>
  <TopBar
    {target}
    {dailyNumber}
    {dailyDoneToday}
    theme={persisted.settings.theme}
    darkMat={persisted.settings.darkMat}
    handedness={persisted.settings.handedness}
    muted={persisted.settings.muted}
    {swatchCount}
    onSelectMode={handleSelectMode}
    onOpenSwatchbook={() => (showSwatchbook = true)}
    onToggleTheme={handleToggleTheme}
    onToggleDarkMat={handleToggleDarkMat}
    onToggleHandedness={handleToggleHandedness}
    onToggleMuted={handleToggleMuted}
  />

  <section
    bind:this={islandEl}
    aria-label="Color-Critical Mixing Island"
    class="color-island mx-3.5 mt-1 flex min-h-0 flex-1 flex-col overflow-hidden rounded-[22px]"
  >
    <TargetSwatchStrip {target} {volume} {fullShakeKey} />
    <MixingSlab
      {slab}
      {surfaceHex}
      handedness={persisted.settings.handedness}
      {isEmpty}
      showOnboarding={!persisted.settings.hasSeenOnboarding}
      {tossPulseKey}
      {isReplayingOptimal}
      {replayKnifePose}
      {plopEvents}
      onBlendedChange={(blended) => {
        isBlended = blended;
      }}
      onFirstInteraction={markOnboardingSeen}
      onSlabEl={(el) => (slabEl = el)}
    />
  </section>

  <StudioToast toast={activeToast} onDismiss={() => (activeToast = null)} />

  <PigmentTray
    amounts={mix.amounts}
    disabled={isFinishing || isReplayingOptimal}
    full={isTrayFull}
    {fullShakeKey}
    onAddDab={handleAddDab}
    onFullTrayTap={handleFullTrayTap}
  />

  <ActionBar
    canUndo={mix.history.length > 0}
    canTossHalf={!isEmpty && dabCount > 0 && isBlended}
    canDone={!isEmpty}
    busy={isFinishing || isReplayingOptimal}
    onUndo={handleUndo}
    onClear={handleClearSlab}
    onTossHalf={handleTossHalf}
    onDone={handleDone}
  />
</main>

{#if showBreakdown && roundBreakdown}
  <RoundBreakdownSheet
    {target}
    mixHex={roundBreakdown.mixHex}
    mixAmounts={mix.amounts}
    dabsUsed={roundBreakdown.dabsUsed}
    {closenessArc}
    coaching={roundBreakdown.coaching}
    optimal={roundBreakdown.optimal}
    newlyUnlockedSwatch={roundBreakdown.newlyUnlockedSwatch}
    playerName={persisted.settings.playerName}
    returnFocusTo={breakdownOpenerEl}
    onWatchOptimal={handleWatchOptimal}
    onPlayNext={() => resetRound(createEndlessTarget())}
    onRemix={() => resetRound(target)}
    onClose={() => (showBreakdown = false)}
    onNotify={(msg) => showToast(msg, { durationMs: 1800 })}
  />
{/if}

{#if extrudeDrops.length > 0}
  <div class="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">
    {#each extrudeDrops as drop (drop.id)}
      <div
        class="animate-extrude-drop fixed h-8 w-6 -translate-x-1/2 -translate-y-1/2 will-change-transform"
        style="left: {drop.x.toFixed(1)}px; top: {drop.y.toFixed(1)}px; --dx: {drop.dx.toFixed(1)}px; --dy: {drop.dy.toFixed(1)}px;"
      >
        {#if STUDIO_ASSETS.tubeTip}
          <img
            src={STUDIO_ASSETS.tubeTip}
            alt=""
            class="h-full w-full object-contain drop-shadow-[0_3px_5px_rgba(0,0,0,0.22)]"
            draggable="false"
          />
        {:else}
          <!-- Sculpted glossy paint extrusion bead (PNG-swappable via STUDIO_ASSETS.tubeTip) -->
          <svg
            viewBox="0 0 28 36"
            class="h-full w-full overflow-visible drop-shadow-[0_3px_5px_rgba(0,0,0,0.24)]"
          >
            <path
              d="M14 2 C17 7, 25 14, 25 22 C25 29, 20 34, 14 34 C8 34, 3 29, 3 22 C3 14, 11 7, 14 2 Z"
              fill={drop.hex}
              stroke="rgba(0,0,0,0.2)"
              stroke-width="1.2"
            />
            <path
              d="M5 24 C6 30, 10 33, 14 33 C19 33, 23 29, 23.5 23 C21 27, 18 29.5, 14 29.5 C10 29.5, 7 27.5, 5 24 Z"
              fill="#000000"
              opacity="0.16"
            />
            <ellipse
              cx="11"
              cy="17"
              rx="3.2"
              ry="5.2"
              transform="rotate(-14 11 17)"
              fill="#FFFFFF"
              opacity="0.46"
            />
          </svg>
        {/if}
      </div>
    {/each}
  </div>
{/if}

{#if showSwatchbook}
  <SwatchbookModal
    {persisted}
    onClose={() => (showSwatchbook = false)}
  />
{/if}
