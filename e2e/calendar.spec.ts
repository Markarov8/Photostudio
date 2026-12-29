import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import type { State, Task } from '../src/model'

const btn = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true })
const cell = (page: Page, date: string) => page.locator('.calCell[data-calendar-day="' + date + '"]')
const chip = (page: Page, task: Task) => page.locator('.calChip[data-task-id="' + task.id + '"]')

async function create(
  client: APIRequestContext,
  date: string,
  time: string,
  endDate: string,
  notes: string,
): Promise<Task> {
  const response = await client.post('/api/tasks', {
    data: {
      title: 'Календарь ' + randomUUID().slice(-8),
      location: 'Павильон',
      customer: 'Иван',
      contact: 'test@example.com',
      notes,
      photo: true,
      video: false,
      date,
      time,
      endDate,
    },
  })
  expect(response.ok()).toBe(true)
  return response.json()
}
async function schedule(client: APIRequestContext, id: number) {
  const response = await client.get('/api/state')
  expect(response.ok()).toBe(true)
  const state: State = await response.json()
  const a = state.tasks.find((a) => a.id === id)!
  return [a.date, a.time, a.endDate, a.notes]
}
async function open(page: Page, date: string) {
  await page.goto('/')
  if (page.viewportSize()!.width <= 1040) await btn(page, 'Меню').click()
  await btn(page.locator('nav'), 'Календарь').click()
  await page.locator('.dateButton').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input.dmyDate').fill(date.split('-').reverse().join('.'))
  await btn(dialog, 'Готово').click()
  await expect(cell(page, date).locator('.calDate')).toHaveAttribute('aria-pressed', 'true')
}

test('the sidebar wheel moves one visible week in either direction and its dates select the correct day', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 890 })
  await page.goto('/')
  const grid = page.locator('.miniViewport')
  const first = async () =>
    grid.evaluate((el) =>
      document
        .elementFromPoint(el.getBoundingClientRect().x + 14, el.getBoundingClientRect().y + 14)
        ?.closest('button')
        ?.getAttribute('data-calendar-day'),
    )
  await expect(grid).toBeVisible()
  await expect.poll(first).toMatch(/^\d{4}-\d\d-\d\d$/)
  const before = (await first())!
  const after = new Date(Date.parse(before) + 7 * 86400000).toISOString().slice(0, 10)
  await grid.hover()
  await page.mouse.wheel(0, 120)
  await expect.poll(first).toBe(after)
  await page.mouse.wheel(0, -120)
  await expect.poll(first).toBe(before)
  await btn(grid, before.split('-').reverse().join('.')).click()
  await expect(page.locator('.dateButton')).toHaveClass(/active/)
  await expect(btn(grid, before.split('-').reverse().join('.'))).toHaveAttribute('aria-pressed', 'true')
})

test('dragging a continued month bar preserves the grabbed day, duration, and all dates in the agenda', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1420, height: 960 })
  await request.get('/api/state')
  // Saturday through Tuesday, two segments. Grab Monday, not the start.
  const task = await create(request, '2034-05-06', '09:05', '2034-05-09', '13:25')
  await open(page, '2034-05-08')
  const bars = chip(page, task)
  await expect(bars).toHaveCount(2)
  const continuation = bars.last()
  await expect(continuation).toHaveClass(/continued/)
  await continuation.dragTo(cell(page, '2034-05-11'), {
    sourcePosition: { x: 20, y: 12 },
    targetPosition: { x: 20, y: 80 },
  })
  await expect.poll(() => schedule(request, task.id)).toEqual(['2034-05-09', '09:05', '2034-05-12', '13:25'])
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(bars).toHaveCount(1)
  await expect(page.getByRole('article').filter({ hasText: task.title })).toHaveCount(0)
  await cell(page, '2034-05-11')
    .locator('.calDate')
    .click({ position: { x: 12, y: 10 } })
  await expect(page.getByRole('article').filter({ hasText: task.title })).toHaveCount(1)
  await bars.click()
  await expect(page.getByRole('dialog').getByRole('heading', { name: task.title })).toBeVisible()
})

test('week drag changes day and time, works offline and reaches another session after reconnect', async ({
  page,
  request,
  context,
}) => {
  await page.setViewportSize({ width: 1420, height: 960 })
  await request.get('/api/state')
  const task = await create(request, '2034-05-16', '09:00', '', '10:30')
  const saved = () => schedule(request, task.id)
  await open(page, task.date)
  await btn(page, 'Неделя').click()
  const bar = chip(page, task)
  await expect(bar).toHaveClass(/timed/)
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await context.setOffline(true)
  await expect(page.locator('.syncBar')).toContainText('Нет связи')
  const from = (await bar.boundingBox())!
  const day = page.locator('[data-timed][data-calendar-day="2034-05-17"]')
  const to = (await day.boundingBox())!
  await page.mouse.move(from.x + 10, from.y + 12)
  await page.mouse.down()
  await page.mouse.move(to.x + 20, from.y + 12 + to.height * (75 / 1440), { steps: 6 })
  await expect(page.locator('.calDropTime')).toHaveText('10:15')
  await page.mouse.up()
  await expect(day.locator('.calChip').filter({ hasText: task.title })).toContainText('10:15')
  expect(await saved()).toEqual(['2034-05-16', '09:00', '', '10:30'])
  await context.setOffline(false)
  await expect.poll(saved, { timeout: 10000 }).toEqual(['2034-05-17', '10:15', '', '10:30'])
  await bar.press('Alt+ArrowDown')
  await expect.poll(saved).toEqual(['2034-05-17', '10:30', '', '10:30'])
})

test.describe('phone calendar', () => {
  test.use({ viewport: { width: 375, height: 840 }, hasTouch: true })
  test('a touch gesture schedules an undated task and the week stays within the viewport', async ({
    page,
    request,
    context,
  }) => {
    await request.get('/api/state')
    const task = await create(request, '', '08:20', '', '')
    await open(page, '2034-05-01')
    await page.locator('.calUnscheduled summary').click()
    const bar = chip(page, task)
    await bar.scrollIntoViewIfNeeded()
    const start = (await bar.boundingBox())!
    const dest = (await cell(page, '2034-05-04').boundingBox())!
    const client = await context.newCDPSession(page)
    const touch = { x: start.x + 20, y: start.y + 10 }
    const target = { x: dest.x + 14, y: dest.y + 22 }
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] })
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [target] })
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect.poll(() => schedule(request, task.id)).toEqual(['2034-05-04', '08:20', '', ''])
    await expect(page.locator('.calMonth').locator('[data-task-id="' + task.id + '"]')).toBeVisible()
    await btn(page, 'Неделя').click()
    await expect(page.locator('.calTimeline')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  })
})
