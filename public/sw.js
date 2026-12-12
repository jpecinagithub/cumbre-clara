const CACHE = 'cumbre-clara-v2';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'horizon.js', 'exif.js',
  'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks =>
    Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.pathname.includes('/api/')) return; // API siempre en red
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
