import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type Page, type Locator } from '@playwright/test'
import type { State, Task } from '../src/model'

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const card = (page: Page, title: string) => page.locator('article').filter({ hasText: title })
const pins = (page: Page, title: string) => button(page.locator('.pins'), title)
const synced = { timeout: 12000 }

// The request fixture has a separate cookie jar and stays online when the
// browser context is disconnected. Never infer delivery from optimistic UI.
async function state(request: APIRequestContext): Promise<State> {
  const response = await request.get('/api/state')
  expect(response.ok()).toBe(true)
  return response.json()
}

async function matching(request: APIRequestContext, title: string) {
  return (await state(request)).tasks.filter(task => task.title === title)
}

async function disconnect(page: Page, route: '/' | '/request' = '/') {
  await page.goto(route)
  const ready = route === '/' ? page.locator('.create') : page.getByRole('textbox')
  await expect(ready).toBeVisible()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, { timeout: 10000 })
  await page.context().setOffline(true)
  const document = await page.reload()
  expect(document?.fromServiceWorker()).toBe(true)
  await expect(ready).toBeVisible()
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  const endpoint = route === '/' ? '/api/state' : '/api/intake'
  expect(await page.evaluate(async url => {
    try { return (await fetch(url, { cache: 'no-store' })).ok } catch { return false }
  }, endpoint)).toBe(false)
  if (route === '/') await expect(page.getByText(/Нет связи/).first()).toBeVisible()
}

async function editLocation(page: Page, location: string) {
  const d = dialog(page)
  await button(d, 'Изменить').click()
  await d.getByLabel('Место').fill(location)
  await button(d, 'Сохранить').click()
  await expect(d.locator('dl')).toContainText(location)
}

test('offline reload, local parsing, edits, assignment and pin sync exactly once with the real task ID', async ({ page, request, browser }) => {
  const title = 'Студенческий форум ' + randomUUID().slice(0, 8)
  const location = 'Корпус Б, аудитория 405'
  const director = await state(request)
  const photographer = director.users.find(user => user.login === 'ilya')!
  await disconnect(page)

  await page.locator('.create').click()
  const d = dialog(page)
  await button(d, 'Из текста').click()
  await d.getByLabel('Описание').fill('12 мая 2030 в 11:30 в ауд. 201 состоится «' + title + '». Нужен фотограф. Заказчик: Анна Иванова, anna@example.org.')
  await button(d, 'Заполнить карточку').click()
  await expect(d.getByLabel('Название')).toHaveValue(title)
  await expect(d.getByLabel('Дата')).toHaveValue('2030-05-12')
  await expect(d.getByLabel('Время')).toHaveValue('11:30')
  await expect(d.getByLabel('Место')).toHaveValue('ауд. 201')
  await expect(button(d, 'Видео')).toHaveAttribute('aria-pressed', 'false')
  await button(d, 'Создать съёмку').click()
  await expect(d.getByRole('heading', { name: title })).toBeVisible()
  await expect(d).toHaveAccessibleName('Съёмка · На устройстве')
  await editLocation(page, location)
  await d.getByLabel('Назначить · Фото').selectOption({ label: photographer.name })
  await expect(d.locator('.slot')).toContainText(photographer.name)
  await button(d, 'Закрепить').click()
  await expect(button(d, 'Открепить')).toBeVisible()
  await button(d, 'Закрыть').click()
  await expect(pins(page, title)).toBeVisible()
  await expect(button(page, 'Открыть очередь')).toBeVisible()

  // A second offline boot must replay pending changes locally as well.
  await page.reload()
  await expect(card(page, title)).toContainText(location)
  await pins(page, title).click()
  await expect(d.locator('.slot')).toContainText(photographer.name)
  await expect(button(d, 'Открепить')).toBeVisible()
  await button(d, 'Закрыть').click()
  expect(await matching(request, title)).toEqual([])

  await page.context().setOffline(false)
  await expect.poll(async () => {
    const remote = await state(request)
    return remote.tasks.filter(task => task.title === title).map(task => ({
      location: task.location, photoIds: task.photoIds, pinned: remote.pins.includes(task.id)
    }))
  }, synced).toEqual([{ location, photoIds: [photographer.id], pinned: true }])
  const [saved] = await matching(request, title)
  expect(saved.id).toBeGreaterThan(0)
  expect(saved).toMatchObject({ date: '2030-05-12', time: '11:30', contact: 'anna@example.org', source: 'staff' })
  await expect(button(page, 'Открыть очередь')).toHaveCount(0, synced)
  await pins(page, title).click()
  await expect(d).toHaveAccessibleName('Съёмка #' + saved.id)
  await button(d, 'Закрыть').click()

  const other = await browser.newPage()
  try {
    const switched = await other.request.post('/api/demo', { data: { id: photographer.id } })
    expect(switched.ok()).toBe(true)
    await other.goto('/')
    await expect(button(other, 'Профиль')).toContainText(photographer.name)
    await button(other, 'Мои съёмки').click()
    await expect(card(other, title)).toContainText(location)
    await expect(pins(other, title)).toHaveCount(0)
  } finally {
    await other.close()
  }
  // A fresh page finds the same server ID and no remaining client placeholder.
  await page.reload()
  await expect(card(page, title)).toHaveCount(1)
  await pins(page, title).click()
  await expect(d).toHaveAccessibleName('Съёмка #' + saved.id)
  expect(await matching(request, title)).toEqual([saved])
  await button(d, 'Открепить').click()
  await expect(button(d, 'Закрепить')).toBeVisible()
})

