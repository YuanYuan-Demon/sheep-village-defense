// The build injects the exact list of bundled files and its content hash.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(version).then((cache) => cache.addAll(files)))
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('baro-') && name !== version) await caches.delete(name)
      }
      await self.clients.claim()
    })(),
  )
})
self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return
  event.respondWith(
    (async () => {
      const cache = await caches.open(version)
      // Local immutable assets can have Vary: Origin under Vite preview.
      return (
        (await cache.match(req.mode === 'navigate' ? 'index.html' : req, { ignoreVary: true })) ||
        fetch(req)
      )
    })(),
  )
})
