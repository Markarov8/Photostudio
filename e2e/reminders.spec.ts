import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type Page, type Locator } from '@playwright/test'
import type { State, Task, User } from '../src/model'

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true })
const state = async (client: APIRequestContext): Promise<State> => {
  const response = await client.get('/api/state')
  expect(response.ok()).toBe(true)
  return response.json()
}

async function setup(request: APIRequestContext, page: Page) {
  expect((await state(request)).me.director).toBe(true)
  const suffix = randomUUID().slice(0, 10)
  const created = await request.post('/api/users', {
    data: {
      login: 'alerts-' + suffix,
      name: 'Фотограф ' + suffix,
      password: randomUUID(),
      director: false,
      photo: true,
      video: false,
    },
  })
  expect(created.ok()).toBe(true)
  const user: User = await created.json()
  const session = await page.request.post('/api/demo', { data: { id: user.id } })
  expect(session.ok()).toBe(true)
  const create = async (): Promise<Task> => {
    const result = await request.post('/api/tasks', {
      data: {
        title: 'Слет ' + suffix,
        date: '2090-05-01',
        time: '15:30',
        location: 'Лаборатория',
        customer: 'Ирина',
        contact: 'studio@example.org',
        notes: '',
        photo: true,
        video: false,
      },
    })
    expect(result.ok()).toBe(true)
    return result.json()
  }
  return { user, create }
}

test('custom defaults and alert types persist and filter the real inbox independently', async ({
  request,
  page,
}) => {
  const { user, create } = await setup(request, page)
  await page.goto('/')
  await expect(button(page, 'Профиль')).toContainText(user.name)
  await button(page, 'Настройки').click()
  await button(page.getByRole('dialog'), 'Уведомления').click()
  const panel = page.getByRole('dialog')
  const schedule = panel.locator('.reminder-panel').filter({ hasText: 'Напоминания по умолчанию' })
  await schedule.locator('summary').click()
  await button(schedule, 'Без напоминаний').click()
  await expect(button(schedule, '1 ч')).toHaveAttribute('aria-pressed', 'false')
  await schedule.getByLabel('Свой интервал').fill('3')
  await schedule.getByLabel('Единица времени').selectOption('60')
  await button(schedule, 'Добавить напоминание').click()
  await expect(button(schedule, '3 ч')).toHaveAttribute('aria-pressed', 'true')
  await button(schedule, 'В начале').click()
  await expect(button(schedule, 'В начале')).toHaveAttribute('aria-pressed', 'true')
  await schedule.getByLabel('Свой интервал').fill('3')
  await expect(button(schedule, 'Добавить напоминание')).toBeDisabled()

  const types = panel.locator('.reminder-panel').filter({ hasText: 'Типы уведомлений' })
  await types.locator('summary').click()
  const created = types.getByRole('switch', { name: 'Новая съёмка' })
  await created.click()
  await expect(created).toHaveAttribute('aria-checked', 'false')
  await expect(types.getByRole('switch', { name: 'Перенос съёмки' })).toHaveAttribute('aria-checked', 'true')
  await page.reload()
  await button(page, 'Настройки').click()
  await button(page.getByRole('dialog'), 'Уведомления').click()
  await expect(schedule.locator('summary')).toContainText('3 ч, В начале')
  await types.locator('summary').click()
  await expect(created).toHaveAttribute('aria-checked', 'false')
  await button(panel, 'Закрыть').click()

  const task = await create()
  const moved = await request.post('/api/tasks/' + task.id, { data: { updatedAt: task.updatedAt, time: '18:00' } })
  expect(moved.ok()).toBe(true)
  await button(page, 'Уведомления').click()
  const matches = panel.locator('.alertRow').filter({ hasText: task.title })
  await expect(matches).toHaveCount(1)
  await expect(matches).toContainText('Перенос съёмки')
  const personal = await state(page.request)
  expect(personal.preferences.reminderMinutes).toEqual([180, 0])
  expect(personal.preferences.mutedKinds).toEqual(['new'])
  expect((await state(request)).preferences.mutedKinds).toEqual([])
})

test('a personal override on a phone can be silenced, edited offline and reset to the account default', async ({
  page,
  request,
  context,
}) => {
  const { user, create } = await setup(request, page)
  const task = await create()
  // This separate API session stays online while the phone is disconnected.
  expect((await request.post('/api/demo', { data: { id: user.id } })).ok()).toBe(true)
  const remote = async () => (await state(request)).taskReminders[task.id]
  const url = '/?task=' + task.id
  await page.setViewportSize({ width: 353, height: 740 })
  await page.goto(url)
  const panel = page.getByRole('dialog').locator('.reminder-panel')
  const heading = panel.locator('summary')
  await expect(heading).toContainText('По умолчанию')
  await heading.click()
  await button(panel, 'Без напоминаний').click()
  await expect(heading).toContainText('Без напоминаний')
  await expect.poll(remote).toEqual([])
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await page.reload()
  await page.goto(url)
  await expect(heading).toContainText('Без напоминаний')
  await heading.click()
  await panel.getByLabel('Свой интервал').fill('23')
  await button(panel, 'Добавить напоминание').click()
  await expect(button(panel, '23 мин')).toHaveAttribute('aria-pressed', 'true')
  await button(panel, '5 мин').click()
  await expect(heading).toContainText('23 мин, 5 мин')
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(await remote()).toEqual([])
  await context.setOffline(false)
  await expect.poll(remote, { timeout: 12000 }).toEqual([23, 5])
  await button(panel, 'Как в настройках').click()
  await expect(heading).toContainText('По умолчанию')
  await expect.poll(remote).toBeUndefined()
  await page.goto(url)
  await expect(heading).toContainText('1 дн., 1 ч')
})
