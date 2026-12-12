const CACHE_NAME = 'half-staff-pwa-v7';
const APP_SHELL = [
  '/',
  '/index.html',
  '/theme-init.js',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isFlagStatusApi =
    url.pathname === '/api/flag-status' || url.pathname === '/api/flag-status/';
  const isForcedRefresh =
    url.searchParams.get('refresh') === '1' || url.searchParams.get('fresh') === '1';

  // Always bypass Service Worker interception for the SW script, forced live refreshes, and all other /api/ paths
  if (
    url.pathname === '/sw.js' ||
    (url.pathname.startsWith('/api/') && (!isFlagStatusApi || isForcedRefresh))
  ) {
    return;
  }

  // Network-first with cache fallback for standard flag status API and HTML navigation
  if (isFlagStatusApi || request.mode === 'navigate') {
    const cacheKey = isFlagStatusApi
      ? new Request(new URL('/api/flag-status', self.location.origin).toString())
      : request;

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(cacheKey, clone))
                .catch(() => {})
            );
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(cacheKey);
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return (await caches.match('/index.html')) || Response.error();
          }
          throw new Error('Offline and no cached response available');
        })
    );
    return;
  }

  // Stale-while-revalidate for static assets (JS, CSS, icons)
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse.ok && networkResponse.type === 'basic') {
            const clone = networkResponse.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(request, clone))
                .catch(() => {})
            );
          }
          return networkResponse;
        })
        .catch(() => cachedResponse || Response.error());

      event.waitUntil(fetchPromise);
      return cachedResponse || fetchPromise;
    })
  );
});
