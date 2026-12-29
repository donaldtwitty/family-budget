/**
 * sw.js — Service worker for offline use.
 * Online, every file comes fresh from the server (so an update shows on the first open, and
 * adding the app to a home screen reads the current name and icon). The saved copy is used
 * only when the server can't be reached.
 */

const CACHE_NAME = 'family-budget-v37';
const NETWORK_WAIT_MS = 6000; // on a very slow connection, fall back to the saved copy

const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './css/styles.css',
  './js/data.js',
  './js/utils.js',
  './js/state.js',
  './js/sync.js',
  './js/schedule.js',
  './js/ledger.js',
  './js/render.js',
  './js/modals.js',
  './js/bankmatch.js',
  './js/bank.js',
  './js/receipt.js',
  './js/import.js',
  './js/chat.js',
  './js/pin.js',
  './js/account.js',
  './js/app.js',
  'https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700&display=swap',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(
      // 'reload' skips the browser's own cache, so an update never stores old files
      ASSETS.map((url) => new Request(url, { cache: 'reload' }))
    ))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Never cache API or Anthropic calls — always go to network
  if (req.method !== 'GET' || req.url.includes('anthropic.com') || req.url.includes('plaid.com') || req.url.includes('/api/')) return;
  event.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE_NAME);
  const url = new URL(req.url);
  try {
    const res = await Promise.race([
      fetch(req, { cache: 'no-cache' }),
      new Promise((_, fail) => setTimeout(() => fail(new Error('slow')), NETWORK_WAIT_MS)),
    ]);
    // Keep a copy for offline use. Addresses with a query (like ?invite=...) are never stored.
    if ((res.ok || res.type === 'opaque') && !url.search) {
      cache.put(req.mode === 'navigate' ? './index.html' : req, res.clone());
    }
    return res;
  } catch {
    const saved = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (saved) return saved;
    if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
    return Response.error();
  }
}
