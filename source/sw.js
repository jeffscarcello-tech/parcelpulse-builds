// ParcelPulse service worker — build __BUILD__
const CACHE = 'parcelpulse-__BUILD__';
const CORE = ['/', '/manifest.webmanifest?v=__BUILD__', '/icon.svg?v=__BUILD__', '/icon-192.png?v=__BUILD__', '/apple-touch-icon.png?v=__BUILD__',
  '/fredoka-600.woff2?v=__BUILD__', '/fredoka-700.woff2?v=__BUILD__', '/nunito-400.woff2?v=__BUILD__', '/nunito-700.woff2?v=__BUILD__', '/nunito-800.woff2?v=__BUILD__'];
const fill = () => caches.open(CACHE).then(c => c.addAll(CORE));
self.addEventListener('install', e => { e.waitUntil(fill()); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
  .then(() => caches.open(CACHE)).then(c => c.match('/')).then(hit => hit ? null : fill().catch(() => {})).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/admin')) return;
  // The page: try the network first (so new builds show up), fall back to this build's copy with no signal.
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put('/', copy)); } return r; }).catch(() => caches.open(CACHE).then(c => c.match('/'))));
    return;
  }
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
});
