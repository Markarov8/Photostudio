import { MonthButton } from './When'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  X,
  Camera,
  Video,
  Pin,
  PinOff,
  UsersRound,
  UserRound,
  TriangleAlert,
  ChevronLeft,
  ChevronRight,
  CalendarRange,
  Check,
} from 'lucide-react'
import {
  useStudio,
  names,
  includesDate,
  stage,
  media,
  warning,
  dayISO,
  api,
  type User,
  type Task,
  dayFirst,
  type Stage,
} from './model'

export function Brand({ en = false, home }: { en?: boolean; home?: () => void }) {
  const content = (
    <>
      <img src="/mark.svg" alt="" width="34" />
      {en ? 'Photo studio' : 'Фотостудия'}
    </>
  )
  return home ? (
    <button className="brand" type="button" onClick={home}>
      {content}
    </button>
  ) : (
    <div className="brand">{content}</div>
  )
}
export function IconButton({
  title,
  children,
  onClick,
  active = false,
  className = '',
}: {
  title: string
  children: ReactNode
  onClick: () => void
  active?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      className={'icon ' + className + (active ? ' active' : '')}
      onClick={onClick}
      aria-label={title}
      title={title}
    >
      {children}
    </button>
  )
}
export function Avatar({ user, size = 30 }: { user: User; size?: number }) {
  return <span className="avatar" title={user.name} style={{
    width: size, height: size, fontSize: Math.max(12, size * 0.36),
    color: 'light-dark(hsl(' + (user.id * 83 % 360) + ' 47% 33%),hsl(' + (user.id * 83 % 360) + ' 64% 79%))',
  }}>{user.name.trim().split(/\s+/).slice(0,2).map(s => s[0]).join('').toUpperCase()}</span>
}
export function Badges({ a }: { a: Task }) {
  const { t, data } = useStudio()
  const item = data.classes.find((c) => c.id === a.classId)
  return (
    <div className="tags">
      {a.status === 'done' && <span className="tag doneLabel"><Check/>{names(t).done}</span>}
      {a.status === 'cancelled' && <span className="tag cancelledLabel">{names(t).cancelled}</span>}
      {media.map(
        (m) =>
          a[m] && (
            <span key={m} className={'tag ' + m}>
              {m === 'photo' ? <Camera /> : <Video />}
              {names(t)[m]}
            </span>
          ),
      )}
      {item && (
        <span className="tag classTag">
          <i style={{ background: item.color }} />
          {item.name}
        </span>
      )}
      {warning(a) && (
        <span className="tag warn">
          <TriangleAlert />
          {t('Уточнить', 'Check details')}
        </span>
      )}
    </div>
  )
}
export function StageLabel({ value }: { value: Stage }) {
  const { t } = useStudio()
  return (
    <span className={'stage ' + value}>
      <i />
      {names(t)[value]}
    </span>
  )
}
export function PinButton({ a }: { a: Task }) {
  const { t, data, run, busy } = useStudio()
  const p = data.pins.includes(a.id)
  const [shown, show] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!shown) return
    function outside(e: Event) {
      if (!ref.current?.contains(e.target as Node)) show(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        show(false)
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [shown])
  const active = p || a.globalPin
  return (
    <div ref={ref} className="pinControl">
      <IconButton
        title={active ? t('Открепить', 'Unpin') : t('Закрепить', 'Pin')}
        active={active}
        onClick={() => show(!shown)}
      >
        {active ? <Pin fill="currentColor" /> : <Pin />}
      </IconButton>
      {shown && (
        <div className="pop stack" onClick={() => show(false)}>
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => api('pins', { taskId: a.id, pinned: !p }))}
          >
            {p ? <PinOff /> : <UserRound />}
            {p ? t('Открепить у себя', 'Unpin for me') : t('Закрепить у себя', 'Pin for me')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => api('tasks/' + a.id, { updatedAt: a.updatedAt, globalPin: !a.globalPin }))}
          >
            {a.globalPin ? <PinOff /> : <UsersRound />}
            {a.globalPin
              ? t('Открепить у всех', 'Unpin for everyone')
              : t('Закрепить для всех', 'Pin for everyone')}
          </button>
        </div>
      )}
    </div>
  )
}
export function Dialog({
  title,
  children,
  wide = false,
  back,
}: {
  title: string
  children: ReactNode
  wide?: boolean
  back?: () => void
}) {
  const { close, t } = useStudio()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={wide ? 'wide' : ''}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div>
        <header className="dialogHead">
          {back && (
            <IconButton title={t('Назад', 'Back')} onClick={back}>
              <ChevronLeft />
            </IconButton>
          )}
          <h2>{title}</h2>
          <IconButton title={t('Закрыть', 'Close')} onClick={close}>
            <X />
          </IconButton>
        </header>
        <div className="dialogBody">{children}</div>
        <div aria-live="polite" id="dialogToast" />
      </div>
    </dialog>
  )
}
export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useStudio()
  return (
    <div className="empty">
      <CalendarRange />
      {children || t('Нет съёмок', 'No shoots')}
    </div>
  )
}
export function Save({ children, disabled = false }: { children?: ReactNode; disabled?: boolean }) {
  const { t, busy } = useStudio()
  return (
    <button className="primary" type="submit" disabled={busy || disabled}>
      {children || (
        <>
          <Check />
          {t('Сохранить', 'Save')}
        </>
      )}
    </button>
  )
}

