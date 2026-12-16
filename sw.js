const VERSION = 'lyriccue-v1';
const SHELL = `${VERSION}-shell-v3`;
const MEDIA = `${VERSION}-media`;
const MAX_AGE = 24 * 60 * 60 * 1000;
const CACHED_AT = 'X-LyricCue-Cached-At';
const fresh = response => response && Date.now() - Number(response.headers.get(CACHED_AT) || 0) < MAX_AGE;
async function save(cache, url, response) {
  const headers = new Headers(response.headers);
  headers.set(CACHED_AT, String(Date.now()));
  await cache.put(url, new Response(await response.arrayBuffer(), { status: response.status, statusText: response.statusText, headers }));
}
const scope = self.registration.scope;
const local = path => new URL(path, scope).href;
const shellFiles = ['./', 'index.html', 'app.js', 'styles.css', 'songs.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await Promise.all(shellFiles.map(async path => {
      const url = local(path);
      const response = await fetch(url, { cache: 'no-cache' });
      if (!response.ok) throw new Error('Shell download failed');
      await save(cache, url, response);
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('lyriccue-') && ![SHELL, MEDIA].includes(key)) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
let preparing;
self.addEventListener('message', event => {
  if (event.data?.type !== 'prepare-offline') return;
  const notify = async data => {
    for (const client of await self.clients.matchAll()) client.postMessage({ type: 'offline-progress', ...data });
  };
  if (!preparing) preparing = (async () => {
    try {
      const shell = await caches.open(SHELL);
      const response = await fetch(local('songs.json'), { cache: 'no-cache' });
      if (!response.ok) throw new Error('No se pudo actualizar el catálogo');
      await save(shell, local('songs.json'), response.clone());
      const catalog = await response.json();
      const paths = [...new Set(catalog.songs.flatMap(song => [song.file, song.audio]))];
      const cache = await caches.open(MEDIA);
      for (let i = 0; i < paths.length; i++) {
        const url = local(paths[i]);
        if (!fresh(await cache.match(url))) {
          const response = await fetch(url, { cache: 'no-cache' });
          if (!response.ok || response.status === 206) throw new Error('No se pudo descargar ' + paths[i]);
          await save(cache, url, response);
        }
        await notify({ current: i + 1, total: paths.length });
      }
      await notify({ done: true });
    } catch (error) {
      await notify({ error: `Descarga incompleta: ${error.message}. Conéctate y vuelve a intentarlo.` });
    } finally { preparing = null; }
  })();
  event.waitUntil(preparing);
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  event.respondWith((async () => {
    const isAudio = new URL(request.url).pathname.endsWith('.wav');
    const primaryCache = await caches.open(isAudio ? MEDIA : SHELL);
    let cached = await primaryCache.match(request.url);
    if (!cached && !isAudio) cached = await (await caches.open(MEDIA)).match(request.url);
    // Always revalidate app, catalog and lyrics; downloaded audio lasts 24 hours.
    if (!isAudio || !fresh(cached)) {
      try {
        const response = await fetch(isAudio && cached ? new Request(request.url, { cache: 'no-cache' }) : new Request(request, { cache: 'no-cache' }));
        if (response.ok && response.status !== 206) {
          const cache = await caches.open(isAudio ? MEDIA : SHELL);
          await save(cache, request.url, response.clone());
          if (!request.headers.has('range')) return response;
          cached = response;
        } else if (response.status < 500 || !cached) {
          return response;
        }
      } catch (error) {
        // Keep downloaded content usable when offline, even after expiry.
        if (!cached) {
          if (request.mode === 'navigate') return (await caches.match(local('index.html'))) || Response.error();
          throw error;
        }
      }
    }
    if (cached) {
      const range = request.headers.get('range');
      if (!range) return cached;
      // Android media seeking requires byte ranges even while offline.
      const bytes = await cached.arrayBuffer();
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${bytes.byteLength}` } });
      const start = match[1] ? Number(match[1]) : Math.max(0, bytes.byteLength - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(Number(match[2]), bytes.byteLength - 1) : bytes.byteLength - 1;
      if (start > end || start >= bytes.byteLength) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${bytes.byteLength}` } });
      return new Response(bytes.slice(start, end + 1), { status: 206, headers: {
        'Content-Type': cached.headers.get('Content-Type') || 'audio/wav',
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${bytes.byteLength}`, 'Accept-Ranges': 'bytes'
      } });
    }
    try { return await fetch(request); }
    catch (error) {
      if (request.mode === 'navigate') return (await caches.match(local('index.html'))) || Response.error();
      throw error;
    }
  })());
});
