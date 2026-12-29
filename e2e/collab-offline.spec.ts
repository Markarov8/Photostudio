import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import type { State, User } from '../src/model'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
async function state(client: APIRequestContext): Promise<State> {
  const response = await client.get('/api/state')
  expect(response.ok()).toBe(true)
  return response.json()
}

test('offline class, multi-day shoot, thread and archives survive reload and sync with account settings', async ({
  page,
  request,
  context,
  playwright,
  baseURL,
}) => {
  const suffix = randomUUID().slice(0, 8)
  const title = 'Марафон ' + suffix
  const label = 'Соревнования ' + suffix
  const contact = 'sport@example.org, +7 (999) 555-00-11, 33-25-77'
  const links = ['example.org/photo', 'Сетевой диск / Видео']
  const comment = 'Выбрали кадры для сайта'
  const director = await state(request)
  const added = await request.post('/api/users', {
    data: {
      login: 'field-' + suffix,
      name: 'Выездная группа ' + suffix,
      password: randomUUID(),
      photo: true,
      video: false,
      director: false,
    },
  })
  expect(added.ok()).toBe(true)
  const employee: User = await added.json()
  // Keep a second session online to verify persisted changes independently.
  const second = await playwright.request.newContext({ baseURL })
  try {
    for (const client of [page.request, second]) {
      const login = await client.post('/api/demo', { data: { id: employee.id } })
      expect(login.ok()).toBe(true)
    }
    await page.goto('/')
    await expect(button(page, 'Профиль')).toContainText(employee.name)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await context.setOffline(true)
    await expect(page.locator('.syncBar')).toContainText('Нет связи')
    const panel = page.getByRole('dialog')
    await button(page, 'Настройки').click()
    await button(panel, 'Основные').click()
    await panel.getByLabel('Главная вкладка').selectOption('mine')
    await expect(panel.getByLabel('Главная вкладка')).toHaveValue('mine')
    await button(panel, 'Закрыть').click()
    const firstTab = page.locator('nav button').first()
    await button(page.locator('nav'), 'Мои съёмки').press('Alt+ArrowUp')
    await expect(firstTab).toHaveAttribute('data-page', 'mine')
    await page.locator('.create').click()
    for (const [name, value] of [
      ['Название', title],
      ['Дата', '04.05.2090'],
      ['Время', '19:00'],
      ['Место', 'Стадион'],
      ['Заказчик', 'Факультет'],
      ['Контакты', contact],
    ])
      await panel.getByLabel(name, { exact: true }).filter({ visible:true }).fill(value)
    await panel.getByLabel('Несколько дней').check()
    await panel.getByLabel('Дата окончания',{exact:true}).fill('06.05.2090')
    await panel.getByPlaceholder('Уточнения по мероприятию').fill('Окончание в 14:30')
    await button(panel, 'Новый класс').click()
    await panel.getByLabel('Название класса').fill(label)
    await button(panel, 'Цвет 3').click()
    await button(panel, 'Сохранить класс').click()
    await expect(panel.getByLabel('Класс', { exact: true }).locator('option:checked')).toHaveText(label)
    await button(panel, 'Создать съёмку').click()
    await expect(panel).toHaveAccessibleName('Съёмка · На устройстве')
    await expect(panel.locator('.classTag')).toHaveText(label)
    await expect(panel.locator('.inlineFields')).toContainText('14:30')
    await button(panel, 'Взять съёмку').click()
    await expect(panel.locator('.slot')).toContainText(employee.name)
    await button(panel, 'Закрепить').click()
    await button(panel, 'Закрепить для всех').click()
    await expect(button(panel, 'Открепить')).toBeVisible()
    const schedule = panel.locator('.reminder-panel')
    await schedule.locator('summary').click()
    await button(schedule, 'Без напоминаний').click()
    await expect(schedule.locator('summary')).toContainText('Без напоминаний')
    await button(schedule, '15 мин').click()
    await expect(schedule.locator('summary')).toContainText('15 мин')
    for (const value of links) {
      await button(panel, 'Добавить ссылку на архив').click()
      await panel.getByLabel('Ссылка на архив').fill(value)
      await button(panel, 'Сохранить').click()
      await expect(panel.locator('.archiveRow').last()).toContainText(value)
    }
    await panel.getByLabel('Комментарий', { exact: true }).fill(comment)
    await button(panel, 'Отправить комментарий').click()
    await expect(panel.locator('.comment')).toContainText(comment)
    const reload = await page.reload()
    expect(reload?.fromServiceWorker()).toBe(true)
    await expect(firstTab).toHaveAttribute('aria-current', 'page')
    await expect(firstTab).toHaveAttribute('data-page', 'mine')
    await button(page.locator('.pins'), title).click()
    await expect(panel.locator('.archiveRow')).toHaveText(links)
    await expect(panel.locator('.comment')).toContainText(comment)
    await expect(panel.locator('.classTag')).toHaveText(label)
    for (const part of contact.split(', ')) await expect(panel.locator('.contactStack')).toContainText(part)
    await expect(panel.locator('.inlineFields')).toContainText('14:30')
    await expect(schedule.locator('summary')).toContainText('15 мин')
    const before = await state(second)
    expect(before.tasks.some((a) => a.title === title)).toBe(false)
    expect(before.classes.some((c) => c.name === label)).toBe(false)
    expect(before.preferences.home).toBe('board')

    await context.setOffline(false)
    await expect(page.locator('.syncBar')).toHaveCount(0, { timeout: 15000 })
    const after = await state(second)
    const category = after.classes.find((c) => c.name === label)!
    expect(category).toMatchObject({ name: label, color: '#da629d' })
    const saved = after.tasks.filter((a) => a.title === title)
    expect(saved).toHaveLength(1)
    const task = saved[0]
    expect(task.id).toBeGreaterThan(0)
    expect(task).toMatchObject({
      date: '2090-05-04',
      endDate: '2090-05-06',
      time: '19:00',
      notes: 'Окончание в 14:30',
      contact,
      photoIds: [employee.id],
      classId: category.id,
      globalPin: true,
      archives: links,
      comments: [{ authorId: employee.id, text: comment }],
    })
    expect(after.taskReminders[task.id]).toEqual([15])
    expect(after.preferences.home).toBe('mine')
    expect(after.preferences.order.slice(0, 2)).toEqual(['mine', 'board'])
    const other = await state(request)
    expect(other.tasks.find((a) => a.id === task.id)).toEqual(task)
    expect(other.taskReminders[task.id]).toBeUndefined()
    expect(other.preferences).toEqual(director.preferences)
    await expect(panel).toHaveAccessibleName('Съёмка #' + task.id)
    await expect(panel.locator('.comment')).toHaveCount(1)
    const unpin = await second.post('/api/tasks/' + task.id, {
      data: { updatedAt: task.updatedAt, globalPin: false },
    })
    expect(unpin.ok()).toBe(true)
  } finally {
    await second.dispose()
  }
})

