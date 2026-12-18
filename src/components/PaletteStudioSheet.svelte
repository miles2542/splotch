<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import {
    colorToOKLCh,
    ENDLESS_DIFFICULTIES,
    STUDIO_VIBES,
    type EndlessDifficulty,
    type StudioVibe,
    type StudioVibeDef,
  } from '../engine/color';
  import { audioBridge } from '../lib/audioBridge';
  import { formatCustomColorTitle } from '../lib/colorInspector';
  import type { GameMode } from '../lib/gameState';
  import {
    evaluateGamutCeiling,
    extractDominantPhotoColors,
    normalizeHexInput,
    QUICK_PICK_SWATCHES,
    rgbToHex,
    type GamutCeilingReport,
  } from '../lib/paletteStudio';

  export type PaletteStudioTab = 'vibes' | 'pick' | 'photo';

  interface Props {
    activeVibe: StudioVibe;
    activeDifficulty: EndlessDifficulty;
    activeMode: GameMode;
    initialTab?: PaletteStudioTab;
    initialHex?: string;
    onSelectVibe: (vibe: StudioVibe) => void;
    onSelectDifficulty: (difficulty: EndlessDifficulty) => void;
    onSelectCustomColor: (hex: string, source: 'picker' | 'photo') => void;
    onClose: () => void;
  }

  let {
    activeVibe,
    activeDifficulty,
    activeMode,
    initialTab = 'vibes',
    initialHex = '#8FA368',
    onSelectVibe,
    onSelectDifficulty,
    onSelectCustomColor,
    onClose,
  }: Props = $props();

  let activeTab = $state<PaletteStudioTab>('vibes');
  let isOpen = $state(false);
  let isClosing = $state(false);
  let previousActiveEl: HTMLElement | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  // Tab 2: Pick Color state
  let pickHex = $state('#8FA368');
  let hexInputText = $state('#8FA368');
  let pickGamut = $state<GamutCeilingReport>(evaluateGamutCeiling('#8FA368'));
  let pickDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  // Tab 3: From Photo state (100% client-side)
  let fileInputEl: HTMLInputElement | undefined = $state();
  let photoCanvasEl: HTMLCanvasElement | undefined = $state();
  let loupeCanvasEl: HTMLCanvasElement | undefined = $state();
  let photoLoaded = $state(false);
  let photoError = $state<string | null>(null);
  let isDragOver = $state(false);
  let photoWidth = $state(0);
  let photoHeight = $state(0);
  let photoHex = $state('#8FA368');
  let photoGamut = $state<GamutCeilingReport | null>(null);
  let photoPalette = $state<string[]>([]);
  let reticleNormX = $state(0.5);
  let reticleNormY = $state(0.5);
  let isLoupeActive = $state(false);
  let photoDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let photoImageData: ImageData | null = null;
  let activePointerId: number | null = null;

  const allVibes = STUDIO_VIBES.filter((v) => v.group === 'all');
  const seasonVibes = STUDIO_VIBES.filter((v) => v.group === 'seasons');
  const collectionVibes = STUDIO_VIBES.filter((v) => v.group === 'collections');

  const pickTitle = $derived(formatCustomColorTitle(pickHex));
  const pickUsesLightText = $derived(colorToOKLCh(pickHex)[0] < 0.62);
  const photoTitle = $derived(formatCustomColorTitle(photoHex));

  function schedulePickGamut(hex: string, immediate = false) {
    if (pickDebounceTimer) {
      clearTimeout(pickDebounceTimer);
      pickDebounceTimer = null;
    }
    if (immediate) {
      pickGamut = evaluateGamutCeiling(hex);
      return;
    }
    pickDebounceTimer = setTimeout(() => {
      pickDebounceTimer = null;
      pickGamut = evaluateGamutCeiling(hex);
    }, 60);
  }

  function schedulePhotoGamut(hex: string, immediate = false) {
    if (photoDebounceTimer) {
      clearTimeout(photoDebounceTimer);
      photoDebounceTimer = null;
    }
    if (immediate) {
      photoGamut = evaluateGamutCeiling(hex);
      return;
    }
    photoDebounceTimer = setTimeout(() => {
      photoDebounceTimer = null;
      photoGamut = evaluateGamutCeiling(hex);
    }, 60);
  }

  function setPickColor(hex: string, immediate = false) {
    const normalized = normalizeHexInput(hex);
    if (!normalized) return;
    pickHex = normalized;
    hexInputText = normalized;
    schedulePickGamut(normalized, immediate);
  }

  function handleHexTextInput(ev: Event) {
    const raw = (ev.currentTarget as HTMLInputElement).value;
    hexInputText = raw;
    const clean = raw.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(clean)) {
      const normalized = `#${clean.toUpperCase()}`;
      pickHex = normalized;
      schedulePickGamut(normalized, false);
    }
  }

  function handleHexTextBlur() {
    const normalized = normalizeHexInput(hexInputText);
    if (normalized) {
      pickHex = normalized;
      hexInputText = normalized;
      schedulePickGamut(normalized, true);
    } else {
      hexInputText = pickHex;
    }
  }

  function requestClose() {
    if (isClosing) return;
    isClosing = true;
    isOpen = false;
    closeTimer = setTimeout(() => {
      closeTimer = null;
      previousActiveEl?.focus?.();
      onClose();
    }, 220);
  }

  function handlePickVibe(vibe: StudioVibeDef) {
    audioBridge.onButtonTap();
    onSelectVibe(vibe.id);
    requestClose();
  }

  function handlePickDifficulty(difficulty: EndlessDifficulty) {
    audioBridge.onButtonTap();
    onSelectDifficulty(difficulty);
  }

  function getDifficultyPillStyle(tierId: EndlessDifficulty, active: boolean): string {
    if (!active) return 'background-color: transparent; color: var(--studio-ink);';
    if (tierId === 'hard') return 'background-color: #B84A2E; color: #FAF8F4;';
    if (tierId === 'impossible') return 'background-color: #5B2349; color: #FAF8F4;';
    return 'background-color: var(--cta-bg); color: var(--cta-fg);';
  }

  function handleMixPickedColor() {
    audioBridge.onButtonTap();
    onSelectCustomColor(pickHex, 'picker');
    requestClose();
  }

  function handleMixPhotoColor() {
    audioBridge.onButtonTap();
    onSelectCustomColor(photoHex, 'photo');
    requestClose();
  }

  function handleWindowKeyDown(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      requestClose();
    }
  }

  const IMAGE_FILE_EXT_RE = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i;

  async function loadPhotoFile(file: File) {
    const looksLikeImage =
      file.type.startsWith('image/') ||
      (file.type === '' && IMAGE_FILE_EXT_RE.test(file.name));
    if (!looksLikeImage) {
      photoError = 'Please choose an image file (JPG, PNG, or WebP).';
      return;
    }
    photoError = null;

    const maxW = 384;
    const maxH = 236;
    let objectUrl: string | null = null;
    let bitmap: ImageBitmap | null = null;
    try {
      let source: CanvasImageSource;
      let srcW: number;
      let srcH: number;

      if (typeof createImageBitmap === 'function') {
        // Pre-scale via createImageBitmap when supported to avoid iOS Safari 16.7MP canvas/decode pressure on 48MP photos.
        bitmap = await createImageBitmap(file, {
          resizeWidth: maxW * 2,
          resizeQuality: 'medium',
        }).catch(() => createImageBitmap(file));
        source = bitmap;
        srcW = bitmap.width;
        srcH = bitmap.height;
      } else {
        objectUrl = URL.createObjectURL(file);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Could not decode image'));
          el.src = objectUrl!;
        });
        source = img;
        srcW = img.naturalWidth;
        srcH = img.naturalHeight;
      }

      if (srcW <= 0 || srcH <= 0) {
        throw new Error('Empty image dimensions');
      }

      const scale = Math.min(maxW / srcW, maxH / srcH, 1);
      const drawW = Math.max(1, Math.round(srcW * scale));
      const drawH = Math.max(1, Math.round(srcH * scale));

      photoWidth = drawW;
      photoHeight = drawH;
      photoLoaded = true;
      await tick();

      const canvas = photoCanvasEl;
      if (!canvas) return;
      canvas.width = drawW;
      canvas.height = drawH;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.clearRect(0, 0, drawW, drawH);
      ctx.drawImage(source, 0, 0, drawW, drawH);
      photoImageData = ctx.getImageData(0, 0, drawW, drawH);

      photoPalette = extractDominantPhotoColors(photoImageData.data, drawW, drawH, 5);
      reticleNormX = 0.5;
      reticleNormY = 0.5;
      sampleAtNormalized(0.5, 0.5, true);
    } catch {
      photoError = 'Could not read that photo. Try another image from your device.';
    } finally {
      bitmap?.close?.();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }

  function handleFileChange(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      void loadPhotoFile(file);
    }
    input.value = '';
  }

  function handleDrop(ev: DragEvent) {
    ev.preventDefault();
    isDragOver = false;
    const file = ev.dataTransfer?.files?.[0];
    if (file) {
      void loadPhotoFile(file);
    }
  }

  function drawLoupe(px: number, py: number) {
    const loupe = loupeCanvasEl;
    const src = photoCanvasEl;
    if (!loupe || !src) return;
    const ctx = loupe.getContext('2d');
    if (!ctx) return;

    const size = loupe.width;
    const patch = 11; // 11x11 pixels zoomed into 88x88
    const half = Math.floor(patch / 2);
    const cell = size / patch;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#1E1D1B';
    ctx.fillRect(0, 0, size, size);

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      src,
      px - half,
      py - half,
      patch,
      patch,
      0,
      0,
      size,
      size,
    );

    // Crisp center pixel reticle inside magnifying loupe
    const cx = half * cell;
    const cy = half * cell;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx + 0.5, cy + 0.5, cell - 1, cell - 1);
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - 0.5, cy - 0.5, cell + 1, cell + 1);
  }

  function sampleAtNormalized(nx: number, ny: number, immediateGamut = false) {
    if (!photoImageData || photoWidth <= 0 || photoHeight <= 0) return;
    const clampedX = Math.max(0, Math.min(1, nx));
    const clampedY = Math.max(0, Math.min(1, ny));
    reticleNormX = clampedX;
    reticleNormY = clampedY;

    const px = Math.min(photoWidth - 1, Math.max(0, Math.floor(clampedX * photoWidth)));
    const py = Math.min(photoHeight - 1, Math.max(0, Math.floor(clampedY * photoHeight)));
    const idx = (py * photoWidth + px) * 4;
    const r = photoImageData.data[idx];
    const g = photoImageData.data[idx + 1];
    const b = photoImageData.data[idx + 2];

    const sampled = rgbToHex(r, g, b);
    photoHex = sampled;
    schedulePhotoGamut(sampled, immediateGamut);
    drawLoupe(px, py);
  }

  function sampleFromPointerEvent(ev: PointerEvent, immediateGamut = false) {
    const canvas = photoCanvasEl;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (ev.clientX - rect.left) / rect.width;
    const ny = (ev.clientY - rect.top) / rect.height;
    sampleAtNormalized(nx, ny, immediateGamut);
  }

  function handlePhotoPointerDown(ev: PointerEvent) {
    const canvas = photoCanvasEl;
    if (!canvas) return;
    ev.preventDefault();
    activePointerId = ev.pointerId;
    try {
      canvas.setPointerCapture?.(ev.pointerId);
    } catch {
      // Ignore iOS Safari setPointerCapture errors on rapidly canceled touches.
    }
    isLoupeActive = true;
    sampleFromPointerEvent(ev, false);
  }

  function handlePhotoPointerMove(ev: PointerEvent) {
    if (activePointerId !== ev.pointerId) return;
    ev.preventDefault();
    sampleFromPointerEvent(ev, false);
  }

  function clearPhotoPointer() {
    activePointerId = null;
    isLoupeActive = false;
  }

  function handlePhotoPointerUp(ev: PointerEvent) {
    if (activePointerId !== ev.pointerId) return;
    ev.preventDefault();
    sampleFromPointerEvent(ev, true);
    clearPhotoPointer();
  }

  function gamutDotColor(tier: GamutCeilingReport['tier']): string {
    if (tier === 'easy') return '#16A34A';
    if (tier === 'close') return '#D97706';
    return '#DC5B42';
  }

  onMount(() => {
    activeTab = initialTab;
    const normalized = normalizeHexInput(initialHex) ?? '#8FA368';
    pickHex = normalized;
    hexInputText = normalized;
    pickGamut = evaluateGamutCeiling(normalized);

    if (typeof document !== 'undefined') {
      previousActiveEl = document.activeElement as HTMLElement | null;
    }
    requestAnimationFrame(() => {
      isOpen = true;
    });
  });

  onDestroy(() => {
    if (closeTimer) clearTimeout(closeTimer);
    if (pickDebounceTimer) clearTimeout(pickDebounceTimer);
    if (photoDebounceTimer) clearTimeout(photoDebounceTimer);
    if (photoCanvasEl) {
      photoCanvasEl.width = 0;
      photoCanvasEl.height = 0;
    }
    if (loupeCanvasEl) {
      loupeCanvasEl.width = 0;
      loupeCanvasEl.height = 0;
    }
    photoImageData = null;
  });
