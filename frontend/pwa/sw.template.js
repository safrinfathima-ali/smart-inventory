/* Smart Inventory service worker.
 * The two placeholders below are filled in automatically by `npm run build`
 * (see the "smart-inventory-pwa" plugin in vite.config.ts). Do not edit them.
 *
 * What it does:
 *  - Saves the app's own files (HTML, JavaScript, CSS, icons) so the app opens quickly
 *    and still opens when there is no internet.
 *  - NEVER touches your data: anything under /api, any request to another website
 *    (Open Food Facts, OCR language data, ...), and any non-GET request always
 *    goes straight to the network and is never stored.
 */
const VERSION = '__VERSION__'
const CACHE = 'smart-inventory-' + VERSION
const PRECACHE = __PRECACHE__

self.addEventListener('install', (event) => {
  // A new version waits until the user taps "Update" (or closes all app windows),
  // so an update can never wipe a form somebody is filling in.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('smart-inventory-') && key !== CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return // other websites: network only
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return // private data: network only
  if (url.pathname === '/sw.js') return

  // Opening a page (including a refresh on /inventory etc.):
  // try the network first so a new version is picked up, fall back to the saved app shell.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match('/index.html').then(
          (cached) =>
            cached ||
            new Response('Smart Inventory is offline. Connect to the internet and try again.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
        )
      )
    )
    return
  }

  // App files: saved copy first (file names contain a content hash, so they never go stale).
  if (PRECACHE.includes(url.pathname) || url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone()
              caches.open(CACHE).then((cache) => cache.put(request, copy))
            }
            return response
          })
      )
    )
  }
})
