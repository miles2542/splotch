import type { PigmentAmounts } from '../engine/color/pigments';
import type { WebGLCapabilitiesInfo } from '../engine/slab/types';

export const MAX_DIAGNOSTIC_EVENTS = 120;
export const MAX_CAPTURED_ERRORS = 20;
const SESSION_STORAGE_KEY = 'splotch_diag_v1';

export type StudioDiagnosticEventType =
  | 'add_dab'
  | 'auto_mix'
  | 'toss_half'
  | 'undo'
  | 'clear'
  | 'done'
  | 'mode_change'
  | 'vibe_change'
  | 'difficulty_change'
  | 'theme_change'
  | 'share_card'
  | 'webgl_init'
  | 'webgl_context_lost'
  | 'webgl_context_restored'
  | 'error';

export interface StudioDiagnosticEvent {
  readonly tMs: number;
  readonly type: StudioDiagnosticEventType;
  readonly detail?: Record<string, string | number | boolean | null>;
}

export interface CapturedRuntimeError {
  readonly tMs: number;
  readonly source: 'onerror' | 'unhandledrejection' | 'manual';
  readonly message: string;
}

export interface RoundDiagnosticStateSnapshot {
  readonly mode: string;
  readonly targetHex: string;
  readonly mixAmounts: Readonly<PigmentAmounts>;
  readonly mixVolume: number;
  readonly isBlended: boolean;
  readonly historyLen: number;
  readonly slabSnapshotCount: number;
  readonly slabGpuSnapshotCount?: number;
  readonly webgl?: WebGLCapabilitiesInfo;
}

export interface RuntimeDiagnosticsReport {
  readonly capturedAt: string;
  readonly sessionDurationMs: number;
  readonly device: {
    readonly userAgent: string;
    readonly viewport: string;
    readonly dpr: number;
  };
  readonly webgl: WebGLCapabilitiesInfo;
  readonly roundState: {
    readonly mode: string;
    readonly targetHex: string;
    readonly mix: Record<string, number>;
    readonly mixVolume: number;
    readonly isBlended: boolean;
    readonly historyLen: number;
    readonly slabSnapshotCount: number;
    readonly slabGpuSnapshotCount: number;
  };
  readonly errors: readonly CapturedRuntimeError[];
  readonly events: readonly StudioDiagnosticEvent[];
}

let sessionStartMs = nowMs();
let eventBuffer: StudioDiagnosticEvent[] = [];
let errorBuffer: CapturedRuntimeError[] = [];
let globalCaptureInstalled = false;
let restoredFromStorage = false;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function elapsedMs(): number {
  return Math.max(0, Math.round(nowMs() - sessionStartMs));
}

function hydrateFromSessionStorage(): void {
  if (restoredFromStorage) return;
  restoredFromStorage = true;
  if (typeof sessionStorage === 'undefined') return;
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      events?: unknown;
      errors?: unknown;
    };
    if (Array.isArray(parsed.events) && eventBuffer.length === 0) {
      eventBuffer = (parsed.events as StudioDiagnosticEvent[]).slice(-MAX_DIAGNOSTIC_EVENTS);
    }
    if (Array.isArray(parsed.errors) && errorBuffer.length === 0) {
      errorBuffer = (parsed.errors as CapturedRuntimeError[]).slice(-MAX_CAPTURED_ERRORS);
    }
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

function persistToSessionStorage(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({
        events: eventBuffer,
        errors: errorBuffer,
      }),
    );
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

function sanitizeDetail(
  detail?: Record<string, unknown>,
): Record<string, string | number | boolean | null> | undefined {
  if (!detail) return undefined;
  const out: Record<string, string | number | boolean | null> = {};
  let hasKeys = false;
  for (const [k, v] of Object.entries(detail)) {
    if (v === undefined) continue;
    if (typeof v === 'string') {
      out[k] = v.length > 160 ? `${v.slice(0, 157)}...` : v;
      hasKeys = true;
    } else if (typeof v === 'number') {
      out[k] = Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
      hasKeys = true;
    } else if (typeof v === 'boolean' || v === null) {
      out[k] = v;
      hasKeys = true;
    }
  }
  return hasKeys ? out : undefined;
}