test('offline format edits cannot drop the final assignee from a completed shoot', async ({
  page,
  context,
  request,
}) => {
  const director = await state(request)
  const employee = director.users.find((u) => u.photo && u.active)!
  const created = await request.post('/api/tasks', {
    data: {
      title: 'Монтаж ' + randomUUID().slice(0, 8),
      date: '2090-06-11',
      time: '15:45',
      location: 'Лаборатория',
      customer: 'Кафедра',
      contact: 'photo@example.org',
      photo: true,
      video: true,
      notes: '',
    },
  })
  expect(created.ok()).toBe(true)
  const { id, updatedAt } = await created.json()
  const done = await request.post('/api/tasks/' + id, {
    data: { updatedAt, photoIds: [employee.id], status: 'done' },
  })
  expect(done.ok()).toBe(true)
  const original = await done.json()
  await page.goto('/?task=' + id)
  const panel = page.getByRole('dialog')
  await expect(panel.locator('.stage')).toContainText('Завершено')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await expect(page.locator('.syncBar')).toContainText('Нет связи')
  await button(panel, 'Изменить').click()
  await button(panel, 'Фото').click()
  await expect(button(panel, 'Фото')).toHaveAttribute('aria-pressed', 'false')
  await button(panel, 'Сохранить').click()
  await expect(panel.locator('.toast.error')).toContainText('Сначала назначьте исполнителя')
  await expect(button(panel, 'Сохранить')).toBeEnabled()
  await button(panel, 'Отмена').click()
  await expect(panel.locator('.slot').first()).toContainText(employee.name)
  await expect(panel.locator('.stage')).toContainText('Завершено')
  await button(panel, 'Закрыть').click()
  await button(page, 'Открыть очередь').click()
  await expect(panel).toContainText('В очереди нет изменений')
  await context.setOffline(false)
  await expect(page.locator('.syncBar')).toHaveCount(0, { timeout: 15000 })
  const after = await state(request)
  expect(after.tasks.find((a) => a.id === id)).toEqual(original)
})
