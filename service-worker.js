/* Health Track service worker — keeps the app working offline.
   Change CACHE_VERSION with every update so phones pick up the new files. */
const CACHE_VERSION = 'healthtrack-v3.0.0';
const APP_FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './chart.umd.min.js',
  './manifest.json',
  './firebase-config.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  // cache: 'reload' skips the browser's HTTP cache so the new version never stores old files
  event.waitUntil(caches.open(CACHE_VERSION).then(cache => cache.addAll(APP_FILES.map(u => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('healthtrack-') && k !== CACHE_VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', event => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

// Cache first, then network; pages fall back to the cached app when offline
self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // Cloud settings file: always try the network first, so a change on GitHub reaches phones without a new version
  if (url.pathname.endsWith('/firebase-config.js')) {
    event.respondWith(fetch(req, { cache: 'no-store' }).then(res => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE_VERSION).then(c => c.put('./firebase-config.js', copy)); }
      return res;
    }).catch(() => caches.match('./firebase-config.js')));
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached => {
      if (cached) return cached;
      return fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => req.mode === 'navigate' ? caches.match('./index.html') : undefined);
    })
  );
});
