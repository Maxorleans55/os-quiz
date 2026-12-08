/* DCIT Prep service worker: once visited, the app opens without a connection.
   - the installed app (opened at start_url, ./?source=app): the page and everything it loads come
     from the saved copy at once, so the launch screen shows straight away instead of waiting on
     the network (the browser shows the app icon until then). The saved copy is checked in the
     background; when a new version is out, the whole set is saved together and the app is told,
     so the next launch is entirely the new version
   - the website in a browser tab: pages, scripts, styles and data from the network first, so
     updates arrive at once; the saved copy is used when offline or when the network is too slow
   - pictures, icons, fonts, the 3D model, Ada's motions and pdf.js: saved on first use, served
     from the cache and refreshed in the background
   - anything from other sites (Gemini) is left to the browser as usual */
const CACHE = 'kernel-exam-v9';     // the kernel-exam- prefix predates the DCIT Prep name; kept so old caches are cleared
const SHELL = ['./', 'launch.js', 'styles.css', 'app.js', 'data.js', 'data-dcit323.js', 'courses.js', 'generator.js', 'guide.js', 'guide-stage.js', 'install.js',
  'manifest.webmanifest', 'img/icons/mark.svg', 'img/icons/icon-192.png', 'img/icons/apple-touch-icon.png', 'img/ada-avatar.webp', 'img/ada-hero.webp',
  'vendor/fonts/bricolage-grotesque-latin-opsz-normal.woff2', 'vendor/fonts/atkinson-hyperlegible-next-latin-400-normal.woff2',
  'vendor/fonts/atkinson-hyperlegible-next-latin-500-normal.woff2', 'vendor/fonts/atkinson-hyperlegible-next-latin-700-normal.woff2',
  'vendor/fonts/atkinson-hyperlegible-next-latin-400-italic.woff2'];
const SHELL_URLS = new Set(SHELL.map((p) => new URL(p, self.location).href));

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('kernel-exam-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const keep = (res) => res && res.ok && res.type === 'basic' && !res.redirected;
const fromApp = (href) => new URL(href).searchParams.get('source') === 'app';
const shellKey = (url) => (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html') ? new URL('./', self.location).href : url.href.split('?')[0]);

// The website: network first. Files of the saved set are only replaced all together (refresh),
// so the installed app never opens on a mix of old and new files.
async function networkFirst(request, wait) {
  const cache = await caches.open(CACHE);
  const url = new URL(request.url);
  const network = fetch(request).then((res) => {
    if (keep(res) && !SHELL_URLS.has(shellKey(url))) cache.put(request, res.clone());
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

// The installed app: the saved copy, straight away.
async function appFirst(request, event, nav) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(nav ? './' : shellKey(new URL(request.url)));
  if (nav) event.waitUntil(refresh(event.resultingClientId || event.clientId, true));
  if (hit) return hit;
  return networkFirst(request, nav ? 3500 : 6000);       // not saved yet: as on the website
}

// Is there a new version? Ask for every saved file again (unchanged ones cost a "not modified"
// reply). If any changed, save the whole set together, then tell the app it can reopen.
let checking = null;
function refresh(clientId, tell) {
  if (checking) return checking;
  checking = (async () => {
    try {
      const cache = await caches.open(CACHE);
      const fresh = await Promise.all(SHELL.map((p) => fetch(p, { cache: 'no-cache' }).then((r) => (keep(r) ? r : null), () => null)));
      if (fresh.some((r) => !r)) return;                    // offline or a hiccup: next time
      const saved = await Promise.all(SHELL.map((p) => cache.match(p)));
      if (fresh.every((r, i) => saved[i] && same(saved[i], r))) return;
      await Promise.all(fresh.map((r, i) => cache.put(SHELL[i], r)));
      if (!tell) return;
      const client = clientId ? await self.clients.get(clientId) : null;
      const targets = client ? [client] : await self.clients.matchAll({ type: 'window' });
      targets.forEach((c) => c.postMessage({ type: 'kernel-exam:updated' }));
    } finally {
      checking = null;
    }
  })();
  return checking;
}

function same(a, b) {
  const tag = (r) => r.headers.get('etag');
  if (tag(a) && tag(b)) return tag(a) === tag(b);
  const sig = (r) => (r.headers.get('last-modified') || '') + '|' + (r.headers.get('content-length') || '');
  return sig(a) !== '|' && sig(a) === sig(b);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.headers.has('range')) return;
  event.respondWith(respond(event, request, url));
});

async function respond(event, request, url) {
  const nav = request.mode === 'navigate';
  const code = nav || /\.(?:html|js|css|json|webmanifest)$/.test(url.pathname);
  const heavy = url.pathname.includes('/vendor/') || url.pathname.includes('/img/');
  let app = nav && fromApp(url.href);
  if (!nav && event.clientId) {
    const client = await self.clients.get(event.clientId);
    app = !!client && fromApp(client.url);
  }
  if (app && !heavy) return appFirst(request, event, nav);
  if (code && !heavy) {
    if (nav) event.waitUntil(refresh(null, false));      // keep the saved set current for the next app launch
    return networkFirst(request, nav ? 3500 : 6000);
  }
  return cacheFirst(request, event);
}