</script>

<svelte:window onkeydown={handleWindowKeyDown} onblur={clearPhotoPointer} />

<div
  class="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
  role="dialog"
  aria-modal="true"
  aria-label="Color Studio"
>
  <div
    data-open={isOpen ? 'true' : 'false'}
    class="studio-backdrop fixed inset-0 bg-black/42 backdrop-blur-[2px]"
    aria-hidden="true"
    onclick={requestClose}
  ></div>

  <div
    data-open={isOpen ? 'true' : 'false'}
    data-closing={isClosing ? 'true' : 'false'}
    class="tactile-sheet studio-sheet relative z-10 flex max-h-[90dvh] w-full max-w-[436px] flex-col overflow-hidden rounded-t-[26px] sm:rounded-[26px]"
  >
    <!-- Header -->
    <div
      class="flex items-center justify-between gap-2 border-b px-4 py-3"
      style="border-color: var(--studio-hairline);"
    >
      <div class="min-w-0">
        <h2 class="font-display text-[19px] font-black leading-tight tracking-[-0.015em]">
          Color Studio
        </h2>
        <p class="font-meta text-[11.5px] font-semibold opacity-65">
          Pick a palette vibe, custom HEX, or sample a photo
        </p>
      </div>
      <button
        type="button"
        class="tactile-btn hit-target-44 h-8 w-8 shrink-0 rounded-full p-0 text-sm"
        aria-label="Close Color Studio"
        onclick={() => {
          audioBridge.onButtonTap();
          requestClose();
        }}
      >
        <span class="translate-y-[-0.5px]">✕</span>
      </button>
    </div>

    <!-- 3-Tab Segmented Bar -->
    <div class="px-4 pt-3">
      <div
        role="tablist"
        aria-label="Color Studio modes"
        class="grid grid-cols-3 rounded-full border p-1"
        style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
      >
        {#each [
          { id: 'vibes', label: 'Vibes' },
          { id: 'pick', label: 'Pick Color' },
          { id: 'photo', label: 'From Photo' },
        ] as tab (tab.id)}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            class="press-pill min-h-[36px] rounded-full px-2 py-1.5 font-display text-[12.5px] font-extrabold tracking-[-0.01em]"
            style:background-color={activeTab === tab.id ? 'var(--cta-bg)' : 'transparent'}
            style:color={activeTab === tab.id ? 'var(--cta-fg)' : 'var(--studio-ink)'}
            onclick={() => {
              audioBridge.onButtonTap();
              activeTab = tab.id as PaletteStudioTab;
            }}
          >
            {tab.label}
          </button>
        {/each}
      </div>
    </div>

    <!-- Scrollable Tab Body -->
    <div
      class="overflow-y-auto overscroll-contain px-4 pt-3"
      style="padding-bottom: max(18px, env(safe-area-inset-bottom));"
    >
      {#if activeTab === 'vibes'}
        <!-- TAB 1: STUDIO VIBES -->
        <div class="space-y-3.5">
          <!-- Endless Difficulty Selector (mirrored from Mode menu) -->
          <div>
            <div class="mb-1.5 flex items-center justify-between gap-2">
              <span class="font-meta text-[10.5px] font-bold uppercase tracking-[0.07em] opacity-60">
                Endless Difficulty
              </span>
              <span class="font-meta text-[10.5px] font-semibold opacity-55">
                {activeDifficulty === 'hard'
                  ? '3–4 pigments · deep mixes'
                  : activeDifficulty === 'impossible'
                    ? 'Multi-toss & 4-pigment traps'
                    : '2–4 pigments · balanced'}
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label="Endless difficulty"
              data-difficulty-control="studio"
              class="grid grid-cols-3 rounded-full border p-1"
              style="border-color: var(--studio-hairline); background-color: var(--studio-surface-muted);"
            >
              {#each ENDLESS_DIFFICULTIES as tier (tier.id)}
                {@const isSelected = activeDifficulty === tier.id}
                <button
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-difficulty-option={tier.id}
                  class="press-pill min-h-[34px] whitespace-nowrap rounded-full px-2 py-1 font-display text-[12px] font-extrabold tracking-[-0.01em]"
                  style={getDifficultyPillStyle(tier.id, isSelected)}
                  onclick={() => handlePickDifficulty(tier.id)}
                >
                  {tier.label}
                </button>
              {/each}
            </div>
          </div>

          <!-- All Studio -->
          <div>
            {#each allVibes as vibe (vibe.id)}
              {@const isSelected = activeMode === 'endless' && activeVibe === vibe.id}
              <button
                type="button"
                class="press-pill flex w-full items-center justify-between gap-3 rounded-[16px] border px-3.5 py-2.5 text-left"
                style:background-color="var(--studio-surface-muted)"
                style:border-color={isSelected ? 'var(--studio-ink)' : 'var(--studio-hairline)'}
                onclick={() => handlePickVibe(vibe)}
              >
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span class="font-display text-[14px] font-black leading-tight">
                      {vibe.label}
                    </span>
                    {#if isSelected}
                      <span
                        class="rounded-full px-1.5 py-0.5 font-meta text-[9.5px] font-bold uppercase tracking-[0.04em]"
                        style="background-color: var(--cta-bg); color: var(--cta-fg);"
                      >
                        Active
                      </span>
                    {/if}
                  </div>
                  <p class="mt-0.5 font-meta text-[11px] font-medium opacity-65">
                    {vibe.subtitle}
                  </p>
                </div>
                <div class="flex shrink-0 items-center -space-x-1.5">
                  {#each vibe.dots as dot, idx (idx)}
                    <span
                      class="h-5 w-5 rounded-full border-2"
                      style="background-color: {dot}; border-color: var(--studio-surface);"
                    ></span>
                  {/each}
                </div>
              </button>
            {/each}
          </div>

          <!-- Personal Color Seasons -->
          <div>
            <div class="mb-1.5 font-meta text-[10.5px] font-bold uppercase tracking-[0.07em] opacity-60">
              Personal Color Seasons
            </div>
            <div class="grid grid-cols-2 gap-2">
              {#each seasonVibes as vibe (vibe.id)}
                {@const isSelected = activeMode === 'endless' && activeVibe === vibe.id}
                <button
                  type="button"
                  class="press-pill flex flex-col items-start rounded-[16px] border p-3 text-left"
                  style:background-color="var(--studio-surface-muted)"
                  style:border-color={isSelected ? 'var(--studio-ink)' : 'var(--studio-hairline)'}
                  onclick={() => handlePickVibe(vibe)}
                >
                  <div class="flex w-full items-center justify-between gap-1">
                    <div class="flex items-center -space-x-1">
                      {#each vibe.dots as dot, idx (idx)}
                        <span
                          class="h-4 w-4 rounded-full border-[1.5px]"
                          style="background-color: {dot}; border-color: var(--studio-surface);"
                        ></span>
                      {/each}
                    </div>
                    {#if isSelected}
                      <span
                        class="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-black"
                        style="background-color: var(--cta-bg); color: var(--cta-fg);"
                      >
                        ✓
                      </span>
                    {/if}
                  </div>
                  <div class="mt-2 font-display text-[13.5px] font-black leading-tight">
                    {vibe.label}
                  </div>
                  <div class="mt-0.5 font-meta text-[10.5px] font-medium leading-snug opacity-65">
                    {vibe.subtitle}
                  </div>
                </button>
              {/each}
            </div>
          </div>

          <!-- Curated Studio Collections -->
          <div>
            <div class="mb-1.5 font-meta text-[10.5px] font-bold uppercase tracking-[0.07em] opacity-60">
              Curated Studio Collections
            </div>
            <div class="grid grid-cols-2 gap-2">
              {#each collectionVibes as vibe (vibe.id)}
                {@const isSelected = activeMode === 'endless' && activeVibe === vibe.id}
                <button
                  type="button"
                  class="press-pill flex flex-col items-start rounded-[16px] border p-3 text-left"
                  style:background-color="var(--studio-surface-muted)"
                  style:border-color={isSelected ? 'var(--studio-ink)' : 'var(--studio-hairline)'}
                  onclick={() => handlePickVibe(vibe)}
                >
                  <div class="flex w-full items-center justify-between gap-1">
                    <div class="flex items-center -space-x-1">
                      {#each vibe.dots as dot, idx (idx)}
                        <span
                          class="h-4 w-4 rounded-full border-[1.5px]"
                          style="background-color: {dot}; border-color: var(--studio-surface);"
                        ></span>
                      {/each}
                    </div>
                    {#if isSelected}
                      <span
                        class="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-black"
                        style="background-color: var(--cta-bg); color: var(--cta-fg);"
                      >
                        ✓
                      </span>
                    {/if}
                  </div>
                  <div class="mt-2 font-display text-[13.5px] font-black leading-tight">
                    {vibe.label}
                  </div>
                  <div class="mt-0.5 font-meta text-[10.5px] font-medium leading-snug opacity-65">
                    {vibe.subtitle}
                  </div>
                </button>
              {/each}
            </div>
          </div>
        </div>
      {:else if activeTab === 'pick'}
        <!-- TAB 2: PICK COLOR + LIVE GAMUT CEILING -->
        <div class="space-y-3">
          <!-- Large Live Preview Swatch -->
          <div
            class="relative flex h-24 w-full flex-col justify-end rounded-[18px] border p-3.5 transition-colors duration-100"
            style="background-color: {pickHex}; border-color: var(--studio-border); color: {pickUsesLightText ? '#FAF8F4' : '#24201C'};"
          >
            <div class="flex items-end justify-between gap-2">
              <div class="min-w-0">
                <div class="truncate font-display text-[17px] font-black leading-tight">
                  {pickTitle}
                </div>
                <div class="font-meta text-[11.5px] font-bold tracking-[0.04em] opacity-85 tabular-nums">
                  {pickHex}
                </div>
              </div>
              <span
                class="shrink-0 rounded-full px-2 py-0.5 font-meta text-[10px] font-bold uppercase tracking-[0.06em]"
                style="background-color: {pickUsesLightText ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.52)'};"
              >
                Target Preview
              </span>
            </div>
          </div>

          <!-- Live Physical Gamut Ceiling Readout -->
          <div
            class="flex items-center justify-between gap-2 rounded-[14px] border px-3 py-2"
            style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
          >
            <div class="flex min-w-0 items-center gap-2">
              <span
                class="h-2.5 w-2.5 shrink-0 rounded-full"
                style="background-color: {gamutDotColor(pickGamut.tier)};"
              ></span>
              <span class="font-meta text-[11.5px] font-semibold leading-snug tabular-nums">
                {pickGamut.summary}
              </span>
            </div>
            {#if pickGamut.tier === 'out_of_gamut'}
              <div class="flex shrink-0 items-center gap-1" title="Closest physical paint mix">
                <span
                  class="h-4 w-4 rounded-full border"
                  style="background-color: {pickGamut.targetHex}; border-color: var(--studio-border);"
                ></span>
                <span class="text-[10px] opacity-55">→</span>
                <span
                  class="h-4 w-4 rounded-full border"
                  style="background-color: {pickGamut.closestHex}; border-color: var(--studio-border);"
                ></span>
              </div>
            {/if}
          </div>

          <!-- Tactile Ceramic Color Well + HEX Input -->
          <div class="flex items-center gap-2.5">
            <label
              class="tactile-btn relative h-11 w-14 shrink-0 cursor-pointer overflow-hidden rounded-[14px] p-1"
              title="Open color wheel"
            >
              <span
                class="block h-full w-full rounded-[10px] border"
                style="background-color: {pickHex}; border-color: var(--studio-border);"
              ></span>
              <input
                type="color"
                aria-label="Choose custom color"
                value={pickHex}
                class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                oninput={(ev) => {
                  const val = (ev.currentTarget as HTMLInputElement).value;
                  setPickColor(val, false);
                }}
                onchange={(ev) => {
                  const val = (ev.currentTarget as HTMLInputElement).value;
                  setPickColor(val, true);
                }}
              />
            </label>

            <div class="relative min-w-0 flex-1">
              <input
                type="text"
                aria-label="HEX color code"
                value={hexInputText}
                maxlength={7}
                spellcheck="false"
                autocomplete="off"
                placeholder="#8FA368"
                class="h-11 w-full rounded-[14px] border px-3.5 font-meta text-[14px] font-bold uppercase tracking-[0.04em] tabular-nums outline-none"
                style="background-color: var(--studio-surface-muted); border-color: var(--studio-border); color: var(--studio-ink);"
                oninput={handleHexTextInput}
                onblur={handleHexTextBlur}
              />
              <span class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-meta text-[10px] font-bold uppercase tracking-[0.06em] opacity-45">
                HEX
              </span>
            </div>
          </div>

          <!-- 8 Curated Quick-Pick Chips -->
          <div>
            <div class="mb-1.5 font-meta text-[10.5px] font-bold uppercase tracking-[0.07em] opacity-60">
              Studio Quick Picks
            </div>
            <div class="grid grid-cols-2 gap-1.5">
              {#each QUICK_PICK_SWATCHES as swatch (swatch.name)}
                {@const active = pickHex === swatch.hex.toUpperCase()}
                <button
                  type="button"
                  class="press-pill flex min-h-[38px] items-center gap-2 rounded-[12px] border px-2.5 py-1.5 text-left"
                  style:background-color="var(--studio-surface-muted)"
                  style:border-color={active ? 'var(--studio-ink)' : 'var(--studio-hairline)'}
                  onclick={() => {
                    audioBridge.onButtonTap();
                    setPickColor(swatch.hex, true);
                  }}
                >
                  <span
                    class="h-4 w-4 shrink-0 rounded-full border"
                    style="background-color: {swatch.hex}; border-color: var(--studio-border);"
                  ></span>
                  <span class="truncate font-meta text-[12px] font-semibold">
                    {swatch.name}
                  </span>
                </button>
              {/each}
            </div>
          </div>

          <!-- Primary CTA -->
          <button
            type="button"
            class="tactile-btn tactile-btn-primary h-11 w-full rounded-full text-[15px]"
            onclick={handleMixPickedColor}
          >
            Mix This Color
          </button>
        </div>
      {:else}
        <!-- TAB 3: FROM PHOTO (100% CLIENT-SIDE EYEDROPPER + MAGNIFYING LOUPE) -->
        <div class="space-y-3">
          <input
            bind:this={fileInputEl}
            type="file"
            accept="image/*"
            class="sr-only"
            aria-label="Choose a photo from your device"
            onchange={handleFileChange}
          />

          {#if !photoLoaded}
            <button
              type="button"
              class="press-pill flex min-h-[196px] w-full flex-col items-center justify-center gap-2.5 rounded-[18px] border-2 border-dashed px-4 py-6 text-center"
              style:background-color="var(--studio-surface-muted)"
              style:border-color={isDragOver ? 'var(--studio-ink)' : 'var(--studio-border)'}
              onclick={() => {
                audioBridge.onButtonTap();
                fileInputEl?.click();
              }}
              ondragover={(ev) => {
                ev.preventDefault();
                isDragOver = true;
              }}
              ondragleave={() => {
                isDragOver = false;
              }}
              ondrop={handleDrop}
            >
              <div
                class="flex h-12 w-12 items-center justify-center rounded-full border"
                style="background-color: var(--studio-surface); border-color: var(--studio-hairline);"
              >
                <svg
                  class="h-6 w-6 opacity-80"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.9"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="3" y="5" width="18" height="14" rx="3" />
                  <circle cx="9" cy="10" r="1.5" />
                  <path d="m21 15-4.5-4.5a1.5 1.5 0 0 0-2.1 0L7 18" />
                </svg>
              </div>
              <div>
                <div class="font-display text-[14.5px] font-black">
                  Choose a photo from your device
                </div>
                <p class="mt-0.5 font-meta text-[11.5px] font-medium opacity-65">
                  Your photo stays private on this device — never uploaded
                </p>
              </div>
            </button>
          {:else}
            <div class="flex items-center justify-between gap-2">
              <span class="font-meta text-[11px] font-semibold opacity-65">
                Tap or drag anywhere to sample a color
              </span>
              <button
                type="button"
                class="tactile-btn h-7 rounded-full px-2.5 text-[11px]"
                onclick={() => {
                  audioBridge.onButtonTap();
                  fileInputEl?.click();
                }}
              >
                Change Photo
              </button>
            </div>

            <!-- Interactive Photo Canvas + Crosshair Reticle + Magnifying Loupe -->
            <div
              class="relative mx-auto flex justify-center overflow-visible rounded-[18px] border p-1.5"
              style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
            >
              <div class="relative inline-block max-w-full">
                <canvas
                  bind:this={photoCanvasEl}
                  class="block max-h-[236px] max-w-full cursor-crosshair rounded-[12px] select-none"
                  style="touch-action: none; -webkit-user-select: none; user-select: none;"
                  onpointerdown={handlePhotoPointerDown}
                  onpointermove={handlePhotoPointerMove}
                  onpointerup={handlePhotoPointerUp}
                  onpointercancel={handlePhotoPointerUp}
                  onlostpointercapture={handlePhotoPointerUp}
                ></canvas>

                <!-- Crosshair Reticle -->
                <div
                  class="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                  style="left: {(reticleNormX * 100).toFixed(2)}%; top: {(reticleNormY * 100).toFixed(2)}%;"
                >
                  <div
                    class="h-6 w-6 rounded-full border-2 shadow-[0_0_0_1.5px_rgba(0,0,0,0.55)]"
                    style="border-color: #FFFFFF; background-color: transparent;"
                  >
                    <span class="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.75)]"></span>
                  </div>
                </div>

                <!-- Floating Magnifying Loupe (offset above finger; flips below near top edge) -->
                <div
                  class="pointer-events-none absolute z-20 flex flex-col items-center transition-opacity duration-100"
                  style="
                    left: {Math.min(86, Math.max(14, reticleNormX * 100)).toFixed(2)}%;
                    top: {(reticleNormY * 100).toFixed(2)}%;
                    transform: translate(-50%, {reticleNormY < 0.42 ? '24px' : 'calc(-100% - 28px)'});
                    opacity: {isLoupeActive ? 1 : 0};
                  "
                >
                  <div
                    class="overflow-hidden rounded-full border-[3px] shadow-lg"
                    style="border-color: {photoHex}; box-shadow: 0 6px 18px rgba(0,0,0,0.35), 0 0 0 1.5px rgba(255,255,255,0.9);"
                  >
                    <canvas
                      bind:this={loupeCanvasEl}
                      width="88"
                      height="88"
                      class="block h-[84px] w-[84px]"
                    ></canvas>
                  </div>
                  <span
                    class="mt-1 rounded-full px-2 py-0.5 font-meta text-[10px] font-bold tracking-[0.04em] text-white shadow-sm tabular-nums"
                    style="background-color: rgba(24, 22, 20, 0.86);"
                  >
                    {photoHex}
                  </span>
                </div>
              </div>
            </div>

            <!-- 5 Auto-Extracted Diverse Photo Swatches -->
            {#if photoPalette.length > 0}
              <div>
                <div class="mb-1.5 font-meta text-[10.5px] font-bold uppercase tracking-[0.07em] opacity-60">
                  Colors from your photo
                </div>
                <div class="flex items-center justify-between gap-2">
                  {#each photoPalette as swatchHex, idx (idx)}
                    {@const isCurrent = photoHex === swatchHex}
                    <button
                      type="button"
                      aria-label="Pick extracted color {swatchHex}"
                      class="press-pill flex flex-1 flex-col items-center gap-1 rounded-[12px] border py-1.5"
                      style:background-color="var(--studio-surface-muted)"
                      style:border-color={isCurrent ? 'var(--studio-ink)' : 'var(--studio-hairline)'}
                      onclick={() => {
                        audioBridge.onButtonTap();
                        photoHex = swatchHex;
                        schedulePhotoGamut(swatchHex, true);
                      }}
                    >
                      <span
                        class="h-6 w-6 rounded-full border"
                        style="background-color: {swatchHex}; border-color: var(--studio-border);"
                      ></span>
                      <span class="font-meta text-[9px] font-bold tracking-[0.02em] opacity-70 tabular-nums">
                        {swatchHex.slice(1)}
                      </span>
                    </button>
                  {/each}
                </div>
              </div>
            {/if}

            <!-- Sampled Color + Live Physical Gamut Ceiling -->
            <div
              class="rounded-[14px] border p-2.5"
              style="background-color: var(--studio-surface-muted); border-color: var(--studio-hairline);"
            >
              <div class="flex items-center gap-2.5">
                <span
                  class="h-9 w-9 shrink-0 rounded-[11px] border"
                  style="background-color: {photoHex}; border-color: var(--studio-border);"
                ></span>
                <div class="min-w-0 flex-1">
                  <div class="flex items-center justify-between gap-2">
                    <span class="truncate font-display text-[14px] font-black leading-tight">
                      {photoTitle}
                    </span>
                    <span class="shrink-0 font-meta text-[11.5px] font-bold opacity-70 tabular-nums">
                      {photoHex}
                    </span>
                  </div>
                  {#if photoGamut}
                    <div class="mt-0.5 flex items-center justify-between gap-2">
                      <div class="flex min-w-0 items-center gap-1.5">
                        <span
                          class="h-2 w-2 shrink-0 rounded-full"
                          style="background-color: {gamutDotColor(photoGamut.tier)};"
                        ></span>
                        <span class="truncate font-meta text-[11px] font-semibold opacity-80 tabular-nums">
                          {photoGamut.summary}
                        </span>
                      </div>
                      {#if photoGamut.tier === 'out_of_gamut'}
                        <span
                          class="h-3.5 w-3.5 shrink-0 rounded-full border"
                          title="Closest physical mix ({photoGamut.closestHex})"
                          style="background-color: {photoGamut.closestHex}; border-color: var(--studio-border);"
                        ></span>
                      {/if}
                    </div>
                  {/if}
                </div>
              </div>
            </div>

            <!-- Primary CTA -->
            <button
              type="button"
              class="tactile-btn tactile-btn-primary h-11 w-full rounded-full text-[15px]"
              onclick={handleMixPhotoColor}
            >
              Mix This Color
            </button>
          {/if}

          {#if photoError}
            <p class="font-meta text-[11.5px] font-semibold text-red-600 dark:text-red-400">
              {photoError}
            </p>
          {/if}
        </div>
      {/if}
    </div>
  </div>
</div>
