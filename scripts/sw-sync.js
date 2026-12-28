import { backgroundSync } from '../src/offline.ts'

// Failures propagate through waitUntil so browsers can schedule a retry.
self.addEventListener('sync', event => {
  if (event.tag !== 'kadr-sync') return
  event.waitUntil(backgroundSync().then(async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) client.postMessage({ type: 'kadr-synced' })
  }))
})
