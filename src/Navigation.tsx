import { useWorkspace } from './Workspace'
import { useEffect, useState } from 'react'
import { CalendarDays, LayoutGrid, UserRound, UsersRound, History, GripVertical, CalendarClock } from 'lucide-react'
import { api, pages, names, sortByDate, dateText, titleOf, useStudio, type Page } from './model'
import { beginMove } from './drag'
const icons = { board: LayoutGrid, mine: UserRound, calendar: CalendarDays, history: History, team: UsersRound }

export function Tabs({ page, go }: { page: Page; go: (page: Page) => void }) {
  const { data, t, run, busy } = useStudio()
  const labels = names(t)
  const { settings } = useWorkspace()
  const order = data.preferences.order ?? pages
  function move(from: Page, to: Page) {
    if (busy || !to || from === to) return
    const next = order.filter((v) => v !== from)
    next.splice(order.indexOf(to), 0, from)
    run(() => api('preferences', { order: next }))
  }
  return (
    <nav>
      {order.map((p, i) => {
        if (settings.hidden.includes(p)) return null
        const Icon = icons[p]
        return (
          <button
            key={p}
            data-page={p}
            aria-current={page === p ? 'page' : undefined}
            onClick={() => go(p)}
            onPointerDown={(e) =>
              beginMove(e, labels[p], 'nav [data-page]', (el) => move(p, el.dataset.page as Page))
            }
            onKeyDown={(e) => {
              if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
                e.preventDefault()
                move(p, order[i + (e.key === 'ArrowUp' ? -1 : 1)])
              }
            }}
            title={t('Перетащите для сортировки или нажмите Alt + ↑/↓', 'Drag to reorder or press Alt + ↑/↓')}
          >
            <Icon />
            {labels[p]}
            <span className="grip">
              <GripVertical />
            </span>
          </button>
        )
      })}
    </nav>
  )
}

export function Upcoming() {
  const { data, t, l, today, open } = useStudio()
  const [now, set] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => set(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])
  const hhmm = new Intl.DateTimeFormat('en-GB', {
    timeZone: data.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now)
  const current = today + 'T' + hhmm
  // Unscheduled and delivered tasks are excluded. Explicit ranges stay in the count through their end.
  const tasks = data.tasks
    .filter((a) => {
      if (a.status !== 'open' || !a.date) return false
      const through = a.endDate && a.endDate !== a.date ? '23:59' : a.time || '23:59'
      return (a.endDate || a.date) + 'T' + through >= current
    })
    .sort(sortByDate)
  const next = tasks.find((a) => a.time && a.date + 'T' + a.time >= current) || tasks[0]
  return (
    <div className="upcoming">
      <div className="total">
        <b>{tasks.length}</b>
        <span>{t('Запланировано', 'Scheduled')}</span>
      </div>
      <button
        data-task-id={next?.id}
        className="nextShoot"
        disabled={!next}
        onClick={() => next && open('details', next.id)}
        aria-label={t('Ближайшая съёмка', 'Next shoot') + (next ? ' · ' + titleOf(next, t) : '')}
      >
        <CalendarClock />
        <span>
          {next ? (
            <>
              <small>
                {dateText(next.date, today, l)}
                {next.time ? ', ' + next.time : ''}
              </small>
              <strong>{titleOf(next, t)}</strong>
            </>
          ) : (
            <small>{t('Нет ближайших съёмок', 'No upcoming shoots')}</small>
          )}
        </span>
      </button>
    </div>
  )
}
