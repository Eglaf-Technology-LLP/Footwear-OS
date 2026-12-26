/*
 * Opens the app with no internet. The page is fetched fresh when online, so a new version arrives
 * at the next opening; built files have a hash in their name and never change. Shop data is not here.
 */
const CACHE = 'fos-app-v1';
// Some servers send "Vary: Origin", which would hide a saved script from the page that needs it.
const SAME = { ignoreVary: true };

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const page = await fetch('/', { cache: 'no-store' });
      await cache.put('/', page.clone());
      const files = [...(await page.text()).matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
      await cache.addAll(files);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((r) => {
          const copy = r.clone();
          if (r.ok) event.waitUntil(caches.open(CACHE).then((c) => c.put('/', copy)));
          return r;
        })
        .catch(() => caches.match('/', SAME)),
    );
    return;
  }
  event.respondWith(
    caches.match(event.request, SAME).then(
      (hit) =>
        hit ??
        fetch(event.request).then((r) => {
          const copy = r.clone();
          if (r.ok && url.pathname.startsWith('/assets/')) event.waitUntil(caches.open(CACHE).then((c) => c.put(event.request, copy)));
          return r;
        }),
    ),
  );
});
