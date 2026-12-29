import { studioApi, type SyncStatus } from './offline'
import { createContext, useContext } from 'react'

export type Language = 'ru' | 'en'
export type Translate = (ru: string, en: string) => string
export type Theme = 'light' | 'dark' | 'auto'
export type User = {
  id: number
  name: string
  login: string
  director: boolean
  photo: boolean
  video: boolean
  active: boolean
}
export type Media = 'photo' | 'video'
export type Fields = {
  title: string
  date: string
  time: string
  customer: string
  contact: string
  location: string
  notes: string
  photo: boolean
  video: boolean
  endDate: string
  endTime: string
  classId: string
  cover: string
  clarified: boolean
}
export type ShootClass = { id: string; name: string; color: string }
export type RoleNames = Record<'director' | Media, string>
export type Comment = { authorId: number; at: string; text: string }
export type Task = Fields & {
  cancelledFrom?: 'processing' | 'busy' | 'free'
  globalPin: boolean
  comments: Comment[]
  archives: string[]
  id: number
  createdBy: number | null
  photoIds: number[]
  videoIds: number[]
  createdAt: string
  updatedAt: string
  photoId: number | null
  videoId: number | null
  source: 'staff' | 'request'
  archive: string
  missing: string[]
  status: 'open' | 'processing' | 'done' | 'cancelled'
}
export type Preferences = {
  language: Language
  channel: 'push' | 'inapp' | 'off'
  reminders: boolean
  home: Page
  order: Page[]
  reminderMinutes: number[]
  mutedKinds: string[]
}
export type State = {
  classes: ShootClass[]
  roleNames: RoleNames
  taskReminders: Record<number, number[]>
  studioId: string
  sessionExpiresAt: number
  sync?: SyncStatus
  me: User
  allowRequests: boolean
  users: User[]
  tasks: Task[]
  demo: boolean
  timeZone: string
  pins: number[]
  preferences: Preferences
  notifications: { id: number; taskId: number; kind: string; createdAt: string; read: boolean }[]
  vapidKey: string
  pushEnabled: boolean
}
export type Page = 'board' | 'mine' | 'calendar' | 'history' | 'team'
export type Panel =
  | 'create'
  | 'details'
  | 'edit'
  | 'profile'
  | 'settings'
  | 'notifications'
  | 'member'
  | 'preview'
  | 'roles'
  | 'requestLink'
  | 'dates'
  | 'sync'
export type View = { panel: Panel; id?: number }
export type Stage = 'free' | 'busy' | 'processing' | 'done' | 'cancelled'
export const stages: Stage[] = ['free', 'busy', 'processing']
export const media: Media[] = ['photo', 'video']
export const owner = (a: Task, m: Media) => (m === 'photo' ? a.photoId : a.videoId)
export const needs = (a: Task, m: Media) => a[m] && !owner(a, m)
export const ids = (a: Task, m: Media): number[] =>
  a[m === 'photo' ? 'photoIds' : 'videoIds'] ?? (owner(a, m) ? [owner(a, m)!] : [])
export const mine = (a: Task, user: User) => media.some((m) => ids(a, m).includes(user.id))
export const stage = (a: Task): Stage => (a.status !== 'open' ? a.status : a.photoId || a.videoId ? 'busy' : 'free')
export const warning = (a: Task) => a.missing.length > 0 && !a.clarified
export const pinnedFor = (a: Task, s: State) => a.globalPin || s.pins.includes(a.id)
export const includesDate = (a: Task, d: string) => !!a.date && a.date <= d && (a.endDate || a.date) >= d
export const pages: Page[] = ['board', 'mine', 'calendar', 'history', 'team']
export const defaults = {
  home: 'board' as Page,
  order: pages,
  reminderMinutes: [1440, 60],
  mutedKinds: [] as string[],
}
export const emptyRoles: RoleNames = { director: '', photo: '', video: '' }
export const dayISO = (a: Date) => a.toISOString().slice(0, 10)
export const addDays = (d: string, n: number) => dayISO(new Date(Date.parse(d) + 86400000 * n))
export const sortByDate = (a: Task, b: Task) =>
  ((a.date || '9999') + a.time).localeCompare((b.date || '9999') + b.time) || b.id - a.id
