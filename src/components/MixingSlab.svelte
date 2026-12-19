<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    computeKnifeOverlayGeometry,
    SlabEngine,
    type HandleToBladeOffset,
    type SwirlReplayFrame,
  } from '../engine/slab';
  import type { Handedness } from '../lib/gameState';
  import { audioBridge } from '../lib/audioBridge';
  import { logStudioEvent } from '../lib/diagnostics';
  import { STUDIO_ASSETS, STUDIO_ASSET_ANCHORS } from '../lib/studioAssets';

  export interface SlabPlopEvent {
    id: number;
    x: number;
    y: number;
    hex: string;
  }

  export interface SlabTubeSqueezeEvent {
    id: number;
    x: number;
    y: number;
    hex: string;
  }

  interface Props {
    slab: SlabEngine;
    surfaceHex: string;
    handedness: Handedness;
    isEmpty: boolean;
    showOnboarding: boolean;
    tossPulseKey: number;
    isReplayingOptimal: boolean;
    replayKnifePose?: SwirlReplayFrame | null;
    canAutoMix?: boolean;
    isAutoMixing?: boolean;
    autoMixKnifePose?: SwirlReplayFrame | null;
    flatCheckActive?: boolean;
    plopEvents?: readonly SlabPlopEvent[];
    tubeSqueezeEvent?: SlabTubeSqueezeEvent | null;
    onBlendedChange: (isBlended: boolean) => void;
    onFirstInteraction: () => void;
    onAutoMix?: () => void;
    onFlatCheckChange?: (active: boolean) => void;
    onSlabEl?: (el: HTMLDivElement | null) => void;
    onContextLost?: () => void;
    onContextRestored?: () => void;
  }

  let {
    slab,
    surfaceHex,
    handedness,
    isEmpty,
    showOnboarding,
    tossPulseKey,
    isReplayingOptimal,
    replayKnifePose = null,
    canAutoMix = false,
    isAutoMixing = false,
    autoMixKnifePose = null,
    flatCheckActive = false,
    plopEvents = [],
    tubeSqueezeEvent = null,
    onBlendedChange,
    onFirstInteraction,
    onAutoMix,
    onFlatCheckChange,
    onSlabEl,
    onContextLost,
    onContextRestored,
  }: Props = $props();

  // Rendered CSS size of knife-hero.webp (natural 505x512)
  const KNIFE_W = 104;
  const KNIFE_H = 105;
  const TUBE_NOZZLE_X_PCT = STUDIO_ASSET_ANCHORS.tubeNozzleTip.x * 100;
  const TUBE_NOZZLE_Y_PCT = STUDIO_ASSET_ANCHORS.tubeNozzleTip.y * 100;

  let containerEl: HTMLDivElement | undefined = $state();
  let canvasEl: HTMLCanvasElement | undefined = $state();

  // Animated photographic palette knife overlay state (parks crisply at bottom corner)
  let knifeDragging = $state(false);
  let knifeParked = $state(true);
  let knifeX = $state(0.87);
  let knifeY = $state(0.87);
  let knifeTiltDeg = $state(0);

  let activePointerId: number | null = null;
  let cachedRect: DOMRect | null = null;
  let lastBladeX = 0;
  let lastBladeY = 0;
  let lastTimeMs = 0;

  let showTossBadge = $state(false);
  let tossBadgeTimer: ReturnType<typeof setTimeout> | null = null;
  let scrapeIdleTimer: ReturnType<typeof setTimeout> | null = null;
  let parkTimer: ReturnType<typeof setTimeout> | null = null;

  function getKnifeOffset(rect?: DOMRect | null): HandleToBladeOffset {
    const r = rect ?? containerEl?.getBoundingClientRect();
    const w = Math.max(180, r?.width ?? 360);
    const h = Math.max(180, r?.height ?? 360);
    return computeKnifeOverlayGeometry(
      STUDIO_ASSET_ANCHORS.knifeHandleGrip,
      STUDIO_ASSET_ANCHORS.knifeBladeTip,
      KNIFE_W,
      KNIFE_H,
      w,
      h,
      handedness,
    ).offset;
  }

  function clearParkTimer() {
    if (parkTimer) {
      clearTimeout(parkTimer);
      parkTimer = null;
    }
  }

  function getParkedCoords(): { x: number; y: number } {
    return {
      x: handedness === 'left' ? 0.13 : 0.87,
      y: canAutoMix ? 0.74 : 0.87,
    };
  }

  function scheduleKnifePark() {
    clearParkTimer();
    parkTimer = setTimeout(() => {
      parkTimer = null;
      if (activePointerId !== null) return;
      const parked = getParkedCoords();
      knifeParked = true;
      knifeX = parked.x;
      knifeY = parked.y;
      knifeTiltDeg = 0;
    }, 350);
  }

  function clearScrapeIdleTimer() {
    if (scrapeIdleTimer) {
      clearTimeout(scrapeIdleTimer);
      scrapeIdleTimer = null;
    }
  }

  const activeSwirlPose = $derived(
    isReplayingOptimal
      ? replayKnifePose
      : isAutoMixing
        ? autoMixKnifePose
        : null,
  );

  const automatedHandlePose = $derived.by(() => {
    if (!activeSwirlPose) return null;
    const offset = getKnifeOffset();
    const flip = handedness === 'left' ? -1 : 1;
    const handleX = Math.max(0.04, Math.min(0.96, activeSwirlPose.bladeX - offset.dx * flip));
    const handleY = Math.max(0.04, Math.min(0.96, activeSwirlPose.bladeY - offset.dy));
    const tiltDeg = Math.max(-12, Math.min(12, (Math.cos(activeSwirlPose.angle) * 9 + Math.sin(activeSwirlPose.angle) * 4.5 * flip)));
    const entryFade = Math.min(1, activeSwirlPose.progress / 0.08);
    const exitFade = activeSwirlPose.progress > 0.9 ? Math.max(0.75, 1 - ((activeSwirlPose.progress - 0.9) / 0.1) * 0.25) : 1;
    const opacity = 0.84 + 0.16 * Math.min(entryFade, exitFade);
    return { x: handleX, y: handleY, tiltDeg, opacity };
  });

  const canFlatCheck = $derived(!isEmpty && !isReplayingOptimal && !isAutoMixing);
  let flatCheckPointerId: number | null = null;

  function releaseFlatCheck() {
    flatCheckPointerId = null;
    if (flatCheckActive) {
      onFlatCheckChange?.(false);
    }
  }

  function handleFlatCheckDown(ev: PointerEvent) {
    ev.stopPropagation();
    if (!canFlatCheck) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    flatCheckPointerId = ev.pointerId;
    try {
      (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    } catch {
      // Ignore iOS Safari setPointerCapture errors on rapidly canceled touches.
    }
    audioBridge.unlock();
    audioBridge.onHapticTick(6);
    onFlatCheckChange?.(true);
  }

  function handleFlatCheckUp(ev: PointerEvent) {
    ev.stopPropagation();
    if (flatCheckPointerId === null || ev.pointerId === flatCheckPointerId) {
      releaseFlatCheck();
    }
  }

  function handleFlatCheckKeyDown(ev: KeyboardEvent) {
    if (ev.key !== ' ' && ev.key !== 'Enter') return;
    ev.preventDefault();
    if (!ev.repeat && canFlatCheck) {
      onFlatCheckChange?.(true);
    }
  }

  function handleFlatCheckKeyUp(ev: KeyboardEvent) {
    if (ev.key !== ' ' && ev.key !== 'Enter') return;
    ev.preventDefault();
    releaseFlatCheck();
  }

  const showKnifeOverlay = $derived(
    !flatCheckActive && ((isReplayingOptimal && automatedHandlePose !== null) || !isReplayingOptimal),
  );
  const displayKnifeX = $derived(automatedHandlePose ? automatedHandlePose.x : knifeX);
  const displayKnifeY = $derived(automatedHandlePose ? automatedHandlePose.y : knifeY);
  const displayKnifeTilt = $derived(automatedHandlePose ? automatedHandlePose.tiltDeg : knifeTiltDeg);
  const displayKnifeActive = $derived(automatedHandlePose !== null || knifeDragging);
  const displayKnifeOpacity = $derived(
    automatedHandlePose ? automatedHandlePose.opacity : displayKnifeActive ? 1 : 0.94,
  );

  $effect(() => {
    onSlabEl?.(containerEl ?? null);
  });

  $effect(() => {
    slab.setHandedness(handedness);
  });

  onMount(() => {
    if (!canvasEl) return;
    slab.mount(canvasEl, {
      surfaceColor: surfaceHex,
      onContextLost: () => {
        logStudioEvent('webgl_context_lost', {
          backend: slab.getRendererBackend(),
          vol: slab.getVolume(),
          snaps: slab.getSnapshotCount(),
        });
        onContextLost?.();
      },
      onContextRestored: () => {
        const info = slab.getWebGLInfo();
        logStudioEvent('webgl_context_restored', {
          epoch: info.contextEpoch,
          halfFloat: info.activeHalfFloat,
          vol: slab.getVolume(),
          snaps: slab.getSnapshotCount(),
        });
        onContextRestored?.();
      },
    });
    const info = slab.getWebGLInfo();
    logStudioEvent('webgl_init', {
      backend: info.backend,
      halfFloatFbo: info.halfFloatFbo,
      activeHalfFloat: info.activeHalfFloat,
      sim: `${info.simWidth}x${info.simHeight}`,
    });
  });

  onDestroy(() => {
    if (tossBadgeTimer) clearTimeout(tossBadgeTimer);
    clearScrapeIdleTimer();
    clearParkTimer();
    audioBridge.onKnifeEnd();
    slab.destroy();
  });

  $effect(() => {
    slab.setSurfaceColor(surfaceHex);
  });

  $effect(() => {
    if (tossPulseKey > 0) {
      showTossBadge = true;
      if (tossBadgeTimer) clearTimeout(tossBadgeTimer);
      tossBadgeTimer = setTimeout(() => {
        showTossBadge = false;
      }, 680);
    }
  });

  $effect(() => {
    if (isAutoMixing && activePointerId !== null) {
      activePointerId = null;
      cachedRect = null;
      knifeDragging = false;
      knifeTiltDeg = 0;
      clearScrapeIdleTimer();
    }
  });

  $effect(() => {
    if (isEmpty && activePointerId === null) {
      clearParkTimer();
      const parked = getParkedCoords();
      knifeDragging = false;
      knifeParked = true;
      knifeX = parked.x;
      knifeY = parked.y;
      knifeTiltDeg = 0;
    }
  });

  $effect(() => {
    const parked = getParkedCoords();
    if (knifeParked && activePointerId === null) {
      knifeX = parked.x;
      knifeY = parked.y;
    }
  });

  function getNormalizedCoords(ev: PointerEvent, rectOverride?: DOMRect | null): { x: number; y: number; width: number; height: number } {
    const rect = rectOverride ?? containerEl?.getBoundingClientRect();
    if (!rect) return { x: 0.5, y: 0.5, width: 360, height: 360 };
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const x = Math.max(0.02, Math.min(0.98, (ev.clientX - rect.left) / width));
    const y = Math.max(0.02, Math.min(0.98, (ev.clientY - rect.top) / height));
    return { x, y, width, height };
  }

  function handlePointerDown(ev: PointerEvent) {
    if (isReplayingOptimal || isAutoMixing) return;
    if (activePointerId !== null) return;
    activePointerId = ev.pointerId;
    try {
      (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    } catch {
      // iOS Safari can throw NotFoundError/InvalidStateError if pointer ends immediately.
    }

    audioBridge.unlock();
    onFirstInteraction();

    cachedRect = containerEl?.getBoundingClientRect() ?? null;
    const { x, y } = getNormalizedCoords(ev, cachedRect);
    const pose = slab.resolveBladeTip(x, y, handedness, getKnifeOffset(cachedRect));
    lastBladeX = pose.bladeX;
    lastBladeY = pose.bladeY;
    lastTimeMs = performance.now();

    clearParkTimer();
    knifeX = pose.handleX;
    knifeY = pose.handleY;
    knifeDragging = true;
    knifeParked = false;
    audioBridge.onKnifeStart();
  }

  function handlePointerMove(ev: PointerEvent) {
    if (activePointerId !== ev.pointerId || isReplayingOptimal || isAutoMixing) return;
    const { x, y, width, height } = getNormalizedCoords(ev, cachedRect);
    const pose = slab.resolveBladeTip(x, y, handedness, getKnifeOffset(cachedRect));
    const now = performance.now();
    const dt = Math.max(4, now - lastTimeMs);

    const dx = pose.bladeX - lastBladeX;
    const dy = pose.bladeY - lastBladeY;
    const dist = Math.hypot(dx, dy);

    if (dist > 0.002) {
      const speed = Math.min(3.5, (dist / dt) * 160);
      const pixelDist = Math.hypot(dx * width, dy * height);
      const speedPxPerMs = pixelDist / dt;
      const angle = Math.atan2(dy, dx);

      slab.strokeKnife(lastBladeX, lastBladeY, pose.bladeX, pose.bladeY, speed, angle);
      onBlendedChange(slab.isBlended());

      // Silky low-pass wrist tilt capped at +-12 deg with movement deadzone to prevent zigzag jitter
      if (dist > 0.008 && speedPxPerMs > 0.08) {
        const handSign = handedness === 'left' ? -1 : 1;
        const dirX = dx / dist;
        const dirY = dy / dist;
        const speedScale = Math.min(1, (dist - 0.008) * 28);
        const rawTilt = Math.max(-12, Math.min(12, (dirX * 10 + dirY * 5.5 * handSign) * speedScale));
        knifeTiltDeg = knifeTiltDeg * 0.86 + rawTilt * 0.14;
      }

      audioBridge.onKnifeMove(speedPxPerMs, !isEmpty);
      clearScrapeIdleTimer();
      scrapeIdleTimer = setTimeout(() => {
        scrapeIdleTimer = null;
        if (activePointerId !== null) {
          audioBridge.onKnifeMove(0, !isEmpty);
        }
      }, 75);

      lastBladeX = pose.bladeX;
      lastBladeY = pose.bladeY;
      lastTimeMs = now;
    }

    knifeX = pose.handleX;
    knifeY = pose.handleY;
  }

  function resetActivePointer() {
    if (activePointerId === null) return;
    activePointerId = null;
    cachedRect = null;
    knifeDragging = false;
    knifeTiltDeg = 0;
    clearScrapeIdleTimer();
    const state = slab.endStroke();
    onBlendedChange(state.isBlended);
    audioBridge.onKnifeEnd();
    scheduleKnifePark();
  }

  function handlePointerEnd(ev: PointerEvent) {
    if (activePointerId !== ev.pointerId) return;
    resetActivePointer();
  }

  function handleVisibilityChange() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      resetActivePointer();
      releaseFlatCheck();
    }
  }

  function handleWindowBlur() {
    resetActivePointer();
    releaseFlatCheck();
  }

  // Knife outer pivot (rotates around handle grip at 0,0) and mirrored inner anchor alignment
  const knifeGeometry = $derived(
    computeKnifeOverlayGeometry(
      STUDIO_ASSET_ANCHORS.knifeHandleGrip,
      STUDIO_ASSET_ANCHORS.knifeBladeTip,
      KNIFE_W,
      KNIFE_H,
      360,
      360,
      handedness,
    ),
  );

  const knifeOuterTransform = $derived(() => {
    const scale = displayKnifeActive ? 1.0 : 0.96;
    return `rotate(${displayKnifeTilt.toFixed(1)}deg) scale(${scale})`;
  });

  const knifeTranslateTransform = $derived(() => {
    return `translate(${knifeGeometry.translateXPct.toFixed(2)}%, ${knifeGeometry.translateYPct.toFixed(2)}%)`;
  });

  function preventContextMenu(ev: MouseEvent) {
    ev.preventDefault();
  }
