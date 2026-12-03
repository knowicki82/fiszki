// Fiszki Norweskie — service worker (praca offline).
// Musi leżeć w głównym folderze aplikacji, obok index.html.
// Nazwa pamięci podręcznej — ta sama co OFFLINE_CACHE w pliku HTML.
const CACHE = 'fiszki-cache-v1';
const CORE = ['./', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png'];
const MEDIA = /\.(mp3|ogg|wav|m4a|webm|png|jpg|jpeg|svg|webp|ico)$/i;

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(CORE)).catch(() => {}).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('fiszki-cache-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  e.respondWith(MEDIA.test(url.pathname) ? cacheFirst(req) : networkFirst(req, e));
});

// Dźwięki i grafiki: najpierw pamięć telefonu, internet tylko gdy pliku jeszcze nie ma.
async function cacheFirst(req) {
  try {
    const cache = await caches.open(CACHE);
    let res = await cache.match(req.url);
    if (!res) {
      res = await fetch(req.url);
      if (!res.ok || res.status !== 200) return res;
      await cache.put(req.url, res.clone());
    }
    const range = req.headers.get('range');
    return range ? rangeResponse(res, range) : res;
  } catch (err) {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

// iPhone (Safari) prosi o fragmenty plików audio — trzeba odpowiedzieć kodem 206.
async function rangeResponse(res, range) {
  const buf = await res.arrayBuffer();
  const size = buf.byteLength;
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  if (!m) return new Response(buf, { status: 200, headers: res.headers });
  let start, end;
  if (m[1] === '') { start = Math.max(0, size - Number(m[2] || 0)); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start >= size || start > end) {
    return new Response('', { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  }
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': res.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes'
    }
  });
}

// Strona, skrypty i słówka: najpierw internet (żeby od razu widzieć nową wersję),
// a gdy go nie ma albo jest bardzo wolny — kopia z pamięci telefonu.
async function networkFirst(req, e) {
  const cache = await caches.open(CACHE);
  let cached = await cache.match(req.url, { ignoreSearch: true });
  if (!cached && req.mode === 'navigate') cached = await cache.match('./');
  const net = fetch(req).then(res => {
    if (res.ok && res.status === 200) cache.put(req.url, res.clone());
    return res;
  });
  e.waitUntil(net.catch(() => {}));
  if (!cached) return net.catch(() => new Response('Brak połączenia z internetem.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
  const slow = new Promise(resolve => setTimeout(() => resolve(cached), 3000));
  return Promise.race([net.catch(() => cached), slow]);
}
