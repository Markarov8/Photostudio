import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import type { State } from '../src/model'

async function install(page: Page, path = '/') {
  await page.goto(path)
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 10000 })
}

test('install precaches the complete public shell and reloads staff and intake routes without the network', async ({
  page,
  context,
}) => {
  await page.goto('/manifest.webmanifest')
  await page.evaluate(async () => {
    await caches.open('kadr-static-obsolete')
    await caches.open('unrelated-cache')
  })
  await install(page)
  const installed = await page.evaluate(async () => {
    const keys = await caches.keys()
    const name = keys.find((key) => key.startsWith('kadr-static-'))!
    const cache = await caches.open(name)
    const paths = (await cache.keys()).map((request) => new URL(request.url).pathname)
    const scripts = [...document.querySelectorAll('script[src],link[rel="stylesheet"]')].map(
      (el) => el.getAttribute('src') || el.getAttribute('href'),
    )
    return { keys, name, paths, scripts }
  })
  expect(installed.name).toMatch(/^kadr-static-[a-f0-9]{64}$/)
  expect(installed.keys.sort()).toEqual([installed.name, 'unrelated-cache'])
  const fixed = [
    '/index.html',
    '/manifest.webmanifest',
    '/mark.svg',
    '/icon-192.png',
    '/icon-512.png',
  ]
  expect(installed.paths.some(path => path.endsWith('.webp'))).toBe(false)
  expect(installed.scripts).toEqual(
    expect.arrayContaining([expect.stringMatching(/\.js$/), expect.stringMatching(/\.css$/)]),
  )
  expect(installed.paths).toEqual(
    expect.arrayContaining([
      ...fixed,
      ...installed.scripts,
      expect.stringMatching(/inter-cyrillic-wght.*\.woff2$/),
      expect.stringMatching(/manrope-latin-wght.*\.woff2$/),
    ]),
  )
  for (const path of installed.paths.filter((path) => !fixed.includes(path))) {
    expect(path).toMatch(/^\/assets\/[\w-]+-[\w-]{8}\.(js|css|woff2|png|svg|webp)$/)
  }
  const apiPaths = ['/api/state', '/api/intake']
  const online = await page.evaluate(
    (paths) => Promise.all(paths.map(async (path) => (await fetch(path)).ok)),
    apiPaths,
  )
  expect(online).toEqual([true, true])

  await context.setOffline(true)
  for (const path of ['/', '/request', '/system', '/?task=1']) {
    const navigation = path === '/' ? await page.reload() : await page.goto(path)
    expect(navigation?.fromServiceWorker()).toBe(true)
    expect(navigation?.ok()).toBe(true)
    await expect(page.locator('#root')).not.toBeEmpty()
    await expect(page).toHaveTitle(/Фотостудия|Photo studio/)
  }

  const result = await page.evaluate(
    async ({ apiPaths, assets }) => {
      const canRead = async (path: string) => {
        try {
          const response = await fetch(path, { cache: 'no-store' })
          return response.ok && (await response.arrayBuffer()).byteLength > 0
        } catch {
          return false
        }
      }
      return {
        privateResponses: await Promise.all(apiPaths.map(canRead)),
        cachedApi: await Promise.all(apiPaths.map(async (path) => !!(await caches.match(path)))),
        assets: await Promise.all(assets.map(canRead)),
      }
    },
    { apiPaths, assets: installed.paths },
  )
  expect(result.privateResponses).toEqual([false, false])
  expect(result.cachedApi).toEqual([false, false])
  expect(result.assets.every(Boolean)).toBe(true)
})

test('Chromium delivers a queued request through the worker with the application unloaded', async ({
  browserName,
  context,
  page,
  request,
}) => {
  test.skip(browserName !== 'chromium', 'Background Sync injection uses the Chromium DevTools protocol')
  const cdp = await context.newCDPSession(page)
  let registrationId = ''
  cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    for (const registration of registrations) {
      if (!registration.isDeleted) registrationId = registration.registrationId
    }
  })
  await cdp.send('ServiceWorker.enable')
  await install(page, '/request')
  await expect.poll(() => registrationId).not.toBe('')
  const text = 'Нужен фотограф на «Встреча выпускников ' + randomUUID().slice(0, 8) + '»'
  const received = async () => {
    const state = (await (await request.get('/api/state')).json()) as State
    return state.tasks.filter((task) => task.notes === text).map((task) => task.source)
  }
  await expect(page.getByRole('textbox')).toBeVisible()
  await context.setOffline(true)
  await page.getByRole('textbox').fill(text)
  await page.getByRole('button', { name: 'Отправить заявку' }).click()
  await expect(page.getByText(/В очереди/)).toBeVisible()

  // An inert page on this origin receives the worker's postMessage but has
  // no app code, connectivity listener or timer that could submit the form.
  await page.goto('/manifest.webmanifest')
  await expect(page.locator('script')).toHaveCount(0)
  expect(await received()).toEqual([])
  const origin = await page.evaluate(() => {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'kadr-synced') document.documentElement.dataset.workerSync = 'done'
    })
    return location.origin
  })
  await context.setOffline(false)
  await cdp.send('ServiceWorker.dispatchSyncEvent', { origin, registrationId, tag: 'kadr-sync', lastChance: false })
  await expect(page.locator('html')).toHaveAttribute('data-worker-sync', 'done')
  await expect.poll(received).toEqual(['request'])
})
