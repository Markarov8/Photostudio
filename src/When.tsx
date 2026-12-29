import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, X } from 'lucide-react'
import { addDays, names, useStudio, type Fields } from './model'
import { DateInput } from './DateInput'
import { CalendarGrid } from './ui'

type Schedule = Pick<Fields, 'date' | 'time' | 'endDate'>

export function invalidRange(a: Schedule) {
  return !!(a.endDate && (!a.date || a.endDate < a.date))
}

function Sheet({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const d = useRef<HTMLDialogElement>(null)
  const { t } = useStudio()
  useLayoutEffect(() => {
    const current = d.current!
    current.showModal()
    return () => current.close()
  }, [])
  return <dialog className="pickerSheet" aria-label={title} ref={d} onCancel={e => { e.preventDefault(); e.stopPropagation(); close() }}
    onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) close() }}>
    <div><header className="row"><strong className="grow">{title}</strong>
      <button type="button" className="icon" aria-label={t('Закрыть','Close')} onClick={close}><X/></button>
    </header>{children}</div>
  </dialog>
}

export function MonthButton({ month, pick, children }: { month: string; pick: (d: string) => void; children: ReactNode }) {
  const { t, l, today } = useStudio()
  const [year, set] = useState<number>()
  const title = t('Месяц и год', 'Month and year')
  function choose(d: string) { set(undefined); pick(d) }
  return <>
    <button className="choosePeriod" type="button" title={title} onClick={() => set(+month.slice(0,4))}>
      <strong aria-live="polite">{children}</strong><ChevronDown/>
    </button>
    {year !== undefined && <Sheet title={title} close={() => set(undefined)}>
      <div className="pickYear">
        <button type="button" aria-label={t('Предыдущий год','Previous year')} disabled={year <= 1001} onClick={() => set(year - 1)}><ChevronLeft/></button>
        <input aria-label={t('Год','Year')} type="number" min={1001} max={9998} value={year || ''} onChange={e => set(+e.target.value)}/>
        <button type="button" aria-label={t('Следующий год','Next year')} disabled={year >= 9998} onClick={() => set(year + 1)}><ChevronRight/></button>
      </div>
      <div className="monthChoices">
        {Array.from({ length: 12 }, (_, i) => {
          const key = year + '-' + String(i+1).padStart(2,'0')
          return <button key={i} type="button" disabled={year < 1001 || year > 9998} aria-pressed={month.startsWith(key)}
            onClick={() => choose(key+'-01')}>{new Intl.DateTimeFormat(l,{ month: 'long' }).format(new Date(2026,i,1))}</button>
        })}
      </div>
      <button type="button" className="textBtn" onClick={() => choose(today)}>{t('Текущий месяц','This month')}</button>
    </Sheet>}
  </>
}

const two = (n: number) => String(n).padStart(2,'0')
function Wheel({ length, initial, title, change }: { length: number; initial: number; title: string; change: (n: number) => void }) {
  const list = useRef<HTMLDivElement>(null)
  const [selected, set] = useState(initial)
  useLayoutEffect(() => {
    // The parent dialog is attached to the top layer after its children mount.
    const frame = requestAnimationFrame(() => { if (list.current) list.current.scrollTop = initial * 44 })
    return () => cancelAnimationFrame(frame)
  }, [initial])
  const choose = (n: number) => {
    const value = Math.max(0, Math.min(length - 1, n))
    set(value)
    change(value)
  }
  return <div ref={list} role="listbox" aria-label={title} className="dial"
    onScroll={e => choose(Math.round(e.currentTarget.scrollTop / 44))}>
    {Array.from({ length }, (_, n) =>
      <button key={n} role="option" aria-selected={n === selected} type="button"
        onClick={() => { list.current!.scrollTop = n * 44; choose(n) }}>{two(n)}</button>)}
  </div>
}

function Time({ label, value, change }: { label: string; value: string; change: (s: string) => void }) {
  const { t } = useStudio()
  const [dial, show] = useState<number[]>()
  const current = (value || '09:00').split(':').map(Number)
  return <div className="clockField">
    <label>{label}
      <input className={'timeTyped ' + (!value ? 'blank' : '')} type="time" aria-label={label} value={value}
        onChange={e => change(e.target.value)}/>
    </label>
    <button type="button" className={'timeWheelButton ' + (!value ? 'blank' : '')} aria-label={label}
      onClick={() => show(current)}><Clock3/>{value || '––:––'}</button>
    {dial && <Sheet title={label} close={() => show(undefined)}>
      <div className="wheels">
        <Wheel title={t('Часы','Hours')} initial={current[0]} length={24} change={n => show(prev => prev && [n, prev[1]])}/>
        <b>:</b>
        <Wheel title={t('Минуты','Minutes')} initial={current[1]} length={60} change={n => show(prev => prev && [prev[0], n])}/>
      </div>
      <div className="row">
        <button type="button" className="outline" onClick={() => {change(''); show(undefined)}}>{t('Очистить','Clear')}</button>
        <button type="button" className="primary grow" onClick={() => {change(dial.map(two).join(':')); show(undefined)}}>
          <Check/>{t('Готово','Done')} · {dial.map(two).join(':')}</button>
      </div>
    </Sheet>}
  </div>
}

export function WhenFields({ value: v, patch }: { value: Schedule; patch: (p: Partial<Schedule>) => void }) {
  const { t, today, data } = useStudio()
  const labels = names(t)
  const [several, multi] = useState(!!v.endDate && v.endDate !== v.date)
  const [which, calendar] = useState<'date' | 'endDate'>()
  const [month, setMonth] = useState(v.date || today)
  function pick(key: 'date' | 'endDate', date: string) {
    calendar(undefined)
    patch(key === 'date' ? { date, ...(!several ? {endDate:''} : {}) } : { endDate: date })
  }
  function field(key: 'date' | 'endDate') {
    return <label className="dateField">{labels[key]}
      <div className="row">
        <DateInput label={labels[key]} value={v[key]} change={date => pick(key,date)}/>
        <button type="button" className="icon" aria-label={t('Открыть календарь','Open calendar') + ' · ' + labels[key]}
          onClick={() => { setMonth(v[key] || v.date || today); calendar(which === key ? undefined : key) }}><CalendarDays/></button>
      </div>
    </label>
  }
  return <section className="whenFields span2">
    <div className="whenModes">
      <label className="check"><input type="checkbox" checked={several} onChange={e => {
        multi(e.target.checked); calendar(undefined)
        patch({ endDate: e.target.checked && v.date ? addDays(v.date,1) : '' })
      }}/>{t('Несколько дней','Several days')}</label>
      <div className="quickDays">
        {[0,1].map(n => <button key={n} type="button" className="textBtn" onClick={() => pick('date', addDays(today,n))}>
          {n ? t('Завтра','Tomorrow') : t('Сегодня','Today')}</button>)}
      </div>
    </div>
    <div className="whenGrid">
      {field('date')}
      <Time label={labels.time} value={v.time} change={time => patch({time})}/>
      {several && field('endDate')}
    </div>
    {which && <CalendarGrid tasks={data.tasks} value={v[which]} select={date => pick(which,date)} month={month} setMonth={setMonth}/>}
    {invalidRange(v) && <div className="notice">{t('Последняя дата не может быть раньше первой.','The last date cannot be before the first.')}</div>}
  </section>
}
