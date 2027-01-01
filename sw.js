'use strict';
const cacheName = 'pocket-ledger:' + self.registration.scope + ':10';
const files = ['index.html','style.css','ledger.js','app.js','storage.js','plan-sync.js','sync.js','index.js','decode.js','receipt.js','receipt-worker.js','app.webmanifest','icon-192.png','icon-512.png'];
const ocr={
  'tesseract-core-lstm.js':'sha256-SKPujgCSTLjH8MwNCZsTGP6hIK9Ws+6Ps6cN0jEYBsI=',
  'tesseract-core-lstm.wasm':'sha256-Ig4uh1Ue3MuFUZeWoXBGn4qyqAVSFnieO4sa2hi3vCs=',
  'eng.traineddata':'sha256-fUMivSp3SXJIeWg/w5EstULxmQbIO8waUhMlVkJxcLI='
};
const assets = files.concat(Object.keys(ocr)).map(file => new URL(file, self.registration.scope).href);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(assets.map(url => new Request(url, {integrity:ocr[url.split('/').pop()]||'',cache:'reload', credentials:'omit', redirect:'error'})))));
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
