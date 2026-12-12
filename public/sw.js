// Service Worker（ブラウザの裏で動く小さなプログラム）です。
// 画面の部品（ページの HTML・JS・CSS・フォント・アイコン）を端末に保存し、
// 圏外でも画面を出せるようにします。
//
// 決まり：
// - 一覧のデータ（/api/...）は保存しません。データは画面の JS が localStorage に置きます。
// - ページ（/）は「まず通信 → だめなら保存したもの」。つながるときはいつも最新の画面です。
// - /_next/static/ の部品は、名前に版の印が入っていて中身が変わらないので「保存したものを先に」使います。
// - 仕組みを変えたら CACHE_NAME の数字を上げます（古い保存は activate で消えます）。

const CACHE_NAME = 'todo-shell-v1';
const PAGE_URL = '/';

self.addEventListener('install', () => {
  // 新しい版をすぐ使い始めます。
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n)));
      await self.clients.claim();
    })()
  );
});

// 保存してよい返事か（自分のサイト・成功・転送されていない）
function cacheable(res) {
  return res && res.ok && !res.redirected && res.type === 'basic';
}

// 画面から「いま読み込んだ部品の一覧」が届いたら保存します。
// （最初に開いたときは Service Worker がまだ動いておらず、部品を保存できないため）
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'cache-urls' || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      for (const url of data.urls) {
        try {
          const u = new URL(url, self.location.origin);
          if (u.origin !== self.location.origin || u.pathname.startsWith('/api/')) continue;
          if (await cache.match(u.href)) continue;
          const res = await fetch(u.href, { credentials: 'same-origin' });
          if (cacheable(res)) await cache.put(u.href, res);
        } catch {
          // 1つ失敗しても、ほかの部品は続けます。
        }
      }
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // データは保存しない

  // ページ（画面を開く・読み直す）
  if (req.mode === 'navigate') {
    if (url.pathname !== PAGE_URL) return; // ログイン画面などは保存しない
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const res = await fetch(req);
          // ログインが切れているとログイン画面へ転送される。その返事は保存しない。
          if (cacheable(res)) await cache.put(PAGE_URL, res.clone());
          return res;
        } catch {
          const cached = await cache.match(PAGE_URL);
          if (cached) return cached;
          throw new Error('offline');
        }
      })()
    );
    return;
  }

  // 版の印つきの部品・アイコン：保存したものを先に。無ければ取りに行って保存。
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (cacheable(res)) await cache.put(req, res.clone());
        return res;
      })()
    );
  }
});
