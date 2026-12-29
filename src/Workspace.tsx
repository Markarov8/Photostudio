import { localOptions } from './localOptions'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { archiveName } from '../shared/filename.js'
import { createPortal } from 'react-dom'
import { CalendarDays, Camera, Check, ChevronDown, ChevronUp, Cloud, Copy, EyeOff, Mail, Pencil, Pin, Plus, Settings, Trash2, Video, CircleCheck, Undo2, X, type LucideIcon } from 'lucide-react'
import { api, dateText, names, titleOf, useStudio, pages, type Page, type Task, type Translate } from './model'

const footer = ['mail', 'cloud', 'settings'] as const
type Link = typeof footer[number]
type Side = Page | Link
const defaults = { color: 'studio', scroll: 'ribbon', tips: false, compact: false, hidden: [] as Side[], links: [...footer] }
type Options = typeof defaults
type Action = { label: string; icon: LucideIcon; do: () => void; disabled?: boolean; danger?: boolean; active?: boolean }
type Popup = { x: number; y: number; host: HTMLElement; title: string; actions: Action[] }
type Undo = { id: number; title: string; revision: string; until: number }
const Controls = createContext<{
  settings: Options; update: (part: Partial<Options>) => void
  actions: (event: MouseEvent, task: Task) => void; remove: (task: Task) => void
}>(null!)
export const useWorkspace = () => useContext(Controls)

export const sideNames = (t: Translate) => ({
  ...names(t), mail: t('Рабочая почта', 'Work email'), cloud: t('Облако', 'Cloud'),
})
export function Links({ settings }: { settings: () => void }) {
  const { t } = useStudio()
  const { settings: { links, hidden } } = useWorkspace()
  return <div className="lower">
    {links.map(key => hidden.includes(key) ? null : key === 'settings' ?
      <button key={key} data-link={key} onClick={settings}><Settings/>{names(t).settings}</button> :
      <a key={key} data-link={key} target="_blank" rel="noopener noreferrer"
        href={key === 'mail' ? 'https://mail.mirea.ru' : 'https://cloud.mirea.ru'}>
        {key === 'mail' ? <Mail/> : <Cloud/>}{sideNames(t)[key]}
      </a>)}
  </div>
}

function Menu({ popup, hide }: { popup: Popup; hide: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = ref.current!
    menu.style.left = Math.max(8, Math.min(popup.x, innerWidth - menu.offsetWidth - 10)) + 'px'
    menu.style.top = Math.max(8, Math.min(popup.y, innerHeight - menu.offsetHeight - 10)) + 'px'
    menu.querySelector('button')?.focus({ preventScroll: true })
    function outside(e: Event) { if (!menu.contains(e.target as Node)) hide() }
    function keyboard(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide() }
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
      e.preventDefault()
      const buttons = Array.from(menu.querySelectorAll('button:not(:disabled)')) as HTMLButtonElement[]
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
      buttons[(at + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
    }
    document.addEventListener('keydown', keyboard, true)
    document.addEventListener('pointerdown', outside, true)
    // The browser may have scrolled the target into view on pointer-down.
    const frame = requestAnimationFrame(() => document.addEventListener('scroll', outside, true))
    window.addEventListener('resize', hide)
    return () => {
      document.removeEventListener('keydown', keyboard, true)
      document.removeEventListener('pointerdown', outside, true)
      cancelAnimationFrame(frame)
      document.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', hide)
    }
  }, [popup])
  return createPortal(<div role="menu" className="quickMenu" aria-label={popup.title} ref={ref}
    onContextMenu={e => { e.preventDefault(); e.stopPropagation() }}>
    <small>{popup.title}</small>
    {popup.actions.map(({ icon: Icon, ...action }) =>
      <button role="menuitem" type="button" className={action.danger ? 'risk' : ''} disabled={action.disabled}
        key={action.label} onClick={e => { e.stopPropagation(); hide(); action.do() }}>
        <Icon/>{action.label}{action.active && <Check className="mark"/>}
      </button>)}
  </div>, popup.host)
}

