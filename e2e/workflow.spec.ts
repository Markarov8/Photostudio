import { expect, test, type Page, type Locator, type APIRequestContext } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import type { State, Task } from '../src/model'

const btn = (o: Page | Locator, name: string) => o.getByRole('button', { name, exact: true })
async function state(client: APIRequestContext): Promise<State> {
  const res = await client.get('/api/state')
  expect(res.ok()).toBe(true)
  return res.json()
}
async function post(client: APIRequestContext, path: string, data: object) {
  const res = await client.post('/api/' + path, { data })
  expect(res.ok(), path).toBe(true)
  return res.json()
}
async function seed(client: APIRequestContext): Promise<Task> {
  await state(client)
  return post(client, 'tasks', {
    title: 'Семинар ' + randomUUID().slice(-8),
    date: '2093-01-03',
    time: '09:45',
    photo: true,
    video: false,
    location: '',
    notes: '',
    customer: '',
    contact: '',
  })
}

test('board changes status at start, supports assignments, reopening and completion', async ({
  page,
  request,
}) => {
  const task = await seed(request)
  await page.goto('/')
  const panel = page.getByRole('dialog')
  const board = page.locator('.columns')
  const card = board.getByRole('article').filter({ hasText: task.title })
  const column = (stage: string) => board.locator('[data-stage=' + stage + ']')
  const move = async (stage: string) => card.locator('h3 button').dragTo(column(stage).locator('header'))
  await page.getByRole('searchbox').fill(task.title)
  await move('shooting')
  await expect(page.getByRole('status')).toContainText('Этап сменится автоматически')
  await expect(column('free')).toContainText(task.title)
  await expect(btn(card, 'Готово')).toHaveCount(0)
  await move('busy')
  await panel.getByLabel('Назначить · Фото').selectOption({ label: 'Илья Смирнов' })
  await expect(panel.locator('.stage')).toHaveText('Запланировано')
  await btn(panel, 'Закрыть').click()
  await expect(column('busy')).toContainText(task.title)
  await btn(card, 'Готово').click()
  await expect(card).toHaveClass(/faded/)
  const saved = (await state(request)).tasks.find((a) => a.id === task.id)!
  expect(saved.status).toBe('done')
  expect(saved.missing).toContain('location')
  await post(request, 'tasks/' + saved.id, { updatedAt: saved.updatedAt, status: 'open', date: '2021-01-03' })
  await expect(column('shooting')).toContainText(task.title)
  await btn(card, 'Готово').click()
  await expect(card).toHaveClass(/faded/)
  await btn(page, 'История').click()
  await expect(btn(page, task.title)).toBeVisible()
})

test('personal order survives login on another device, brand opens home, next shoot opens even on Team', async ({
  page,
  request,
}) => {
  const original = await state(request)
  const user = await post(request, 'users', {
    name: 'Тест навигации',
    login: 'nav-' + randomUUID().slice(-8),
    password: randomUUID(),
    director: false,
    photo: true,
    video: false,
  })
  await post(page.request, 'demo', { id: user.id })
  await page.goto('/')
  const nav = page.locator('nav')
  await btn(nav, 'Календарь').dragTo(btn(nav, 'Все съёмки'))
  await expect(nav.getByRole('button').first()).toHaveText('Календарь')
  await btn(page, 'Настройки').click()
  const d = page.getByRole('dialog')
  await btn(d,'Основные').click()
  const home = d.getByLabel('Главная вкладка')
  await home.selectOption('mine')
  await expect(home).toHaveValue('mine')
  await btn(d, 'Закрыть').click()
  await btn(nav, 'Команда').click()
  const title = await page.locator('.nextShoot strong').innerText()
  await page.locator('.nextShoot').click()
  await expect(d.getByRole('heading', { name: title, exact: true })).toBeVisible()
  await btn(d, 'Закрыть').click()
  await btn(page, 'Фотостудия').click()
  await expect(page.locator('h1')).toHaveText('Мои съёмки')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('Мои съёмки')
  expect((await state(request)).preferences).toEqual(original.preferences)
  await post(request, 'demo', { id: user.id })
  expect((await state(request)).preferences).toMatchObject({
    home: 'mine',
    order: ['calendar', 'board', 'mine', 'history', 'team'],
  })
})

