import { test, expect } from '@playwright/test'

test('Chromium shows the localized Web Push notification and replaces its previous version', async ({
  context,
  page,
  browserName,
  baseURL,
}) => {
  test.skip(browserName !== 'chromium', 'Push injection uses the Chromium DevTools protocol')
  await context.grantPermissions(['notifications'], {origin:baseURL})
  const cdp = await context.newCDPSession(page)
  let registrationId = ''
  cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    for (const registration of registrations) {
      if (!registration.isDeleted) registrationId = registration.registrationId
    }
  })
  await cdp.send('ServiceWorker.enable')
  await page.goto('/')
  const origin = await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js')
    await navigator.serviceWorker.ready
    return location.origin
  })
  await expect.poll(() => registrationId).not.toBe('')
  const deliver = (kind: string, language: string, pinned: boolean) =>
    cdp.send('ServiceWorker.deliverPushMessage', {
      origin,
      registrationId,
      data: JSON.stringify({ taskId: 5, kind, language, pinned }),
    })
  const visible = () =>
    page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready
      return (await registration.getNotifications()).map((n) => ({
        title: n.title,
        lang: n.lang,
        tag: n.tag,
        data: n.data,
        persistent: n.requireInteraction,
      }))
    })

  await expect.poll(() => page.evaluate(() => Notification.permission)).toBe('granted')
  await deliver('new', 'ru', true)
  await expect.poll(visible).toEqual([
    {
      title: 'Новая заявка на съёмку',
      lang: 'ru',
      tag: 'task-5',
      data: { taskId: 5 },
      persistent: true,
    },
  ])
  await deliver('cancelled', 'en', false)
  await expect.poll(visible).toEqual([
    {
      title: 'Shoot cancelled',
      lang: 'en',
      tag: 'task-5',
      data: { taskId: 5 },
      persistent: false,
    },
  ])
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    for (const n of await registration.getNotifications()) n.close()
  })
})