export const todayAt = (timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(new Date())
export const dateText = (d: string, today: string, lang: Language, long = false) => {
  if (!d) return lang === 'ru' ? 'Дата не указана' : 'Date missing'
  if (!long) {
    if (d === today) return lang === 'ru' ? 'Сегодня' : 'Today'
    if (d === addDays(today, 1)) return lang === 'ru' ? 'Завтра' : 'Tomorrow'
    if (d === addDays(today, -1)) return lang === 'ru' ? 'Вчера' : 'Yesterday'
  }
  return new Date(d).toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', {
    day: 'numeric',
    month: long ? 'long' : 'short',
    year: long || d.slice(0, 4) !== today.slice(0, 4) ? 'numeric' : undefined,
    timeZone: 'UTC',
  })
}
export function when(a: Task, today: string, l: Language, long = false) {
  const format = (d: string) => dateText(d, today, l, long)
  const day = format(a.date)
  const start = a.time || (l === 'ru' ? 'Время не указано' : 'Time missing')
  if (a.endDate && a.endDate !== a.date)
    return day + ', ' + start + ' – ' + format(a.endDate) + (a.endTime ? ', ' + a.endTime : '')
  return day + ', ' + start + (a.endTime ? '–' + a.endTime : '')
}
export const archiveLinks = (a: Task) => a.archives ?? (a.archive ? [a.archive] : [])
export function archiveHref(value: string) {
  const raw = value.trim()
  if (!raw || /[\u0000-\u001f\\]/.test(raw)) return
  const http = /^https?:\/\//i.test(raw)
  if (!http && (!/^[^\s/:@]+\.[^\s/:@]+(?::\d+)?(?:[/?#]|$)/u.test(raw) || /^[a-z][a-z0-9+.-]*:/i.test(raw))) return
  try {
    const url = new URL(http ? raw : 'https://' + raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return
    return url.href
  } catch {
    return
  }
}
export const titleOf = (a: Task, t: Translate) => a.title || t('Без названия', 'Untitled')
export const names = (t: Translate) => ({
  board: t('Все съёмки', 'All shoots'),
  mine: t('Мои съёмки', 'My shoots'),
  calendar: t('Календарь', 'Calendar'),
  history: t('История', 'History'),
  team: t('Команда', 'Team'),
  free: t('Свободные', 'Unassigned'),
  busy: t('В работе', 'Assigned'),
  processing: t('На обработке', 'Editing'),
  done: t('Завершено', 'Completed'),
  cancelled: t('Отменено', 'Cancelled'),
  photo: t('Фото', 'Photo'),
  video: t('Видео', 'Video'),
  settings: t('Настройки', 'Settings'),
  profile: t('Профиль', 'Profile'),
  create: t('Новая съёмка', 'New shoot'),
  edit: t('Изменить съёмку', 'Edit shoot'),
  details: t('Съёмка', 'Shoot'),
  member: t('Сотрудник', 'Team member'),
  preview: t('Размер экрана', 'Screen size'),
  notifications: t('Уведомления', 'Notifications'),
  filters: t('Фильтры', 'Filters'),
  requestLink: t('Форма заявки', 'Request form'),
  dates: t('Выбрать дату', 'Select date'),
  title: t('Название', 'Title'),
  date: t('Дата', 'Date'),
  time: t('Время', 'Time'),
  location: t('Место', 'Location'),
  customer: t('Заказчик', 'Client'),
  contact: t('Контакты', 'Contact details'),
  media: t('Формат', 'Media'),
  notes: t('Описание', 'Notes'),
  director: t('Директор', 'Director'),
  classId: t('Класс', 'Class'),
  endDate: t('Дата окончания', 'End date'),
  endTime: t('Время окончания', 'End time'),
})
export function roles(u: User, t: Translate, custom: RoleNames = emptyRoles) {
  return [
    u.director && (custom.director || names(t).director),
    u.photo && (custom.photo || t('Фотограф', 'Photographer')),
    u.video && (custom.video || t('Видеограф', 'Videographer')),
  ]
    .filter(Boolean)
    .join(' · ')
}

export const api = studioApi
export function errorText(error: unknown, t: Translate) {
  const choices: Record<string, string> = {
    storage: t(
      'Не удалось записать изменения. Проверьте свободное место.',
      'Changes could not be saved. Check free space.',
    ),
    dependency: t('Сначала разрешите конфликт в очереди.', 'Resolve the conflict in the sync queue first.'),
    duplicate_class: t('Такой класс уже есть.', 'This class already exists.'),
    performer: t('Сначала назначьте исполнителя.', 'Assign a team member first.'),
    invalid: t('Проверьте значения полей.', 'Please check the fields.'),
    login: t('Неверные данные для входа.', 'Incorrect login or password.'),
    forbidden: t('Недостаточно прав или неверный ключ.', 'Access denied or invalid key.'),
    unauthorized: t('Войдите снова.', 'Please sign in again.'),
    rate_limit: t('Слишком много попыток. Попробуйте позже.', 'Too many attempts. Try again later.'),
    taken: t('Места в этой роли уже заняты.', 'All slots for this role are taken.'),
    not_found: t('Запись не найдена.', 'Record not found.'),
    conflict: t(
      'Карточка изменилась. Откройте её заново и проверьте данные.',
      'The shoot changed. Reopen it and check the details.',
    ),
    busy: t('Копирование уже идёт.', 'Backup in progress.'),
    duplicate: t('Логин уже занят.', 'Login already taken.'),
    internal: t('Ошибка сервера. Попробуйте ещё раз.', 'Server error. Try again.'),
    push: t(
      'Не удалось подключить push. Проверьте разрешения и поддержку браузера.',
      'Cannot enable push. Check permissions and browser support.',
    ),
  }
  return (
    choices[(error as Error)?.message] ||
    t('Нет связи с сервером. Проверьте подключение.', 'Unable to reach the server. Check your connection.')
  )
}
export type Helpers = {
  t: Translate
  l: Language
  theme: Theme
  setTheme: (theme: Theme) => void
  notify: (msg: string, error?: boolean) => void
  busy: boolean
  run: (action: () => Promise<unknown>, msg?: string) => Promise<boolean>
  refresh: () => Promise<void>
}
export const Context = createContext<
  Helpers & { data: State; today: string; open: (panel: Panel, id?: number) => void; close: () => void }
>(null!)
export const useStudio = () => useContext(Context)
