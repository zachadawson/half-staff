import { getFlagStatusPayload, resolveUserLocation } from './flagStatusCore.ts';

export interface Env {
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>;
  };
}

interface CfProperties {
  country?: string;
  regionCode?: string;
  region?: string;
}

const STRICT_NUM_RE = /^-?\d+(?:\.\d+)?$/;

function parseStrictCoord(param: string | null): number | null {
  return param !== null && STRICT_NUM_RE.test(param) ? Number.parseFloat(param) : null;
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://api.bigdatacloud.net; font-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(
  request: Request,
  body: unknown,
  status: number,
  extraHeaders: Record<string, string> = {}
): Response {
  return withSecurityHeaders(
    new Response(request.method === 'HEAD' ? null : JSON.stringify(body), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...extraHeaders,
      },
    })
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/locate' || url.pathname === '/api/locate/') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return jsonResponse(request, { error: 'Method Not Allowed' }, 405, {
          Allow: 'GET, HEAD',
        });
      }

      try {
        const lat = parseStrictCoord(url.searchParams.get('lat'));
        const lon = parseStrictCoord(url.searchParams.get('lon'));

        const cf = (request as Request & { cf?: CfProperties }).cf;
        const cfRegionCode = cf?.regionCode ?? null;
        const cfCountry = cf?.country || request.headers.get('cf-ipcountry');

        const result = await resolveUserLocation({
          lat,
          lon,
          cfRegionCode,
          cfCountry,
        });

        return jsonResponse(request, result, 200);
      } catch {
        return jsonResponse(request, { error: 'Internal Server Error' }, 500);
      }
    }

    if (url.pathname === '/api/flag-status' || url.pathname === '/api/flag-status/') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return jsonResponse(request, { error: 'Method Not Allowed' }, 405, {
          Allow: 'GET, HEAD',
        });
      }

      try {
        const forceRefresh =
          url.searchParams.get('refresh') === '1' || url.searchParams.get('fresh') === '1';
        const payload = await getFlagStatusPayload(forceRefresh, { allowInFlightSharing: false });

        return jsonResponse(request, payload, 200, {
          'Cache-Control': forceRefresh
            ? 'no-store'
            : 'public, max-age=30, s-maxage=60, stale-while-revalidate=300',
        });
      } catch {
        return jsonResponse(request, { error: 'Internal Server Error' }, 500);
      }
    }

    if (url.pathname.startsWith('/api/')) {
      return jsonResponse(request, { error: 'Not Found' }, 404);
    }

    if (env.ASSETS) {
      const assetResponse = await env.ASSETS.fetch(request);
      const secured = withSecurityHeaders(assetResponse);
      if (
        url.pathname === '/sw.js' ||
        url.pathname === '/' ||
        url.pathname === '/index.html' ||
        url.pathname === '/manifest.webmanifest'
      ) {
        const headers = new Headers(secured.headers);
        headers.set('Cache-Control', 'no-cache');
        return new Response(secured.body, {
          status: secured.status,
          statusText: secured.statusText,
          headers,
        });
      }
      return secured;
    }

    return withSecurityHeaders(new Response('Not Found', { status: 404 }));
  },
};
