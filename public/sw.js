const messages = {
  ru: {
    new: 'Новая заявка на съёмку',
    available: 'На съёмку снова нужен исполнитель',
    assigned: 'Вас назначили на съёмку',
    unassigned: 'С вас сняли назначение',
    covered: 'Все исполнители назначены',
    changed: 'Карточка съёмки обновлена',
    cancelled: 'Съёмка отменена',
    reminder: 'Напоминание о предстоящей съёмке',
    unclaimed: 'Съёмка скоро. Не хватает исполнителей',
    open: 'Открыть карточку',
  },
  en: {
    new: 'New shoot request',
    available: 'A shoot needs coverage again',
    assigned: 'You were assigned a shoot',
    unassigned: 'You were removed from a shoot',
    covered: 'All roles are filled',
    changed: 'Shoot details updated',
    cancelled: 'Shoot cancelled',
    reminder: 'Upcoming shoot reminder',
    unclaimed: 'A shoot is coming up and still needs coverage',
    open: 'Open details',
  },
}

// Intentionally no fetch handler. Private API responses must not be cached.
self.addEventListener('push', event => {
  const { taskId, kind, language, pinned } = event.data.json()
  if (!Number.isSafeInteger(taskId) || taskId < 1) return
  const lang = language === 'en' ? 'en' : 'ru'
  const text = messages[lang]
  event.waitUntil(self.registration.showNotification(text[kind] || text.changed, {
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
