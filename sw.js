// Startet die App auch ohne Internet. Mit Netz gilt immer der neueste Stand, ohne Netz der zuletzt geladene.
const CACHE = 'rundlauf-4', FILES = ['./', 'style.css', 'app.js', 'i18n.js', 'lang/en.js', 'lang/tr.js', 'lang/pl.js', 'lang/ro.js', 'lang/uk.js', 'lang/ar.js', 'core.js', 'store.js', 'host.js', 'device.js', 'labels.js', 'sample.js', 'manifest.webmanifest', 'lib/jsQR.js', 'lib/qrcode.js', 'lib/jspdf.umd.min.js', 'fonts/nunito.woff2', 'fonts/nunito-ext.woff2', 'fonts/nunito-cyrillic.woff2', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
const root = new URL('./', self.location).href;
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('rundlauf-') && k !== CACHE) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(root) || url.pathname.startsWith('/api/')) return;
  const key = e.request.mode === 'navigate' ? root : url.origin + url.pathname;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), old = await cache.match(key);
    const net = fetch(key, { cache: 'no-cache' }).then(async (r) => { if (r.ok && !r.redirected) await cache.put(key, r.clone()); return r; });
    if (!old) return net;
    net.catch(() => {});
    return Promise.race([net.then((r) => (r.ok ? r : old), () => old), new Promise((ok) => setTimeout(() => ok(old), 3000))]);
  })());
});
