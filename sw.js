'use strict';
const cacheName = 'pocket-ledger:' + self.registration.scope + ':2';
const files = ['index.html','style.css','ledger.js','app.js','storage.js','app.webmanifest','icon-192.png','icon-512.png'];
const assets = files.map(file => new URL(file, self.registration.scope).href);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(assets.map(url => new Request(url, {cache:'reload', credentials:'omit', redirect:'error'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('pocket-ledger:' + self.registration.scope + ':') && key !== cacheName)
        await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const url = event.request.url === self.registration.scope ? assets[0] : event.request.url;
  if (event.request.method !== 'GET' || !assets.includes(url)) return;
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(url)) || fetch(url, {credentials:'omit', redirect:'error'})));
});