export function logStudioEvent(
  type: StudioDiagnosticEventType,
  detail?: Record<string, unknown>,
): void {
  hydrateFromSessionStorage();
  const entry: StudioDiagnosticEvent = {
    tMs: elapsedMs(),
    type,
    ...(detail ? { detail: sanitizeDetail(detail) } : {}),
  };
  eventBuffer.push(entry);
  if (eventBuffer.length > MAX_DIAGNOSTIC_EVENTS) {
    eventBuffer.splice(0, eventBuffer.length - MAX_DIAGNOSTIC_EVENTS);
  }
  persistToSessionStorage();
}

export function recordRuntimeError(
  message: string,
  source: CapturedRuntimeError['source'] = 'manual',
): void {
  hydrateFromSessionStorage();
  const cleanMsg = String(message || 'Unknown error').slice(0, 240);
  const entry: CapturedRuntimeError = {
    tMs: elapsedMs(),
    source,
    message: cleanMsg,
  };
  errorBuffer.push(entry);
  if (errorBuffer.length > MAX_CAPTURED_ERRORS) {
    errorBuffer.splice(0, errorBuffer.length - MAX_CAPTURED_ERRORS);
  }
  logStudioEvent('error', { source, msg: cleanMsg });
}

export function installGlobalErrorCapture(): () => void {
  if (typeof window === 'undefined' || globalCaptureInstalled) {
    return () => {};
  }
  globalCaptureInstalled = true;

  const handleError = (ev: ErrorEvent) => {
    const loc = ev.filename ? ` (${ev.filename.split('/').pop()}:${ev.lineno}:${ev.colno})` : '';
    recordRuntimeError(`${ev.message || 'Script error'}${loc}`, 'onerror');
  };

  const handleRejection = (ev: PromiseRejectionEvent) => {
    const reason = ev.reason;
    const msg =
      reason instanceof Error
        ? `${reason.name}: ${reason.message}`
        : typeof reason === 'string'
          ? reason
          : 'Unhandled promise rejection';
    recordRuntimeError(msg, 'unhandledrejection');
  };

  window.addEventListener('error', handleError);
  window.addEventListener('unhandledrejection', handleRejection);

  return () => {
    window.removeEventListener('error', handleError);
    window.removeEventListener('unhandledrejection', handleRejection);
    globalCaptureInstalled = false;
  };
}

export function getLoggedEventCount(): number {
  hydrateFromSessionStorage();
  return eventBuffer.length;
}

export function getLoggedEvents(): readonly StudioDiagnosticEvent[] {
  hydrateFromSessionStorage();
  return [...eventBuffer];
}

export function getCapturedErrors(): readonly CapturedRuntimeError[] {
  hydrateFromSessionStorage();
  return [...errorBuffer];
}

function compactMixAmounts(amounts: Readonly<PigmentAmounts>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(amounts)) {
    if (Number.isFinite(v) && v > 1e-6) {
      out[k] = Math.round(v * 1000) / 1000;
    }
  }
  return out;
}

const DEFAULT_WEBGL_INFO: WebGLCapabilitiesInfo = {
  backend: 'headless',
  webgl2Available: false,
  renderer: null,
  vendor: null,
  halfFloatFbo: false,
  halfFloatLinear: false,
  activeHalfFloat: false,
  contextLost: false,
  contextEpoch: 0,
  simWidth: 0,
  simHeight: 0,
};

