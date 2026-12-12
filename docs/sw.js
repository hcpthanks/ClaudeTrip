/* 构建产物，不要手改；版本随构建时间变化。 */
const VERSION = '20261212185713';
const CACHE = 'jp-v' + VERSION;
const SHELL = ["index.html", "offline.html", "assets/css/site.css", "assets/css/browser-tip.css", "assets/css/reader.css", "assets/js/browser-tip.js", "assets/js/reader.js", "assets/js/reader-cn.js", "assets/js/jp-store.js", "assets/js/sw-reg.js"];
const TIMEOUT = 3000;

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(SHELL);
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) {
      return k.indexOf('jp-') === 0 && k !== CACHE;
    }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('message', function (e) {
  if (!e.data || e.data.type !== 'clear-cache') return;
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) {
      return k.indexOf('jp-') === 0;
    }).map(function (k) { return caches.delete(k); }));
  }));
});

function isFragment(url) { return /\/books\/[^/]+\/c\d+\.html$/.test(url.pathname); }
function isAudio(url) { return /\.(mp3|m4a|aac|wav|ogg|opus)$/i.test(url.pathname); }
function isVideo(url) { return /\.(mp4|webm|mov|mkv)$/i.test(url.pathname); }

function store(cache, req, res) {
  if (res && res.ok && res.type === 'basic') {
    cache.put(req, res.clone()).catch(function () { });
  }
  return res;
}

function withTimeout(p, ms) {
  return new Promise(function (resolve, reject) {
    const t = setTimeout(function () { reject(new Error('timeout')); }, ms);
    p.then(function (v) { clearTimeout(t); resolve(v); },
           function (e) { clearTimeout(t); reject(e); });
  });
}

async function nav(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await withTimeout(fetch(req), TIMEOUT);
    await store(cache, req, res);
    return res;
  } catch (e) { }
  const hit = await cache.match(req);
  if (hit) return hit;
  const off = await cache.match('/offline.html');
  if (off) return off;
  return new Response('オフラインです。', {
    status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    return store(cache, req, await fetch(req));
  } catch (e) {
    return new Response('', { status: 504 });
  }
}

async function swr(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  const net = fetch(req).then(function (res) { return store(cache, req, res); })
    .catch(function () { return null; });
  if (hit) return hit;
  return (await net) || new Response('', { status: 504 });
}

function slice(res, range) {
  return res.arrayBuffer().then(function (buf) {
    const m = /bytes=(\d*)-(\d*)/.exec(range || '');
    let start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : buf.byteLength - 1;
    if (start >= buf.byteLength) {
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + buf.byteLength } });
    }
    end = Math.min(end, buf.byteLength - 1);
    const body = buf.slice(start, end + 1);
    return new Response(body, {
      status: 206, statusText: 'Partial Content',
      headers: {
        'Content-Type': res.headers.get('Content-Type') || 'audio/mpeg',
        'Content-Length': String(body.byteLength),
        'Content-Range': 'bytes ' + start + '-' + end + '/' + buf.byteLength,
        'Accept-Ranges': 'bytes'
      }
    });
  });
}

async function audio(req) {
  const cache = await caches.open(CACHE);
  const full = await cache.match(new Request(req.url));
  const range = req.headers.get('range');
  if (full) return range ? slice(full, range) : full;
  try {
    const res = await fetch(req);
    /* 播放器通常先要 bytes=0-：这一条就是整文件，顺手存成完整 200 */
    if (range && /^bytes=0-$/.test(range.trim())) {
      const buf = await res.clone().arrayBuffer();
      const headers = new Headers(res.headers);
      headers.delete('Content-Range');
      headers.set('Content-Length', String(buf.byteLength));
      await cache.put(new Request(req.url), new Response(buf, {
        status: 200, statusText: 'OK', headers: headers
      }));
    } else if (!range) {
      await store(cache, req, res);
    }
    return res;
  } catch (e) {
    return new Response('', { status: 504 });
  }
}

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/admin.html') return;
  if (req.mode === 'navigate') { e.respondWith(nav(req)); return; }
  if (isFragment(url)) { e.respondWith(cacheFirst(req)); return; }
  if (url.pathname.indexOf('/assets/') === 0) {
    if (isVideo(url)) return;
    if (isAudio(url)) { e.respondWith(audio(req)); return; }
    e.respondWith(swr(req));
  }
});
