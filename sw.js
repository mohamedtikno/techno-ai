// تكنو — service worker بسيط: كاش للواجهة والأصول الثابتة، ومن غير أي كاش للشات.
// لو غيّرت index.html أو الأيقونات، غيّر رقم النسخة تحت عشان التحديث يوصل للناس.

const VERSION = 'techno-v10';
const SHELL = [
  '/',
  '/index.html',
  '/techno-core.js',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;

  // الشات عمره ما بيتكاش: كل طلب بيروح للسيرفر.
  if (url.pathname.startsWith('/api/')) return;
  if (!sameOrigin) return;

  // فتح الصفحة: الشبكة الأول، ولو مفيش نت نعرض النسخة المحفوظة.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (url.pathname === '/' || url.pathname === '/index.html') {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // أصول ثابتة (أيقونات، manifest): الكاش الأول.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        const copy = response.clone();
        caches.open(VERSION).then((cache) => cache.put(request, copy));
        return response;
      });
    })
  );
});