test('non-author manages dates, shared classes, mixed contacts, archives, comments and cancellation', async ({
  page,
  request,
}) => {
  const task = await seed(request)
  await post(page.request, 'demo', { id: 4 })
  await page.goto('/')
  const card = page.getByRole('article').filter({ hasText: task.title })
  const d = page.getByRole('dialog')
  const close = () => btn(d, 'Закрыть').click()
  const saved = async () => (await state(request)).tasks.find((a) => a.id === task.id)!
  await page.getByRole('searchbox').fill(task.title)
  await btn(card, 'Закрепить').click()
  await btn(card, 'Закрепить для всех').click()
  await expect(page.locator('.pins')).toContainText(task.title)
  expect((await saved()).globalPin).toBe(true)
  await btn(card, task.title).click()
  await btn(d, 'Изменить').click()
  await d.getByLabel('Несколько дней').check()
  await d.getByLabel('Дата окончания',{exact:true}).fill('02.01.2093')
  await expect(d).toContainText('Последняя дата не может быть раньше первой')
  await d.getByLabel('Дата окончания',{exact:true}).fill('05.01.2093')
  await d.getByPlaceholder('Уточнения по мероприятию').fill('Окончание в 15:00')
  const contact = 'anna@uni.test, +7 (999) 111-22-33, 44-50 доб. 7'
  await d.getByLabel('Контакты', { exact: true }).fill(contact)
  await btn(d, 'Новый класс').click()
  const group = 'Кафедра ' + randomUUID().slice(-6)
  await d.getByLabel('Название класса').fill(group)
  await btn(d, 'Цвет 3').click()
  await btn(d, 'Сохранить класс').click()
  await expect(d.getByLabel('Класс', { exact: true }).locator('option:checked')).toHaveText(group)
  await btn(d, 'Изменить класс').click()
  await d.getByLabel('Название класса').fill(group + ' 2')
  await btn(d, 'Сохранить класс').click()
  await expect(d.getByLabel('Класс', { exact: true }).locator('option:checked')).toHaveText(group + ' 2')
  await btn(d, 'Сохранить').click()
  for (const part of contact.split(', ')) await expect(d.locator('.contactStack')).toContainText(part)
  const archives = ['example.org/shoot', 'D:\\Общий архив\\Семинар', 'javascript:alert(42)']
  for (const entry of archives) {
    await btn(d, 'Добавить ссылку на архив').click()
    await d.getByLabel('Ссылка на архив').fill(entry)
    await btn(d, 'Сохранить').click()
    await expect(d.locator('.archiveRow').last()).toContainText(entry)
  }
  await expect(d.locator('a[href^="https:"]')).toHaveCount(1)
  await expect(d.locator('a[href^="https:"]')).toHaveAttribute('href', 'https://example.org/shoot')
  await d.getByLabel('Комментарий', { exact: true }).fill('Готово <b>проверить</b>')
  await btn(d, 'Отправить комментарий').click()
  await expect(d.locator('.comment')).toContainText('Готово <b>проверить</b>')
  await close()
  await expect(card.locator('.archiveIsland')).toContainText('3')
  await card.locator('.archiveIsland').click()
  await btn(d, 'Отменить съёмку').click()
  await btn(d, 'Нет').click()
  await btn(d, 'Отменить съёмку').click()
  await btn(d, 'Да, отменить').click()
  await expect(d.locator('.stage')).toHaveText('Отменено')
  await close()
  await expect(card).toHaveClass(/faded/)
  await expect(card).toContainText('Отменено')
  const final = await saved()
  expect(final).toMatchObject({ status: 'cancelled', archives, endDate: '2093-01-05', notes:'Окончание в 15:00', contact })
  expect(final.comments[0]).toMatchObject({ authorId: 4, text: 'Готово <b>проверить</b>' })
  expect((await state(request)).classes.find((c) => c.id === final.classId)?.name).toBe(group + ' 2')
  await btn(card, task.title).click()
  await btn(d, 'Вернуть в работу').click()
  await expect(d.locator('.stage')).toHaveText('Нужен сотрудник')
  await close()
  await expect(card).not.toHaveClass(/faded/)
  await btn(card, 'Открепить').click()
  await btn(card, 'Открепить у всех').click()
  await expect(page.locator('.pins button').filter({ hasText: task.title })).toHaveCount(0)
  expect((await saved()).globalPin).toBe(false)
})

test('team labels can be changed without changing who may shoot', async ({ page, request }) => {
  const before = await state(request)
  await page.goto('/')
  try {
    await btn(page, 'Команда').click()
    await btn(page, 'Названия ролей').click()
    const d = page.getByRole('dialog')
    await d.getByLabel('Фотограф', { exact: true }).fill('Фотокорреспондент')
    await btn(d, 'Сохранить').click()
    await expect(d).not.toBeVisible()
    await page.reload()
    await btn(page, 'Команда').click()
    await expect(page.getByRole('article').filter({ hasText: 'Мария Волкова' })).toContainText('Фотокорреспондент')
    const after = await state(request)
    expect(after.roleNames.photo).toBe('Фотокорреспондент')
    expect(after.users).toEqual(before.users)
  } finally {
    await post(request, 'roles', before.roleNames)
  }
})

test.describe('phone board', () => {
  test.use({ viewport: { width: 375, height: 800 }, hasTouch: true })
  test('dragging the grip on a phone shows nearby stage targets and saves the drop', async ({
    page,
    context,
    request,
  }) => {
    const task = await seed(request)
    await post(request, 'tasks/' + task.id, { updatedAt: task.updatedAt, photoIds: [2] })
    await page.goto('/')
    await btn(page, 'Поиск').click()
    await page.getByRole('searchbox').fill(task.title)
    const card = page.getByRole('article').filter({ hasText: task.title })
    const grip = card.locator('.grip')
    await grip.scrollIntoViewIfNeeded()
    const cdp = await context.newCDPSession(page)
    const box = (await grip.boundingBox())!
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 100, y: 300 }] })
    const zone = page.locator('[data-drop=free]')
    await expect(zone).toBeVisible()
    const rect = (await zone.boundingBox())!
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: rect.x + 20, y: rect.y + 20 }],
    })
    page.once('dialog', d => d.accept())
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(zone).toBeHidden()
    await expect(page.locator('[data-stage=free]')).toContainText(task.title)
    expect((await state(request)).tasks.find((a) => a.id === task.id)?.photoIds).toEqual([])
  })
})
