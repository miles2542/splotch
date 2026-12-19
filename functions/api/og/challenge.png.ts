import { parseChallengeOg } from '../../_og/challengeMeta';
import { renderChallengeOgPng } from '../../_og/renderChallengePng';

interface PagesContext {
  request: Request;
  waitUntil(promise: Promise<unknown>): void;
}

const IMAGE_HEADERS = {
  'Content-Type': 'image/png',
  'Cache-Control': 'public, max-age=31536000, immutable',
  'X-Content-Type-Options': 'nosniff',
};

async function handleImageRequest(context: PagesContext, isHead: boolean): Promise<Response> {
  const url = new URL(context.request.url);
  const meta = parseChallengeOg(url);
  if (!meta) {
    return new Response('Missing or invalid ?t=<6-hex> target color parameter', {
      status: 400,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  // Edge cache keyed on the canonical OG image URL so repeated unfurlers hit in <1ms
  const cache = (caches as unknown as { default?: Cache }).default;
  const cacheKey = new Request(meta.ogImageUrl, { method: 'GET' });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      if (isHead) {
        return new Response(null, { status: cached.status, headers: cached.headers });
      }
      return cached;
    }
  }

  const pngBytes = await renderChallengeOgPng(meta);
  const response = new Response(pngBytes as Uint8Array<ArrayBuffer>, {
    status: 200,
    headers: {
      ...IMAGE_HEADERS,
      'Content-Length': String(pngBytes.byteLength),
    },
  });

  if (cache) {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }

  if (isHead) {
    return new Response(null, { status: 200, headers: response.headers });
  }
  return response;
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  return handleImageRequest(context, false);
}

export async function onRequestHead(context: PagesContext): Promise<Response> {
  return handleImageRequest(context, true);
}
