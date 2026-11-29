const CACHE_NAME = 'village-water-v6-cache';
const ASSETS = [
  './index.html',
  './treasurer/treasurer.html',
  './style.css',
  './assets/js/config.js',
  './crypto.js',
  './app.js',
  './treasurer/treasurer.js',
  './manifest.json'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
});

self.addEventListener('fetch', (e) => {
  e.respondWith(caches.match(e.request).then((res) => res || fetch(e.request)));
});
