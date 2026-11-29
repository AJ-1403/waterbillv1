const CACHE_NAME = 'village-water-v5-cache';
const ASSETS = ['./index.html', './treasurer.html', './style.css', './crypto.js', './app.js', './treasurer.js', './manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
});

self.addEventListener('fetch', (e) => {
  e.respondWith(caches.match(e.request).then((res) => res || fetch(e.request)));
});
