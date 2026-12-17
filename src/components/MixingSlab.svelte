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
    plopEvents?: readonly SlabPlopEvent[];
    tubeSqueezeEvent?: SlabTubeSqueezeEvent | null;
    onBlendedChange: (isBlended: boolean) => void;
    onFirstInteraction: () => void;
    onSlabEl?: (el: HTMLDivElement | null) => void;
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
    plopEvents = [],
    tubeSqueezeEvent = null,
    onBlendedChange,
    onFirstInteraction,
    onSlabEl,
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

  function scheduleKnifePark() {
    clearParkTimer();
    parkTimer = setTimeout(() => {
      parkTimer = null;
      if (activePointerId !== null) return;
      knifeParked = true;
      knifeX = handedness === 'left' ? 0.13 : 0.87;
      knifeY = 0.87;
      knifeTiltDeg = 0;
    }, 350);
  }

  function clearScrapeIdleTimer() {
    if (scrapeIdleTimer) {
      clearTimeout(scrapeIdleTimer);
      scrapeIdleTimer = null;
    }
  }

  const replayHandlePose = $derived.by(() => {
    if (!isReplayingOptimal || !replayKnifePose) return null;
    const offset = getKnifeOffset();
    const flip = handedness === 'left' ? -1 : 1;
    const handleX = Math.max(0.04, Math.min(0.96, replayKnifePose.bladeX - offset.dx * flip));
    const handleY = Math.max(0.04, Math.min(0.96, replayKnifePose.bladeY - offset.dy));
    const tiltDeg = Math.max(-16, Math.min(16, Math.cos(replayKnifePose.angle) * 14));
    return { x: handleX, y: handleY, tiltDeg };
  });

  const showKnifeOverlay = $derived(
    (isReplayingOptimal && replayHandlePose !== null) || !isReplayingOptimal,
  );
  const displayKnifeX = $derived(replayHandlePose ? replayHandlePose.x : knifeX);
  const displayKnifeY = $derived(replayHandlePose ? replayHandlePose.y : knifeY);
  const displayKnifeTilt = $derived(replayHandlePose ? replayHandlePose.tiltDeg : knifeTiltDeg);
  const displayKnifeActive = $derived(replayHandlePose !== null || knifeDragging);

  $effect(() => {
    onSlabEl?.(containerEl ?? null);
  });

  $effect(() => {
    slab.setHandedness(handedness);
  });

  onMount(() => {
    if (!canvasEl) return;
    slab.mount(canvasEl, { surfaceColor: surfaceHex });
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
    if (isEmpty && activePointerId === null) {
      clearParkTimer();
      knifeDragging = false;
      knifeParked = true;
      knifeX = handedness === 'left' ? 0.13 : 0.87;
      knifeY = 0.87;
      knifeTiltDeg = 0;
    }
  });

  $effect(() => {
    const parkedX = handedness === 'left' ? 0.13 : 0.87;
    if (knifeParked && activePointerId === null) {
      knifeX = parkedX;
      knifeY = 0.87;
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
    if (isReplayingOptimal) return;
    if (activePointerId !== null) return;
    activePointerId = ev.pointerId;
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);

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
    if (activePointerId !== ev.pointerId || isReplayingOptimal) return;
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

      // Subtle springy wrist tilt along horizontal travel
      const rawTilt = Math.max(-18, Math.min(18, dx * 220));
      knifeTiltDeg = knifeTiltDeg * 0.65 + rawTilt * 0.35;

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

  function handlePointerEnd(ev: PointerEvent) {
    if (activePointerId !== ev.pointerId) return;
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

  <!-- Photographic Wooden-Handle Steel Palette Knife Overlay (calibrated to bladeTip & handleGrip anchors) -->
  {#if showKnifeOverlay && STUDIO_ASSETS.knife}
    <div
      class="pointer-events-none absolute z-10 will-change-transform"
      data-knife-parked={!replayHandlePose && knifeParked ? 'true' : 'false'}
      style="left: {(displayKnifeX * 100).toFixed(2)}%; top: {(displayKnifeY * 100).toFixed(2)}%; opacity: {displayKnifeActive ? 1 : 0.94}; transform-origin: 0 0; transform: {knifeOuterTransform()}; transition: {!replayHandlePose && knifeParked ? 'left 260ms var(--ease-out), top 260ms var(--ease-out), opacity 200ms var(--ease-out), transform 260ms var(--ease-out)' : 'opacity 140ms var(--ease-subtle)'};"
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
