import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import type { State, Task, User } from '../src/model'

// The request fixture has a separate cookie jar. New tasks can arrive while a
// member's tab stays open, without reloading it or touching its session.
async function studio(request: APIRequestContext) {
  const initial = await request.get('/api/state')
  expect(initial.ok()).toBe(true)
  const { me, users } = (await initial.json()) as State
  expect(me.director).toBe(true)
  const team = Object.fromEntries(users.map((user) => [user.login, user]))
  async function create(photo: boolean, video: boolean): Promise<Task> {
    const response = await request.post('/api/tasks', {
      data: {
        title: 'Вручение дипломов ' + randomUUID().slice(0, 8),
        date: '2090-05-10',
        time: '09:00',
        photo,
        video,
        location: 'Актовый зал',
        customer: 'Деканат',
        contact: 'faculty@example.org',
        kind: 'report',
        notes: '',
      },
    })
    expect(response.ok()).toBe(true)
    return response.json()
  }
  return { team, create }
}

async function switchTo(page: Page, user: User) {
  const account = page.getByRole('button', { name: 'Профиль', exact: true })
  await account.click()
  const profile = page.getByRole('dialog', { name: 'Профиль' })
  await profile.getByRole('combobox', { name: /Сменить сотрудника/ }).selectOption(String(user.id))
  await expect(profile).not.toBeVisible()
  await expect(account).toContainText(user.name)
}