</script>

<svelte:window onblur={handleWindowBlur} />
<svelte:document onvisibilitychange={handleVisibilityChange} />

<div
  bind:this={containerEl}
  data-tour-target="mix-zone"
  role="application"
  aria-label="Paint mixing slab"
  class="relative flex-1 min-h-0 w-full overflow-hidden rounded-b-[20px] select-none"
  style="background-color: var(--island-slab); touch-action: none; overscroll-behavior: none; -webkit-touch-callout: none; user-select: none; -webkit-user-select: none;"
  oncontextmenu={preventContextMenu}
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerEnd}
  onpointercancel={handlePointerEnd}
  onlostpointercapture={handlePointerEnd}
>
  <canvas
    bind:this={canvasEl}
    class="block h-full w-full"
    style="touch-action: none;"
  ></canvas>

  <!-- 1-time 5-word teach-by-doing onboarding cue (no modal wall) -->
  {#if showOnboarding && isEmpty}
    <div
      class="pointer-events-none absolute inset-0 flex items-center justify-center p-6"
    >
      <div
        class="tactile-card rounded-full px-4 py-2 font-display text-[14px] font-extrabold"
        style="color: var(--studio-ink);"
      >
        Tap paint, swirl to match
      </div>
    </div>
  {:else if isEmpty && !isReplayingOptimal}
    <div class="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span
        class="font-display text-sm font-bold opacity-45"
        style="color: var(--island-ink);"
      >
        Tap a dollop below
      </span>
    </div>
  {/if}

  <!-- Tactile Plop-and-Settle Impasto Splash at Exact Dab Landing Coordinates -->
  {#if plopEvents.length > 0}
    <div class="pointer-events-none absolute inset-0 z-[5] overflow-hidden" aria-hidden="true">
      {#each plopEvents as plop (plop.id)}
        <span
          class="animate-plop-settle absolute block h-11 w-11 rounded-full will-change-transform"
          style="left: {(plop.x * 100).toFixed(2)}%; top: {(plop.y * 100).toFixed(2)}%; background: radial-gradient(circle at 38% 34%, rgba(255,255,255,0.42) 0%, {plop.hex} 34%, {plop.hex} 72%, rgba(0,0,0,0.16) 100%); box-shadow: 0 3px 8px rgba(0,0,0,0.18);"
        ></span>
      {/each}
    </div>
  {/if}

  <!-- Aluminum Paint Tube Tip Squeeze-and-Extrude Overlay (anchored to tubeNozzleTip) -->
  {#if tubeSqueezeEvent && STUDIO_ASSETS.tubeTip}
    <div class="pointer-events-none absolute inset-0 z-[12] overflow-hidden" aria-hidden="true">
      {#key tubeSqueezeEvent.id}
        <div
          class="absolute"
          style="left: {(tubeSqueezeEvent.x * 100).toFixed(2)}%; top: {(tubeSqueezeEvent.y * 100).toFixed(2)}%;"
        >
          <!-- Glistening paint drop extruding directly out of the threaded nozzle orifice -->
          <span
            class="animate-nozzle-bead absolute left-0 top-0 block h-6 w-5 rounded-full will-change-transform"
            style="background: radial-gradient(circle at 34% 26%, rgba(255,255,255,0.58) 0%, {tubeSqueezeEvent.hex} 34%, {tubeSqueezeEvent.hex} 76%, rgba(0,0,0,0.22) 100%); box-shadow: 0 2px 6px rgba(0,0,0,0.24);"
          ></span>
          <!-- Crinkled silver aluminum tube tip gliding in along 45° axis, squeezing, and retracting -->
          <div class="animate-tube-squeeze will-change-transform" style="transform-origin: 0 0;">
            <img
              src={STUDIO_ASSETS.tubeTip}
              alt=""
              data-tube-tip="true"
              class="block h-[88px] w-[88px] max-w-none select-none object-contain drop-shadow-[0_6px_9px_rgba(0,0,0,0.26)]"
              style="transform: translate({(-TUBE_NOZZLE_X_PCT).toFixed(2)}%, {(-TUBE_NOZZLE_Y_PCT).toFixed(2)}%); -webkit-touch-callout: none; user-select: none; -webkit-user-select: none;"
              draggable="false"
              oncontextmenu={preventContextMenu}
            />
          </div>
        </div>
      {/key}
    </div>
  {/if}

  <!-- Replaying Optimal Mix Banner -->
  {#if isReplayingOptimal}
    <div
      class="tactile-card pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full px-3.5 py-1 font-display text-xs font-extrabold whitespace-nowrap"
      style="color: var(--studio-ink);"
    >
      Studio Optimal Replay…
    </div>
  {/if}

  <!-- Toss Half Floating Feedback -->
  {#if showTossBadge}
    <div
      class="tactile-card animate-float-up pointer-events-none absolute left-1/2 top-1/2 z-20 rounded-full px-3 py-1 font-display text-sm font-black tabular-nums whitespace-nowrap"
      style="color: var(--studio-ink);"
    >
      −50% Tossed
    </div>
  {/if}

  <!-- Hold-to-Peek Flat Check Floating Pill (opposite corner from knife/Auto-Mix) -->
  <button
    type="button"
    data-flat-check-btn="true"
    data-visible={canFlatCheck ? 'true' : 'false'}
    data-active={flatCheckActive ? 'true' : 'false'}
    aria-hidden={!canFlatCheck}
    aria-pressed={flatCheckActive}
    tabindex={canFlatCheck ? 0 : -1}
    disabled={!canFlatCheck}
    aria-label="Hold to view raw flat pigment color without gloss"
    title="Hold for flat color check"
    class="flat-check-pill absolute bottom-2.5 z-20 inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 font-display text-[12px] font-extrabold whitespace-nowrap {handedness === 'left' ? 'right-2.5' : 'left-2.5'}"
    style="-webkit-touch-callout: none; user-select: none; -webkit-user-select: none; touch-action: none;"
    onpointerdown={handleFlatCheckDown}
    onpointerup={handleFlatCheckUp}
    onpointercancel={handleFlatCheckUp}
    onlostpointercapture={handleFlatCheckUp}
    onkeydown={handleFlatCheckKeyDown}
    onkeyup={handleFlatCheckKeyUp}
    onblur={releaseFlatCheck}
    oncontextmenu={preventContextMenu}
    onclick={(ev) => ev.stopPropagation()}
  >
    <span
      class="inline-block h-3 w-3 shrink-0 rounded-full border border-current opacity-85"
      style="background: linear-gradient(90deg, currentColor 50%, transparent 50%);"
      aria-hidden="true"
    ></span>
    <span>{flatCheckActive ? 'Flat View' : 'Flat'}</span>
  </button>

  <!-- Tactile Contextual Auto-Mix Floating Pill (mirrors knife hand corner) -->
  <button
    type="button"
    data-auto-mix-btn="true"
    data-auto-mix-side={handedness === 'left' ? 'left' : 'right'}
    data-visible={canAutoMix ? 'true' : 'false'}
    aria-hidden={!canAutoMix}
    tabindex={canAutoMix ? 0 : -1}
    disabled={!canAutoMix}
    aria-label="Auto-Mix unblended paint"
    title="Swirl paint smooth automatically"
    class="auto-mix-pill absolute bottom-2.5 z-20 inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 font-display text-[12.5px] font-extrabold whitespace-nowrap {handedness === 'left' ? 'left-2.5' : 'right-2.5'}"
    style="-webkit-touch-callout: none; user-select: none; -webkit-user-select: none;"
    onpointerdown={(ev) => ev.stopPropagation()}
    onpointerup={(ev) => ev.stopPropagation()}
    oncontextmenu={preventContextMenu}
    onclick={(ev) => {
      ev.stopPropagation();
      onAutoMix?.();
    }}
  >
    <svg
      class="h-[14px] w-[14px] shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.3"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M12 12c0-1.6 1.4-2.8 3-2.5 2.1.4 3.2 2.6 2.6 4.7-.8 2.8-3.9 4.3-6.8 3.5-3.6-1-5.6-4.9-4.5-8.5 1.2-4.2 5.7-6.6 10-5.4" />
    </svg>
    <span>Auto-Mix</span>
  </button>

  <!-- Photographic Wooden-Handle Steel Palette Knife Overlay (calibrated to bladeTip & handleGrip anchors) -->
  {#if showKnifeOverlay && STUDIO_ASSETS.knife}
    <div
      class="pointer-events-none absolute z-10 will-change-transform"
      data-knife-parked={!automatedHandlePose && knifeParked ? 'true' : 'false'}
      style="left: {(displayKnifeX * 100).toFixed(2)}%; top: {(displayKnifeY * 100).toFixed(2)}%; opacity: {displayKnifeOpacity.toFixed(2)}; transform-origin: 0 0; transform: {knifeOuterTransform()}; transition: {!automatedHandlePose && knifeParked ? 'left 260ms var(--ease-out), top 260ms var(--ease-out), opacity 200ms var(--ease-out), transform 260ms var(--ease-out)' : !displayKnifeActive ? 'opacity 140ms var(--ease-subtle), transform 220ms var(--ease-out)' : 'opacity 140ms var(--ease-subtle)'};"
    >
      <div style="transform: {knifeTranslateTransform()};">
        <img
          src={STUDIO_ASSETS.knife}
          alt=""
          data-palette-knife="true"
          width={KNIFE_W}
          height={KNIFE_H}
          class="block max-w-none select-none object-contain {displayKnifeActive ? 'drop-shadow-[0_8px_12px_rgba(0,0,0,0.28)]' : 'drop-shadow-[0_3px_5px_rgba(0,0,0,0.22)]'}"
          style="width: {KNIFE_W}px; height: {KNIFE_H}px; transform: scaleX({knifeGeometry.scaleX}); -webkit-touch-callout: none; user-select: none; -webkit-user-select: none;"
          draggable="false"
          oncontextmenu={preventContextMenu}
        />
      </div>
    </div>
  {/if}
</div>
