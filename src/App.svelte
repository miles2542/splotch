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
  import { SlabEngine } from './engine/slab';
  import { audioBridge, mountAudioEngine } from './lib/audioBridge';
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
  import MixingSlab from './components/MixingSlab.svelte';
  import PigmentTray from './components/PigmentTray.svelte';
  import RoundBreakdownSheet from './components/RoundBreakdownSheet.svelte';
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
  let mixProgress = $state(0);

  let showBreakdown = $state(false);
  let showSwatchbook = $state(false);
  let isFinishing = $state(false);
  let isReplayingOptimal = $state(false);
  let tossPulseKey = $state(0);

  let fullShakeKey = $state(0);
  let showFullHint = $state(false);
  let fullHintTimer: ReturnType<typeof setTimeout> | null = null;

  interface FlyingDrop {
    id: number;
    x: number;
    y: number;
    dx: number;
    dy: number;
    hex: string;
  }
  let flyingDrops = $state<FlyingDrop[]>([]);
  let dropSeq = 0;
  let dropTimers: ReturnType<typeof setTimeout>[] = [];
  let islandEl: HTMLElement | undefined = $state();

  let clearToast = $state(false);
  let clearToastTimer: ReturnType<typeof setTimeout> | null = null;
  let replayTimers: ReturnType<typeof setTimeout>[] = [];
  let finishTimer: ReturnType<typeof setTimeout> | null = null;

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
        persisted.settings.theme === 'dark' ? '#181A1E' : '#F4F2EE',
      );
    }
  });

  function clearPendingTimers() {
    if (clearToastTimer) clearTimeout(clearToastTimer);
    if (finishTimer) clearTimeout(finishTimer);
    if (fullHintTimer) clearTimeout(fullHintTimer);
    for (const id of replayTimers) clearTimeout(id);
    for (const id of dropTimers) clearTimeout(id);
    replayTimers = [];
    dropTimers = [];
    flyingDrops = [];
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
    mixProgress = slab.getMixProgress();
  }

  function resetRound(nextTarget: ActiveTarget) {
    clearPendingTimers();
    isFinishing = false;
    isReplayingOptimal = false;
    showBreakdown = false;
    roundBreakdown = null;
    target = nextTarget;
    mix = createPigmentMix('classic_10dab');
    showFullHint = false;
    slab.clear();
    mixProgress = 0;
  }

  function handleSelectMode(mode: Exclude<GameMode, 'challenge'>) {
    if (mode === 'daily') {
      resetRound(getDailyTarget(todayKey));
    } else {
      resetRound(createEndlessTarget());
    }
  }

  function spawnFlyingDrop(hex: string, origin?: { x: number; y: number }) {
    if (!origin || !islandEl) return;
    const rect = islandEl.getBoundingClientRect();
    const targetX = rect.left + rect.width * 0.5;
    const targetY = rect.top + rect.height * 0.58;
    const id = ++dropSeq;
    const drop: FlyingDrop = {
      id,
      x: origin.x,
      y: origin.y,
      dx: targetX - origin.x,
      dy: targetY - origin.y,
      hex,
    };
    flyingDrops = [...flyingDrops, drop];
    const t = setTimeout(() => {
      flyingDrops = flyingDrops.filter((d) => d.id !== id);
    }, 260);
    dropTimers.push(t);
  }

  function handleFullTrayTap() {
    audioBridge.unlock();
    audioBridge.onErrorBonk();
    fullShakeKey += 1;
    showFullHint = true;
    if (fullHintTimer) clearTimeout(fullHintTimer);
    fullHintTimer = setTimeout(() => {
      showFullHint = false;
    }, 1900);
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

    spawnFlyingDrop(pigment.hex, origin);
    syncTargetColorToSlab(nextMix);
    slab.dropDab(hexToSRGB(pigment.hex));
    mixProgress = slab.getMixProgress();

    audioBridge.onDab(index, totalVolume(nextMix));
  }

  function handleUndo() {
    if (mix.history.length === 0 || isFinishing || isReplayingOptimal) return;
    audioBridge.unlock();
    clearToast = false;
    showFullHint = false;

    const nextMix = undo(mix);
    mix = nextMix;
    rebuildSlabFromMix(nextMix);
    audioBridge.onUndo();
  }

  function handleClearSlab() {
    if (isEmpty || isFinishing || isReplayingOptimal) return;
    audioBridge.unlock();
    showFullHint = false;

    const nextMix = clearMix(mix);
    mix = nextMix;
    slab.clear();
    mixProgress = 0;
    audioBridge.onClear();

    clearToast = true;
    if (clearToastTimer) clearTimeout(clearToastTimer);
    clearToastTimer = setTimeout(() => {
      clearToast = false;
    }, 3200);
  }

  function handleTossHalf() {
    if (isEmpty || isFinishing || isReplayingOptimal) return;
    audioBridge.unlock();
    showFullHint = false;

    const nextMix = tossHalf(mix);
    mix = nextMix;
    syncTargetColorToSlab(nextMix);
    slab.tossHalf();
    mixProgress = slab.getMixProgress();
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
    isFinishing = true;

    const currentMixHex = mixPigmentsToHex(mix);
    if (currentMixHex) {
      slab.setTargetColor(hexToSRGB(currentMixHex));
    }

    if (slab.getMixProgress() < 0.95) {
      slab.smoothFinishBlend();
      mixProgress = 1;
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
    showBreakdown = false;
    isReplayingOptimal = true;
    clearPendingTimers();

    slab.clear();
    slab.setTargetColor(hexToSRGB(optimal.hex));

    const dabQueue: PigmentId[] = [];
    for (const [id, count] of Object.entries(optimal.amounts) as [PigmentId, number][]) {
      const n = Math.round(count);
      for (let i = 0; i < n; i++) dabQueue.push(id);
    }

    const stepMs = Math.max(70, Math.min(140, Math.floor(760 / Math.max(1, dabQueue.length))));
    dabQueue.forEach((pid, idx) => {
      const t = setTimeout(() => {
        slab.dropDab(hexToSRGB(PIGMENT_BY_ID[pid].hex));
        audioBridge.onDab(idx % 9, idx + 1);
      }, idx * stepMs);
      replayTimers.push(t);
    });

    const blendStart = dabQueue.length * stepMs + 120;
    replayTimers.push(
      setTimeout(() => {
        slab.smoothFinishBlend();
        audioBridge.onFinishBlend();
      }, blendStart),
    );

    replayTimers.push(
      setTimeout(() => {
        isReplayingOptimal = false;
        showBreakdown = true;
      }, blendStart + 440),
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
      {dabCount}
      {mixProgress}
      showOnboarding={!persisted.settings.hasSeenOnboarding}
      {tossPulseKey}
      {isReplayingOptimal}
      onMixProgressChange={(p) => (mixProgress = p)}
      onFirstInteraction={markOnboardingSeen}
    />
  </section>

  {#if clearToast}
    <div class="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center px-4">
      <div
        class="tactile-card pointer-events-auto flex items-center gap-3 rounded-full px-3.5 py-1.5 text-xs font-bold"
      >
        <span>Slab cleared</span>
        <button
          type="button"
          class="font-display font-black underline underline-offset-2"
          onclick={handleUndo}
        >
          Undo
        </button>
      </div>
    </div>
  {/if}

  {#if showFullHint}
    <div class="pointer-events-none fixed inset-x-0 bottom-[168px] z-40 flex justify-center px-4">
      <div
        role="status"
        aria-live="polite"
        class="tactile-card rounded-full px-3.5 py-1.5 font-display text-xs font-extrabold"
      >
        Full! Tap Toss Half or Done
      </div>
    </div>
  {/if}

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
    canTossHalf={!isEmpty}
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
    onWatchOptimal={handleWatchOptimal}
    onPlayNext={() => resetRound(createEndlessTarget())}
    onRemix={() => resetRound(target)}
    onClose={() => (showBreakdown = false)}
  />
{/if}

{#if flyingDrops.length > 0}
  <div class="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">
    {#each flyingDrops as drop (drop.id)}
      <span
        class="animate-flying-drop fixed h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-black/25 shadow-md will-change-transform"
        style="left: {drop.x.toFixed(1)}px; top: {drop.y.toFixed(1)}px; --dx: {drop.dx.toFixed(1)}px; --dy: {drop.dy.toFixed(1)}px; background-color: {drop.hex};"
      ></span>
    {/each}
  </div>
{/if}

{#if showSwatchbook}
  <SwatchbookModal
    {persisted}
    onClose={() => (showSwatchbook = false)}
  />
{/if}