export function captureRuntimeDiagnostics(
  stateSnapshot: RoundDiagnosticStateSnapshot,
): RuntimeDiagnosticsReport {
  hydrateFromSessionStorage();
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown';
  const viewport =
    typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : '0x0';
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

  return {
    capturedAt: new Date().toISOString(),
    sessionDurationMs: elapsedMs(),
    device: {
      userAgent: ua,
      viewport,
      dpr: Math.round(dpr * 100) / 100,
    },
    webgl: stateSnapshot.webgl ?? DEFAULT_WEBGL_INFO,
    roundState: {
      mode: stateSnapshot.mode,
      targetHex: stateSnapshot.targetHex.toUpperCase(),
      mix: compactMixAmounts(stateSnapshot.mixAmounts),
      mixVolume: Math.round(stateSnapshot.mixVolume * 1000) / 1000,
      isBlended: stateSnapshot.isBlended,
      historyLen: stateSnapshot.historyLen,
      slabSnapshotCount: stateSnapshot.slabSnapshotCount,
      slabGpuSnapshotCount: stateSnapshot.slabGpuSnapshotCount ?? 0,
    },
    errors: [...errorBuffer],
    events: [...eventBuffer],
  };
}

function formatEventLine(ev: StudioDiagnosticEvent): string {
  const sec = (ev.tMs / 1000).toFixed(2);
  if (!ev.detail) return `  +${sec}s ${ev.type}`;
  const kv = Object.entries(ev.detail)
    .map(([k, v]) => `${k}=${v === null ? 'null' : String(v)}`)
    .join(' ');
  return `  +${sec}s ${ev.type} (${kv})`;
}

export function formatBugReportText(
  userNote: string,
  diagnostics: RuntimeDiagnosticsReport,
): string {
  const trimmedNote = userNote.trim() || '(No description provided)';
  const { device, webgl, roundState, errors, events } = diagnostics;

  const mixEntries = Object.entries(roundState.mix);
  const mixSummary =
    mixEntries.length === 0
      ? 'empty'
      : mixEntries.map(([id, amt]) => `${id}:${amt}`).join(', ');

  const lines: string[] = [
    '=== Splotch Bug Report & Feedback ===',
    `Time: ${diagnostics.capturedAt} (session ${(diagnostics.sessionDurationMs / 1000).toFixed(1)}s)`,
    '',
    'Note:',
    trimmedNote,
    '',
    'Device & WebGL:',
    `- UA: ${device.userAgent}`,
    `- Viewport: ${device.viewport} @ ${device.dpr}x DPR`,
    `- Backend: ${webgl.backend} (WebGL2=${webgl.webgl2Available}, halfFloatFbo=${webgl.halfFloatFbo}, activeHalfFloat=${webgl.activeHalfFloat}, sim=${webgl.simWidth}x${webgl.simHeight})`,
    `- GPU: ${webgl.vendor ?? 'unknown'} / ${webgl.renderer ?? 'unknown'}`,
    `- Context: lost=${webgl.contextLost}, epoch=${webgl.contextEpoch}`,
    '',
    'Round State:',
    `- Mode: ${roundState.mode} · Target: ${roundState.targetHex}`,
    `- Mix (${roundState.mixVolume} dabs, blended=${roundState.isBlended}): ${mixSummary}`,
    `- Undo sync: historyLen=${roundState.historyLen}, slabSnapshots=${roundState.slabSnapshotCount}, gpuSnapshots=${roundState.slabGpuSnapshotCount}`,
  ];

  if (errors.length > 0) {
    lines.push('', `Runtime Errors (${errors.length}):`);
    for (const err of errors) {
      lines.push(`  +${(err.tMs / 1000).toFixed(2)}s [${err.source}] ${err.message}`);
    }
  } else {
    lines.push('', 'Runtime Errors: none');
  }

  const recentEvents = events.slice(-40);
  lines.push(
    '',
    `Recent Timeline (last ${recentEvents.length} of ${events.length} events):`,
  );
  if (recentEvents.length === 0) {
    lines.push('  (no events recorded)');
  } else {
    for (const ev of recentEvents) {
      lines.push(formatEventLine(ev));
    }
  }

  return lines.join('\n');
}

export function resetDiagnosticsForTests(): void {
  sessionStartMs = nowMs();
  eventBuffer = [];
  errorBuffer = [];
  restoredFromStorage = true;
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}
