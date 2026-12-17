<script lang="ts">
  import { PALETTE, type PigmentAmounts, type PigmentDef, type PigmentId } from '../engine/color';

  interface Props {
    amounts: Readonly<PigmentAmounts>;
    disabled: boolean;
    full?: boolean;
    fullShakeKey?: number;
    onAddDab: (pigment: PigmentDef, index: number, origin?: { x: number; y: number }) => void;
    onFullTrayTap?: () => void;
  }

  let {
    amounts,
    disabled,
    full = false,
    fullShakeKey = 0,
    onAddDab,
    onFullTrayTap,
  }: Props = $props();

  const topRow = PALETTE.slice(0, 5);
  const bottomRow = PALETTE.slice(5, 9);

  let squishingId = $state<PigmentId | null>(null);
  let activeLabelPigment = $state<PigmentDef | null>(null);

  let squishTimer: ReturnType<typeof setTimeout> | null = null;
  let labelTimer: ReturnType<typeof setTimeout> | null = null;

  function formatCount(amount: number): string {
    if (Math.abs(amount - Math.round(amount)) < 0.05) {
      return `×${Math.round(amount)}`;
    }
    return `×${amount.toFixed(1)}`;
  }

  function handleTap(pigment: PigmentDef, index: number, ev?: MouseEvent) {
    if (full) {
      onFullTrayTap?.();
      return;
    }
    showLabelBriefly(pigment);
    if (disabled) return;

    const btn = ev?.currentTarget as HTMLElement | null;
    let origin: { x: number; y: number } | undefined;
    if (btn) {
      const rect = btn.getBoundingClientRect();
      origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }

    squishingId = null;
    requestAnimationFrame(() => {
      squishingId = pigment.id;
    });
    if (squishTimer) clearTimeout(squishTimer);
    squishTimer = setTimeout(() => {
      squishingId = null;
    }, 280);

    onAddDab(pigment, index, origin);
  }

  function showLabelBriefly(pigment: PigmentDef) {
    activeLabelPigment = pigment;
    if (labelTimer) clearTimeout(labelTimer);
    labelTimer = setTimeout(() => {
      activeLabelPigment = null;
    }, 1150);
  }
</script>

<section
  aria-label="9-Pigment Paint Tray"
  class="relative px-3 pt-2.5 pb-1.5"
