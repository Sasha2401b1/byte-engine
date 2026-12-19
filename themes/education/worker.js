// Область действия ограничена /cabinet/offline/. Храним только общую оболочку.
const cacheName = 'byte-ktp-0.5.5'
const shell = ['/cabinet/offline/', '/login/style.css', '/login/school.js', '/cabinet/offline/local.js']
self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName)
      await cache.addAll(shell)
      await self.skipWaiting()
    })(),
  ),
)
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== location.origin || !shell.includes(url.pathname))
    return
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName)
      return (await cache.match(url.pathname)) || fetch(event.request)
    })(),
  )
})
