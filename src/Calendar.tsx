import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type KeyboardEvent,
} from 'react'
import { ChevronLeft, ChevronRight, CalendarClock, Pin, Plus } from 'lucide-react'
import {
  addDays,
  api,
  dateText,
  dayISO,
  includesDate,
  names,
  pinnedFor,
  sortByDate,
  stage,
  titleOf,
  useStudio,
  warning,
  when,
  type Task,
  type Translate,
} from './model'
import { IconButton } from './ui'
import './calendar.css'

type Props = {
  tasks: Task[]
  month: string
  setMonth: (date: string) => void
  value: string
  select: (date: string) => void
}

const days = (first: string, count: number) => Array.from({ length: count }, (_, i) => addDays(first, i))
const diff = (date: string, first: string) => (Date.parse(date) - Date.parse(first)) / 86400000
const monday = (day: string) => addDays(day, -((new Date(day).getUTCDay() + 6) % 7))
const start = (month: string) => month.slice(0, 7) + '-01'
const end = (task: Task) => task.endDate || task.date
const spans = (task: Task) => end(task) > task.date
const weekdays = (t: Translate) => t('Пн Вт Ср Чт Пт Сб Вс', 'Mon Tue Wed Thu Fri Sat Sun').split(' ')
const minutes = (value: string) => +value.slice(0, 2) * 60 + +value.slice(3)
const pad = (n: number) => String(n).padStart(2, '0')
const clock = (n: number) => pad(Math.floor(n / 60)) + ':' + pad(n % 60)
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
function stepMonth(day: string, n: number) {
  const next = new Date(start(day))
  next.setUTCMonth(next.getUTCMonth() + n)
  return dayISO(next)
}
const monthName = (day: string, lang: string) =>
  new Date(day).toLocaleDateString(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(/\sг\./g, '')

// Keep a small buffer on both sides of the visible six weeks. Rebase it
// near either end, preserving the visible Monday and fractional scroll.
const buffer = 8
export function MiniCalendar({ month, setMonth, value, select, tasks }: Props) {
  const { t, l, today } = useStudio()
  const wrapper = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const first = monday(start(month))
  const [anchor, setAnchor] = useState(first)
  const [focus, setFocus] = useState(first)
  const offset = useRef(0)
  const height = () => viewport.current!.firstElementChild!.getBoundingClientRect().height

  useLayoutEffect(() => {
    setAnchor(first)
    setFocus(first)
    offset.current = 0
    viewport.current!.scrollTop = buffer * height()
  }, [first])
  useLayoutEffect(() => {
    viewport.current!.scrollTop = (buffer + offset.current) * height()
  }, [anchor])

  useEffect(() => {
    const root = wrapper.current!,
      v = viewport.current!
    let accumulated = 0,
      last = 0,
      previous = 0,
      direction = 0
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return
      event.preventDefault()
      const delta = event.deltaY * (event.deltaMode ? 32 : 1)
      if (Math.sign(delta) !== Math.sign(accumulated) || event.timeStamp - previous > 250) accumulated = 0
      previous = event.timeStamp
      accumulated += delta
      if (Math.abs(accumulated) < 16 || (Math.sign(delta) === direction && event.timeStamp - last < 85)) return
      last = event.timeStamp
      direction = Math.sign(delta)
      const row = height()
      const target = Math.round(v.scrollTop / row) + Math.sign(accumulated)
      accumulated = 0
      v.scrollTo({
        top: target * row,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
    }
    root.addEventListener('wheel', wheel, { passive: false })
    const resize = new ResizeObserver(() => {
      if (v.clientHeight) v.scrollTop = (buffer + offset.current) * height()
    })
    resize.observe(v)
    return () => {
      root.removeEventListener('wheel', wheel)
      resize.disconnect()
    }
  }, [])
  function scroll() {
    const v = viewport.current!,
      row = height()
    if (!row) return
    const at = v.scrollTop / row - buffer
    const shift = Math.round(at)
    const visible = addDays(anchor, 7 * shift)
    setFocus(visible)
    if (Math.abs(shift) >= buffer - 1) {
      offset.current = at - shift
      setAnchor(visible)
    } else offset.current = at
  }
  const visibleMonth = addDays(focus, 17)
  function page(n: number) {
    const next = stepMonth(visibleMonth, n)
    const top = monday(next)
    setAnchor(top)
    setFocus(top)
    offset.current = 0
    viewport.current!.scrollTop = buffer * height()
    setMonth(next)
  }
  return (
    <div ref={wrapper} className="calendar miniWeeks">
      <header>
        <strong className="grow">{monthName(visibleMonth, l)}</strong>
        <IconButton title={t('Предыдущий месяц', 'Previous month')} onClick={() => page(-1)}>
          <ChevronLeft />
        </IconButton>
        <IconButton title={t('Следующий месяц', 'Next month')} onClick={() => page(1)}>
          <ChevronRight />
        </IconButton>
      </header>
      <div className="calGrid">
        {weekdays(t).map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <div className="miniViewport" ref={viewport} onScroll={scroll}>
        {Array.from({ length: 2 * buffer + 6 }, (_, index) => {
          const firstDay = addDays(anchor, (index - buffer) * 7)
          return (
            <div className="calGrid" key={firstDay}>
              {days(firstDay, 7).map((day) => (
                <button
                  key={day}
                  type="button"
                  aria-label={day}
                  aria-pressed={day === value}
                  tabIndex={day >= focus && diff(day, focus) < 42 ? 0 : -1}
                  className={[
                    day === today ? 'today' : '',
                    day === value ? 'selected' : '',
                    start(day) !== start(visibleMonth) ? 'mutedDay' : '',
                  ].join(' ')}
                  onClick={() => select(day === value ? '' : day)}
                >
                  <span>{+day.slice(-2)}</span>
                  {tasks.some((a) => includesDate(a, day)) && <i />}
                </button>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}

type Schedule = Pick<Task, 'date' | 'endDate' | 'time' | 'endTime'>
// Calendar days are civil dates. Moving across a DST boundary must keep
// the same wall clock times. Only a timed drop changes the clock values.
function shifted(task: Task, date: string, at?: number): Schedule {
  const span = task.endDate && task.date ? diff(task.endDate, task.date) : 0
  const result = { date, endDate: task.endDate ? addDays(date, span) : '', time: task.time, endTime: task.endTime }
  if (at !== undefined) {
    result.time = clock(at)
    if (task.endTime && task.time) {
      const finish = span * 1440 + minutes(task.endTime) + at - minutes(task.time)
      result.endTime = clock(finish % 1440)
      result.endDate = finish >= 1440 ? addDays(date, Math.floor(finish / 1440)) : ''
    }
  }
  return result
}

type Pointer = PointerEvent<HTMLButtonElement>
type Drag = { task: Task; x: number; y: number; next?: Schedule }
type Origin = { task: Task; id: number; x: number; y: number; days: number; minutes: number; moved: boolean }

// A pointer can land on another chip. Use the underlying day column,
// not the target of the captured event. Preserve the grabbed day of a bar.
function dropAt(x: number, y: number) {
  return document
    .elementsFromPoint(x, y)
    .find((el): el is HTMLElement => el instanceof HTMLElement && !!el.dataset.calendarDay)
}
function minuteAt(y: number, el: HTMLElement) {
  const rect = el.getBoundingClientRect()
  return ((y - rect.top) / rect.height) * 1440
}
function useReschedule() {
  const { busy, open, run, t } = useStudio()
  const ref = useRef<Origin | null>(null)
  const [drag, setDrag] = useState<Drag>()
  const suppressed = useRef(false)
  function cancel() {
    ref.current = null
    setDrag(undefined)
  }
  useEffect(() => {
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', cancel)
    }
  }, [])
  function save(task: Task, next?: Schedule) {
    if (!next || busy || (next.date === task.date && next.time === task.time)) return
    run(
      () => api('tasks/' + task.id, { ...next, updatedAt: task.updatedAt }),
      t('Съёмка перенесена', 'Shoot rescheduled'),
    )
  }
  function handlers(task: Task) {
    const target = (e: Pointer, p: Origin) => {
      const slot = dropAt(e.clientX, e.clientY)
      if (!slot) return
      const date = addDays(slot.dataset.calendarDay!, -p.days)
      let at: number | undefined
      if (slot.dataset.timed) {
        at = clamp(Math.round((minuteAt(e.clientY, slot) - p.minutes) / 15) * 15, 0, 1425)
        if (p.task.time && Math.abs(e.clientY - p.y) < 4) at = minutes(p.task.time)
      }
      return shifted(p.task, date, at)
    }
    return {
      onPointerDown(e: Pointer) {
        suppressed.current = false
        if (!e.isPrimary || e.button !== 0 || busy) return
        const slot = dropAt(e.clientX, e.clientY)
        const offset = slot && task.date ? diff(slot.dataset.calendarDay!, task.date) : 0
        ref.current = {
          task,
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          moved: false,
          days: offset,
          minutes: slot?.dataset.timed ? minuteAt(e.clientY, slot) - minutes(task.time) : 0,
        }
        e.currentTarget.setPointerCapture(e.pointerId)
      },
      onPointerMove(e: Pointer) {
        const p = ref.current
        if (!p || e.pointerId !== p.id) return
        if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < (e.pointerType === 'touch' ? 9 : 5)) return
        p.moved = true
        suppressed.current = true
        setDrag({ task, x: e.clientX, y: e.clientY, next: target(e, p) })
      },
      onPointerUp(e: Pointer) {
        const p = ref.current
        if (!p || p.id !== e.pointerId) return
        // A live update during the drag must not silently overwrite another
        // employee's changed dates. Submit the original revision for checking.
        if (p.moved) save(p.task, target(e, p))
        cancel()
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onClick() {
        if (!suppressed.current) open('details', task.id)
        suppressed.current = false
      },
      onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
        if (!e.altKey || !task.date || !e.key.startsWith('Arrow')) return
        e.preventDefault()
        const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown'
        const delta = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1
        if (vertical && e.currentTarget.closest('[data-timed]')) {
          const at = minutes(task.time) + delta * 15
          save(task, shifted(task, addDays(task.date, Math.floor(at / 1440)), (at + 1440) % 1440))
        } else save(task, shifted(task, addDays(task.date, delta * (vertical ? 7 : 1))))
      },
    }
  }
  return { drag, handlers }
}
type Controls = ReturnType<typeof useReschedule>

function Chip({
  task,
  controls,
  style,
  classes = '',
}: {
  task: Task
  controls: Controls
  style?: CSSProperties
  classes?: string
}) {
  const { t, l, data, today } = useStudio()
  const category = data.classes.find((c) => c.id === task.classId)
  const cancelled = task.status === 'cancelled'
  const title = titleOf(task, t)
  const status = names(t)[stage(task)]
  const text = [title, when(task, today, l, true), category?.name, status, task.location].filter(Boolean).join(', ')
  const label = names(t).details + ' · ' + text
  return (
    <button
      type="button"
      aria-label={label}
      title={text}
      className={[
        'calChip',
        stage(task),
        classes,
        warning(task) ? 'needsInfo' : '',
        controls.drag?.task.id === task.id ? 'moving' : '',
      ].join(' ')}
      data-task-id={task.id}
      style={{ ...style, '--category': category?.color } as CSSProperties}
      aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"
      {...controls.handlers(task)}
    >
      {cancelled && <span className="calCancelled">{status}</span>}
      {pinnedFor(task, data) && <Pin className="calPin" />}
      {task.time && (
        <time>
          {task.time}
          {task.endTime && !spans(task) && <span>–{task.endTime}</span>}
        </time>
      )}
      <span className="calName">{title}</span>
    </button>
  )
}

type Bar = { task: Task; start: number; stop: number; row: number }
function pack(tasks: Task[], from: string) {
  const to = addDays(from, 6)
  const visible = tasks
    .filter((a) => a.date && a.date <= to && end(a) >= from)
    .sort((a, b) => Number(spans(b)) - Number(spans(a)) || sortByDate(a, b))
  // Spanning shoots are placed first. An event on Saturday must not
  // reserve an empty row on a Monday of the same week.
  const nextRow = Array<number>(7).fill(0)
  const bars: Bar[] = visible.map((task) => {
    const start = Math.max(0, diff(task.date, from))
    const stop = Math.min(6, diff(end(task), from))
    const row = Math.max(...nextRow.slice(start, stop + 1))
    nextRow.fill(row + 1, start, stop + 1)
    return { task, start, stop, row }
  })
  return { bars, count: Math.max(...nextRow) }
}

type RowProps = Pick<Props, 'tasks' | 'select' | 'value'> & { from: string; controls: Controls; month?: string }
function WeekRow({ from, month, value, select, tasks, controls }: RowProps) {
  const { t, today, open } = useStudio()
  const week = days(from, 7)
  const { bars, count } = pack(tasks, from)
  const compact = !month
  const limit = week.includes(value) ? Infinity : 3
  const rows = Math.max(compact ? 0 : 2, Math.min(count, limit))
  const gridTemplateRows =
    'var(--day-label) ' +
    (rows ? 'repeat(' + rows + ',var(--bar-height)) ' : '') +
    (count > rows ? '23px ' : '') +
    'minmax(6px,1fr)'
  return (
    <div className={'calWeekRow' + (compact ? ' compact' : '')} style={{ gridTemplateRows }}>
      {week.map((day, index) => {
        const selected = value === day,
          next = controls.drag?.next
        const hidden = bars.filter((b) => b.row >= rows && b.start <= index && b.stop >= index).length
        return (
          <div
            key={day}
            style={{ gridColumn: index + 1, gridRow: '1/-1' }}
            data-calendar-day={day}
            className={[
              'calCell',
              month && start(day) !== start(month) ? 'otherMonth' : '',
              selected ? 'chosen' : '',
              index > 4 ? 'weekend' : '',
              next && day >= next.date && day <= (next.endDate || next.date) ? 'dropping' : '',
            ].join(' ')}
          >
            <button
              type="button"
              className="calDate"
              aria-label={day}
              aria-current={day === today ? 'date' : undefined}
              aria-pressed={selected}
              onClick={() => select(selected ? '' : day)}
            >
              {compact && <small>{weekdays(t)[index]}</small>}
              <span className={day === today ? 'today' : ''}>{+day.slice(-2)}</span>
            </button>
            <button
              className="calAdd"
              aria-label={names(t).create + ' ' + day}
              type="button"
              onClick={() => {
                select(day)
                open('create')
              }}
            >
              <Plus />
            </button>
            {!!hidden && (
              <button className="calMore" type="button" onClick={() => select(day)}>
                +{hidden} <span>{t('ещё', 'more')}</span>
              </button>
            )}
          </div>
        )
      })}
      {bars
        .filter((b) => b.row < rows)
        .map(({ task, start, stop, row }) => (
          <Chip
            key={task.id}
            task={task}
            controls={controls}
            style={{ gridColumn: start + 1 + ' / ' + (stop + 2), gridRow: row + 2 }}
            classes={[
              stop > start ? 'spanDays' : '',
              task.date < from ? 'continued' : '',
              end(task) > week[6] ? 'continues' : '',
            ].join(' ')}
          />
        ))}
    </div>
  )
}

const hourHeight = 64
type Timed = { task: Task; from: number; to: number; lane: number; width: number }
// Split only simultaneous shoots into columns. A later, nonoverlapping
// group can use the full day width even if the morning was crowded.
function timedLayout(tasks: Task[]) {
  const placed: Timed[] = []
  let group: Timed[] = [],
    lanes: number[] = []
  for (const task of [...tasks].sort(sortByDate)) {
    const from = minutes(task.time)
    const to = Math.min(1440, Math.max(from + 26, task.endTime ? minutes(task.endTime) : from + 60))
    if (lanes.every((until) => until <= from)) {
      group = []
      lanes = []
    }
    let lane = lanes.findIndex((until) => until <= from)
    if (lane === -1) lane = lanes.length
    lanes[lane] = to
    const item = { task, from, to, lane, width: 1 }
    placed.push(item)
    group.push(item)
    for (const event of group) event.width = lanes.length
  }
  return placed
}
function Now({ timeZone }: { timeZone: string }) {
  const [now, set] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => set(new Date()), 30000)
    return () => clearInterval(timer)
  }, [])
  const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone })
  return <div className="calNow" style={{ top: (minutes(time) / 1440) * 100 + '%' }} aria-hidden="true" />
}
function Timeline({ from, controls, tasks, value, select }: RowProps) {
  const { t, today, data } = useStudio()
  const scroller = useRef<HTMLDivElement>(null)
  const week = days(from, 7)
  const timed = tasks.filter((a) => a.time && !spans(a) && week.includes(a.date))
  const earliest = Math.min(9 * 60, ...timed.map((a) => minutes(a.time)))
  const visibleDay = value || today
  // Reset the window on a new week, never during live updates or dragging.
  useLayoutEffect(() => {
    const el = scroller.current!
    el.scrollTop = Math.max(0, Math.floor(earliest / 60) - 1) * hourHeight
    const on = el.querySelector<HTMLElement>('[data-timed][data-calendar-day="' + visibleDay + '"]')
    el.scrollLeft = on ? on.offsetLeft - el.clientWidth / 2 + on.offsetWidth / 2 : 0
  }, [from])
  const drag = controls.drag
  useEffect(() => {
    if (!drag) return
    const el = scroller.current!,
      r = el.getBoundingClientRect()
    if (drag.x < r.left || drag.x > r.right || drag.y < r.top || drag.y > r.bottom) return
    const dx = drag.x > r.right - 30 ? 6 : drag.x < r.left + 60 ? -6 : 0
    const dy = drag.y > r.bottom - 28 ? 8 : drag.y < r.top + 75 ? -8 : 0
    if (!dx && !dy) return
    const timer = setInterval(() => el.scrollBy(dx, dy), 24)
    return () => clearInterval(timer)
  }, [drag?.x, drag?.y])
  return (
    <div className="calTimeline" ref={scroller} style={{ '--hour': hourHeight + 'px' } as CSSProperties}>
      <div className="calTimelineInner">
        <div className="calWeekHead">
          <div className="calZone" aria-hidden="true">
            <CalendarClock />
          </div>
          <WeekRow
            from={from}
            controls={controls}
            tasks={tasks.filter((a) => !a.time || spans(a))}
            select={select}
            value={value}
          />
        </div>
        <div className="calColumns">
          <div className="calHours">
            {Array.from({ length: 24 }, (_, i) => (
              <span key={i}>{clock(i * 60)}</span>
            ))}
          </div>
          {week.map((day) => {
            const next = drag?.next
            const active = next && next.date === day
            return (
              <div
                key={day}
                data-calendar-day={day}
                data-timed="true"
                className={'calClockDay' + (day === value ? ' chosen' : '') + (active ? ' dropping' : '')}
              >
                <button
                  className="calEmptyTime"
                  aria-label={t('Выбрать день', 'Select day') + ' ' + day}
                  onClick={() => select(day === value ? '' : day)}
                />
                {timedLayout(timed.filter((a) => a.date === day)).map(({ task, from, to, lane, width }) => (
                  <Chip
                    key={task.id}
                    task={task}
                    controls={controls}
                    classes="timed"
                    style={{
                      top: (from / 1440) * 100 + '%',
                      height: 'calc(' + ((to - from) / 1440) * 100 + '% - 2px)',
                      left: (lane / width) * 100 + '%',
                      width: 'calc(' + 100 / width + '% - 4px)',
                    }}
                  />
                ))}
                {day === today && <Now timeZone={data.timeZone} />}
                {active && next.time && (
                  <div className="calDropTime" style={{ top: (minutes(next.time) / 1440) * 100 + '%' }}>
                    {next.time}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function weekName(first: string, lang: string) {
  const format = new Intl.DateTimeFormat(lang === 'ru' ? 'ru' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return format.formatRange(new Date(first), new Date(addDays(first, 6))).replace(/\sг\./g, '')
}

export function BigCalendar({ month, setMonth, value, select, tasks }: Props) {
  const { t, l, today } = useStudio()
  const [weekly, setWeekly] = useState(false)
  const controls = useReschedule()
  const { drag } = controls
  // On a phone the month grid can be taller than the viewport.
  useEffect(() => {
    if (weekly || !drag) return
    const top = document.querySelector('.workspace>.top')?.getBoundingClientRect().bottom || 0
    const dy = drag.y < top + 32 ? -8 : drag.y > window.innerHeight - 32 ? 8 : 0
    if (!dy) return
    const timer = setInterval(() => window.scrollBy(0, dy), 24)
    return () => clearInterval(timer)
  }, [weekly, drag?.y])
  const first = monday(weekly ? month : start(month))
  const weeks = weekly ? 1 : Math.ceil(diff(stepMonth(month, 1), first) / 7)
  const unscheduled = tasks.filter((task) => !task.date)
  function move(day: string) {
    select('')
    setMonth(day)
  }
  function page(n: number) {
    move(weekly ? addDays(month, 7 * n) : stepMonth(month, n))
  }
  const previous = weekly ? t('Предыдущая неделя', 'Previous week') : t('Предыдущий месяц', 'Previous month')
  const next = weekly ? t('Следующая неделя', 'Next week') : t('Следующий месяц', 'Next month')
  return (
    <section className="calendar large schedule" aria-label={names(t).calendar}>
      <header className="scheduleTitle">
        <div className="calPeriod">
          <IconButton title={previous} onClick={() => page(-1)}>
            <ChevronLeft />
          </IconButton>
          <strong aria-live="polite">{weekly ? weekName(first, l) : monthName(month, l)}</strong>
          <IconButton title={next} onClick={() => page(1)}>
            <ChevronRight />
          </IconButton>
        </div>
        <button type="button" className="outline small calToday" onClick={() => move(today)}>
          {t('Сегодня', 'Today')}
        </button>
        <div className="calSwitch">
          <button type="button" aria-pressed={!weekly} onClick={() => setWeekly(false)}>
            {t('Месяц', 'Month')}
          </button>
          <button type="button" aria-pressed={weekly} onClick={() => setWeekly(true)}>
            {t('Неделя', 'Week')}
          </button>
        </div>
      </header>
      {!!unscheduled.length && (
        <details className="calUnscheduled">
          <summary>
            {t('Без даты', 'Unscheduled')} · {unscheduled.length}
          </summary>
          <div>
            {unscheduled.map((task) => (
              <Chip key={task.id} task={task} controls={controls} />
            ))}
          </div>
        </details>
      )}
      {weekly ? (
        <Timeline from={first} controls={controls} tasks={tasks} value={value} select={select} />
      ) : (
        <div className="calMonth">
          <div className="calDays">
            {weekdays(t).map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          {Array.from({ length: weeks }, (_, index) => {
            const from = addDays(first, index * 7)
            return (
              <WeekRow
                key={from}
                from={from}
                month={month}
                controls={controls}
                tasks={tasks}
                value={value}
                select={select}
              />
            )
          })}
        </div>
      )}
      {drag?.next && (
        <div
          className="calGhost"
          style={{
            left: clamp(drag.x - 90, 8, window.innerWidth - 210),
            top: drag.y > 85 ? drag.y - 77 : drag.y + 20,
          }}
        >
          <b>{titleOf(drag.task, t)}</b>
          <span>
            {dateText(drag.next.date, today, l)} {drag.next.time}
          </span>
        </div>
      )}
    </section>
  )
}
