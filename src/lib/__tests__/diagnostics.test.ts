import { beforeEach, describe, expect, it } from 'vitest';
import { createEmptyAmounts } from '../../engine/color/pigments';
import {
  captureRuntimeDiagnostics,
  formatBugReportText,
  getCapturedErrors,
  getLoggedEventCount,
  getLoggedEvents,
  logStudioEvent,
  MAX_DIAGNOSTIC_EVENTS,
  recordRuntimeError,
  resetDiagnosticsForTests,
} from '../diagnostics';

describe('Studio Session Diagnostics Logger', () => {
  beforeEach(() => {
    resetDiagnosticsForTests();
  });

  it('enforces a 120-event ring buffer cap and preserves newest events in order', () => {
    for (let i = 0; i < MAX_DIAGNOSTIC_EVENTS + 35; i++) {
      logStudioEvent('add_dab', { seq: i, pigment: 'cadmium_red' });
    }

    expect(getLoggedEventCount()).toBe(MAX_DIAGNOSTIC_EVENTS);
    const events = getLoggedEvents();
    expect(events).toHaveLength(MAX_DIAGNOSTIC_EVENTS);
    expect(events[0].detail?.seq).toBe(35);
    expect(events[events.length - 1].detail?.seq).toBe(MAX_DIAGNOSTIC_EVENTS + 34);
  });

  it('captures runtime errors and logs them into the session timeline', () => {
    recordRuntimeError('WebGL2 FBO incomplete on iOS', 'onerror');
    recordRuntimeError('Clipboard write rejected', 'unhandledrejection');

    const errors = getCapturedErrors();
    expect(errors).toHaveLength(2);
    expect(errors[0].source).toBe('onerror');
    expect(errors[0].message).toContain('WebGL2 FBO incomplete');
    expect(errors[1].source).toBe('unhandledrejection');

    const events = getLoggedEvents();
    expect(events.filter((e) => e.type === 'error')).toHaveLength(2);
  });

  it('formats a crisp plain-text bug report with device, WebGL, round state, undo sync, and timeline', () => {
    logStudioEvent('webgl_init', { backend: 'webgl2', halfFloatFbo: true, sim: '512x512' });
    logStudioEvent('add_dab', { pigment: 'burnt_umber', vol: 1, hist: 1, snaps: 1 });
    logStudioEvent('undo', { vol: 0, hist: 0, snaps: 0, gpuSnaps: 0, blended: false });
    logStudioEvent('webgl_context_lost', { backend: 'webgl2', vol: 0, snaps: 0 });
    recordRuntimeError('Simulated context loss warning', 'manual');

    const amounts = createEmptyAmounts();
    amounts.burnt_umber = 2;
    amounts.titanium_white = 1;

    const diag = captureRuntimeDiagnostics({
      mode: 'daily',
      targetHex: '#5C3E28',
      mixAmounts: amounts,
      mixVolume: 3,
      isBlended: false,
      historyLen: 3,
      slabSnapshotCount: 3,
      slabGpuSnapshotCount: 3,
      webgl: {
        backend: 'webgl2',
        webgl2Available: true,
        renderer: 'Apple GPU',
        vendor: 'Apple Inc.',
        halfFloatFbo: true,
        halfFloatLinear: true,
        activeHalfFloat: true,
        contextLost: false,
        contextEpoch: 1,
        simWidth: 512,
        simHeight: 512,
      },
    });

    const text = formatBugReportText('Canvas went black after pressing Undo on iPhone', diag);
    expect(text).toContain('=== Splotch Bug Report & Feedback ===');
    expect(text).toContain('Canvas went black after pressing Undo on iPhone');
    expect(text).toContain('Apple GPU');
    expect(text).toContain('Target: #5C3E28');
    expect(text).toContain('titanium_white:1, burnt_umber:2');
    expect(text).toContain('historyLen=3, slabSnapshots=3, gpuSnapshots=3');
    expect(text).toContain('Runtime Errors (1):');
    expect(text).toContain('Simulated context loss warning');
    expect(text).toContain('webgl_context_lost');
  });
});
