interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { metadata?: Record<string, unknown> }): Promise<void>;
  list(options?: { prefix?: string; limit?: number }): Promise<{
    keys: { name: string; metadata?: Record<string, unknown> }[];
  }>;
}

interface Env {
  SPLOTCH_CALIBRATION: KVNamespaceLike;
  CALIBRATION_PASS?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
}

const MAX_BODY_BYTES = 200 * 1024;
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

const BASE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: BASE_HEADERS });
}

async function sha256Bytes(text: string): Promise<Uint8Array> {
  const encoded = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return new Uint8Array(digest);
}

async function verifyPassword(candidate: string, expected: string): Promise<boolean> {
  if (!candidate || !expected) return false;
  const [a, b] = await Promise.all([sha256Bytes(candidate), sha256Bytes(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function onRequestPost(context: PagesContext): Promise<Response> {
  const { request, env } = context;

  const expectedPass = env.CALIBRATION_PASS?.trim();
  if (!expectedPass) {
    return json({ ok: false, error: 'Calibration lab secret not configured' }, 503);
  }

  const contentLength = Number(request.headers.get('content-length') || '0');
  if (contentLength > MAX_BODY_BYTES) {
    return json({ ok: false, error: 'Payload too large' }, 413);
  }

  const rawText = await request.text();
  if (rawText.length > MAX_BODY_BYTES) {
    return json({ ok: false, error: 'Payload too large' }, 413);
  }

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const headerPass = request.headers.get('x-cal-pass') ?? '';
  const bodyPass = typeof body.password === 'string' ? body.password : '';
  const candidatePass = (headerPass || bodyPass).trim();

  if (!(await verifyPassword(candidatePass, expectedPass))) {
    return json({ ok: false, error: 'Invalid password' }, 401);
  }

  const action = typeof body.action === 'string' ? body.action : '';

  if (action === 'auth') {
    const listed = await env.SPLOTCH_CALIBRATION.list({ prefix: 'cal:', limit: 100 });
    return json({ ok: true, savedCount: listed.keys.length });
  }

  if (action === 'list') {
    const listed = await env.SPLOTCH_CALIBRATION.list({ prefix: 'cal:', limit: 100 });
    return json({
      ok: true,
      sessions: listed.keys.map((k) => ({ key: k.name, ...(k.metadata ?? {}) })),
    });
  }

  if (action === 'save') {
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    if (!SESSION_ID_RE.test(sessionId)) {
      return json({ ok: false, error: 'Invalid sessionId' }, 400);
    }
    const payload = body.payload;
    if (!payload || typeof payload !== 'object') {
      return json({ ok: false, error: 'Missing payload' }, 400);
    }

    const record = payload as Record<string, unknown>;
    const nowIso = new Date().toISOString();
    const tester =
      typeof record.testerName === 'string' && record.testerName.trim()
        ? record.testerName.trim().slice(0, 32)
        : 'anonymous';
    const completedSections = Array.isArray(record.completedSections)
      ? record.completedSections.filter((x): x is string => typeof x === 'string').slice(0, 12)
      : [];
    const finished = Boolean(record.finished);

    const enriched = {
      ...record,
      sessionId,
      serverSavedAt: nowIso,
      serverMeta: {
        country: (request as Request & { cf?: { country?: string } }).cf?.country ?? null,
        userAgentHeader: request.headers.get('user-agent') ?? null,
      },
    };

    const key = `cal:${sessionId}`;
    await env.SPLOTCH_CALIBRATION.put(key, JSON.stringify(enriched), {
      metadata: {
        tester,
        finished,
        completedSections,
        updatedAt: nowIso,
      },
    });

    return json({ ok: true, key, savedAt: nowIso });
  }

  return json({ ok: false, error: 'Unknown action' }, 400);
}

export async function onRequestGet(): Promise<Response> {
  return json({ ok: false, error: 'Method not allowed' }, 405);
}
