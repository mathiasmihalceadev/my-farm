/* global self, caches, fetch, URL, location, __FILES__ */
// Beyond the Forest: offline play from the home screen. The build fills in VERSION and FILES.
// Every file of this version is cached at install; the game is then served from the cache (it works with
// no network), and a new version replaces the old one the next time the game starts after it was fetched.
const VERSION = '__VERSION__';
const FILES = __FILES__;
const CACHE = `beyond-the-forest-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('beyond-the-forest-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // the page itself: the network first (a new version shows up), the cache when offline
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('./index.html', { cacheName: CACHE })));
    return;
  }
  event.respondWith(caches.match(req, { cacheName: CACHE, ignoreSearch: true }).then((hit) => hit || fetch(req)));
});
