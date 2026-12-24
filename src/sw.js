/* Generado al compilar: __VERSION__ y __FILES__ los reemplaza vite.config.ts */
const SHELL = 'fitlog-__VERSION__', IMAGES = 'fitlog-catalogo', FILES = __FILES__
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())))
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('fitlog-') && n !== SHELL && n !== IMAGES).map(n => caches.delete(n)))).then(() => self.clients.claim())))
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url)
  // La API lleva datos privados: nunca pasa por esta caché.
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return
  if (e.request.mode === 'navigate') return e.respondWith(fetch(e.request).catch(() => caches.match('/index.html')))
  if (u.pathname.startsWith('/catalogo/')) return e.respondWith(caches.open(IMAGES).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r })))
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)))
})
