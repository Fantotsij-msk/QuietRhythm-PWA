'use strict';
const root = self.registration.scope;
const cacheName = 'quietrhythm:' + root;
const byPath = new Map(FILES.map(file => [new URL(file.name, root).pathname, file]));
const key = file => new URL('.offline/' + file.hash + '/' + file.name, root).href;

async function report(type, extra = {}) {
  const clients = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
  for (const client of clients) {
    if (client.url.startsWith(root)) client.postMessage({type, revision: REVISION, ...extra});
  }
}

async function valid(response, file) {
  if (!response || response.status !== 200) return false;
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== file.size) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, n => n.toString(16).padStart(2, '0')).join('') === file.hash;
}

async function download(cache, file) {
  const response = await fetch(new URL(file.name, root), {cache: 'no-store', redirect: 'error'});
  if (!await valid(response.clone(), file)) throw Error('Invalid asset ' + file.name);
  await cache.put(key(file), response);
  if (!await valid(await cache.match(key(file)), file)) throw Error('Incomplete cache ' + file.name);
}

let checking;
function check() {
  if (checking) return checking;
  checking = (async () => {
    const cache = await caches.open(cacheName);
    const total = FILES.reduce((sum, file) => sum + file.size, 0);
    let bytes = 0;
    for (const file of FILES) {
      if (!await valid(await cache.match(key(file)), file)) await download(cache, file);
      bytes += file.size;
      await report('progress', {bytes, total});
    }
    return {revision: REVISION, bytes, count: FILES.length};
  })().catch(async error => {
    await report('failure', {quota: error.name === 'QuotaExceededError'});
    throw error;
  }).finally(() => { checking = null; });
  return checking;
}

// An update waits until all windows of the old version close.
self.addEventListener('install', event => {
  const updating = Boolean(self.registration.active);
  event.waitUntil(check().catch(error => {
    // On a first install the active worker can resume the download after a failure.
    // A replacement may only take over with a complete verified set.
    if (updating) throw error;
  }));
});
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  if (event.data !== 'verify' || !event.ports[0]) return;
  const port = event.ports[0];
  event.waitUntil(check().then(result => port.postMessage(result), error => {
    port.postMessage({error: true, quota: error.name === 'QuotaExceededError'});
  }));
});

async function rangeResponse(response, range, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  const invalid = () => new Response(null, {status: 416, headers: {'Content-Range': 'bytes */' + size}});
  if (!match || (!match[1] && !match[2])) return invalid();
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end || start >= size) return invalid();
  const bytes = await response.arrayBuffer();
  return new Response(bytes.slice(start, end + 1), {status: 206, headers: {
    'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes',
    'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
    'Content-Length': String(end - start + 1)
  }});
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(root)) return;
  const path = new URL(request.url).pathname;
  const file = path === new URL(root).pathname ? FILES[0] : byPath.get(path);
  if (!file) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const saved = await cache.match(key(file));
    if (!saved) {
      // Refill evicted entries on reconnect. Keep the current version pinned.
      try { await download(cache, file); }
      catch { return new Response('Resource unavailable', {status: 503}); }
    }
    const response = saved || await cache.match(key(file));
    const range = request.headers.get('Range');
    if (range && file.name.endsWith('.wav')) return rangeResponse(response, range, file.size);
    return response;
  })());
});
