<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { SlabEngine, type RgbTuple, type SwirlReplayFrame } from '../engine/slab';
  import type { Handedness } from '../lib/gameState';
  import { audioBridge } from '../lib/audioBridge';
  import { STUDIO_ASSETS } from '../lib/studioAssets';

  export interface SlabPlopEvent {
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
    onBlendedChange,
    onFirstInteraction,
    onSlabEl,
  }: Props = $props();

  let containerEl: HTMLDivElement | undefined = $state();
  let canvasEl: HTMLCanvasElement | undefined = $state();

  // Animated palette knife overlay state
  let knifeDragging = $state(false);
  let knifeVisible = $state(false);
  let knifeParked = $state(false);
  let knifeX = $state(0.86);
  let knifeY = $state(0.86);
  let knifeTiltDeg = $state(0);
  let knifeTipRgb = $state<RgbTuple>([230, 226, 220]);

  let activePointerId: number | null = null;
  let cachedRect: DOMRect | null = null;
  let lastBladeX = 0;
  let lastBladeY = 0;
  let lastTimeMs = 0;

  let showTossBadge = $state(false);
  let tossBadgeTimer: ReturnType<typeof setTimeout> | null = null;
  let scrapeIdleTimer: ReturnType<typeof setTimeout> | null = null;
  let parkTimer: ReturnType<typeof setTimeout> | null = null;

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
      knifeX = handedness === 'left' ? 0.14 : 0.86;
      knifeY = 0.86;
      knifeTiltDeg = 0;
    }, 350);
  }

  function clearScrapeIdleTimer() {
    if (scrapeIdleTimer) {
      clearTimeout(scrapeIdleTimer);
      scrapeIdleTimer = null;
    }
  }

  const activeTipRgb = $derived<RgbTuple>(
    isReplayingOptimal && replayKnifePose ? replayKnifePose.knifeTipRgb : knifeTipRgb,
  );
  const knifeTipCss = $derived(
    `rgb(${activeTipRgb[0]}, ${activeTipRgb[1]}, ${activeTipRgb[2]})`,
  );

  const replayHandlePose = $derived.by(() => {
    if (!isReplayingOptimal || !replayKnifePose) return null;
    const refPose = slab.resolveBladeTip(0.5, 0.5, handedness);
    const offsetX = refPose.bladeX - 0.5;
    const offsetY = refPose.bladeY - 0.5;
    const handleX = Math.max(0.04, Math.min(0.96, replayKnifePose.bladeX - offsetX));
    const handleY = Math.max(0.04, Math.min(0.96, replayKnifePose.bladeY - offsetY));
    const tiltDeg = Math.max(-16, Math.min(16, Math.cos(replayKnifePose.angle) * 14));
    return { x: handleX, y: handleY, tiltDeg };
  });

  const showKnifeOverlay = $derived(
    (isReplayingOptimal && replayHandlePose !== null) || (!isReplayingOptimal && knifeVisible),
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
    if (isEmpty) {
      clearParkTimer();
      knifeVisible = false;
      knifeDragging = false;
      knifeParked = false;
    } else {
      knifeTipRgb = slab.getKnifeTipColor();
    }
  });

  $effect(() => {
    const parkedX = handedness === 'left' ? 0.14 : 0.86;
    if (knifeParked && activePointerId === null) {
      knifeX = parkedX;
      knifeY = 0.86;
    } else if (!knifeVisible && !knifeDragging) {
      knifeX = parkedX;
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
    const pose = slab.resolveBladeTip(x, y, handedness);
    lastBladeX = pose.bladeX;
    lastBladeY = pose.bladeY;
    lastTimeMs = performance.now();

    clearParkTimer();
    knifeX = pose.handleX;
    knifeY = pose.handleY;
    knifeDragging = true;
    knifeParked = false;
    knifeVisible = true;
    knifeTipRgb = slab.getKnifeTipColor();
    audioBridge.onKnifeStart();
  }

  function handlePointerMove(ev: PointerEvent) {
    if (activePointerId !== ev.pointerId || isReplayingOptimal) return;
    const { x, y, width, height } = getNormalizedCoords(ev, cachedRect);
    const pose = slab.resolveBladeTip(x, y, handedness);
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
      knifeTipRgb = slab.getKnifeTipColor();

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

  // Knife orientation: fingertip holds the wooden handle (72%, 72%) so the steel blade
  // operates clearly up-and-left (right-handed) or up-and-right (left-handed).
  const knifeTransform = $derived(() => {
    const flip = handedness === 'left' ? -1 : 1;
    const anchorX = handedness === 'left' ? -28 : -72;
    const baseTilt = displayKnifeTilt * flip;
    const scale = displayKnifeActive ? 1.0 : 0.94;
    return `translate(${anchorX}%, -72%) scaleX(${flip}) rotate(${baseTilt.toFixed(1)}deg) scale(${scale})`;
  });
</script>

<div
  bind:this={containerEl}
  role="application"
  aria-label="Paint mixing slab"
  class="relative flex-1 min-h-0 w-full overflow-hidden rounded-b-[20px]"
  style="background-color: var(--island-slab); touch-action: none; overscroll-behavior: none;"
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

  <!-- Sleek Animated Palette Knife Overlay (user strokes + Watch Optimal replay; PNG-swappable via STUDIO_ASSETS.knife) -->
  {#if showKnifeOverlay}
    <div
      class="pointer-events-none absolute z-10 will-change-transform"
      data-knife-parked={!replayHandlePose && knifeParked ? 'true' : 'false'}
      style="left: {(displayKnifeX * 100).toFixed(2)}%; top: {(displayKnifeY * 100).toFixed(2)}%; opacity: {displayKnifeActive ? 0.96 : knifeParked ? 0.16 : 0.62}; transform: {knifeTransform()}; transition: {!replayHandlePose && knifeParked ? 'left 260ms var(--ease-out), top 260ms var(--ease-out), opacity 220ms var(--ease-out), transform 260ms var(--ease-out)' : 'opacity 140ms var(--ease-subtle)'};"
    >
      {#if STUDIO_ASSETS.knife}
        <img
          src={STUDIO_ASSETS.knife}
          alt=""
          class="h-[108px] w-[108px] object-contain drop-shadow-[0_6px_8px_rgba(0,0,0,0.26)]"
          draggable="false"
        />
      {:else}
        <svg
          width="108"
          height="108"
          viewBox="0 0 120 120"
          fill="none"
          class="drop-shadow-[0_6px_8px_rgba(0,0,0,0.26)]"
        >
          <defs>
            <linearGradient id="splotch-steel" x1="12" y1="12" x2="64" y2="64" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#F1F3F6" />
              <stop offset="45%" stop-color="#C8CED6" />
              <stop offset="100%" stop-color="#8C939E" />
            </linearGradient>
            <linearGradient id="splotch-wood" x1="62" y1="62" x2="112" y2="112" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#D9AF7E" />
              <stop offset="55%" stop-color="#BC8B58" />
              <stop offset="100%" stop-color="#96683C" />
            </linearGradient>
          </defs>

          <!-- Stainless steel trowel blade -->
          <path
            d="M15 15 C22 10, 35 15, 45 25 L55 37 C58 41, 56 47, 52 50 L49 52 C45 56, 39 58, 35 55 L23 45 C13 35, 9 22, 15 15 Z"
            fill="url(#splotch-steel)"
            stroke="#3A3530"
            stroke-width="2.2"
            stroke-linejoin="round"
          />

          <!-- Dynamic Paint Smear on Blade Tip (tinted from slab.getKnifeTipColor() / replay frame) -->
          {#if !isEmpty || replayHandlePose}
            <path
              d="M15 15 C22 11, 32 15, 40 23 C36 31, 29 37, 22 41 C13 33, 10 21, 15 15 Z"
              fill={knifeTipCss}
              opacity="0.94"
            />
            <!-- Neutral white wet paint specular ridge -->
            <path
              d="M18 19 C22 17, 28 19, 32 23"
              stroke="#FFFFFF"
              stroke-opacity="0.5"
              stroke-width="2"
              stroke-linecap="round"
            />
          {/if}

          <!-- Bent metal shank / ferrule -->
          <path
            d="M50 50 L64 64"
            stroke="#7A818C"
            stroke-width="6"
            stroke-linecap="round"
          />
          <path
            d="M50 50 L64 64"
            stroke="#3A3530"
            stroke-width="2"
            stroke-linecap="round"
          />
          <rect
            x="59"
            y="59"
            width="11"
            height="11"
            rx="2.5"
            transform="rotate(45 64.5 64.5)"
            fill="#B9C0CA"
            stroke="#3A3530"
            stroke-width="2"
          />

          <!-- Warm turned wooden handle -->
          <path
            d="M68 62 C73 59, 80 62, 88 70 L108 90 C115 97, 115 106, 109 111 C104 116, 95 115, 88 108 L68 88 C61 80, 59 73, 62 68 Z"
            fill="url(#splotch-wood)"
            stroke="#3A3530"
            stroke-width="2.2"
            stroke-linejoin="round"
          />
          <!-- Wood highlight & hanging eyelet -->
          <path
            d="M74 71 L98 95"
            stroke="#FFFFFF"
            stroke-opacity="0.28"
            stroke-width="2.4"
            stroke-linecap="round"
          />
          <circle
            cx="102"
            cy="102"
            r="3.2"
            fill="#3A3530"
            opacity="0.72"
          />
        </svg>
      {/if}
    </div>
  {/if}
</div>
