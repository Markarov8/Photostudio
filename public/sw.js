// The production build injects only public, versioned files. In the Vite dev
// server this manifest is absent, so the worker leaves hot reload untouched.
if (self.__KADR_STATIC) {
  const { name, files, offlinePage } = self.__KADR_STATIC
  const routes = new Set(['/', '/index.html', '/request', '/request/', '/system', '/system/'])
  const paths = Object.keys(files)
  const bootFiles = paths.filter(path => /\.(?:js|css)$/.test(path) || path === '/index.html')
  const asset = path => new Request(path, { cache: 'reload', redirect: 'error', integrity: files[path] })

  // A browser or cleaner can remove one static file while leaving the worker
  // and encrypted journal intact. Only refill missing files from this build.
  // Cache.addAll commits them atomically after checking every digest.
  async function ensureFiles(required) {
    try {
      const cache = await caches.open(name)
      const saved = new Set((await cache.keys()).map(req => req.url))
      const missing = required.filter(path => !saved.has(new URL(path, self.location.origin).href))
      if (!missing.length) return true
      if (self.navigator.onLine === false) return false
      const signal = AbortSignal.timeout(4500)
      await cache.addAll(missing.map(path => new Request(asset(path), { signal })))
      return true
    } catch { return false }
  }

  function repairPage() {
    // Self-contained so it can render even when scripts and fonts are gone.
    return new Response(`<!doctype html><html lang="ru"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Фотостудия · Восстановление</title>
      <style>
        :root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}
        body{max-width:28rem;margin:14vh auto;padding:0 24px}
        small{font-weight:650;letter-spacing:.08em;text-transform:uppercase}
        h1{font-size:clamp(23px,6vw,32px);line-height:1.16;margin:.7em 0}
        p{opacity:.82}a{display:inline-block;background:#bd3b17;color:white;text-decoration:none;
          border-radius:12px;padding:13px 20px;font-weight:600;margin-top:.7rem}
      </style><main><small>Фотостудия</small><h1>Нужно восстановить файлы приложения</h1>
      <p>Часть файлов отсутствует. Подключитесь к сети, в которой открывается сайт, и повторите загрузку.</p>
      <p>Не очищайте данные браузера. На устройстве могут быть неотправленные правки.</p>
      <a href="">Повторить загрузку</a></main></html>`, { status:503, headers:{
        'content-type':'text/html; charset=utf-8', 'cache-control':'no-store',
        'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      } })
  }

  self.addEventListener('install', event => event.waitUntil((async () => {
    const cache = await caches.open(name)
    // Atomic, integrity-checked installation prevents mixing two deployments
    // or accidentally storing an HTML fallback where a script should be.
    await cache.addAll(paths.map(asset))
    await self.skipWaiting()
  })()))
  self.addEventListener('activate', event => event.waitUntil((async () => {
    const old = (await caches.keys()).filter(key => key.startsWith('kadr-static-') && key !== name)
    await Promise.all(old.map(key => caches.delete(key)))
    await self.clients.claim()
  })()))

  self.addEventListener('message', event => {
    if (event.data?.type !== 'kadr-offline-status' || !event.ports[0]) return
    const reply = ready => event.ports[0].postMessage({ ready })
    event.waitUntil(ensureFiles(paths).then(reply))
  })

  async function loadPage(request) {
    // An installed Site already has its matching public shell and bundles.
    // Boot directly from them even on Wi-Fi with no route to the host. A
    // normal service worker update installs the next verified release. The
    // browser still sends private API requests to the real host, uncached.
    if (!offlinePage && self.navigator.onLine !== false) {
      try {
        const response = await fetch(request, { cache: 'no-cache', signal: AbortSignal.timeout(2200) })
        if (response.status < 500) return response
      } catch { /* fall through to the installed shell */ }
    }
    if (!await ensureFiles(bootFiles)) return repairPage()
    if (offlinePage) return new Response(offlinePage, { headers:{
      'content-type':'text/html; charset=utf-8', 'cache-control':'no-store', 'referrer-policy':'no-referrer',
      'content-security-policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'",
    } })
    return (await caches.match('/index.html', { cacheName: name })) || repairPage()
  }

  self.addEventListener('fetch', event => {
    const request = event.request
    if (request.method !== 'GET') return
    const url = new URL(request.url)
    if (url.origin !== self.location.origin) return
    if (request.mode === 'navigate' && routes.has(url.pathname)) {
      event.respondWith(loadPage(request))
    } else if (Object.hasOwn(files, url.pathname)) {
      event.respondWith(caches.match(url.pathname, { cacheName: name }).then(async hit => {
        if (hit) return hit
        if (!await ensureFiles([url.pathname])) return Response.error()
        return (await caches.match(url.pathname, { cacheName: name })) || Response.error()
      }))
    }
    // All API routes, especially authenticated JSON and live streams, bypass
    // this worker and Cache Storage completely.
  })
}

const messages = {
  ru: {
    new: 'Новая заявка на съёмку',
    available: 'На съёмку снова нужен исполнитель',
    assigned: 'Вас назначили на съёмку',
    unassigned: 'С вас сняли назначение',
    covered: 'Все исполнители назначены',
    changed: 'Карточка съёмки обновлена',
    rescheduled: 'Дата или время съёмки изменились',
    comment: 'Новый комментарий к съёмке',
    claimed: 'Состав команды изменился',
    cancelled: 'Съёмка отменена',
    reminder: 'Напоминание о предстоящей съёмке',
    unclaimed: 'Съёмка скоро. Не хватает исполнителей',
    startsNow: 'Съёмка начинается',
    needsHelpNow: 'Съёмка начинается. Не хватает исполнителей',
    open: 'Открыть карточку',
  },
  en: {
    new: 'New shoot request',
    available: 'A shoot needs coverage again',
    assigned: 'You were assigned a shoot',
    unassigned: 'You were removed from a shoot',
    covered: 'All roles are filled',
    changed: 'Shoot details updated',
    rescheduled: 'Shoot date or time changed',
    comment: 'New comment on a shoot',
    claimed: 'Shoot team updated',
    cancelled: 'Shoot cancelled',
    reminder: 'Upcoming shoot reminder',
    unclaimed: 'A shoot is coming up and still needs coverage',
    startsNow: 'Shoot starts now',
    needsHelpNow: 'A shoot starts now and still needs coverage',
    open: 'Open details',
  },
}

self.addEventListener('push', event => {
  const { taskId, kind, language, pinned, atStart } = event.data.json()
  if (!Number.isSafeInteger(taskId) || taskId < 1) return
  const lang = language === 'en' ? 'en' : 'ru'
  const text = messages[lang]
  const title = atStart ? (kind === 'unclaimed' ? text.needsHelpNow : text.startsNow) : text[kind]
  event.waitUntil(self.registration.showNotification(title || text.changed, {
    lang, body: text.open + ' · #' + taskId, icon: '/icon-192.png',
    tag: 'task-' + taskId, renotify: true, requireInteraction: pinned === true,
    data: { taskId },
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const id = event.notification.data?.taskId
  if (Number.isSafeInteger(id) && id > 0) {
    event.waitUntil(self.clients.openWindow('/?task=' + id))
  }
})
