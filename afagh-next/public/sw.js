/* Service Worker آفاق — تجربهٔ اپ‌مانند (نصب روی صفحهٔ اصلی + آفلاین سبک)
 *
 * سیاستِ کش عمداً محافظه‌کارانه است چون این یک سامانهٔ ورودمحور است:
 *  - ناوبری (HTML): network-first؛ فقط اگر شبکه قطع بود صفحهٔ آفلاین نمایش داده می‌شود.
 *    هیچ HTMLِ محافظت‌شده‌ای کش نمی‌شود تا دادهٔ کهنه/نشستِ منقضی نشان داده نشود.
 *  - دارایی‌های ایستا (/_next/static، /fonts، /icons): cache-first (نسخه‌دار و امن).
 *  - درخواست‌های API و _next/data هرگز کش نمی‌شوند.
 *  - صفحهٔ آفلاین (`offline.html`) هنگام نصب کش می‌شود و محتوای دروس/برنامه/
 *    آزمون را از `localStorage` می‌خواند (اسنپ‌شات فقط‌خواندنیِ P2-1).
 */
const CACHE = 'afagh-static-v2';
const OFFLINE = '/offline.html';

// F-P2-3: فراخوانی خودکار skipWaiting حذف شد — SW تازه نباید بی‌اطلاع، تبِ باز با باندلِ
// کهنه را تحت کنترل بگیرد. VersionGuard پس از تشخیص نسخهٔ جدید، پیام
// SKIP_WAITING میفرستد و سپس صفحه بازخوانی میشود تا HTML و JS هم‌نسخه شوند.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE])));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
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
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/_next/data/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
    return;
  }

  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname.startsWith('/icons/')
  ) {
    event.respondWith(
      caches.match(req).then((hit) => {
        if (hit) return hit;
        return fetch(req).then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        });
      })
    );
  }
});
