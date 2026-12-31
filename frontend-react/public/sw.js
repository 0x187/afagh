/* Service Worker آفاق (نسخهٔ React) — پورت از public/sw.js سامانهٔ Next
 * با مسیرهای نسبی به scope ثبت‌شده (/app/ در حالت strangler و Go-only).
 *
 * سیاستِ کش عمداً محافظه‌کارانه است چون این یک سامانهٔ ورودمحور است:
 *  - ناوبری (HTML): network-first؛ فقط اگر شبکه قطع بود offline.html
 *    (که اسنپ‌شات آفلاین دانشجو را از localStorage می‌خواند) نمایش داده می‌شود.
 *    هیچ HTMLِ محافظت‌شده‌ای کش نمی‌شود.
 *  - دارایی‌های ایستا (assets/fonts/icons زیر scope): cache-first.
 *  - درخواست‌های API هرگز کش نمی‌شوند.
 */
const CACHE = 'afagh-spa-static-v2';
const SCOPE_PATH = new URL(self.registration.scope).pathname; // e.g. /app/
const OFFLINE = SCOPE_PATH + 'offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll([OFFLINE]))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/_next/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
    return;
  }

  const staticPrefixes = [
    SCOPE_PATH + 'assets/',
    SCOPE_PATH + 'fonts/',
    SCOPE_PATH + 'icons/',
    '/fonts/',
    '/icons/',
  ];
  if (staticPrefixes.some((p) => url.pathname.startsWith(p))) {
    event.respondWith(
      caches.match(req).then((hit) => {
        if (hit) return hit;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
  }
});

self.addEventListener('message', (e) => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });
