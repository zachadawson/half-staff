import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getFlagStatusPayload, resolveUserLocation } from './flagStatusCore.ts';

export * from './flagStatusCore.ts';

const STRICT_NUM_RE = /^-?\d+(?:\.\d+)?$/;

function parseStrictCoord(param: string | null): number | null {
  return param !== null && STRICT_NUM_RE.test(param) ? Number.parseFloat(param) : null;
}

function sendJson(
  res: ServerResponse,
  method: string | undefined,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): void {
  res.statusCode = status;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [key, value] of Object.entries(extraHeaders)) {
    res.setHeader(key, value);
  }
  res.end(method === 'HEAD' ? undefined : JSON.stringify(body));
}

export function flagApiPlugin(): Plugin {
  const attachMiddleware = (middlewares: {
    use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
  }) => {
    middlewares.use(async (req, res, next) => {
      if (!req.url || !req.url.startsWith('/') || req.url.startsWith('//')) {
        next();
        return;
      }

      let url: URL;
      try {
        url = new URL(req.url, 'http://localhost');
      } catch {
        sendJson(res, req.method, 400, { error: 'Bad Request' });
        return;
      }

      const pathname = url.pathname.replace(/\/$/, '');
      if (pathname !== '/api/flag-status' && pathname !== '/api/locate') {
        if (url.pathname.startsWith('/api/')) {
          sendJson(res, req.method, 404, { error: 'Not Found' });
          return;
        }
        next();
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, req.method, 405, { error: 'Method Not Allowed' }, { Allow: 'GET, HEAD' });
        return;
      }

      try {
        if (pathname === '/api/locate') {
          const lat = parseStrictCoord(url.searchParams.get('lat'));
          const lon = parseStrictCoord(url.searchParams.get('lon'));

          // The dev server runs on the visitor's own network, so a server-side IP lookup is meaningful here
          const result = await resolveUserLocation({ lat, lon, allowServerIpLookup: true });
          sendJson(res, req.method, 200, result);
          return;
        }

        const forceRefresh =
          url.searchParams.get('refresh') === '1' || url.searchParams.get('fresh') === '1';
        const payload = await getFlagStatusPayload(forceRefresh, { allowInFlightSharing: true });
        sendJson(res, req.method, 200, payload);
      } catch {
        sendJson(res, req.method, 500, { error: 'Internal Server Error' });
      }
    });
  };

  return {
    name: 'flag-api-middleware',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}