function Restore({ item, dismiss }: { item: Undo; dismiss: () => void }) {
  const { t, data, run, busy } = useStudio()
  useEffect(() => {
    const timer = setTimeout(dismiss, Math.max(0, item.until - Date.now()))
    return () => clearTimeout(timer)
  }, [item])
  return <div className="restore" role="status">
    <span>{t('Удалено', 'Deleted')} · {item.title}</span>
    <button disabled={busy} onClick={() => {
      if (Date.now() > item.until) return
      const id = data.sync?.aliases[item.id] || item.id
      dismiss()
      run(() => api('tasks/' + id, { updatedAt: item.revision, deleted: false }), t('Съёмка восстановлена','Shoot restored'))
    }}><Undo2/>{t('Отменить','Undo')}</button>
    <button onClick={dismiss} aria-label={t('Закрыть','Close')}><X/></button>
  </div>
}

export async function copy(value: string) {
  try { await navigator.clipboard.writeText(value); return true } catch { return false }
}

export function Workspace({ children, jump, create }: {
  children: ReactNode; jump: (date: string) => void; create: (date: string, time?: string) => void
}) {
  const { data, run, t, l, today, open, close, notify, busy } = useStudio()
  const storage = 'layout:' + data.studioId + ':' + data.me.id
  const [settings, save] = useState<Options>(() => {
    try { return { ...defaults, ...JSON.parse(localOptions.getItem(storage) || '{}') } } catch { return defaults }
  })
  const [popup, show] = useState<Popup>()
  const [undos, setUndos] = useState<Undo[]>([])
  useEffect(() => {
    localOptions.setItem(storage, JSON.stringify(settings))
    const root = document.documentElement.dataset
    root.palette = settings.color
    root.rail = settings.scroll
    root.density = settings.compact ? 'compact' : 'roomy'
  }, [settings, storage])
  const update = (patch: Partial<Options>) => save(v => ({ ...v, ...patch }))
  const labels = sideNames(t)
  const menu = (e: MouseEvent, title: string, actions: Action[]) => {
    e.preventDefault()
    const target = e.target as HTMLElement
    const box = target.getBoundingClientRect()
    show({ x: e.clientX || box.left, y: e.clientY || box.bottom, title, actions, host: target.closest('dialog') || document.body })
  }
  async function remove(a: Task) {
    if (busy) return
    let removed: Task | undefined
    const ok = await run(async () => { removed = await api<Task>('tasks/' + a.id, { updatedAt: a.updatedAt, deleted: true }) })
    if (!ok || !removed) return
    close()
    const record = { id: removed.id, revision: removed.updatedAt, title: titleOf(a, t), until: Date.now() + 5000 }
    setUndos(list => [...list, record])
  }
  function actions(e: MouseEvent, a: Task) {
    const pin = data.pins.includes(a.id)
    const patch = (part: Partial<Task>) => run(() => api('tasks/' + a.id, { updatedAt: a.updatedAt, ...part }))
    const copyName = async (role?: 'photo' | 'video') => {
      const value = archiveName(a,role)
      const ok = await copy(value)
      notify(ok ? t('Скопировано · ', 'Copied · ') + value : t('Нет доступа к буферу','Clipboard unavailable'), !ok)
    }
    menu(e, titleOf(a, t), [
      { label: t('Открыть','Open'), icon: CalendarDays, do: () => open('details', a.id) },
      { label: t('Изменить','Edit'), icon: Pencil, do: () => open('edit', a.id) },
      { label: t('Скопировать название','Copy shoot name'), icon: Copy, do: () => copyName() },
      ...(a.photo && a.video ? [
        { label: t('Название для фото','Photo name'), icon: Copy, do: () => copyName('photo') },
        { label: t('Название для видео','Video name'), icon: Copy, do: () => copyName('video') },
      ] : []),
      { label: pin ? t('Открепить','Unpin') : t('Закрепить','Pin'), icon: Pin, do: () => run(() => api('pins',{ taskId: a.id, pinned: !pin })) },
      { label: a.globalPin ? t('Открепить у всех','Unpin for everyone') : t('Закрепить для всех','Pin for everyone'), icon: Pin, do: () => patch({globalPin: !a.globalPin}) },
      ...(['photo','video'] as const).map(role => ({
        label: data.roleNames[role] || (role === 'photo' ? t('Фотограф','Photographer') : t('Видеограф','Videographer')),
        icon: role === 'photo' ? Camera : Video, active: a[role],
        do: () => {
          if (a[role] && a[role === 'photo' ? 'photoIds' : 'videoIds'].length &&
            !confirm(t('Убрать роль и снять её исполнителей?', 'Remove this role and its assignees?'))) return
          patch({ [role]: !a[role] })
        },
      })),
      a.status === 'open' ? { label: t('Завершить','Complete'), icon: CircleCheck, disabled: !a.photoId && !a.videoId, do: () => patch({ status: 'done' }) } :
        { label: t('Вернуть в работу','Reopen'), icon: Undo2, do: () => patch({ status: 'open' }) },
      { label: t('Удалить','Delete'), icon: Trash2, danger: true, do: () => remove(a) },
    ])
  }
  function context(e: MouseEvent) {
    const el = e.target as HTMLElement
    if (el.closest('input,textarea,select,[contenteditable=true]')) return
    const id = el.closest<HTMLElement>('[data-task-id]')?.dataset.taskId
    const a = id && data.tasks.find(v => v.id === +id)
    if (a) return actions(e, a)
    const day = el.closest<HTMLElement>('[data-calendar-day]')?.dataset.calendarDay
    if (day) return menu(e, dateText(day, today, l, true), [
      { label: t('Подробнее','Show in calendar'), icon: CalendarDays, do: () => jump(day) },
      { label: t('Добавить мероприятие','Add event'), icon: Plus, do: () => create(day) },
      { label: t('Скопировать дату','Copy date'), icon: Copy, do: async () => {
        const ok = await copy(day.split('-').reverse().join('.'))
        notify(ok ? t('Дата скопирована','Date copied') : t('Нет доступа к буферу','Clipboard unavailable'), !ok)
      } },
    ])
    const target = el.closest<HTMLElement>('[data-page],[data-link]')
    if (!target) return
    const item = (target.dataset.page || target.dataset.link) as Side
    const main = !!target.dataset.page
    const order: Side[] = main ? (data.preferences.order || pages) : settings.links
    const i = order.indexOf(item)
    const move = (offset: number) => {
      const next = [...order]
      next.splice(i, 1)
      next.splice(i + offset, 0, item)
      if (main) run(() => api('preferences', { order: next }))
      else update({ links: next as Link[] })
    }
    menu(e, labels[item], [
      { label: t('Поднять','Move up'), icon: ChevronUp, disabled: i === 0, do: () => move(-1) },
      { label: t('Опустить','Move down'), icon: ChevronDown, disabled: i === order.length - 1, do: () => move(1) },
      { label: t('Скрыть','Hide'), icon: EyeOff, do: () => {
        update({ hidden: [...settings.hidden, item] })
        notify(t('Вернуть можно в профиле → Настройки → Меню','Restore under Profile → Settings → Menu'))
      } },
    ])
  }
  return <Controls.Provider value={{ settings, update, actions, remove }}>
    <div style={{ display: 'contents' }} onContextMenu={context} onDoubleClick={e => {
      const el = e.target as HTMLElement
      const cell = el.closest<HTMLElement>('.schedule [data-calendar-day]')
      if (!cell || el.closest('[data-task-id],.calAdd,.calMore')) return
      const relative = (e.clientY - cell.getBoundingClientRect().top) / cell.getBoundingClientRect().height
      const slot = Math.max(0,Math.min(95,Math.floor(relative * 96))) * 15
      const time = cell.dataset.timed ? String(Math.floor(slot / 60)).padStart(2, '0') + ':' + String(slot % 60).padStart(2, '0') : ''
      create(cell.dataset.calendarDay!, time)
    }}>{children}</div>
    {popup && <Menu popup={popup} hide={() => show(undefined)} />}
    {!!undos.length && <div className="restoreList">{undos.map(u =>
      <Restore key={u.id + u.revision} item={u} dismiss={() => setUndos(list => list.filter(x => x !== u))}/>
    )}</div>}
  </Controls.Provider>
}