test('anonymous phone submits a queued request automatically without ever opening staff data', async ({ page, request }) => {
  const title = 'Круглый стол ' + randomUUID().slice(0, 8)
  const text = 'Нужен видеограф на «' + title + '» 18 июня 2030 в 12:00, актовый зал. Заказчик: Деканат, staff@example.org'
  await state(request)
  await page.setViewportSize({ width: 375, height: 720 })
  const privateRequests: string[] = []
  page.on('request', req => {
    const path = new URL(req.url()).pathname
    if (path === '/api/state' || path === '/api/events') privateRequests.push(path)
  })
  await disconnect(page, '/request')
  await page.getByRole('textbox').fill(text)
  await button(page, 'Отправить заявку').click()
  await expect(page.getByText(/В очереди/).first()).toBeVisible()
  await expect(page.getByText(/Заявка отправлена/)).toHaveCount(0)
  expect(await matching(request, title)).toHaveLength(0)
  await page.context().setOffline(false)
  await expect(page.getByText(/Заявка отправлена/)).toBeVisible(synced)
  const tasks = await matching(request, title)
  expect(tasks).toHaveLength(1)
  expect(tasks[0]).toMatchObject({
    source: 'request', createdBy: null, notes: text, photo: false, video: true,
    date: '2030-06-18', time: '12:00', customer: 'Деканат', contact: 'staff@example.org'
  })
  await page.reload()
  await expect(page.getByRole('textbox')).toBeVisible()
  await expect(page.locator('article')).toHaveCount(0)
  expect(privateRequests).toEqual([])
  expect((await page.context().cookies()).some(cookie => cookie.name === 'kadr_demo')).toBe(false)
  expect(await matching(request, title)).toEqual(tasks)
})

test('concurrent edit pauses sync until the user explicitly accepts the server version', async ({ page, request, browser }) => {
  const title = 'Встреча кафедры ' + randomUUID().slice(0, 8)
  await state(request)
  const created = await request.post('/api/tasks', { data: {
    title, date: '2030-03-10', time: '15:00', location: 'Кабинет 100',
    customer: 'Кафедра', contact: 'department@example.org',
    photo: true, video: false, kind: 'report', notes: ''
  } })
  expect(created.ok()).toBe(true)
  const initial = await created.json() as Task
  await disconnect(page)
  await button(card(page, title), title).click()
  await editLocation(page, 'Кабинет 200')
  await button(dialog(page), 'Закрыть').click()
  await expect(card(page, title)).toContainText('Кабинет 200')
  expect(await matching(request, title)).toEqual([initial])

  const online = await browser.newPage()
  try {
    await online.goto('/')
    await button(card(online, title), title).click()
    await editLocation(online, 'Кабинет 300')
  } finally {
    await online.close()
  }
  const [winner] = await matching(request, title)
  expect(winner.location).toBe('Кабинет 300')
  expect(winner.updatedAt).not.toBe(initial.updatedAt)

  await page.context().setOffline(false)
  await expect(page.getByText(/Конфликт/).first()).toBeVisible(synced)
  await button(page, 'Открыть очередь').click()
  const discard = button(page, 'Оставить серверную версию')
  await expect(discard).toBeVisible()
  expect(await matching(request, title)).toEqual([winner])
  async function respond(accept: boolean) {
    const confirmed = page.waitForEvent('dialog').then(async prompt => {
      const type = prompt.type()
      if (accept) await prompt.accept()
      else await prompt.dismiss()
      return type
    })
    await discard.click()
    expect(await confirmed).toBe('confirm')
  }
  await respond(false)
  await expect(discard).toBeVisible()
  await respond(true)
  await expect(discard).toHaveCount(0)
  await expect(card(page, title)).toContainText('Кабинет 300')
  await page.reload()
  await expect(card(page, title)).toContainText('Кабинет 300')
  await expect(button(page, 'Открыть очередь')).toHaveCount(0)
  expect(await matching(request, title)).toEqual([winner])
})
