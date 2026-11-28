/* DealMate service worker.
 *
 * Caching rules (security first):
 *  - /api/*, /socket.io/*, /uploads/* are NEVER intercepted or cached: authentication, refresh tokens,
 *    addresses, orders, payments and every personalised response always go straight to the network.
 *  - Only GET requests, only successful same-origin "basic" responses (plus Google Fonts) are cached,
 *    and never a response marked no-store/private.
 *  - Navigations: network first; offline → cached app shell, else the offline page.
 *  - Hashed build assets (/assets/*): cache first (immutable), trimmed to a bounded size.
 *  - Icons/manifest/offline page: stale-while-revalidate.
 * Versioning: BUILD_ID is replaced at build time, so every deploy installs a new worker, and
 * activation deletes caches from older versions. The page asks the user before activating an update.
 */
const BUILD_ID = '__BUILD_ID__';
const SHELL = `dm-shell-${BUILD_ID}`;
const ASSETS = `dm-assets-${BUILD_ID}`;
const FONTS = 'dm-fonts-v1';
const KEEP = [SHELL, ASSETS, FONTS];
const PRECACHE = ['/', '/offline.html', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/apple-touch-icon.png'];
const MAX_ASSETS = 80;

/** Pure routing decision (exported for tests via self.__dm). */
function strategyFor(url, request, origin) {
  if (request.method !== 'GET') return 'bypass';
  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') return 'fonts';
  if (url.origin !== origin) return 'bypass';
  if (/^\/(api|socket\.io|uploads)(\/|$)/.test(url.pathname)) return 'bypass';
  if (request.headers.get('authorization')) return 'bypass';
  if (request.mode === 'navigate') return 'navigate';
  if (url.pathname.startsWith('/assets/')) return 'assets';
  if (PRECACHE.includes(url.pathname) || url.pathname.startsWith('/icons/')) return 'static';
  return 'bypass';
}

function cacheable(response) {
  if (!response || response.status !== 200) return false;
  if (response.type !== 'basic' && response.type !== 'cors') return false;
  const cc = (response.headers.get('cache-control') || '').toLowerCase();
  return !cc.includes('no-store') && !cc.includes('private');
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

self.__dm = { strategyFor, cacheable, PRECACHE };

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (!KEEP.includes(name)) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  const strategy = strategyFor(url, request, self.location.origin);
  if (strategy === 'bypass') return; // browser default: straight to network, nothing stored

  if (strategy === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          if (cacheable(fresh)) (await caches.open(SHELL)).put('/', fresh.clone());
          return fresh;
        } catch {
          return (await caches.match('/', { cacheName: SHELL })) || (await caches.match('/offline.html')) || Response.error();
        }
      })(),
    );
    return;
  }

  if (strategy === 'assets') {
    event.respondWith(
      (async () => {
        const hit = await caches.match(request, { cacheName: ASSETS });
        if (hit) return hit;
        const res = await fetch(request);
        if (cacheable(res)) {
          (await caches.open(ASSETS)).put(request, res.clone());
          trim(ASSETS, MAX_ASSETS);
        }
        return res;
      })(),
    );
    return;
  }

  // static + fonts: stale-while-revalidate
  const cacheName = strategy === 'fonts' ? FONTS : SHELL;
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName);
      const hit = await cache.match(request);
      const network = fetch(request)
        .then((res) => {
          if (cacheable(res)) cache.put(request, res.clone());
          return res;
        })
        .catch(() => hit);
      return hit || network;
    })(),
  );
});

// ---- Web Push: payloads are generic (no personal data); details load inside the app. ----
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/notifications';
  event.waitUntil(
    self.registration.showNotification(data.title || 'DealMate', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-maskable-192.png',
      tag: data.tag || 'dealmate',
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/notifications', self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of windows) {
        if ('focus' in w) {
          await w.focus();
          if ('navigate' in w) await w.navigate(url.href);
          return;
        }
      }
      await self.clients.openWindow(url.href);
    })(),
  );
});
