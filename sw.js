/* Kernel Exam service worker: once visited, the app opens without a connection.
   - pages, scripts, styles and data: from the network first, so updates arrive at once;
     the saved copy is used when offline or when the network takes too long
   - pictures, icons, fonts, the 3D model, Ada's motions and pdf.js: saved on first use,
     served from the cache and refreshed in the background
   - anything from other sites (Gemini) is left to the browser as usual */
const CACHE = 'kernel-exam-v4';
const SHELL = ['./', 'launch.js', 'styles.css', 'app.js', 'data.js', 'generator.js', 'guide.js', 'guide-stage.js', 'install.js',
  'manifest.webmanifest', 'img/icons/icon-192.png', 'img/icons/apple-touch-icon.png', 'img/ada-avatar.webp', 'img/ada-hero.webp',
  'vendor/fonts/bricolage-grotesque-latin-opsz-normal.woff2', 'vendor/fonts/atkinson-hyperlegible-next-latin-400-normal.woff2',
  'vendor/fonts/atkinson-hyperlegible-next-latin-500-normal.woff2', 'vendor/fonts/atkinson-hyperlegible-next-latin-700-normal.woff2',
  'vendor/fonts/atkinson-hyperlegible-next-latin-400-italic.woff2'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('kernel-exam-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const keep = (res) => res && res.ok && res.type === 'basic' && !res.redirected;

async function networkFirst(request, wait) {
  const cache = await caches.open(CACHE);
  const network = fetch(request).then((res) => {
    if (keep(res)) cache.put(request, res.clone());
    return res;
  });
  const saved = () => cache.match(request, { ignoreSearch: true })
    .then((hit) => hit || (request.mode === 'navigate' ? cache.match('./') : undefined));
  try {
    // a slow connection shouldn't keep the app from opening: fall back to the saved copy after a while
    const timeout = new Promise((resolve) => setTimeout(resolve, wait));
    const first = await Promise.race([network, timeout.then(saved)]);
    if (first) return first;
    return await network;
  } catch (err) {
    const hit = await saved();
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(request, event) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  const update = fetch(request).then((res) => {
    if (keep(res)) cache.put(request, res.clone());
    return res;
  }).catch(() => null);
  if (hit) {
    event.waitUntil(update);
    return hit;
  }
  const res = await update;
  return res || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.headers.has('range')) return;
  const code = request.mode === 'navigate' || /\.(?:html|js|css|json|webmanifest)$/.test(url.pathname);
  const heavy = url.pathname.includes('/vendor/') || url.pathname.includes('/img/');
  if (code && !heavy) event.respondWith(networkFirst(request, request.mode === 'navigate' ? 3500 : 6000));
  else event.respondWith(cacheFirst(request, event));
});
