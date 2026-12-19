<script lang="ts">
  import { onMount } from 'svelte';
  import {
    IMPASTO_CASES,
    METRIC_TRIPLETS,
    MIXING_CHALLENGES,
    PALETTE,
    PARITY_CHECKS,
    SCORE_CURVE_PAIRS,
    evaluateHexPair,
    mixWithEngine,
    parseHex255,
    renderImpastoPatchWebGL,
    type MetricTriplet,
    type ScoreCurvePair,
  } from './calStimuli';
  import {
    PIGMENT_IDS,
    createEmptyAmounts,
    formatDabCount,
    totalVolume,
    type PigmentAmounts,
    type PigmentId,
  } from '../engine/color';

  type Stage = 'auth' | 'env' | 'parity' | 'metric' | 'curve' | 'impasto' | 'mixing' | 'done';
  type EngineId = 'quad_current' | 'linear_km';

  interface RandomizedTriplet {
    readonly item: MetricTriplet;
    readonly swapped: boolean; // false => Left=A, Right=B; true => Left=B, Right=A
    readonly leftHex: string;
    readonly rightHex: string;
  }

  interface MetricAnswer {
    id: string;
    block: MetricTriplet['block'];
    ground: MetricTriplet['ground'];
    swapped: boolean;
    pickedSide: 'left' | 'right' | 'tie';
    pickedOriginal: 'a' | 'b' | 'tie';
    rtMs: number;
  }

  interface CurveAnswer {
    id: string;
    target: string;
    mix: string;
    de00: number;
    perceivedPct: number;
    verdict: 'identical' | 'very_close' | 'close' | 'off' | 'way_off';
    rtMs: number;
  }

  interface ParityAnswer {
    id: string;
    hex: string;
    compareType: 'webgl_vs_css' | 'png_vs_css';
    verdict: 'identical' | 'barely' | 'different';
    note: string;
  }

  interface ImpastoAnswer {
    id: string;
    hex: string;
    swapped: boolean; // false => Left=current, Right=proposed
    ground: 'n5' | 'ceramic';
    moreAccurate: 'current' | 'proposed' | 'same';
    betterPaint: 'current' | 'proposed' | 'same';
    rtMs: number;
  }

  interface MixingAnswer {
    id: string;
    targetHex: string;
    swapped: boolean; // false => X=quad_current, Y=linear_km
    preferred: 'quad_current' | 'linear_km' | 'same';
    quadFinalHex: string;
    quadDeltaE: number;
    quadActions: number;
    linearFinalHex: string;
    linearDeltaE: number;
    linearActions: number;
    note: string;
  }

  function shuffle<T>(arr: readonly T[]): T[] {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function createSessionId(): string {
    const ts = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
    const rnd = Math.random().toString(36).slice(2, 8);
    return `s_${ts}_${rnd}`;
  }

  function makeFlatPngDataUrl(hex: string): string {
    if (typeof document === 'undefined') return '';
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx =
      (c.getContext('2d', { colorSpace: 'srgb' }) as CanvasRenderingContext2D | null) ??
      c.getContext('2d');
    if (!ctx) return '';
    const [r, g, b] = parseHex255(hex);
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(0, 0, 64, 64);
    const url = c.toDataURL('image/png');
    c.width = 0;
    c.height = 0;
    return url;
  }

  function probeDeviceInfo(): Record<string, unknown> {
    if (typeof window === 'undefined') return {};
    let glRenderer: string | null = null;
    let glVendor: string | null = null;
    let glColorSpace: string | null = null;
    let webgl2 = false;
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      if (gl) {
        webgl2 = true;
        if ('drawingBufferColorSpace' in gl) {
          glColorSpace = String(
            (gl as WebGL2RenderingContext & { drawingBufferColorSpace?: string })
              .drawingBufferColorSpace ?? '',
          );
        }
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        glRenderer = dbg
          ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '')
          : String(gl.getParameter(gl.RENDERER) ?? '');
        glVendor = dbg
          ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) ?? '')
          : String(gl.getParameter(gl.VENDOR) ?? '');
      }
      c.width = 0;
      c.height = 0;
    } catch {
      // ignore
    }
    return {
      userAgent: navigator.userAgent,
      dpr: window.devicePixelRatio ?? 1,
      screenW: window.screen?.width ?? 0,
      screenH: window.screen?.height ?? 0,
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
      p3Gamut: window.matchMedia?.('(color-gamut: p3)').matches ?? false,
      rec2020Gamut: window.matchMedia?.('(color-gamut: rec2020)').matches ?? false,
      prefersDark: window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false,
      webgl2,
      glRenderer,
      glVendor,
      glColorSpace,
    };
  }

  const sessionId = createSessionId();
  const startedAt = new Date().toISOString();

  // Auth & session state
  let stage = $state<Stage>('auth');
  let password = $state('');
  let testerName = $state('Miles');
  let authBusy = $state(false);
  let authError = $state<string | null>(null);
  let saveState = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
  let saveError = $state<string | null>(null);
  let lastSavedAt = $state<string | null>(null);
  let completedSections = $state<string[]>([]);
  let deviceInfo = $state<Record<string, unknown>>({});

  // Environment metadata
  let displayMode = $state<'normal' | 'vivid' | 'natural' | 'unknown'>('unknown');
  let eyeComfort = $state<'off' | 'on' | 'unsure'>('off');
  let brightness = $state<'low' | 'mid' | 'high'>('mid');
  let ambientLight = $state<'bright' | 'indoor' | 'dim'>('indoor');
  let finalNotes = $state('');

  // Section 1: Display Parity
  let parityIdx = $state(0);
  let parityAnswers = $state<ParityAnswer[]>([]);
  let parityNote = $state('');
  let parityCanvasEl = $state<HTMLCanvasElement | undefined>(undefined);
  let parityPngUrl = $state('');

  // Section 2: Blind Metric Triplets (24 randomized)
  const metricTrials: RandomizedTriplet[] = shuffle(METRIC_TRIPLETS).map((item) => {
    const swapped = Math.random() < 0.5;
    return {
      item,
      swapped,
      leftHex: swapped ? item.b : item.a,
      rightHex: swapped ? item.a : item.b,
    };
  });
  let metricIdx = $state(0);
  let metricStartMs = $state(performance.now());
  let metricAnswers = $state<MetricAnswer[]>([]);

  // Section 3: Score Curve (10 randomized)
  const curveTrials: ScoreCurvePair[] = shuffle(SCORE_CURVE_PAIRS);
  let curveIdx = $state(0);
  let curveStartMs = $state(performance.now());
  let curveSlider = $state(85);
  let curveVerdict = $state<CurveAnswer['verdict']>('close');
  let curveAnswers = $state<CurveAnswer[]>([]);

  // Section 4: Impasto A/B (4 colors, randomized left/right)
  const impastoTrials = shuffle(IMPASTO_CASES).map((item) => ({
    item,
    swapped: Math.random() < 0.5, // false => Left=current, Right=proposed
  }));
  let impastoIdx = $state(0);
  let impastoStartMs = $state(performance.now());
  let impastoGround = $state<'n5' | 'ceramic'>('n5');
  let impastoPickAcc = $state<'left' | 'same' | 'right' | null>(null);
  let impastoPickFeel = $state<'left' | 'same' | 'right' | null>(null);
  let impastoAnswers = $state<ImpastoAnswer[]>([]);
  let impastoLeftCanvas = $state<HTMLCanvasElement | undefined>(undefined);
  let impastoRightCanvas = $state<HTMLCanvasElement | undefined>(undefined);

  // Section 5: Mixing Physics A/B (2 challenges, blind Engine X vs Engine Y)
  const mixingTrials = MIXING_CHALLENGES.map((item) => ({
    item,
    swapped: Math.random() < 0.5, // false => X=quad_current, Y=linear_km
  }));
  let mixingIdx = $state(0);
  let mixingActiveTab = $state<'X' | 'Y'>('X');
  let mixAmountsX = $state<PigmentAmounts>(createEmptyAmounts());
  let mixAmountsY = $state<PigmentAmounts>(createEmptyAmounts());
  let mixActionsX = $state(0);
  let mixActionsY = $state(0);
  let mixingPref = $state<'X' | 'same' | 'Y' | null>(null);
  let mixingNote = $state('');
  let mixingAnswers = $state<MixingAnswer[]>([]);

  onMount(() => {
    deviceInfo = probeDeviceInfo();
    // Prevent bots/indexing if stumbled upon
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow, noarchive';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  });

  // Render Parity canvas/PNG whenever parityIdx or element changes
  $effect(() => {
    if (stage !== 'parity') return;
    const item = PARITY_CHECKS[parityIdx];
    if (!item) return;
    if (item.compareType === 'webgl_vs_css' && parityCanvasEl) {
      parityCanvasEl.width = 240;
      parityCanvasEl.height = 240;
      renderImpastoPatchWebGL(parityCanvasEl, item.hex, 'flat');
    } else if (item.compareType === 'png_vs_css') {
      parityPngUrl = makeFlatPngDataUrl(item.hex);
    }
  });

  // Render Impasto WebGL canvases whenever impastoIdx or elements change
  $effect(() => {
    if (stage !== 'impasto') return;
    const trial = impastoTrials[impastoIdx];
    if (!trial || !impastoLeftCanvas || !impastoRightCanvas) return;
    impastoLeftCanvas.width = 260;
    impastoLeftCanvas.height = 260;
    impastoRightCanvas.width = 260;
    impastoRightCanvas.height = 260;
    const leftMode = trial.swapped ? 'proposed' : 'current';
    const rightMode = trial.swapped ? 'current' : 'proposed';
    renderImpastoPatchWebGL(impastoLeftCanvas, trial.item.hex, leftMode);
    renderImpastoPatchWebGL(impastoRightCanvas, trial.item.hex, rightMode);
  });

  function initMixingChallenge(idx: number) {
    const ch = mixingTrials[idx]?.item;
    if (!ch) return;
    const base = createEmptyAmounts();
    for (const id of PIGMENT_IDS) {
      base[id] = ch.startAmounts[id] ?? 0;
    }
    mixAmountsX = { ...base };
    mixAmountsY = { ...base };
    mixActionsX = 0;
    mixActionsY = 0;
    mixingActiveTab = 'X';
    mixingPref = null;
    mixingNote = '';
  }

  function engineForTab(trialIdx: number, tab: 'X' | 'Y'): EngineId {
    const swapped = mixingTrials[trialIdx]?.swapped ?? false;
    if (tab === 'X') return swapped ? 'linear_km' : 'quad_current';
    return swapped ? 'quad_current' : 'linear_km';
  }

  const currentMixingHex = $derived.by(() => {
    if (stage !== 'mixing') return '#777777';
    const eng = engineForTab(mixingIdx, mixingActiveTab);
    const amt = mixingActiveTab === 'X' ? mixAmountsX : mixAmountsY;
    return mixWithEngine(eng, amt) ?? '#777777';
  });

  const currentMixingAmounts = $derived(mixingActiveTab === 'X' ? mixAmountsX : mixAmountsY);
  const currentMixingVol = $derived(totalVolume(currentMixingAmounts));

  function buildPayload(finished: boolean) {
    return {
      schemaVersion: 1,
      sessionId,
      startedAt,
      finished,
      testerName: testerName.trim() || 'anonymous',
      completedSections: [...completedSections],
      deviceInfo,
      environment: {
        displayMode,
        eyeComfort,
        brightness,
        ambientLight,
      },
      parity: parityAnswers,
      metricTriplets: metricAnswers,
      scoreCurve: curveAnswers,
      impasto: impastoAnswers,
      mixingPhysics: mixingAnswers,
      finalNotes: finalNotes.trim(),
    };
  }

  async function saveProgress(sectionTag?: string, finished = false) {
    if (sectionTag && !completedSections.includes(sectionTag)) {
      completedSections = [...completedSections, sectionTag];
    }
    saveState = 'saving';
    saveError = null;
    try {
      const res = await fetch('/api/cal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cal-pass': password.trim(),
        },
        body: JSON.stringify({
          action: 'save',
          sessionId,
          payload: buildPayload(finished),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; savedAt?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      saveState = 'saved';
      lastSavedAt = data.savedAt ?? new Date().toISOString();
    } catch (err) {
      saveState = 'error';
      saveError = err instanceof Error ? err.message : 'Save failed';
    }
  }

  async function handleUnlock(ev: SubmitEvent) {
    ev.preventDefault();
    if (!password.trim() || authBusy) return;
    authBusy = true;
    authError = null;
    try {
      const res = await fetch('/api/cal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cal-pass': password.trim(),
        },
        body: JSON.stringify({ action: 'auth' }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        authError = data.error || 'Wrong password';
        return;
      }
      stage = 'env';
    } catch (err) {
      authError = err instanceof Error ? err.message : 'Network error';
    } finally {
      authBusy = false;
    }
  }

  function startFromEnv() {
    stage = 'parity';
    parityIdx = 0;
    parityNote = '';
    void saveProgress('env');
  }

  function recordParity(verdict: ParityAnswer['verdict']) {
    const item = PARITY_CHECKS[parityIdx];
    const next: ParityAnswer = {
      id: item.id,
      hex: item.hex,
      compareType: item.compareType,
      verdict,
      note: parityNote.trim(),
    };
    parityAnswers = [...parityAnswers.filter((a) => a.id !== item.id), next];
    parityNote = '';
    if (parityIdx + 1 < PARITY_CHECKS.length) {
      parityIdx += 1;
    } else {
      void saveProgress('parity');
      stage = 'metric';
      metricIdx = 0;
      metricStartMs = performance.now();
    }
  }

  function recordMetric(side: 'left' | 'right' | 'tie') {
    const trial = metricTrials[metricIdx];
    const rtMs = Math.round(performance.now() - metricStartMs);
    const pickedOriginal: 'a' | 'b' | 'tie' =
      side === 'tie' ? 'tie' : (side === 'left') !== trial.swapped ? 'a' : 'b';
    const ans: MetricAnswer = {
      id: trial.item.id,
      block: trial.item.block,
      ground: trial.item.ground,
      swapped: trial.swapped,
      pickedSide: side,
      pickedOriginal,
      rtMs,
    };
    metricAnswers = [...metricAnswers.filter((a) => a.id !== trial.item.id), ans];
    if (metricIdx + 1 < metricTrials.length) {
      metricIdx += 1;
      metricStartMs = performance.now();
    } else {
      void saveProgress('metric');
      stage = 'curve';
      curveIdx = 0;
      curveSlider = 85;
      curveVerdict = 'close';
      curveStartMs = performance.now();
    }
  }

  function stepBackMetric() {
    if (metricIdx > 0) {
      metricIdx -= 1;
      metricStartMs = performance.now();
    }
  }

  function recordCurve() {
    const pair = curveTrials[curveIdx];
    const rtMs = Math.round(performance.now() - curveStartMs);
    const ans: CurveAnswer = {
      id: pair.id,
      target: pair.target,
      mix: pair.mix,
      de00: pair.m.de00,
      perceivedPct: curveSlider,
      verdict: curveVerdict,
      rtMs,
    };
    curveAnswers = [...curveAnswers.filter((a) => a.id !== pair.id), ans];
    if (curveIdx + 1 < curveTrials.length) {
      curveIdx += 1;
      curveSlider = 85;
      curveVerdict = 'close';
      curveStartMs = performance.now();
    } else {
      void saveProgress('curve');
      stage = 'impasto';
      impastoIdx = 0;
      impastoPickAcc = null;
      impastoPickFeel = null;
      impastoStartMs = performance.now();
    }
  }

  function recordImpasto() {
    if (!impastoPickAcc || !impastoPickFeel) return;
    const trial = impastoTrials[impastoIdx];
    const rtMs = Math.round(performance.now() - impastoStartMs);
    const decode = (pick: 'left' | 'same' | 'right'): 'current' | 'proposed' | 'same' => {
      if (pick === 'same') return 'same';
      return (pick === 'left') !== trial.swapped ? 'current' : 'proposed';
    };
    const ans: ImpastoAnswer = {
      id: trial.item.id,
      hex: trial.item.hex,
      swapped: trial.swapped,
      ground: impastoGround,
      moreAccurate: decode(impastoPickAcc),
      betterPaint: decode(impastoPickFeel),
      rtMs,
    };
    impastoAnswers = [...impastoAnswers.filter((a) => a.id !== trial.item.id), ans];
    impastoPickAcc = null;
    impastoPickFeel = null;
    if (impastoIdx + 1 < impastoTrials.length) {
      impastoIdx += 1;
      impastoStartMs = performance.now();
    } else {
      void saveProgress('impasto');
      stage = 'mixing';
      mixingIdx = 0;
      initMixingChallenge(0);
    }
  }

  function addMixDab(pid: PigmentId) {
    if (currentMixingVol + 1 > 10.001) return;
    if (mixingActiveTab === 'X') {
      mixAmountsX = { ...mixAmountsX, [pid]: (mixAmountsX[pid] ?? 0) + 1 };
      mixActionsX += 1;
    } else {
      mixAmountsY = { ...mixAmountsY, [pid]: (mixAmountsY[pid] ?? 0) + 1 };
      mixActionsY += 1;
    }
  }

  function tossHalfMix() {
    if (currentMixingVol < 0.499) return;
    const halve = (src: PigmentAmounts): PigmentAmounts => {
      const out = createEmptyAmounts();
      for (const id of PIGMENT_IDS) {
        const v = src[id] * 0.5;
        out[id] = v > 1e-6 ? v : 0;
      }
      return out;
    };
    if (mixingActiveTab === 'X') {
      mixAmountsX = halve(mixAmountsX);
      mixActionsX += 1;
    } else {
      mixAmountsY = halve(mixAmountsY);
      mixActionsY += 1;
    }
  }

  function resetCurrentMixTab() {
    const ch = mixingTrials[mixingIdx].item;
    const base = createEmptyAmounts();
    for (const id of PIGMENT_IDS) base[id] = ch.startAmounts[id] ?? 0;
    if (mixingActiveTab === 'X') {
      mixAmountsX = base;
    } else {
      mixAmountsY = base;
    }
  }

  function recordMixing() {
    if (!mixingPref) return;
    const trial = mixingTrials[mixingIdx];
    const quadAmt = trial.swapped ? mixAmountsY : mixAmountsX;
    const linAmt = trial.swapped ? mixAmountsX : mixAmountsY;
    const quadActions = trial.swapped ? mixActionsY : mixActionsX;
    const linearActions = trial.swapped ? mixActionsX : mixActionsY;
    const quadFinalHex = mixWithEngine('quad_current', quadAmt) ?? '#777777';
    const linearFinalHex = mixWithEngine('linear_km', linAmt) ?? '#777777';
    const quadDeltaE = +evaluateHexPair(quadFinalHex, trial.item.targetHex).deltaE.toFixed(3);
    const linearDeltaE = +evaluateHexPair(linearFinalHex, trial.item.targetHex).deltaE.toFixed(3);
    const preferred: MixingAnswer['preferred'] =
      mixingPref === 'same'
        ? 'same'
        : (mixingPref === 'X') !== trial.swapped
          ? 'quad_current'
          : 'linear_km';

    const ans: MixingAnswer = {
      id: trial.item.id,
      targetHex: trial.item.targetHex,
      swapped: trial.swapped,
      preferred,
      quadFinalHex,
      quadDeltaE,
      quadActions,
      linearFinalHex,
      linearDeltaE,
      linearActions,
      note: mixingNote.trim(),
    };
    mixingAnswers = [...mixingAnswers.filter((a) => a.id !== trial.item.id), ans];

    if (mixingIdx + 1 < mixingTrials.length) {
      mixingIdx += 1;
      initMixingChallenge(mixingIdx);
    } else {
      stage = 'done';
      void saveProgress('mixing', true);
    }
  }

  const stageStepIndex = $derived(
    stage === 'auth'
      ? 0
      : stage === 'env'
        ? 1
        : stage === 'parity'
          ? 2
          : stage === 'metric'
            ? 3
            : stage === 'curve'
              ? 4
              : stage === 'impasto'
                ? 5
                : stage === 'mixing'
                  ? 6
                  : 7,
  );
</script>

<div
  class="h-[100dvh] w-full overflow-y-auto overscroll-contain px-3.5 py-4"
  style="background-color: #1B1A19; color: #F2EFE9;"
>
  <div class="mx-auto flex w-full max-w-[440px] flex-col gap-3.5 pb-10">
    <!-- Top Header -->
    <header class="flex items-center justify-between gap-2">
      <div>
        <div class="font-meta text-[10px] font-extrabold uppercase tracking-[0.12em] opacity-60">
          Splotch · Private Calibration Lab
        </div>
        <h1 class="font-display text-[19px] font-black leading-tight">
          Perceptual &amp; Physics Benchmark
        </h1>
      </div>

      {#if stage !== 'auth'}
        <div
          class="shrink-0 rounded-full border px-2.5 py-1 font-meta text-[10.5px] font-bold"
          style="border-color: rgba(255,248,238,0.16); background-color: #252422;"
        >
          {#if saveState === 'saving'}
            Saving…
          {:else if saveState === 'saved'}
            Saved ✓
          {:else if saveState === 'error'}
            <button type="button" class="text-rose-300 underline" onclick={() => saveProgress(undefined, stage === 'done')}>
              Retry save
            </button>
          {:else}
            Step {stageStepIndex}/6
          {/if}
        </div>
      {/if}
    </header>

    {#if stage !== 'auth'}
      <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
        <div
          class="h-full rounded-full bg-amber-300 transition-all duration-300"
          style="width: {Math.min(100, (stageStepIndex / 7) * 100).toFixed(1)}%;"
        ></div>
      </div>
    {/if}

    <!-- STAGE 0: PASSWORD GATE -->
    {#if stage === 'auth'}
      <form
        onsubmit={handleUnlock}
        class="space-y-3.5 rounded-[22px] border p-4"
        style="background-color: #252422; border-color: rgba(255,248,238,0.12);"
      >
        <p class="font-meta text-[13px] leading-relaxed opacity-85">
          Blind mobile A/B calibration to tune Splotch's color metric, score curve, impasto
          lighting, and pigment physics on real screens. Takes ~5 minutes and auto-saves every
          section directly to Cloudflare KV.
        </p>

        <div class="space-y-2.5">
          <label class="block">
            <span class="font-meta text-[11px] font-bold uppercase tracking-[0.07em] opacity-70">
              Your name / tag
            </span>
            <input
              type="text"
              bind:value={testerName}
              maxlength="32"
              placeholder="Miles"
              class="mt-1 w-full rounded-[12px] border px-3 py-2.5 font-meta text-[14px] outline-none"
              style="background-color: #1B1A19; border-color: rgba(255,248,238,0.16); color: #F2EFE9;"
            />
          </label>

          <label class="block">
            <span class="font-meta text-[11px] font-bold uppercase tracking-[0.07em] opacity-70">
              Lab Password
            </span>
            <input
              type="password"
              bind:value={password}
              autocomplete="off"
              placeholder="Enter shared password"
              class="mt-1 w-full rounded-[12px] border px-3 py-2.5 font-meta text-[14px] outline-none"
              style="background-color: #1B1A19; border-color: rgba(255,248,238,0.16); color: #F2EFE9;"
            />
          </label>
        </div>

        {#if authError}
          <p class="rounded-[10px] bg-rose-500/15 px-3 py-2 font-meta text-[12px] font-semibold text-rose-300">
            {authError}
          </p>
        {/if}

        <button
          type="submit"
          disabled={authBusy || !password.trim()}
          class="w-full rounded-full py-3 font-display text-[15px] font-black transition active:scale-[0.98] disabled:opacity-40"
          style="background-color: #EFECE5; color: #1C1A18;"
        >
          {authBusy ? 'Checking…' : 'Unlock Calibration Lab →'}
        </button>

        <a
          href="/"
          class="block text-center font-meta text-[12px] font-semibold opacity-55 hover:opacity-90"
        >
          ← Back to Splotch
        </a>
      </form>

    <!-- STAGE 1: ENVIRONMENT SETUP -->
    {:else if stage === 'env'}
      <section
        class="space-y-3.5 rounded-[22px] border p-4"
        style="background-color: #252422; border-color: rgba(255,248,238,0.12);"
      >
        <div>
          <div class="font-meta text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-amber-300">
            Setup · Screen Context
          </div>
          <h2 class="mt-0.5 font-display text-[17px] font-black">
            Quick device &amp; lighting check
          </h2>
          <p class="mt-1 font-meta text-[12px] opacity-75">
            Helps separate phone screen settings (Vivid/OLED/Eye Comfort) from color math. Don't
            change your normal settings—just tell us what you're using right now.
          </p>
        </div>

        <div class="space-y-3 font-meta text-[12px]">
          <div>
            <div class="mb-1.5 font-bold opacity-80">Phone color profile</div>
            <div class="grid grid-cols-2 gap-1.5">
              {#each [['normal', 'Normal / sRGB'], ['vivid', 'Vivid / P3'], ['natural', 'Natural / TrueTone'], ['unknown', 'Not sure']] as [val, label]}
                <button
                  type="button"
                  onclick={() => (displayMode = val as typeof displayMode)}
                  class="rounded-[12px] border px-2.5 py-2 font-bold transition"
                  style="border-color: {displayMode === val ? '#FCD34D' : 'rgba(255,248,238,0.14)'}; background-color: {displayMode === val ? 'rgba(252,211,77,0.15)' : '#1B1A19'};"
                >
                  {label}
                </button>
              {/each}
            </div>
          </div>

          <div>
            <div class="mb-1.5 font-bold opacity-80">Eye Comfort / Night Light right now?</div>
            <div class="grid grid-cols-3 gap-1.5">
              {#each [['off', 'Off'], ['on', 'On'], ['unsure', 'Unsure']] as [val, label]}
                <button
                  type="button"
                  onclick={() => (eyeComfort = val as typeof eyeComfort)}
                  class="rounded-[12px] border px-2.5 py-2 font-bold transition"
                  style="border-color: {eyeComfort === val ? '#FCD34D' : 'rgba(255,248,238,0.14)'}; background-color: {eyeComfort === val ? 'rgba(252,211,77,0.15)' : '#1B1A19'};"
                >
                  {label}
                </button>
              {/each}
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <div class="mb-1.5 font-bold opacity-80">Brightness</div>
              <div class="grid grid-cols-3 gap-1">
                {#each [['low', 'Low'], ['mid', 'Mid'], ['high', 'High']] as [val, label]}
                  <button
                    type="button"
                    onclick={() => (brightness = val as typeof brightness)}
                    class="rounded-[10px] border py-2 text-[11.5px] font-bold"
                    style="border-color: {brightness === val ? '#FCD34D' : 'rgba(255,248,238,0.14)'}; background-color: {brightness === val ? 'rgba(252,211,77,0.15)' : '#1B1A19'};"
                  >
                    {label}
                  </button>
                {/each}
              </div>
            </div>

            <div>
              <div class="mb-1.5 font-bold opacity-80">Room light</div>
              <div class="grid grid-cols-3 gap-1">
                {#each [['bright', 'Bright'], ['indoor', 'Room'], ['dim', 'Dark']] as [val, label]}
                  <button
                    type="button"
                    onclick={() => (ambientLight = val as typeof ambientLight)}
                    class="rounded-[10px] border py-2 text-[11.5px] font-bold"
                    style="border-color: {ambientLight === val ? '#FCD34D' : 'rgba(255,248,238,0.14)'}; background-color: {ambientLight === val ? 'rgba(252,211,77,0.15)' : '#1B1A19'};"
                  >
                    {label}
                  </button>
                {/each}
              </div>
            </div>
          </div>
        </div>

        <button
          type="button"
          onclick={startFromEnv}
          class="w-full rounded-full py-3 font-display text-[15px] font-black"
          style="background-color: #EFECE5; color: #1C1A18;"
        >
          Start Section 1 (Display Check) →
        </button>
      </section>

    <!-- STAGE 2: DISPLAY PARITY CHECK -->
    {:else if stage === 'parity'}
      {@const item = PARITY_CHECKS[parityIdx]}
      <section
        class="space-y-3.5 rounded-[22px] border p-4"
        style="background-color: #252422; border-color: rgba(255,248,238,0.12);"
      >
        <div class="flex items-center justify-between">
          <span class="font-meta text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-amber-300">
            1 / 5 · Browser Display Parity
          </span>
          <span class="font-meta text-[11px] font-bold opacity-65">
            {parityIdx + 1} of {PARITY_CHECKS.length}
          </span>
        </div>

        <p class="font-meta text-[12.5px] leading-snug opacity-85">
          Both halves below are fed the <strong>exact same hex</strong> via two different browser
          pipelines ({item.compareType === 'webgl_vs_css' ? 'WebGL2 Canvas vs CSS' : 'PNG Image vs CSS'}).
          Do you see a seam down the middle?
        </p>

        <!-- Neutral N5 surround with zero-gap seam (CSS backing prevents subpixel zoom gaps) -->
        <div class="rounded-[18px] p-4" style="background-color: #777777;">
          <div
            class="relative h-[140px] w-full overflow-hidden rounded-[12px]"
            style="background-color: {item.hex};"
          >
            {#if item.compareType === 'webgl_vs_css'}
              <canvas
                bind:this={parityCanvasEl}
                class="absolute inset-y-0 left-0 block h-full w-1/2"
              ></canvas>
            {:else}
              <img
                src={parityPngUrl}
                alt=""
                class="absolute inset-y-0 left-0 block h-full w-1/2 object-cover"
              />
            {/if}
          </div>
          <div class="mt-2 flex justify-between px-1 font-meta text-[10px] font-bold text-white/80">
            <span>{item.compareType === 'webgl_vs_css' ? 'LEFT: WebGL2' : 'LEFT: PNG <img>'}</span>
            <span>RIGHT: CSS</span>
          </div>
        </div>

        <input
          type="text"
          bind:value={parityNote}
          placeholder="Optional note (e.g., Left looks slightly more vivid)"
          class="w-full rounded-[12px] border px-3 py-2 font-meta text-[12.5px] outline-none"
          style="background-color: #1B1A19; border-color: rgba(255,248,238,0.14); color: #F2EFE9;"
        />

        <div class="grid grid-cols-1 gap-2">
          <button
            type="button"
            onclick={() => recordParity('identical')}
            class="rounded-full py-2.5 font-display text-[14px] font-extrabold"
            style="background-color: #EFECE5; color: #1C1A18;"
          >
            Identical (no visible seam)
          </button>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              onclick={() => recordParity('barely')}
              class="rounded-full border py-2.5 font-display text-[13.5px] font-bold"
              style="border-color: rgba(255,248,238,0.18); background-color: #1B1A19;"
            >
              Barely visible seam
            </button>
            <button
              type="button"
              onclick={() => recordParity('different')}
              class="rounded-full border py-2.5 font-display text-[13.5px] font-bold text-amber-200"
              style="border-color: rgba(252,211,77,0.35); background-color: rgba(252,211,77,0.10);"
            >
              Clearly different
            </button>
          </div>
        </div>
      </section>

    <!-- STAGE 3: BLIND METRIC A/B TRIPLETS -->
    {:else if stage === 'metric'}
      {@const trial = metricTrials[metricIdx]}
      {@const matHex = trial.item.ground === 'ceramic' ? '#EFECE6' : '#777777'}
      {@const matInk = trial.item.ground === 'ceramic' ? '#2B2723' : '#F7F7F7'}
      <section
        class="space-y-3.5 rounded-[22px] border p-4"
        style="background-color: #252422; border-color: rgba(255,248,238,0.12);"
      >
        <div class="flex items-center justify-between">
          <span class="font-meta text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-amber-300">
            2 / 5 · Blind Metric A/B
          </span>
          <span class="font-meta text-[11px] font-bold tabular-nums opacity-70">
            {metricIdx + 1} / {metricTrials.length}
          </span>
        </div>

        <p class="font-meta text-[12.5px] leading-snug opacity-85">
          Which side swatch (<strong>Left</strong> or <strong>Right</strong>) looks
          <strong>closer to the center TARGET</strong>? Go with your gut—don't overthink.
        </p>

        <!-- Zero-gap triple abutment: Target backing spans full width so pinch-zoom never opens mat hairlines -->
        <div class="rounded-[18px] p-4 transition-colors duration-200" style="background-color: {matHex};">
          <div
            class="relative h-[146px] w-full overflow-hidden rounded-[12px] shadow-sm"
            style="background-color: {trial.item.target};"
          >
            <div
              class="absolute inset-y-0 left-0 w-1/3"
              style="background-color: {trial.leftHex};"
            >
              <span
                class="absolute bottom-2 left-2 rounded-full bg-black/35 px-2 py-0.5 font-meta text-[9.5px] font-extrabold uppercase tracking-[0.07em] text-white"
              >
                Left
              </span>
            </div>
            <span
              class="pointer-events-none absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-full bg-black/45 px-2.5 py-0.5 font-meta text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-white"
            >
              Target
            </span>
            <div
              class="absolute inset-y-0 right-0 w-1/3"
              style="background-color: {trial.rightHex};"
            >
              <span
                class="absolute bottom-2 right-2 rounded-full bg-black/35 px-2 py-0.5 font-meta text-[9.5px] font-extrabold uppercase tracking-[0.07em] text-white"
              >
                Right
              </span>
            </div>
          </div>
          <div
            class="mt-2 text-center font-meta text-[10px] font-bold uppercase tracking-[0.08em] opacity-65"
            style="color: {matInk};"
          >
            {trial.item.ground === 'ceramic' ? 'Warm Ceramic Mat' : 'Munsell N5 Neutral Mat'}
          </div>
        </div>

        <div class="grid grid-cols-3 gap-2">
          <button
            type="button"
            onclick={() => recordMetric('left')}
            class="rounded-full py-3 font-display text-[14px] font-black active:scale-[0.97]"
            style="background-color: #EFECE5; color: #1C1A18;"
          >
            ← Left
          </button>
          <button
            type="button"
            onclick={() => recordMetric('tie')}
            class="rounded-full border py-3 font-display text-[13px] font-bold active:scale-[0.97]"
            style="border-color: rgba(255,248,238,0.18); background-color: #1B1A19;"
          >
            Tie
          </button>
          <button
            type="button"
            onclick={() => recordMetric('right')}
            class="rounded-full py-3 font-display text-[14px] font-black active:scale-[0.97]"
            style="background-color: #EFECE5; color: #1C1A18;"
          >
            Right →
          </button>
        </div>

        {#if metricIdx > 0}
          <button
            type="button"
            onclick={stepBackMetric}
            class="w-full py-1 text-center font-meta text-[11.5px] font-semibold opacity-55 hover:opacity-90"
          >
            ← Redo previous triplet
          </button>
        {/if}
      </section>

    <!-- STAGE 4: BLIND SCORE-CURVE INTUITION -->
    {:else if stage === 'curve'}
      {@const pair = curveTrials[curveIdx]}
      <section
        class="space-y-3.5 rounded-[22px] border p-4"
        style="background-color: #252422; border-color: rgba(255,248,238,0.12);"
      >
        <div class="flex items-center justify-between">
          <span class="font-meta text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-amber-300">
            3 / 5 · Score-Curve Gut Check
          </span>
          <span class="font-meta text-[11px] font-bold tabular-nums opacity-70">
            {curveIdx + 1} / {curveTrials.length}
          </span>
        </div>

        <p class="font-meta text-[12.5px] leading-snug opacity-85">
          If you mixed the right color to match the left target, what <strong>% score</strong> feels
          honest to your eye?
        </p>

        <div class="rounded-[18px] p-4" style="background-color: #777777;">
          <div
            class="relative h-[126px] w-full overflow-hidden rounded-[12px] shadow-sm"
            style="background-color: {pair.target};"
          >
            <span class="pointer-events-none absolute left-2 top-2 z-10 rounded-full bg-black/40 px-2 py-0.5 font-meta text-[9.5px] font-extrabold uppercase text-white">
              Target
            </span>
            <div class="absolute inset-y-0 right-0 w-1/2" style="background-color: {pair.mix};">
              <span class="absolute right-2 top-2 rounded-full bg-black/40 px-2 py-0.5 font-meta text-[9.5px] font-extrabold uppercase text-white">
                Mix
              </span>
            </div>
          </div>
        </div>

        <div class="space-y-2.5">
          <div class="flex items-baseline justify-between">
            <span class="font-meta text-[12px] font-bold opacity-80">Honest match score:</span>
            <span class="font-display text-[28px] font-black tabular-nums text-amber-300">
              {curveSlider}%
            </span>
          </div>

          <input
            type="range"
            min="0"
            max="100"
            step="1"
            bind:value={curveSlider}
            class="w-full accent-amber-300"
          />

          <div class="grid grid-cols-5 gap-1.5">
            {#each [100, 95, 90, 80, 65] as preset}
              <button
                type="button"
                onclick={() => (curveSlider = preset)}
                class="rounded-full border py-1 font-meta text-[11px] font-bold"
                style="border-color: {curveSlider === preset ? '#FCD34D' : 'rgba(255,248,238,0.14)'}; background-color: #1B1A19;"
              >
                {preset}%
              </button>
            {/each}
          </div>

          <div class="pt-1">
            <div class="mb-1.5 font-meta text-[11px] font-bold uppercase tracking-[0.06em] opacity-70">
              Visual verdict
            </div>
            <div class="grid grid-cols-5 gap-1">
              {#each [['identical', 'Same'], ['very_close', 'Tiny'], ['close', 'Close'], ['off', 'Off'], ['way_off', 'Far']] as [v, label]}
                <button
                  type="button"
                  onclick={() => (curveVerdict = v as CurveAnswer['verdict'])}
                  class="rounded-[10px] border py-2 font-meta text-[11px] font-bold"
                  style="border-color: {curveVerdict === v ? '#FCD34D' : 'rgba(255,248,238,0.14)'}; background-color: {curveVerdict === v ? 'rgba(252,211,77,0.16)' : '#1B1A19'};"
                >
                  {label}
                </button>
              {/each}
            </div>
          </div>
        </div>

        <button
          type="button"
          onclick={recordCurve}
          class="w-full rounded-full py-3 font-display text-[15px] font-black"
          style="background-color: #EFECE5; color: #1C1A18;"
        >
          {curveIdx + 1 < curveTrials.length ? 'Next Pair →' : 'Continue to Impasto Check →'}
        </button>
      </section>

    <!-- STAGE 5: BLIND IMPASTO LIGHTING & FEEL A/B -->
    {:else if stage === 'impasto'}
      {@const trial = impastoTrials[impastoIdx]}
      {@const matHex = impastoGround === 'ceramic' ? '#EFECE6' : '#777777'}
      {@const matInk = impastoGround === 'ceramic' ? '#2B2723' : '#F7F7F7'}
      <section
        class="space-y-3.5 rounded-[22px] border p-4"
        style="background-color: #252422; border-color: rgba(255,248,238,0.12);"
      >
        <div class="flex items-center justify-between">
          <span class="font-meta text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-amber-300">
            4 / 5 · Blind Impasto Lighting A/B
          </span>
          <span class="font-meta text-[11px] font-bold tabular-nums opacity-70">
            {impastoIdx + 1} / {impastoTrials.length}
          </span>
        </div>

        <div class="flex items-center justify-between gap-2">
          <p class="font-meta text-[12px] leading-snug opacity-85">
            Both paint smears below hold the <strong>exact same flat hex</strong> as the top bar.
          </p>
          <button
            type="button"
            onclick={() => (impastoGround = impastoGround === 'n5' ? 'ceramic' : 'n5')}
            class="shrink-0 rounded-full border px-2.5 py-1 font-meta text-[10.5px] font-bold"
            style="border-color: rgba(255,248,238,0.2); background-color: #1B1A19;"
          >
            Mat: {impastoGround === 'n5' ? 'N5 Gray' : 'Ceramic'}
          </button>
        </div>

        <div class="space-y-3 rounded-[18px] p-3.5 transition-colors duration-200" style="background-color: {matHex};">
          <div
            class="flex h-[54px] w-full items-center justify-center rounded-[11px] shadow-xs"
            style="background-color: {trial.item.hex};"
          >
            <span class="rounded-full bg-black/40 px-2.5 py-0.5 font-meta text-[10px] font-extrabold uppercase tracking-[0.08em] text-white">
              True Flat Color
            </span>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div class="flex flex-col items-center">
              <canvas bind:this={impastoLeftCanvas} class="aspect-square w-full"></canvas>
              <span class="mt-1 font-meta text-[10.5px] font-extrabold uppercase tracking-[0.07em]" style="color: {matInk};">
                Smear Left
              </span>
            </div>
            <div class="flex flex-col items-center">
              <canvas bind:this={impastoRightCanvas} class="aspect-square w-full"></canvas>
              <span class="mt-1 font-meta text-[10.5px] font-extrabold uppercase tracking-[0.07em]" style="color: {matInk};">
                Smear Right
              </span>
            </div>
          </div>
        </div>

        <div class="space-y-2.5 font-meta text-[12px]">
          <div>
            <div class="mb-1.5 font-bold opacity-85">1. Which matches the flat color more faithfully?</div>
            <div class="grid grid-cols-3 gap-1.5">
              {#each [['left', 'Left'], ['same', 'Same'], ['right', 'Right']] as [v, label]}
                <button
                  type="button"
                  onclick={() => (impastoPickAcc = v as typeof impastoPickAcc)}
                  class="rounded-full border py-2 font-bold"
                  style="border-color: {impastoPickAcc === v ? '#FCD34D' : 'rgba(255,248,238,0.16)'}; background-color: {impastoPickAcc === v ? 'rgba(252,211,77,0.16)' : '#1B1A19'};"
                >
                  {label}
                </button>
              {/each}
            </div>
          </div>

          <div>
            <div class="mb-1.5 font-bold opacity-85">2. Which looks better as tactile acrylic paint?</div>
            <div class="grid grid-cols-3 gap-1.5">
              {#each [['left', 'Left'], ['same', 'Same'], ['right', 'Right']] as [v, label]}
                <button
                  type="button"
                  onclick={() => (impastoPickFeel = v as typeof impastoPickFeel)}
                  class="rounded-full border py-2 font-bold"
                  style="border-color: {impastoPickFeel === v ? '#FCD34D' : 'rgba(255,248,238,0.16)'}; background-color: {impastoPickFeel === v ? 'rgba(252,211,77,0.16)' : '#1B1A19'};"
                >
                  {label}
                </button>
              {/each}
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={!impastoPickAcc || !impastoPickFeel}
          onclick={recordImpasto}
          class="w-full rounded-full py-3 font-display text-[15px] font-black disabled:opacity-35"
          style="background-color: #EFECE5; color: #1C1A18;"
        >
          {impastoIdx + 1 < impastoTrials.length ? 'Next Color →' : 'Continue to Mixing Physics →'}
        </button>
      </section>

    <!-- STAGE 6: BLIND MIXING PHYSICS A/B -->
    {:else if stage === 'mixing'}
      {@const trial = mixingTrials[mixingIdx]}
      <section
        class="space-y-3 rounded-[22px] border p-4"
        style="background-color: #252422; border-color: rgba(255,248,238,0.12);"
      >
        <div class="flex items-center justify-between">
          <span class="font-meta text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-amber-300">
            5 / 5 · Blind Mixing Physics A/B
          </span>
          <span class="font-meta text-[11px] font-bold opacity-70">
            {mixingIdx + 1} / {mixingTrials.length}
          </span>
        </div>

        <p class="font-meta text-[12px] leading-snug opacity-85">
          <strong>{trial.item.label}:</strong> Try tapping a few dabs &amp; <code>½ Toss</code> in
          <strong>Engine X</strong>, then switch to <strong>Engine Y</strong>. Which responds more
          predictably like real paint?
        </p>

        <!-- Engine X / Y blind tabs -->
        <div class="grid grid-cols-2 gap-2">
          {#each ['X', 'Y'] as tab}
            <button
              type="button"
              onclick={() => (mixingActiveTab = tab as 'X' | 'Y')}
              class="rounded-full border py-2 font-display text-[13.5px] font-extrabold"
              style="border-color: {mixingActiveTab === tab ? '#FCD34D' : 'rgba(255,248,238,0.16)'}; background-color: {mixingActiveTab === tab ? 'rgba(252,211,77,0.16)' : '#1B1A19'};"
            >
              Engine {tab} ({tab === 'X' ? mixActionsX : mixActionsY} taps)
            </button>
          {/each}
        </div>

        <!-- Zero-gap Target vs Live Mix on N5 Gray -->
        <div class="rounded-[16px] p-3" style="background-color: #777777;">
          <div
            class="relative h-[94px] w-full overflow-hidden rounded-[10px]"
            style="background-color: {trial.item.targetHex};"
          >
            <span class="pointer-events-none absolute left-2 top-1.5 z-10 rounded-full bg-black/40 px-2 py-0.5 font-meta text-[9px] font-extrabold uppercase text-white">
              Target
            </span>
            <div class="absolute inset-y-0 right-0 w-1/2" style="background-color: {currentMixingHex};">
              <span class="absolute right-2 top-1.5 rounded-full bg-black/40 px-2 py-0.5 font-meta text-[9px] font-extrabold uppercase text-white">
                Engine {mixingActiveTab}
              </span>
            </div>
          </div>
          <div class="mt-1.5 flex items-center justify-between px-1 font-meta text-[11px] font-bold text-white/85">
            <span>{formatDabCount(currentMixingVol)} / 10 dabs</span>
            <div class="flex gap-1.5">
              <button
                type="button"
                disabled={currentMixingVol < 0.499}
                onclick={tossHalfMix}
                class="rounded-full bg-black/35 px-2.5 py-0.5 text-[11px] disabled:opacity-35"
              >
                ½ Toss
              </button>
              <button
                type="button"
                onclick={resetCurrentMixTab}
                class="rounded-full bg-black/35 px-2.5 py-0.5 text-[11px]"
              >
                Reset
              </button>
            </div>
          </div>
        </div>

        <!-- 9 pigment tap buttons -->
        <div class="grid grid-cols-5 gap-1.5">
          {#each PALETTE as pig (pig.id)}
            {@const amt = currentMixingAmounts[pig.id] ?? 0}
            <button
              type="button"
              disabled={currentMixingVol + 1 > 10.001}
              onclick={() => addMixDab(pig.id)}
              class="relative flex flex-col items-center justify-center rounded-[12px] border py-2 disabled:opacity-35"
              style="border-color: rgba(255,248,238,0.14); background-color: #1B1A19;"
            >
              <span
                class="h-6 w-6 rounded-full border border-white/20"
                style="background-color: {pig.hex};"
              ></span>
              <span class="mt-1 max-w-full truncate px-1 font-meta text-[9.5px] font-bold opacity-80">
                {pig.name.split(' ')[0]}
              </span>
              {#if amt > 0.001}
                <span class="absolute -right-1 -top-1 rounded-full bg-amber-300 px-1.5 text-[9.5px] font-extrabold text-black">
                  {formatDabCount(amt)}
                </span>
              {/if}
            </button>
          {/each}
        </div>

        <div class="space-y-2 pt-1 font-meta text-[12px]">
          <div class="font-bold opacity-85">Which engine felt more natural / controllable?</div>
          <div class="grid grid-cols-3 gap-1.5">
            {#each [['X', 'Engine X'], ['same', 'Same'], ['Y', 'Engine Y']] as [v, label]}
              <button
                type="button"
                onclick={() => (mixingPref = v as typeof mixingPref)}
                class="rounded-full border py-2 font-bold"
                style="border-color: {mixingPref === v ? '#FCD34D' : 'rgba(255,248,238,0.16)'}; background-color: {mixingPref === v ? 'rgba(252,211,77,0.16)' : '#1B1A19'};"
              >
                {label}
              </button>
            {/each}
          </div>
          <input
            type="text"
            bind:value={mixingNote}
            placeholder="Optional note on how X vs Y felt"
            class="w-full rounded-[12px] border px-3 py-2 text-[12px] outline-none"
            style="background-color: #1B1A19; border-color: rgba(255,248,238,0.14); color: #F2EFE9;"
          />
        </div>

        <button
          type="button"
          disabled={!mixingPref}
          onclick={recordMixing}
          class="w-full rounded-full py-3 font-display text-[15px] font-black disabled:opacity-35"
          style="background-color: #EFECE5; color: #1C1A18;"
        >
          {mixingIdx + 1 < mixingTrials.length ? 'Next Mixing Test →' : 'Finish & Save Results →'}
        </button>
      </section>

    <!-- STAGE 7: DONE & FINAL NOTES -->
    {:else}
      <section
        class="space-y-3.5 rounded-[22px] border p-4"
        style="background-color: #252422; border-color: rgba(255,248,238,0.12);"
      >
        <div class="font-meta text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-emerald-300">
          Complete
        </div>
        <h2 class="font-display text-[20px] font-black leading-tight">
          {#if saveState === 'saved'}
            Results auto-saved ✓
          {:else if saveState === 'saving'}
            Saving results…
          {:else}
            Finished — tap Save below
          {/if}
        </h2>
        <p class="font-meta text-[12.5px] leading-relaxed opacity-80">
          Session <code class="rounded bg-white/10 px-1.5 py-0.5 text-[11px]">{sessionId}</code>
          {#if lastSavedAt}
            was stored safely in Cloudflare KV. Tell Orion you're done—no copy-pasting needed.
          {:else if saveError}
            encountered a save error: <span class="text-rose-300">{saveError}</span>.
          {/if}
        </p>

        <div class="space-y-2">
          <label class="block font-meta text-[11px] font-bold uppercase tracking-[0.06em] opacity-75">
            Anything else that still feels off to your eyes? (Optional)
            <textarea
              bind:value={finalNotes}
              rows="3"
              placeholder="e.g., dark greens still feel hard to judge, or certain scores felt too harsh/generous…"
              class="mt-1.5 w-full resize-none rounded-[12px] border px-3 py-2 font-meta text-[13px] font-normal outline-none"
              style="background-color: #1B1A19; border-color: rgba(255,248,238,0.16); color: #F2EFE9;"
            ></textarea>
          </label>
          <button
            type="button"
            onclick={() => saveProgress('notes', true)}
            disabled={saveState === 'saving'}
            class="w-full rounded-full py-2.5 font-display text-[14px] font-black"
            style="background-color: #EFECE5; color: #1C1A18;"
          >
            {saveState === 'saving' ? 'Saving…' : 'Save Note / Re-Sync ✓'}
          </button>
        </div>

        <a
          href="/"
          class="block rounded-full border py-2.5 text-center font-display text-[13.5px] font-bold"
          style="border-color: rgba(255,248,238,0.16);"
        >
          ← Return to Splotch
        </a>
      </section>
    {/if}
  </div>
</div>
