// 构建时注入静态资源路径与内容版本。同一版本的页面与脚本从同一缓存读取。
const CACHE_PREFIX = 'campusos-shell-';
const CACHE_NAME = '__CAMPUSOS_CACHE_NAME__';
const SHELL_ASSETS = __CAMPUSOS_SHELL_ASSETS__;
const assetPaths = new Set(SHELL_ASSETS);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      await cache.addAll(SHELL_ASSETS.map(url => new Request(url, { cache: 'reload', redirect: 'error' })));
    } catch (error) {
      await caches.delete(CACHE_NAME);
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'CAMPUSOS_ACTIVATE_UPDATE') event.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  const pathname = url.pathname.toLowerCase();
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      pathname === '/api' || pathname.startsWith('/api/')) return;

  const isShellNavigation = request.mode === 'navigate' && !/\.[^/]+$/.test(url.pathname);
  if (!isShellNavigation && !assetPaths.has(url.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (isShellNavigation) {
      return (await cache.match('/index.html')) ?? await fetch(request).catch(async () =>
        (await cache.match('/offline.html')) ?? Response.error());
    }
    return (await cache.match(url.pathname)) ?? fetch(request);
  })());
});
