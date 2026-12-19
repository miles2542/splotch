import { parseChallengeOg } from './_og/challengeMeta';

interface MiddlewareContext {
  request: Request;
  next: () => Promise<Response>;
}

/**
 * Rewrites Open Graph / Twitter metadata on the fly for Friend Challenge links (`/?t=<6-hex>`)
 * so iMessage, Messenger, Zalo, Discord, Telegram, WhatsApp, and X unfurl a challenge-specific
 * title, description, canonical `og:url`, and dynamic 1200x630 PNG swatch card.
 *
 * Non-challenge requests pass straight through with zero overhead.
 */
export async function onRequest(context: MiddlewareContext): Promise<Response> {
  const { request } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return context.next();
  }

  const url = new URL(request.url);
  if (url.pathname !== '/' && url.pathname !== '/index.html') {
    return context.next();
  }

  if (!url.searchParams.has('t')) {
    return context.next();
  }

  const meta = parseChallengeOg(url);
  if (!meta) {
    return context.next();
  }

  const originResponse = await context.next();
  const contentType = originResponse.headers.get('content-type') || '';
  if (!contentType.includes('text/html')) {
    return originResponse;
  }

  const rewritten = new HTMLRewriter()
    .on('title', {
      element(el) {
        el.setInnerContent(meta.title);
      },
    })
    .on('link[rel="canonical"]', {
      element(el) {
        el.setAttribute('href', meta.canonicalUrl);
      },
    })
    .on('meta', {
      element(el) {
        const name = el.getAttribute('name');
        const prop = el.getAttribute('property');

        if (name === 'description' || name === 'twitter:description' || prop === 'og:description') {
          el.setAttribute('content', meta.description);
        } else if (name === 'twitter:title' || prop === 'og:title') {
          el.setAttribute('content', meta.title);
        } else if (prop === 'og:url') {
          el.setAttribute('content', meta.canonicalUrl);
        } else if (
          prop === 'og:image' ||
          prop === 'og:image:secure_url' ||
          name === 'twitter:image'
        ) {
          el.setAttribute('content', meta.ogImageUrl);
        } else if (prop === 'og:image:type') {
          el.setAttribute('content', 'image/png');
        } else if (prop === 'og:image:width') {
          el.setAttribute('content', '1200');
        } else if (prop === 'og:image:height') {
          el.setAttribute('content', '630');
        } else if (prop === 'og:image:alt') {
          el.setAttribute('content', meta.imageAlt);
        }
      },
    })
    .transform(originResponse);

  const headers = new Headers(rewritten.headers);
  // Allow social scrapers & CDN to cache the challenge HTML cleanly while varying per query string
  headers.set('Cache-Control', 'public, max-age=300, s-maxage=3600');
  headers.delete('content-length');

  return new Response(rewritten.body, {
    status: rewritten.status,
    statusText: rewritten.statusText,
    headers,
  });
}