export function CalendarGrid({
  month,
  setMonth,
  value,
  select,
  large = false,
  tasks,
}: {
  month: string
  setMonth: (d: string) => void
  value: string
  select: (d: string) => void
  large?: boolean
  tasks: Task[]
}) {
  const { t, l, today } = useStudio()
  const current = new Date(month.slice(0, 7) + '-01T00:00:00Z')
  const change = (n: number) => {
    current.setUTCMonth(current.getUTCMonth() + n)
    setMonth(dayISO(current))
  }
  const start = (current.getUTCDay() + 6) % 7
  const days = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + 1, 0)).getUTCDate()
  const label = current
    .toLocaleDateString(l === 'ru' ? 'ru' : 'en', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .replace(' г.', '')
  return (
    <div className={'calendar' + (large ? ' large' : '')}>
      <header className="row">
        <MonthButton month={month} pick={setMonth}>{label}</MonthButton>
        <IconButton title={t('Предыдущий месяц', 'Previous month')} onClick={() => change(-1)}>
          <ChevronLeft />
        </IconButton>
        <IconButton title={t('Следующий месяц', 'Next month')} onClick={() => change(1)}>
          <ChevronRight />
        </IconButton>
      </header>
      <div className="calGrid">
        {t('Пн Вт Ср Чт Пт Сб Вс', 'Mo Tu We Th Fr Sa Su')
          .split(' ')
          .map((w) => (
            <span key={w}>{w}</span>
          ))}
        {Array.from({ length: Math.ceil((days + start) / 7) * 7 }, (_, i) => {
          const date = dayISO(new Date(current.getTime() + (i - start) * 86400000))
          const items = tasks.filter((a) => includesDate(a, date))
          const classes = [
            date === today ? 'today' : '',
            date === value ? 'selected' : '',
            i < start || i >= days + start ? 'mutedDay' : '',
          ].join(' ')
          return (
            <button
              key={date}
              data-calendar-day={date}
              type="button"
              aria-label={dayFirst(date)}
              aria-pressed={date === value}
              className={classes}
              onClick={() => select(date === value ? '' : date)}
            >
              <span>{Number(date.slice(-2))}</span>
              {!!items.length && (
                <div>
                  {large ? (
                    items.slice(0, 2).map((a) => (
                      <small className={stage(a)} key={a.id}>
                        {a.time} {a.title || '…'}
                      </small>
                    ))
                  ) : (
                    <i />
                  )}
                  {large && items.length > 2 && <small>+{items.length - 2}</small>}
                </div>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
