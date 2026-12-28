/* Keeps a copy of the app on the phone, so it opens with bad reception. Always tries the network first:
   there is no version number to forget when the app changes. Data never goes through here (see store.js). */
const CACHE = 'workout-app ' + self.registration.scope;
const FILES = ['./', 'config.js', 'style.css', 'engine.js', 'feed.js', 'progress.js', 'diary.js', 'readable.js', 'appdays.js', 'store.js', 'app.js', 'gym.js', 'body.js', 'food.js', 'graphs.js', 'scans.js', 'nav.js', 'setup.js', 'vendor/chart.umd.min.js', 'starter-plan.json', 'manifest.json', 'icon.svg',
  'phone.html', 'phone-store.js', 'phone.webmanifest', 'icon-180.png', 'icon-512.png', ...['Barlow-400', 'Barlow-500', 'Barlow-600', 'Barlow-700', 'BarlowSemiCondensed-600', 'BarlowSemiCondensed-700'].map(f => `fonts/${f}.ttf`)];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), hit = await cache.match(e.request, { ignoreSearch: true });
    if (hit && /\/pics\//.test(url.pathname)) return hit;      // pictures never change under the same name
    const net = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    if (!hit) return net;
    net.catch(() => { });
    return Promise.race([net.then(r => r.ok ? r : hit).catch(() => hit), new Promise(r => setTimeout(r, 3000, hit))]);
  })());
});
self.addEventListener('notificationclick', e => {   // rest timer
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => cs.length ? cs[0].focus() : self.clients.openWindow('./')));
});