>
  <!-- Subtle Floating Pigment Name Pill (zero layout shift) -->
  {#if activeLabelPigment}
    <div
      class="pointer-events-none absolute -top-3.5 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border-[1.5px] px-2.5 py-0.5 font-meta text-[11px] font-bold shadow-sm"
      style="background-color: var(--studio-surface); color: var(--studio-ink); border-color: var(--studio-border);"
    >
      {activeLabelPigment.name}
      <span class="opacity-60">· {activeLabelPigment.ciCode}</span>
    </div>
  {/if}

  {#key fullShakeKey}
    <div
      class="rounded-2xl px-1.5 py-1.5 {fullShakeKey > 0 ? 'animate-tray-shake' : ''}"
      style="background-color: var(--tray-bg);"
    >
      <!-- Row 1: 5 Pigments -->
      <div class="flex items-center justify-center gap-2 sm:gap-3">
        {#each topRow as pigment, idx (pigment.id)}
          {@const amt = amounts[pigment.id] ?? 0}
          <button
            type="button"
            class="group relative flex h-[54px] w-[54px] items-center justify-center rounded-full p-0 transition-opacity duration-150 focus-visible:outline-[2.5px] focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-ink)] sm:h-[58px] sm:w-[58px]"
            style="touch-action: manipulation; opacity: {disabled || full ? 0.45 : 1};"
            aria-label="Add {pigment.name} ({pigment.ciCode})"
            title="{pigment.name} ({pigment.ciCode})"
            onclick={(ev) => handleTap(pigment, idx, ev)}
            onpointerdown={() => {
              if (!full) showLabelBriefly(pigment);
            }}
          >
          <svg
            viewBox="0 0 64 64"
            class="h-full w-full overflow-visible drop-shadow-[0_3px_2.5px_rgba(0,0,0,0.22)] transition-transform duration-100 group-active:scale-95 {squishingId === pigment.id ? 'animate-dollop-squish' : ''}"
          >
            <!-- Organic plump impasto dollop silhouette -->
            <path
              d="M32 6 C41 6, 48 9, 53 16 C58 23, 59 33, 55 43 C51 52, 42 58, 31 58 C20 58, 11 52, 8 42 C5 33, 7 22, 13 15 C19 9, 25 6, 32 6 Z"
              fill={pigment.hex}
              stroke="rgba(0,0,0,0.26)"
              stroke-width="1.6"
            />
            <!-- Strictly neutral studio shading (pure black/white alpha only -> zero hue tint) -->
            <path
              d="M11 38 C13 49, 22 55, 32 55 C44 55, 53 47, 54 36 C51 44, 42 49, 32 49 C22 49, 14 45, 11 38 Z"
              fill="#000000"
              opacity="0.18"
            />
            <!-- Sculpted thick paint swirl ridge -->
            <path
              d="M21 35 C19 25, 27 18, 36 19 C44 20, 48 28, 44 36 C41 42, 32 44, 27 40 C23 37, 25 29, 32 28 C36 27, 39 30, 37 34"
              fill="none"
              stroke="#000000"
              stroke-opacity="0.16"
              stroke-width="3.2"
              stroke-linecap="round"
            />
            <path
              d="M22 33 C21 24, 28 19, 36 20 C42 21, 45 26, 43 32"
              fill="none"
              stroke="#FFFFFF"
              stroke-opacity="0.34"
              stroke-width="2.3"
              stroke-linecap="round"
            />
            <!-- Pure white neutral studio specular highlight -->
            <ellipse
              cx="24"
              cy="17"
              rx="6.5"
              ry="3.2"
              transform="rotate(-28 24 17)"
              fill="#FFFFFF"
              opacity="0.58"
            />
            <circle cx="17" cy="24" r="1.9" fill="#FFFFFF" opacity="0.45" />
          </svg>

          {#if amt > 1e-4}
            <span
              class="pointer-events-none absolute -right-1 -top-1 rounded-full border-[1.5px] px-1.5 py-[1px] font-meta text-[10.5px] font-bold leading-tight shadow-sm"
              style="background-color: var(--studio-surface); color: var(--studio-ink); border-color: var(--studio-border);"
            >
              {formatCount(amt)}
            </span>
          {/if}
        </button>
      {/each}
    </div>

    <!-- Row 2: 4 Pigments Centered -->
    <div class="mt-1.5 flex items-center justify-center gap-2.5 sm:gap-3.5">
      {#each bottomRow as pigment, idx (pigment.id)}
        {@const amt = amounts[pigment.id] ?? 0}
          <button
            type="button"
            class="group relative flex h-[54px] w-[54px] items-center justify-center rounded-full p-0 transition-opacity duration-150 focus-visible:outline-[2.5px] focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-ink)] sm:h-[58px] sm:w-[58px]"
            style="touch-action: manipulation; opacity: {disabled || full ? 0.45 : 1};"
            aria-label="Add {pigment.name} ({pigment.ciCode})"
            title="{pigment.name} ({pigment.ciCode})"
            onclick={(ev) => handleTap(pigment, idx + 5, ev)}
            onpointerdown={() => {
              if (!full) showLabelBriefly(pigment);
            }}
          >
          <svg
            viewBox="0 0 64 64"
            class="h-full w-full overflow-visible drop-shadow-[0_3px_2.5px_rgba(0,0,0,0.22)] transition-transform duration-100 group-active:scale-95 {squishingId === pigment.id ? 'animate-dollop-squish' : ''}"
          >
            <path
              d="M32 6 C41 6, 48 9, 53 16 C58 23, 59 33, 55 43 C51 52, 42 58, 31 58 C20 58, 11 52, 8 42 C5 33, 7 22, 13 15 C19 9, 25 6, 32 6 Z"
              fill={pigment.hex}
              stroke="rgba(0,0,0,0.26)"
              stroke-width="1.6"
            />
            <path
              d="M11 38 C13 49, 22 55, 32 55 C44 55, 53 47, 54 36 C51 44, 42 49, 32 49 C22 49, 14 45, 11 38 Z"
              fill="#000000"
              opacity="0.18"
            />
            <path
              d="M21 35 C19 25, 27 18, 36 19 C44 20, 48 28, 44 36 C41 42, 32 44, 27 40 C23 37, 25 29, 32 28 C36 27, 39 30, 37 34"
              fill="none"
              stroke="#000000"
              stroke-opacity="0.16"
              stroke-width="3.2"
              stroke-linecap="round"
            />
            <path
              d="M22 33 C21 24, 28 19, 36 20 C42 21, 45 26, 43 32"
              fill="none"
              stroke="#FFFFFF"
              stroke-opacity="0.34"
              stroke-width="2.3"
              stroke-linecap="round"
            />
            <ellipse
              cx="24"
              cy="17"
              rx="6.5"
              ry="3.2"
              transform="rotate(-28 24 17)"
              fill="#FFFFFF"
              opacity="0.58"
            />
            <circle cx="17" cy="24" r="1.9" fill="#FFFFFF" opacity="0.45" />
          </svg>

          {#if amt > 1e-4}
            <span
              class="pointer-events-none absolute -right-1 -top-1 rounded-full border-[1.5px] px-1.5 py-[1px] font-meta text-[10.5px] font-bold leading-tight shadow-sm"
              style="background-color: var(--studio-surface); color: var(--studio-ink); border-color: var(--studio-border);"
            >
              {formatCount(amt)}
            </span>
          {/if}
        </button>
      {/each}
    </div>
  </div>
  {/key}
</section>