async function alerts(page: Page) {
  await page.getByRole('button', { name: 'Уведомления', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Уведомления' })
  await expect(panel).toBeVisible()
  return panel
}

async function details(page: Page, task: Task) {
  const panel = page.getByRole('dialog', { name: 'Съёмка #' + task.id, exact: true })
  await expect(panel.getByRole('heading', { name: task.title })).toBeVisible()
  const slot = (name: string) => panel.locator('.slot').filter({ has: page.getByText(name, { exact: true }) })
  return {
    panel,
    photo: slot('Фото'),
    video: slot('Видео'),
    close: () => panel.getByRole('button', { name: 'Закрыть' }).click(),
  }
}

test('an idle photographer receives only matching alerts and pinned tasks survive reading and reload', async ({
  request,
  page,
}) => {
  const { team, create } = await studio(request)
  const connected = () =>
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/events') &&
        response.ok() &&
        response.headers()['content-type']?.includes('text/event-stream'),
      { timeout: 5000 },
    )
  const directorStream = connected()
  await page.goto('/')
  await directorStream
  const photographerStream = connected()
  await switchTo(page, team.ilya)
  await photographerStream
  const panel = await alerts(page)
  const movie = await create(false, true)
  const still = await create(true, false)
  const entry = panel.locator('.alertRow').filter({ hasText: still.title })
  // The connected tab's full polling interval is 30 seconds. An open
  // notification panel should refresh directly from the server signal.
  await expect(entry).toBeVisible({ timeout: 4000 })
  await expect(entry).toHaveClass(/unread/)
  await expect(entry).toContainText('Новая съёмка')
  await expect(panel.getByText(movie.title, { exact: true })).toHaveCount(0)

  const read = page.waitForResponse((response) => response.url().endsWith('/api/read'))
  await entry.click()
  expect((await read).ok()).toBe(true)
  const shoot = await details(page, still)
  await shoot.panel.getByRole('button', { name: 'Закрепить', exact: true }).click()
  await shoot.panel.getByRole('button', { name: 'Закрепить у себя' }).click()
  const unpin = shoot.panel.getByRole('button', { name: 'Открепить', exact: true })
  await expect(unpin).toBeVisible()
  await shoot.close()

  await page.reload()
  const strip = page.locator('.pins').getByRole('button', { name: still.title, exact: true })
  await expect(strip).toBeVisible()
  await switchTo(page, team.maria)
  await expect(strip).toHaveCount(0)
  await switchTo(page, team.ilya)
  await expect(strip).toBeVisible()
  await alerts(page)
  await expect(entry).toBeVisible()
  await expect(entry).not.toHaveClass(/unread/)
  const pinned = panel.getByRole('button', { name: still.title, exact: true })
  await expect(pinned).toBeVisible()
  await pinned.click()
  await unpin.click()
  await shoot.panel.getByRole('button', { name: 'Открепить у себя' }).click()
  await expect(shoot.panel.getByRole('button', { name: 'Закрепить', exact: true })).toBeVisible()
  await shoot.close()
  await page.reload()
  await alerts(page)
  await expect(pinned).toHaveCount(0)
  await expect(entry).toBeVisible()
  await panel.getByRole('button', { name: 'Закрыть' }).click()
  await expect(strip).toHaveCount(0)
})

test('a videographer receives alerts by polling if a proxy blocks the event stream', async ({ request, page }) => {
  const { team, create } = await studio(request)
  let blocked = 0
  await page.route('**/api/events', (route) => {
    blocked++
    return route.abort('connectionfailed')
  })
  await page.goto('/')
  await switchTo(page, team.alex)
  const panel = await alerts(page)
  const still = await create(true, false)
  const movie = await create(false, true)
  await expect(panel.getByText(movie.title, { exact: true })).toBeVisible({ timeout: 12000 })
  expect(blocked).toBeGreaterThan(0)
  await expect(panel.getByText(still.title, { exact: true })).toHaveCount(0)
})

test('dual-role staff choose a role, a second photographer joins and only the final release reopens coverage', async ({
  request,
  page,
}) => {
  const { team, create } = await studio(request)
  const task = await create(true, true)
  const card = page.getByRole('article').filter({ hasText: task.title })
  const open = () => card.getByRole('button', { name: task.title, exact: true }).click()
  const claim = card.getByRole('button', { name: 'Взять', exact: true })
  await page.goto('/')
  await switchTo(page, team.dan)
  await claim.click()
  const { photo, video, panel, close } = await details(page, task)
  await expect(video.getByRole('button', { name: 'Взять съёмку' })).toBeVisible()
  await photo.getByRole('button', { name: 'Взять съёмку' }).click()
  await expect(photo.locator('span.grow').filter({ hasText: team.dan.name })).toHaveCount(1)
  await expect(video).toContainText('Не назначен')
  await close()
  await expect(card).toContainText('Нужен видеограф')

  await switchTo(page, team.maria)
  await open()
  await expect(video).toContainText('Нужна другая специальность')
  await expect(video.getByRole('button',{name:'Взять съёмку'})).toBeVisible()
  await photo.getByRole('button', { name: 'Присоединиться' }).click()
  await expect(photo.locator('span.grow').filter({ hasText: team.dan.name })).toHaveCount(1)
  await expect(photo.locator('span.grow').filter({ hasText: team.maria.name })).toHaveCount(1)
  await expect(photo.getByRole('button', { name: 'Отказаться' })).toHaveCount(1)
  await close()

  await switchTo(page, team.ilya)
  await open()
  await expect(photo.locator('span.grow').filter({ hasText: team.maria.name })).toHaveCount(1)
  await expect(photo.getByRole('button', { name: 'Присоединиться' })).toBeVisible()
  await expect(photo.getByRole('button', { name: 'Снять' })).toHaveCount(2)
  await close()

  await switchTo(page, team.alex)
  await claim.click()
  await expect(card).toContainText(team.alex.name.split(' ')[0])
  await open()
  await expect(video.locator('span.grow').filter({ hasText: team.alex.name })).toHaveCount(1)
  await expect(panel.locator('.stage')).toHaveText('Запланировано')
  await close()

  await switchTo(page, team.dan)
  await open()
  await photo.getByRole('button', { name: 'Отказаться' }).click()
  await expect(photo.locator('span.grow').filter({ hasText: team.dan.name })).toHaveCount(0)
  await expect(photo.locator('span.grow').filter({ hasText: team.maria.name })).toHaveCount(1)
  await expect(panel.locator('.stage')).toHaveText('Запланировано')
  await close()

  await switchTo(page, team.maria)
  await open()
  await photo.getByRole('button', { name: 'Отказаться' }).click()
  await expect(photo).toContainText('Не назначен')
  await expect(video.locator('span.grow').filter({ hasText: team.alex.name })).toHaveCount(1)
  await expect(panel.locator('.stage')).toHaveText('Нужен сотрудник')
  await close()
  await expect(card).toContainText('Нужен фотограф')

  const current = (await (await request.get('/api/state')).json()) as State
  const saved = current.tasks.find((item) => item.id === task.id)
  expect(saved?.photoIds).toEqual([])
  expect(saved?.videoIds).toEqual([team.alex.id])
  expect(current.notifications.filter((n) => n.taskId === task.id && n.kind === 'available')).toHaveLength(1)
})
