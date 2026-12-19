<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    addDab,
    buildOptimalPlaySteps,
    canAddDab,
    canTossHalf,
    clearMix,
    createEmptyAmounts,
    createPigmentMix,
    getArtistCoaching,
    hexToSRGB,
    isEmptyMix,
    mixPigmentsToHex,
    PIGMENT_BY_ID,
    solveRecipe,
    STUDIO_VIBE_BY_ID,
    tossHalf,
    totalVolume,
    undo,
    type CoachingResult,
    type EndlessDifficulty,
    type PigmentAmounts,
    type PigmentDef,
    type PigmentMix,
    type SolverResult,
    type StudioVibe,
  } from './engine/color';
  import {
    AUTO_MIX_SWIRL_DURATION_MS,
    SlabEngine,
    type SwirlReplayFrame,
  } from './engine/slab';
  import { audioBridge, mountAudioEngine } from './lib/audioBridge';
  import {
    captureRuntimeDiagnostics,
    installGlobalErrorCapture,
    logStudioEvent,
  } from './lib/diagnostics';
  import {
    computeClosenessArc,
    createCustomTarget,
    createEndlessTarget,
    getDailyNumber,
    getDailyTarget,
    getIslandSurfaceHex,
    getTodayDateKey,
    loadPersistedState,
    recordRoundResult,
    resetProgress,
    resolveStartupTarget,
    savePersistedState,
    type ActiveTarget,
    type DarkMatMode,
    type GameMode,
    type Handedness,
    type LightMatMode,
    type PersistedSplotchState,
    type ThemeMode,
  } from './lib/gameState';
  import ActionBar from './components/ActionBar.svelte';
  import MixingSlab, {
    type SlabPlopEvent,
    type SlabTubeSqueezeEvent,
  } from './components/MixingSlab.svelte';
  import PaletteStudioSheet from './components/PaletteStudioSheet.svelte';
  import PigmentTray from './components/PigmentTray.svelte';
  import RoundBreakdownSheet from './components/RoundBreakdownSheet.svelte';
  import SettingsSheet from './components/SettingsSheet.svelte';
  import StudioToast, { type ToastItem } from './components/StudioToast.svelte';
  import StudioTour, { type TourBeatId } from './components/StudioTour.svelte';
  import SwatchbookModal from './components/SwatchbookModal.svelte';
  import TargetSwatchStrip from './components/TargetSwatchStrip.svelte';
  import TopBar from './components/TopBar.svelte';

  const todayKey = getTodayDateKey();
  const dailyNumber = getDailyNumber(todayKey);
  const initialPersisted = loadPersistedState();

  let persisted = $state<PersistedSplotchState>(initialPersisted);
  let target = $state<ActiveTarget>(
    resolveStartupTarget(initialPersisted, {
      search: typeof window !== 'undefined' ? window.location.search : '',
      todayKey,
    }),
  );
  let mix = $state<PigmentMix>(createPigmentMix('classic_10dab'));
  let isBlended = $state(false);

  let showBreakdown = $state(false);
  let showSwatchbook = $state(false);
  let showPaletteStudio = $state(false);
  let showSettings = $state(false);
  let showStudioTour = $state(false);
  let tourMenuOpen = $state(false);
  let tourLayoutKey = $state(0);
  let tourDabsAdded = $state(0);
  let tourDidBlend = $state(false);
  let tourDidFlatCheck = $state(false);
  let tourDidToss = $state(false);
  let tourDidUndo = $state(false);
  let tourDoneNotice = $state(false);
  let tourPreMix: PigmentMix | null = null;
  let tourPreBlended = false;
  let tourTouchedSlab = false;
  let isFinishing = $state(false);
  let isAutoMixing = $state(false);
  let flatCheckActive = $state(false);
  let autoMixKnifePose = $state<SwirlReplayFrame | null>(null);
  let isReplayingOptimal = $state(false);
  let replayKnifePose = $state<SwirlReplayFrame | null>(null);
  let tossPulseKey = $state(0);

  interface QueuedDab {
    pigment: PigmentDef;
    index: number;
    origin?: { x: number; y: number };
  }
  let queuedDabs = $state<QueuedDab[]>([]);
  let autoMixToken = 0;
  let queuedDabTimers: ReturnType<typeof setTimeout>[] = [];
  let didReplayOptimalSinceMix = false;

  let fullShakeKey = $state(0);

  let tubeSqueezeEvent = $state<SlabTubeSqueezeEvent | null>(null);
  let plopEvents = $state<SlabPlopEvent[]>([]);
  let dropSeq = 0;
  let plopSeq = 0;
  let tubeSqueezeTimer: ReturnType<typeof setTimeout> | null = null;
  let dropTimers: ReturnType<typeof setTimeout>[] = [];

  let activeToast = $state<ToastItem | null>(null);
  let toastSeq = 0;
  let replayTimers: ReturnType<typeof setTimeout>[] = [];
  let replayToken = 0;
  let finishTimer: ReturnType<typeof setTimeout> | null = null;
  let tourAutoTimer: ReturnType<typeof setTimeout> | null = null;
  let breakdownOpenerEl = $state.raw<HTMLElement | null>(null);

  let roundBreakdown = $state<{
    target: ActiveTarget;
    mixHex: string;
    mixAmounts: Readonly<PigmentAmounts>;
    closenessArc: readonly number[];
    coaching: CoachingResult;
    optimal: SolverResult;
    dabsUsed: number;
    newlyUnlockedSwatch: boolean;
    isSavedDailyReview?: boolean;
  } | null>(null);

  const slab = new SlabEngine();

  const volume = $derived(totalVolume(mix));
  const isEmpty = $derived(isEmptyMix(mix));
  const isTrayFull = $derived(
    !canAddDab(mix, queuedDabs.length + 1.0) && !isFinishing && !isReplayingOptimal,
  );
  const canDab = $derived(
    canAddDab(mix, queuedDabs.length + 1.0) && !isFinishing && !isReplayingOptimal,
  );
  const canAutoMix = $derived(
    volume > 0 && !isBlended && !isAutoMixing && !isReplayingOptimal && !isFinishing,
  );
  const closenessArc = $derived(computeClosenessArc(mix.history, target.hex));
  const canToss = $derived(isBlended && canTossHalf(mix));
  const belowTossMin = $derived(!isEmpty && isBlended && !canTossHalf(mix));
  const surfaceHex = $derived(
    getIslandSurfaceHex(
      persisted.settings.theme,
      persisted.settings.darkMat,
      persisted.settings.lightMat,
    ),
  );
  const todayDailyCompletion = $derived(persisted.dailyCompleted[todayKey] ?? null);
  const dailyDoneToday = $derived(Boolean(todayDailyCompletion));
  const swatchCount = $derived(Object.keys(persisted.swatchbook).length);

  let unmountAudio: (() => void) | null = null;
  let uninstallErrorCapture: (() => void) | null = null;

  onMount(() => {
    uninstallErrorCapture = installGlobalErrorCapture();
    unmountAudio = mountAudioEngine({
      initialMuted: persisted.settings.muted,
      initialVolume: persisted.settings.volume,
      initialVibrationEnabled: persisted.settings.vibrationEnabled,
    });
    audioBridge.setMuted(persisted.settings.muted);
    audioBridge.setVolume(persisted.settings.volume);
    audioBridge.setVibrationEnabled(persisted.settings.vibrationEnabled);

    const hasChallengeParam =
      target.mode === 'challenge' ||
      (typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).has('challenge'));
    if (!persisted.settings.hasSeenTour && !hasChallengeParam) {
      tourAutoTimer = setTimeout(() => {
        tourAutoTimer = null;
        startStudioTour();
      }, 250);
    }
  });

  onDestroy(() => {
    if (tourAutoTimer) {
      clearTimeout(tourAutoTimer);
      tourAutoTimer = null;
    }
    clearPendingTimers();
    uninstallErrorCapture?.();
    uninstallErrorCapture = null;
    unmountAudio?.();
    unmountAudio = null;
  });

  $effect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.theme = persisted.settings.theme;
    document.documentElement.dataset.lightMat = persisted.settings.lightMat;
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

  function cancelQueuedDabs() {
    autoMixToken += 1;
    queuedDabs = [];
    for (const id of queuedDabTimers) clearTimeout(id);
    queuedDabTimers = [];
  }

  function clearPendingTimers() {
    replayToken += 1;
    cancelQueuedDabs();
    slab.cancelSwirlMix();
    isAutoMixing = false;
    autoMixKnifePose = null;
    replayKnifePose = null;
    audioBridge.onKnifeEnd();
    if (finishTimer) {
      clearTimeout(finishTimer);
      finishTimer = null;
    }
    if (tubeSqueezeTimer) {
      clearTimeout(tubeSqueezeTimer);
      tubeSqueezeTimer = null;
    }
    for (const id of replayTimers) clearTimeout(id);
    for (const id of dropTimers) clearTimeout(id);
    replayTimers = [];
    dropTimers = [];
    tubeSqueezeEvent = null;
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

  function rebuildSlabFromMix(nextMix: PigmentMix, opts?: { blended?: boolean }) {
    slab.clear({ recordSnapshot: false, clearHistory: true });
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
      if (opts?.blended) {
        slab.smoothFinishBlend();
      }
    }
    syncBlendFromSlab();
  }

  function setFlatCheck(active: boolean) {
    const next = Boolean(active) && !isEmpty && !isReplayingOptimal && !isAutoMixing && !isFinishing;
    if (flatCheckActive === next) return;
    flatCheckActive = next;
    slab.setFlatCheck(next);
    if (next && showStudioTour) {
      tourDidFlatCheck = true;
    }
  }

  function resetRound(nextTarget: ActiveTarget) {
    clearPendingTimers();
    setFlatCheck(false);
    didReplayOptimalSinceMix = false;
    isFinishing = false;
    isReplayingOptimal = false;
    showBreakdown = false;
    roundBreakdown = null;
    target = nextTarget;
    mix = createPigmentMix('classic_10dab');
    activeToast = null;
    slab.clear({ recordSnapshot: false, clearHistory: true });
    isBlended = false;
  }

  function handleSelectMode(mode: Exclude<GameMode, 'challenge' | 'custom'>) {
    if (showStudioTour) {
      tourPreMix = null;
      tourTouchedSlab = false;
      tourMenuOpen = false;
    }
    if (mode === 'daily') {
      const currentTodayKey = getTodayDateKey();
      const savedDaily = persisted.dailyCompleted[currentTodayKey];
      if (savedDaily) {
        const dailyTarget = getDailyTarget(currentTodayKey);
        const coaching = getArtistCoaching(savedDaily.mixHex, savedDaily.targetHex);
        const optimal = solveRecipe(savedDaily.targetHex, {
          maxDabs: 10,
          knownRecipe: dailyTarget.generated?.recipe,
        });
        roundBreakdown = {
          target: dailyTarget,
          mixHex: savedDaily.mixHex.toUpperCase(),
          mixAmounts: savedDaily.mixAmounts ?? createEmptyAmounts(),
          closenessArc: savedDaily.closenessArc ?? [savedDaily.score],
          coaching,
          optimal,
          dabsUsed: savedDaily.dabsUsed,
          newlyUnlockedSwatch: false,
          isSavedDailyReview: true,
        };
        showBreakdown = true;
        logStudioEvent('mode_change', { mode: 'daily_review', target: dailyTarget.hex });
        return;
      }
      resetRound(getDailyTarget(currentTodayKey));
    } else {
      resetRound(
        createEndlessTarget(
          undefined,
          persisted.settings.endlessVibe,
          persisted.settings.endlessDifficulty,
        ),
      );
    }
    logStudioEvent('mode_change', { mode, target: target.hex });
  }

  function handleNextEndlessColor() {
    if (
      target.mode !== 'endless' ||
      isFinishing ||
      isReplayingOptimal ||
      isAutoMixing ||
      showStudioTour
    ) {
      return;
    }
    const prevHex = target.hex;
    let next = createEndlessTarget(
      undefined,
      persisted.settings.endlessVibe,
      persisted.settings.endlessDifficulty,
    );
    for (let attempt = 0; attempt < 3 && next.hex === prevHex; attempt++) {
      next = createEndlessTarget(
        undefined,
        persisted.settings.endlessVibe,
        persisted.settings.endlessDifficulty,
      );
    }
    resetRound(next);
    logStudioEvent('mode_change', {
      mode: 'endless_next',
      vibe: persisted.settings.endlessVibe,
      difficulty: persisted.settings.endlessDifficulty,
      target: next.hex,
    });
  }

  function handleSelectDifficulty(difficulty: EndlessDifficulty) {
    if (showStudioTour) {
      tourPreMix = null;
      tourTouchedSlab = false;
      tourMenuOpen = false;
    }
    updateSettings({ endlessDifficulty: difficulty });
    resetRound(createEndlessTarget(undefined, persisted.settings.endlessVibe, difficulty));
    logStudioEvent('difficulty_change', {
      difficulty,
      vibe: persisted.settings.endlessVibe,
      target: target.hex,
    });
    const label =
      difficulty === 'hard' ? 'Hard' : difficulty === 'impossible' ? 'Impossible' : 'Standard';
    showToast(`Endless · ${label}`, { durationMs: 1800 });
  }

  function handleSelectVibe(vibe: StudioVibe) {
    updateSettings({ endlessVibe: vibe });
    resetRound(createEndlessTarget(undefined, vibe, persisted.settings.endlessDifficulty));
    logStudioEvent('vibe_change', { vibe, target: target.hex });
    const vibeDef = STUDIO_VIBE_BY_ID[vibe];
    showToast(`Switched to ${vibeDef.label}`, { durationMs: 2000 });
  }

  function handleSelectCustomColor(hex: string, source: 'picker' | 'photo') {
    const customTarget = createCustomTarget(hex, source);
    resetRound(customTarget);
    logStudioEvent('mode_change', { mode: 'custom', source, target: customTarget.hex });
    showToast(
      source === 'photo'
        ? `Sampled ${customTarget.colorName}`
        : `Mixing ${customTarget.colorName}`,
      { durationMs: 2000 },
    );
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

  function spawnTubeSqueezeAndPlop(hex: string, normX: number, normY: number) {
    if (prefersReducedMotion()) return;
    const id = ++dropSeq;
    tubeSqueezeEvent = { id, x: normX, y: normY, hex };

    if (tubeSqueezeTimer) clearTimeout(tubeSqueezeTimer);
    tubeSqueezeTimer = setTimeout(() => {
      if (tubeSqueezeEvent?.id === id) {
        tubeSqueezeEvent = null;
      }
      tubeSqueezeTimer = null;
    }, 430);

    const triggerPlop = setTimeout(() => {
      spawnSlabPlop(hex, normX, normY);
    }, 185);
    dropTimers.push(triggerPlop);
  }

  function handleFullTrayTap() {
    audioBridge.unlock();
    audioBridge.onErrorBonk();
    fullShakeKey += 1;
    showToast('Slab full — tap ½ Toss Half or Done', { durationMs: 1900 });
  }

  function applyDabToSlab(pigment: PigmentDef, index: number) {
    const nextMix = addDab(mix, pigment.id, 1.0);
    if (nextMix === mix) return;
    mix = nextMix;
    if (showStudioTour) {
      tourDabsAdded += 1;
      tourTouchedSlab = true;
    }

    syncTargetColorToSlab(nextMix);
    const placement = slab.dropDab(hexToSRGB(pigment.hex));
    syncBlendFromSlab();
    spawnTubeSqueezeAndPlop(pigment.hex, placement.x, placement.y);
    logStudioEvent('add_dab', {
      pigment: pigment.id,
      vol: totalVolume(nextMix),
      hist: nextMix.history.length,
      snaps: slab.getSnapshotCount(),
    });

    audioBridge.onDab(index, totalVolume(nextMix));
  }

  function drainQueuedDabs(pending: readonly QueuedDab[], myToken: number) {
    pending.forEach((item, idx) => {
      if (idx === 0) {
        if (myToken !== autoMixToken || isFinishing || isReplayingOptimal) return;
        applyDabToSlab(item.pigment, item.index);
        return;
      }
      const timer = setTimeout(() => {
        if (myToken !== autoMixToken || isFinishing || isReplayingOptimal) return;
        applyDabToSlab(item.pigment, item.index);
      }, idx * 130);
      queuedDabTimers.push(timer);
    });
  }

  function handleAddDab(pigment: PigmentDef, index: number, origin?: { x: number; y: number }) {
    if (!canDab) {
      if (isTrayFull) handleFullTrayTap();
      return;
    }
    audioBridge.unlock();
    markOnboardingSeen();

    if (isAutoMixing) {
      queuedDabs = [...queuedDabs, { pigment, index, origin }];
      audioBridge.onHapticTick(8);
      return;
    }

    applyDabToSlab(pigment, index);
  }

  function handleAutoMix() {
    if (!canAutoMix) return;
    setFlatCheck(false);
    audioBridge.unlock();
    markOnboardingSeen();
    activeToast = null;

    const currentMixHex = mixPigmentsToHex(mix);
    if (currentMixHex) {
      slab.setTargetColor(hexToSRGB(currentMixHex));
    }

    const myToken = ++autoMixToken;
    isAutoMixing = true;
    queuedDabs = [];
    logStudioEvent('auto_mix', {
      vol: totalVolume(mix),
      hist: mix.history.length,
      snaps: slab.getSnapshotCount(),
    });
    audioBridge.onKnifeStart();

    let lastAudioMs = 0;
    const swirlDurationMs = prefersReducedMotion() ? 220 : AUTO_MIX_SWIRL_DURATION_MS;

    void slab
      .animateSwirlMix(swirlDurationMs, (frame) => {
        if (myToken !== autoMixToken) return;
        autoMixKnifePose = frame;
        const now = performance.now();
        if (now - lastAudioMs >= 45) {
          lastAudioMs = now;
          const speedPxPerMs = Math.max(0.12, Math.min(1.4, frame.speed));
          audioBridge.onKnifeMove(speedPxPerMs, true);
        }
      })
      .then(() => {
        if (myToken !== autoMixToken) return;
        autoMixKnifePose = null;
        isAutoMixing = false;
        audioBridge.onKnifeEnd();
        syncBlendFromSlab();
        if (showStudioTour && !isEmpty) {
          tourDidBlend = true;
        }
        audioBridge.onHapticTick(10);

        const pending = queuedDabs;
        queuedDabs = [];
        if (pending.length > 0) {
          drainQueuedDabs(pending, myToken);
        }
      });
  }

  function handleUndo() {
    if (mix.history.length === 0 || isFinishing || isReplayingOptimal || isAutoMixing) return;
    cancelQueuedDabs();
    audioBridge.unlock();
    activeToast = null;

    const nextMix = undo(mix);
    mix = nextMix;
    if (slab.undo()) {
      syncTargetColorToSlab(nextMix);
      syncBlendFromSlab();
    } else {
      rebuildSlabFromMix(nextMix);
    }
    if (showStudioTour) {
      tourDidUndo = true;
      tourTouchedSlab = true;
    }
    logStudioEvent('undo', {
      vol: totalVolume(nextMix),
      hist: nextMix.history.length,
      snaps: slab.getSnapshotCount(),
      gpuSnaps: slab.getGpuSnapshotCount(),
      blended: isBlended,
    });
    audioBridge.onUndo();
  }

  function handleClearSlab() {
    if (isEmpty || isFinishing || isReplayingOptimal || isAutoMixing) return;
    setFlatCheck(false);
    cancelQueuedDabs();
    audioBridge.unlock();

    const nextMix = clearMix(mix);
    mix = nextMix;
    slab.clear();
    isBlended = false;
    logStudioEvent('clear', {
      hist: nextMix.history.length,
      snaps: slab.getSnapshotCount(),
    });
    audioBridge.onClear();

    if (showStudioTour) {
      tourDidUndo = true;
      tourTouchedSlab = true;
      return;
    }

    showToast('Slab cleared', {
      actionLabel: 'Undo',
      onAction: handleUndo,
      durationMs: 3200,
    });
  }

  function handleTossHalf() {
    if (!canToss || isFinishing || isReplayingOptimal || isAutoMixing) return;
    cancelQueuedDabs();
    audioBridge.unlock();
    activeToast = null;

    const nextMix = tossHalf(mix);
    if (nextMix === mix) return;
    mix = nextMix;
    syncTargetColorToSlab(nextMix);
    slab.tossHalf();
    syncBlendFromSlab();
    if (showStudioTour) {
      tourDidToss = true;
      tourTouchedSlab = true;
    }
    tossPulseKey += 1;
    logStudioEvent('toss_half', {
      vol: totalVolume(nextMix),
      hist: nextMix.history.length,
      snaps: slab.getSnapshotCount(),
    });
    audioBridge.onTossHalf();
  }

  function finalizeAndReveal() {
    const finalHex = mixPigmentsToHex(mix);
    if (!finalHex) {
      isFinishing = false;
      return;
    }

    const coaching = getArtistCoaching(finalHex, target.hex);
    const optimal = solveRecipe(target.hex, {
      maxDabs: 10,
      knownRecipe: target.generated?.recipe,
    });
    const dabsUsed = totalVolume(mix);
    const snapshotAmounts: PigmentAmounts = { ...mix.amounts };
    const snapshotArc = [...closenessArc];

    const { state: nextPersisted, newlyUnlockedSwatch } = recordRoundResult(persisted, {
      target,
      mixHex: finalHex,
      score: coaching.score,
      deltaE: coaching.deltaE,
      dabsUsed,
      mixAmounts: snapshotAmounts,
      closenessArc: snapshotArc,
    });
    persisted = nextPersisted;
    savePersistedState(persisted);

    roundBreakdown = {
      target,
      mixHex: finalHex.toUpperCase(),
      mixAmounts: snapshotAmounts,
      closenessArc: snapshotArc,
      coaching,
      optimal,
      dabsUsed,
      newlyUnlockedSwatch,
    };
    isFinishing = false;
    showBreakdown = true;
    logStudioEvent('done', {
      mode: target.mode,
      score: coaching.score,
      deltaE: coaching.deltaE,
      dabs: dabsUsed,
    });
    audioBridge.onReveal(coaching.score);
  }

  function handleDone() {
    if (isEmpty || isFinishing || isReplayingOptimal || isAutoMixing) return;
    if (showStudioTour) {
      audioBridge.onButtonTap();
      tourDoneNotice = true;
      return;
    }
    setFlatCheck(false);
    cancelQueuedDabs();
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
    didReplayOptimalSinceMix = true;
    const myToken = replayToken;
    showBreakdown = false;
    isReplayingOptimal = true;

    slab.clear({ recordSnapshot: false, clearHistory: true });
    slab.setTargetColor(hexToSRGB(optimal.hex));
    syncBlendFromSlab();

    const playSteps = buildOptimalPlaySteps(optimal.amounts);
    const dabCount = playSteps.filter((s) => s.type === 'ADD_DAB').length;

    // Slower, legible dab-by-dab drop (~260-340ms cadence) with real Toss Half pauses
    const stepMs =
      dabCount <= 5
        ? 320
        : Math.max(260, Math.min(340, Math.round(1900 / Math.max(1, dabCount))));
    let cursorMs = 150;
    let droppedCount = 0;

    for (const step of playSteps) {
      if (step.type === 'ADD_DAB') {
        const pid = step.pigmentId;
        const dropIndex = droppedCount++;
        const scheduledAt = cursorMs;
        replayTimers.push(
          setTimeout(() => {
            if (myToken !== replayToken) return;
            const pigHex = PIGMENT_BY_ID[pid].hex;
            const placement = slab.dropDab(hexToSRGB(pigHex));
            spawnTubeSqueezeAndPlop(pigHex, placement.x, placement.y);
            syncBlendFromSlab();
            audioBridge.onDab(dropIndex % 9, dropIndex + 1);
          }, scheduledAt),
        );
        cursorMs += stepMs;
      } else if (step.type === 'TOSS_HALF') {
        const tossAt = cursorMs + 140;
        replayTimers.push(
          setTimeout(() => {
            if (myToken !== replayToken) return;
            slab.smoothFinishBlend();
            slab.tossHalf();
            syncBlendFromSlab();
            tossPulseKey += 1;
            audioBridge.onTossHalf();
          }, tossAt),
        );
        cursorMs = tossAt + 420;
      }
    }

    const swirlStartMs = cursorMs + 220;
    replayTimers.push(
      setTimeout(() => {
        if (myToken !== replayToken) return;
        audioBridge.onKnifeStart();
        let lastAudioMs = 0;
        const swirlDurationMs = prefersReducedMotion() ? 480 : 2100;

        void slab
          .animateSwirlMix(
            swirlDurationMs,
            (frame) => {
              if (myToken !== replayToken) return;
              replayKnifePose = frame;
              isBlended = frame.isBlended;
              const now = performance.now();
              if (now - lastAudioMs >= 65) {
                lastAudioMs = now;
                audioBridge.onKnifeMove(0.52, true);
              }
            },
            { style: 'figure8' },
          )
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
              }, 850),
            );
          });
      }, swirlStartMs),
    );
  }

  function handleSelectGround(
    theme: ThemeMode,
    darkMat?: DarkMatMode,
    lightMat?: LightMatMode,
  ) {
    const patch: Partial<PersistedSplotchState['settings']> = { theme };
    if (darkMat) patch.darkMat = darkMat;
    if (lightMat) patch.lightMat = lightMat;
    updateSettings(patch);
    logStudioEvent('theme_change', {
      theme,
      lightMat: lightMat ?? persisted.settings.lightMat,
      darkMat: darkMat ?? persisted.settings.darkMat,
    });
  }

  function getDiagnosticsReport() {
    return captureRuntimeDiagnostics({
      mode: target.mode,
      targetHex: target.hex,
      mixAmounts: mix.amounts,
      mixVolume: totalVolume(mix),
      isBlended,
      historyLen: mix.history.length,
      slabSnapshotCount: slab.getSnapshotCount(),
      slabGpuSnapshotCount: slab.getGpuSnapshotCount(),
      webgl: slab.getWebGLInfo(),
    });
  }

  function handleCloseBreakdown() {
    const completedCurrentDaily =
      target.mode === 'daily' &&
      Boolean(persisted.dailyCompleted[target.dateKey ?? getTodayDateKey()]);
    showBreakdown = false;
    if (completedCurrentDaily) {
      resetRound(
        createEndlessTarget(
          undefined,
          persisted.settings.endlessVibe,
          persisted.settings.endlessDifficulty,
        ),
      );
      return;
    }
    if (didReplayOptimalSinceMix) {
      didReplayOptimalSinceMix = false;
      rebuildSlabFromMix(mix, { blended: true });
    }
  }

  function handleToggleHandedness(handedness: Handedness) {
    updateSettings({ handedness });
  }

  function startStudioTour() {
    tourPreMix = isEmpty ? null : mix;
    tourPreBlended = isBlended;
    tourTouchedSlab = false;
    tourDabsAdded = 0;
    tourDidBlend = false;
    tourDidFlatCheck = false;
    tourDidToss = false;
    tourDidUndo = false;
    tourDoneNotice = false;
    tourMenuOpen = false;
    tourLayoutKey += 1;
    showStudioTour = true;
  }

  function handleTourBeatChange(beat: TourBeatId) {
    tourDoneNotice = false;
    tourMenuOpen = beat === 'top-studio';
    tourLayoutKey += 1;

    if (beat === 'action-bar') {
      // Ensure Undo & ½ Toss Half are enabled and live-tryable even if the user skipped dropping paint in Beat 2.
      if (isEmpty) {
        let demoMix = createPigmentMix('classic_10dab');
        demoMix = addDab(demoMix, 'yellow_ochre', 1.0);
        demoMix = addDab(demoMix, 'titanium_white', 1.0);
        mix = demoMix;
        tourTouchedSlab = true;
        rebuildSlabFromMix(demoMix, { blended: true });
      } else if (!isBlended) {
        tourTouchedSlab = true;
        slab.smoothFinishBlend();
        syncBlendFromSlab();
      }
    }
  }

  function handleReplayTour() {
    startStudioTour();
  }

  function handleFinishTour() {
    if (!showStudioTour) return;
    tourMenuOpen = false;
    showStudioTour = false;
    setFlatCheck(false);
    clearPendingTimers();

    if (tourTouchedSlab) {
      if (tourPreMix) {
        mix = tourPreMix;
        rebuildSlabFromMix(tourPreMix, { blended: tourPreBlended });
      } else {
        mix = createPigmentMix('classic_10dab');
        slab.clear({ recordSnapshot: false, clearHistory: true });
        isBlended = false;
      }
    }
    tourPreMix = null;
    tourTouchedSlab = false;

    if (!persisted.settings.hasSeenTour) {
      updateSettings({ hasSeenTour: true });
    }
  }

  function handleResetProgress() {
    clearPendingTimers();
    isFinishing = false;
    isReplayingOptimal = false;
    showBreakdown = false;
    roundBreakdown = null;
    mix = createPigmentMix('classic_10dab');
    slab.clear({ recordSnapshot: false, clearHistory: true });
    isBlended = false;

    persisted = resetProgress(persisted);
    savePersistedState(persisted);
    showToast('Progress cleared — fresh studio ready', { durationMs: 2600 });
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

  function handleChangeVolume(volume: number) {
    const clamped = Math.min(Math.max(volume, 0), 1);
    audioBridge.setVolume(clamped);
    updateSettings({ volume: clamped });
  }

  function handlePreviewVolume() {
    audioBridge.unlock();
    audioBridge.onButtonTap();
  }

  function handleToggleVibration(vibrationEnabled: boolean) {
    audioBridge.setVibrationEnabled(vibrationEnabled);
    updateSettings({ vibrationEnabled });
    if (vibrationEnabled) {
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
    dailyCompletion={todayDailyCompletion}
    endlessVibe={persisted.settings.endlessVibe}
    endlessDifficulty={persisted.settings.endlessDifficulty}
    {swatchCount}
    settingsOpen={showSettings}
    tourActive={showStudioTour}
    {tourMenuOpen}
    onModeMenuOpenChange={() => {
      if (showStudioTour) tourLayoutKey += 1;
    }}
    onSelectMode={handleSelectMode}
    onSelectDifficulty={handleSelectDifficulty}
    onOpenPaletteStudio={() => {
      if (showStudioTour) handleFinishTour();
      showPaletteStudio = true;
    }}
    onOpenSwatchbook={() => {
      if (showStudioTour) handleFinishTour();
      showSwatchbook = true;
    }}
    onOpenSettings={() => {
      if (showStudioTour) handleFinishTour();
      showSettings = true;
    }}
  />

  <section
    aria-label="Paint mixing area"
    class="color-island mx-3.5 mt-1 flex min-h-0 flex-1 flex-col overflow-hidden rounded-[22px]"
  >
    <TargetSwatchStrip
      {target}
      {volume}
      {fullShakeKey}
      {flatCheckActive}
      tourActive={showStudioTour}
      busy={isFinishing || isReplayingOptimal || isAutoMixing || showStudioTour}
      onNextEndless={handleNextEndlessColor}
      onInspectorOpenChange={() => {
        if (showStudioTour) tourLayoutKey += 1;
      }}
    />
    <MixingSlab
      {slab}
      {surfaceHex}
      handedness={persisted.settings.handedness}
      {isEmpty}
      showOnboarding={!persisted.settings.hasSeenOnboarding && !showStudioTour}
      {tossPulseKey}
      {isReplayingOptimal}
      {replayKnifePose}
      {canAutoMix}
      {isAutoMixing}
      {autoMixKnifePose}
      {flatCheckActive}
      {plopEvents}
      {tubeSqueezeEvent}
      onBlendedChange={(blended) => {
        isBlended = blended;
        if (showStudioTour && blended && tourDabsAdded >= 2) {
          tourDidBlend = true;
        }
      }}
      onFirstInteraction={markOnboardingSeen}
      onAutoMix={handleAutoMix}
      onFlatCheckChange={setFlatCheck}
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
    canTossHalf={canToss}
    {belowTossMin}
    canDone={!isEmpty}
    busy={isFinishing || isReplayingOptimal || isAutoMixing}
    onUndo={handleUndo}
    onClear={handleClearSlab}
    onTossHalf={handleTossHalf}
    onDone={handleDone}
  />
</main>

{#if showBreakdown && roundBreakdown}
  <RoundBreakdownSheet
    target={roundBreakdown.target}
    mixHex={roundBreakdown.mixHex}
    mixAmounts={roundBreakdown.mixAmounts}
    dabsUsed={roundBreakdown.dabsUsed}
    closenessArc={roundBreakdown.closenessArc}
    coaching={roundBreakdown.coaching}
    optimal={roundBreakdown.optimal}
    newlyUnlockedSwatch={roundBreakdown.newlyUnlockedSwatch}
    playerName={persisted.settings.playerName}
    theme={persisted.settings.theme === 'dark'
      ? persisted.settings.darkMat === 'dim_slate'
        ? 'dim'
        : 'dark'
      : 'light'}
    returnFocusTo={breakdownOpenerEl}
    onWatchOptimal={handleWatchOptimal}
    onPlayNext={() =>
      resetRound(
        createEndlessTarget(
          undefined,
          persisted.settings.endlessVibe,
          persisted.settings.endlessDifficulty,
        ),
      )}
    onRemix={() => resetRound(roundBreakdown?.target ?? target)}
    onClose={handleCloseBreakdown}
    onNotify={(msg) => {
      if (/share|copied|saved|card/i.test(msg)) {
        logStudioEvent('share_card', { msg });
      }
      showToast(msg, { durationMs: 1800 });
    }}
  />
{/if}

{#if showSwatchbook}
  <SwatchbookModal
    {persisted}
    onClose={() => (showSwatchbook = false)}
  />
{/if}

{#if showPaletteStudio}
  <PaletteStudioSheet
    activeVibe={persisted.settings.endlessVibe}
    activeDifficulty={persisted.settings.endlessDifficulty}
    activeMode={target.mode}
    initialHex={target.hex}
    onSelectVibe={handleSelectVibe}
    onSelectDifficulty={handleSelectDifficulty}
    onSelectCustomColor={handleSelectCustomColor}
    onClose={() => (showPaletteStudio = false)}
  />
{/if}

{#if showSettings}
  <SettingsSheet
    theme={persisted.settings.theme}
    lightMat={persisted.settings.lightMat}
    darkMat={persisted.settings.darkMat}
    handedness={persisted.settings.handedness}
    muted={persisted.settings.muted}
    volume={persisted.settings.volume}
    vibrationEnabled={persisted.settings.vibrationEnabled}
    onSelectGround={handleSelectGround}
    onToggleHandedness={handleToggleHandedness}
    onToggleMuted={handleToggleMuted}
    onChangeVolume={handleChangeVolume}
    onPreviewVolume={handlePreviewVolume}
    onToggleVibration={handleToggleVibration}
    onReplayTour={handleReplayTour}
    onResetProgress={handleResetProgress}
    getDiagnostics={getDiagnosticsReport}
    onNotify={(msg) => showToast(msg, { durationMs: 2200 })}
    onClose={() => (showSettings = false)}
  />
{/if}

{#if showStudioTour}
  <StudioTour
    onFinish={handleFinishTour}
    onBeatChange={handleTourBeatChange}
    dabsAdded={tourDabsAdded}
    didBlend={tourDidBlend}
    didFlatCheck={tourDidFlatCheck}
    didToss={tourDidToss}
    didUndo={tourDidUndo}
    doneNotice={tourDoneNotice}
    layoutKey={tourLayoutKey}
  />
{/if}
