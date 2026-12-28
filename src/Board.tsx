import { useEffect, useRef, useState } from 'react'
import {
  MoreHorizontal,
  CalendarDays,
  MapPin,
  UserRoundPlus,
  Pin,
  PinOff,
  Pencil,
  ChevronDown,
  PanelsTopLeft,
  Columns3,
  List,
  SlidersHorizontal,
  Plus,
  Clock3,
  Check,
  Link2,
  X,
  CalendarCheck2,
} from 'lucide-react'
import {
  api,
  ids,
  stage,
  stages,
  media,
  needs,
  canEdit,
  mine,
  warning,
  names,
  sortByDate,
  dateText,
  titleOf,
  useStudio,
  when,
  type Task,
  type Page,
  type Stage,
} from './model'
import { Avatar, Badges, Cover, IconButton, StageLabel, Dialog, CalendarGrid, Empty } from './ui'

function Owners({ a }: { a: Task }) {
  const { data, t } = useStudio()
  const users = data.users.filter((u) => mine(a, u))
  const free = stage(a) === 'free'
  const who = needs(a, 'photo')
    ? t('Нужен фотограф', 'Photographer needed')
    : t('Нужен видеограф', 'Videographer needed')
  const compact = users.map((u) => u.name.split(' ')[0]).join(', ')
  return (
    <div className="owners">
      <span className="avatars">
        {users.length ? (
          users.map((u) => <Avatar key={u.id} user={u} size={27} />)
        ) : (
          <span className="vacancy">
            <UserRoundPlus />
          </span>
        )}
      </span>
      <span>
        {!users.length ? t('Не назначен', 'Unassigned') : free ? who : users.length === 1 ? users[0].name : compact}
      </span>
    </div>
  )
}
function CardMenu({ a }: { a: Task }) {
  const { t, data, run, open } = useStudio()
  const [shown, show] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!shown) return
    function outside(e: Event) {
      if (!ref.current?.contains(e.target as Node)) show(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') show(false)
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
  const p = data.pins.includes(a.id)
  return (
    <div className="more" ref={ref}>
      <IconButton title={t('Действия', 'Actions')} onClick={() => show(!shown)}>
        <MoreHorizontal />
      </IconButton>
      {shown && (
        <div className="pop stack" onClick={() => show(false)}>
          <button onClick={() => open('details', a.id)}>
            <PanelsTopLeft />
            {t('Открыть', 'Open')}
          </button>
          {canEdit(a, data.me) && (
            <button onClick={() => open('edit', a.id)}>
              <Pencil />
              {t('Изменить', 'Edit')}
            </button>
          )}
          <button onClick={() => run(() => api('pins', { taskId: a.id, pinned: !p }))}>
            {p ? <PinOff /> : <Pin />}
            {p ? t('Открепить', 'Unpin') : t('Закрепить', 'Pin')}
          </button>
          {canEdit(a, data.me) && ['busy', 'processing'].includes(stage(a)) && (
            <button
              onClick={() =>
                run(() =>
                  api('tasks/' + a.id, {
                    updatedAt: a.updatedAt,
                    status: a.status === 'open' ? 'processing' : 'done',
                  }),
                )
              }
            >
              {a.status === 'open' ? <Clock3 /> : <Check />}
              {a.status === 'open' ? t('На обработку', 'Start editing') : t('Завершить', 'Complete')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
function Card({ a, list = false }: { a: Task; list?: boolean }) {
  const { data, t, today, l, open, run, busy } = useStudio()
  const available = media.filter((m) => needs(a, m) && data.me[m])
  const free = stage(a) === 'free'
  const show = () => open('details', a.id)
  const claim = () =>
    available.length === 1
      ? run(
          () => api('tasks/' + a.id + '/claim', { role: available[0], take: true }),
          t('Съёмка назначена вам', 'Shoot assigned to you'),
        )
      : show()
  return (
    <article className={'card' + (warning(a) ? ' warning' : '') + (list ? ' listCard' : '')}>
      {!list && <Cover cover={a.cover} />}
      <div className="cardBody">
        <div className="cardTop">
          <Badges a={a} />
          {data.pins.includes(a.id) && <Pin className="pinMark" />}
          <CardMenu a={a} />
        </div>
        <h3>
          <button className="stretched" onClick={show}>
            {titleOf(a, t)}
          </button>
        </h3>
        <div className="meta">
          <span>
            <CalendarDays />
            {when(a, today, l)}
          </span>
          <span>
            <MapPin />
            {a.location || t('Место не указано', 'Location missing')}
          </span>
        </div>
        {list && <StageLabel value={stage(a)} />}
        <footer>
          <Owners a={a} />
          {free && !!available.length ? (
            <button className="small take" onClick={claim} disabled={busy}>
              {t('Взять', 'Claim')}
            </button>
          ) : (
            free &&
            data.me.director && (
              <button className="small assign" onClick={show}>
                {t('Назначить', 'Assign')}
              </button>
            )
          )}
          {a.archive && (
            <a href={a.archive} target="_blank" rel="noopener noreferrer" title={t('Архив', 'Archive')}>
              <Link2 />
            </a>
          )}
        </footer>
      </div>
    </article>
  )
}
export const initial = { format: '', person: 0, flag: false, pin: false, personal: false, stage: '' }
export type Filter = typeof initial
type Tools = {
  page: Page
  date: string
  selectDate: (s: string) => void
  month: string
  setMonth: (s: string) => void
  filter: Filter
  update: (s: Filter) => void
  reset: () => void
}
export function FilterDialog({
  filter,
  update,
  page,
  reset,
}: {
  filter: Filter
  update: (f: Filter) => void
  page: Page
  reset: () => void
}) {
  const { t, data, close } = useStudio()
  const [f, set] = useState(filter)
  const choices: Stage[] =
    page === 'history' ? ['done', 'cancelled'] : page === 'calendar' ? [...stages, 'done'] : stages
  return (
    <Dialog title={names(t).filters}>
      <div className="stack">
        <label>
          {names(t).media}
          <select value={f.format} onChange={(e) => set({ ...f, format: e.target.value })}>
            <option value="">{t('Все форматы', 'All media')}</option>
            {['photo', 'video', 'report', 'documents'].map((v) => (
              <option key={v} value={v}>
                {names(t)[v as 'photo']}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Этап', 'Stage')}
          <select value={f.stage} onChange={(e) => set({ ...f, stage: e.target.value })}>
            <option value="">{t('Все этапы', 'All stages')}</option>
            {choices.map((v) => (
              <option value={v} key={v}>
                {names(t)[v]}
              </option>
            ))}
          </select>
        </label>
        {page !== 'mine' && (
          <label>
            {t('Исполнитель', 'Assignee')}
            <select value={f.person} onChange={(e) => set({ ...f, person: +e.target.value })}>
              <option value="0">{t('Все сотрудники', 'All team members')}</option>
              {data.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={f.flag} onChange={(e) => set({ ...f, flag: e.target.checked })} />
          {t('Требуют уточнения', 'Missing information')}
        </label>
        <label className="check">
          <input type="checkbox" checked={f.pin} onChange={(e) => set({ ...f, pin: e.target.checked })} />
          {t('Только закреплённые', 'Pinned only')}
        </label>
        <div className="row end">
          <button
            className="outline"
            onClick={() => {
              reset()
              close()
            }}
          >
            {t('Сбросить', 'Reset')}
          </button>
          <button
            className="primary"
            onClick={() => {
              update(f)
              close()
            }}
          >
            {t('Применить', 'Apply')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
export function DateDialog({ month, setMonth, date, selectDate, page }: Tools) {
  const { t, data, today, close } = useStudio()
  const select = (s: string) => {
    selectDate(s)
    close()
  }
  return (
    <Dialog title={names(t).dates}>
      <div className="stack">
        <CalendarGrid
          tasks={data.tasks.filter((a) =>
            page === 'history' ? ['done', 'cancelled'].includes(a.status) : a.status !== 'cancelled',
          )}
          month={month}
          setMonth={setMonth}
          value={date}
          select={select}
        />
        <label>
          {names(t).date}
          <input
            type="date"
            value={date}
            onChange={(e) => {
              if (e.target.value) selectDate(e.target.value)
            }}
          />
        </label>
        <div className="row">
          <button className="outline" onClick={() => select('')}>
            {t('Все даты', 'All dates')}
          </button>
          <button className="outline" onClick={() => select(today)}>
            {t('Сегодня', 'Today')}
          </button>
          <button className="primary grow" onClick={close}>
            {t('Готово', 'Done')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
export function Board({
  page,
  date,
  selectDate,
  month,
  setMonth,
  filter: f,
  update,
  search,
  reset,
}: Tools & { search: string }) {
  const { t, l, open, today, data } = useStudio()
  const [mode, setMode] = useState(localStorage.getItem('kadr-view') || 'board')
  function view(s: string) {
    localStorage.setItem('kadr-view', s)
    setMode(s)
  }
  const calendar = page === 'calendar',
    history = page === 'history'
  const list = calendar || history || mode === 'list'
  const count = [f.format, f.person, f.pin, f.flag, f.stage].filter(Boolean).length
  const filtered = data.tasks.filter((a) => {
    const archived = ['done', 'cancelled'].includes(a.status)
    if (calendar ? a.status === 'cancelled' : history !== archived) return false
    if ((page === 'mine' || f.personal) && !mine(a, data.me)) return false
    if (f.format && !(f.format === 'photo' ? a.photo : f.format === 'video' ? a.video : f.format === a.kind))
      return false
    if (f.person && !media.some((m) => ids(a, m).includes(f.person))) return false
    if ((f.flag && !warning(a)) || (f.pin && !data.pins.includes(a.id)) || (f.stage && stage(a) !== f.stage))
      return false
    return [
      a.title,
      a.notes,
      a.location,
      a.customer,
      a.contact,
      ...data.users.filter((u) => mine(a, u)).map((u) => u.name),
    ]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase())
  })
  const tasks = filtered
    .filter((a) => (date ? a.date === date : !calendar || a.date.startsWith(month.slice(0, 7))))
    .sort(
      (a, b) =>
        Number(data.pins.includes(b.id)) - Number(data.pins.includes(a.id)) ||
        (history ? -1 : 1) * sortByDate(a, b),
    )
  const clear = () => {
    reset()
    selectDate('')
  }
  return (
    <>
      <div className="toolbar">
        {!calendar && !history ? (
          <div className="tabs">
            <button className={list ? '' : 'on'} aria-pressed={!list} onClick={() => view('board')}>
              <Columns3 />
              {t('Доска', 'Board')}
            </button>
            <button className={list ? 'on' : ''} aria-pressed={list} onClick={() => view('list')}>
              <List />
              {t('Список', 'List')}
            </button>
          </div>
        ) : (
          <button
            className={'plain' + (f.personal ? ' accent' : '')}
            onClick={() => update({ ...f, personal: !f.personal })}
            aria-pressed={f.personal}
          >
            <CalendarCheck2 />
            {names(t).mine}
            {f.personal && <Check />}
          </button>
        )}
        <div className="row">
          <button
            className={'outline dateButton' + (date ? ' active' : '')}
            onClick={() => (date ? selectDate('') : open('dates'))}
          >
            <CalendarDays />
            <span>{date ? dateText(date, today, l) : t('Все даты', 'All dates')}</span>
            {date ? <X /> : <ChevronDown />}
          </button>
          <button
            className={'outline filters' + (count ? ' active' : '')}
            aria-label={names(t).filters}
            onClick={() => open('filters')}
          >
            <SlidersHorizontal />
            <span>{names(t).filters}</span>
            {!!count && <b>{count}</b>}
          </button>
        </div>
      </div>
      {calendar && (
        <CalendarGrid
          month={month}
          setMonth={(d) => {
            setMonth(d)
            selectDate('')
          }}
          value={date}
          select={selectDate}
          large
          tasks={filtered}
        />
      )}
      {list ? (
        <section className="taskList">
          {tasks.map((a) => (
            <Card key={a.id} a={a} list />
          ))}
        </section>
      ) : (
        <div className="columns">
          {stages.map((value) => {
            const group = tasks.filter((a) => stage(a) === value)
            if (value === 'processing' && !history)
              group.sort(
                (a, b) => Number(data.pins.includes(b.id)) - Number(data.pins.includes(a.id)) || sortByDate(b, a),
              )
            return (
              <section key={value} className="column">
                <header>
                  <StageLabel value={value} />
                  <span className="count">{group.length}</span>
                  {value === 'free' && (
                    <IconButton title={names(t).create} onClick={() => open('create')}>
                      <Plus />
                    </IconButton>
                  )}
                </header>
                {group.map((a) => (
                  <Card key={a.id} a={a} />
                ))}
                {!group.length && <Empty />}
              </section>
            )
          })}
        </div>
      )}
      {!tasks.length && (
        <div className="noResults">
          {list && <Empty />}
          {!!count || date || search || f.personal ? (
            <button className="outline" onClick={clear}>
              <X />
              {t('Сбросить фильтры', 'Clear filters')}
            </button>
          ) : (
            !history && (
              <button className="outline" onClick={() => open('create')}>
                <Plus />
                {names(t).create}
              </button>
            )
          )}
        </div>
      )}
    </>
  )
}
