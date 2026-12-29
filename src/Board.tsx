import { useEffect, useRef, useState } from 'react'
import {
  MoreHorizontal,
  CalendarDays,
  MapPin,
  UserRoundPlus,
  Pin,
  GripVertical,
  Pencil,
  ChevronDown,
  PanelsTopLeft,
  Columns3,
  List,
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
  archiveHref,
  archiveLinks,
  pinnedFor,
  includesDate,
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
import { beginMove } from './drag'
import { BigCalendar } from './Calendar'
import { PinButton, Avatar, Badges, Cover, IconButton, StageLabel, Dialog, CalendarGrid, Empty } from './ui'

function Owners({ a }: { a: Task }) {
  const { data, t } = useStudio()
  const users = data.users.filter((u) => mine(a, u))
  const missing = media.find((m) => needs(a, m))
  const who =
    missing && a.status === 'open'
      ? data.roleNames[missing]
        ? t('Нужен специалист · ', 'Needed · ') + data.roleNames[missing]
        : missing === 'photo'
          ? t('Нужен фотограф', 'Photographer needed')
          : t('Нужен видеограф', 'Videographer needed')
      : ''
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
        {!users.length ? t('Не назначен', 'Unassigned') : users.length === 1 ? users[0].name : compact}
        {!!users.length && who && <small>{who}</small>}
      </span>
    </div>
  )
}
function CardMenu({ a }: { a: Task }) {
  const { t, run, open } = useStudio()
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

  return (
    <div className="menuControl" ref={ref}>
      <IconButton title={t('Действия', 'Actions')} onClick={() => show(!shown)}>
        <MoreHorizontal />
      </IconButton>
      {shown && (
        <div className="pop stack" onClick={() => show(false)}>
          <button onClick={() => open('details', a.id)}>
            <PanelsTopLeft />
            {t('Открыть', 'Open')}
          </button>
          <button onClick={() => open('edit', a.id)}>
            <Pencil />
            {t('Изменить', 'Edit')}
          </button>
          {stage(a) === 'busy' && (
            <button
              onClick={() =>
                run(() =>
                  api('tasks/' + a.id, {
                    updatedAt: a.updatedAt,
                    status: 'processing',
                  }),
                )
              }
            >
              <Clock3 />
              {t('На обработку', 'Start editing')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
function ArchiveIcon({ a }: { a: Task }) {
  const { t, open } = useStudio()
  const links = archiveLinks(a)
  if (!links.length) return null
  const href = links.length === 1 && archiveHref(links[0])
  const label = t('Архив', 'Archive')
  return href ? (
    <a
      className="archiveIsland"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      title={label}
    >
      <Link2 />
    </a>
  ) : (
    <button className="archiveIsland" title={label} aria-label={label} onClick={() => open('details', a.id)}>
      <Link2 />
      {links.length > 1 && links.length}
    </button>
  )
}
function Card({ a, list = false }: { a: Task; list?: boolean }) {
  const { data, t, today, l, open, run, busy, notify } = useStudio()
  const available = media.filter((m) => needs(a, m) && data.me[m])
  const current = stage(a)
  const drag = !list && !busy && a.status !== 'cancelled'
  function change(status: 'processing' | 'done' | 'open', clear = false) {
    run(() =>
      api('tasks/' + a.id, { updatedAt: a.updatedAt, status, ...(clear ? { photoIds: [], videoIds: [] } : {}) }),
    )
  }
  function move(to: Stage) {
    if (to === current) return
    if (current === 'free') return notify(t('Сначала назначьте исполнителя', 'Assign someone first'), true)
    if (
      to === 'free' &&
      !confirm(
        t(
          'Снять всех исполнителей и вернуть съёмку в свободные?',
          'Remove all assignees and return this shoot to Unassigned?',
        ),
      )
    )
      return
    change(to === 'processing' ? 'processing' : 'open', to === 'free')
  }
  const show = () => open('details', a.id)
  const claim = () =>
    available.length === 1
      ? run(
          () => api('tasks/' + a.id + '/claim', { role: available[0], take: true }),
          t('Съёмка назначена вам', 'Shoot assigned to you'),
        )
      : show()
  return (
    <article
      onPointerDown={
        drag
          ? (e) =>
              beginMove(e, titleOf(a, t), '[data-stage],[data-drop]', (el) =>
                move((el.dataset.stage || el.dataset.drop) as Stage),
              )
          : undefined
      }
      className={
        'card' +
        (a.status === 'cancelled' ? ' faded' : '') +
        (warning(a) ? ' warning' : '') +
        (list ? ' listCard' : '')
      }
    >
      {!list && <Cover cover={a.cover} />}
      <div className="cardBody">
        <div className="cardTop">
          {drag && (
            <span className="grip" title={t('Перетащить в другой этап', 'Drag to a different stage')}>
              <GripVertical />
            </span>
          )}
          <Badges a={a} />
          <div className="more">
            <ArchiveIcon a={a} />
            <PinButton a={a} />
            <CardMenu a={a} />
          </div>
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
          {a.status === 'open' && !!available.length ? (
            <button className="small take" onClick={claim} disabled={busy}>
              {t('Взять', 'Claim')}
            </button>
          ) : (
            current === 'free' && (
              <button className="small assign" onClick={show}>
                {t('Назначить', 'Assign')}
              </button>
            )
          )}
          {['busy', 'processing'].includes(current) && (
            <button className="small complete" disabled={busy} onClick={() => change('done')}>
              <Check />
              {t('Съёмка сдана', 'Delivered')}
            </button>
          )}
        </footer>
      </div>
    </article>
  )
}
export const initial = { format: '', classId: '', person: 0, flag: false, pin: false, personal: false, stage: '' }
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
function Filters({ filter: f, update, page, reset }: Pick<Tools, 'filter' | 'update' | 'page' | 'reset'>) {
  const { t, data } = useStudio()
  const choices: Stage[] =
    page === 'history'
      ? ['done', 'cancelled']
      : page === 'calendar'
        ? [...stages, 'done', 'cancelled']
        : [...stages, 'cancelled']
  return (
    <section className="filterBar" aria-label={names(t).filters}>
      <select
        value={f.format}
        aria-label={names(t).media}
        onChange={(e) => update({ ...f, format: e.target.value })}
      >
        <option value="">{t('Все форматы', 'All media')}</option>
        {media.map((m) => (
          <option key={m} value={m}>
            {names(t)[m]}
          </option>
        ))}
      </select>
      <select
        value={f.stage}
        aria-label={t('Этап', 'Stage')}
        onChange={(e) => update({ ...f, stage: e.target.value })}
      >
        <option value="">{t('Все этапы', 'All stages')}</option>
        {choices.map((m) => (
          <option key={m} value={m}>
            {names(t)[m]}
          </option>
        ))}
      </select>
      <select
        value={f.classId}
        aria-label={names(t).classId}
        onChange={(e) => update({ ...f, classId: e.target.value })}
      >
        <option value="">{t('Все классы', 'All classes')}</option>
        {data.classes.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      {page !== 'mine' && (
        <select
          value={f.person}
          aria-label={t('Исполнитель', 'Assignee')}
          onChange={(e) => update({ ...f, person: +e.target.value })}
        >
          <option value="0">{t('Все сотрудники', 'All team members')}</option>
          {data.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
      )}
      <label className="check">
        <input type="checkbox" checked={f.flag} onChange={(e) => update({ ...f, flag: e.target.checked })} />
        {t('Требуют уточнения', 'Missing information')}
      </label>
      <button
        className={'plain' + (f.pin ? ' accent' : '')}
        aria-pressed={f.pin}
        onClick={() => update({ ...f, pin: !f.pin })}
      >
        <Pin />
        {t('Закреплённые', 'Pinned')}
      </button>
      {Object.values(f).some(Boolean) && (
        <button className="plain" onClick={reset}>
          <X />
          {t('Сбросить', 'Reset')}
        </button>
      )}
    </section>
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
          tasks={data.tasks.filter(
            (a) =>
              page === 'calendar' ||
              (page === 'history' ? ['done', 'cancelled'].includes(a.status) : a.status !== 'done'),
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
  const count = [f.classId, f.format, f.person, f.pin, f.flag, f.stage].filter(Boolean).length
  const filtered = data.tasks.filter((a) => {
    const archived = ['done', 'cancelled'].includes(a.status)
    if (!calendar && (history ? !archived : a.status === 'done')) return false
    if ((page === 'mine' || f.personal) && !mine(a, data.me)) return false
    if (f.format && !(f.format === 'photo' ? a.photo : a.video)) return false
    if (f.classId && a.classId !== f.classId) return false
    if (f.person && !media.some((m) => ids(a, m).includes(f.person))) return false
    if ((f.flag && !warning(a)) || (f.pin && !pinnedFor(a, data)) || (f.stage && stage(a) !== f.stage)) return false
    return [
      a.title,
      a.date,
      a.endDate,
      data.classes.find((c) => c.id === a.classId)?.name,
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
    .filter((a) => (date ? includesDate(a, date) : !calendar))
    .sort(
      (a, b) => Number(pinnedFor(b, data)) - Number(pinnedFor(a, data)) || (history ? -1 : 1) * sortByDate(a, b),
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
        </div>
      </div>
      <Filters filter={f} update={update} page={page} reset={reset} />
      {calendar && (
        <BigCalendar month={month} setMonth={setMonth} value={date} select={selectDate} tasks={filtered} />
      )}
      {calendar && date && <h3 className="agendaDate">{dateText(date, today, l, true)}</h3>}
      {list ? (
        <section className="taskList">
          {tasks.map((a) => (
            <Card key={a.id} a={a} list />
          ))}
        </section>
      ) : (
        <div className="columns">
          <div className="mobileDrop" aria-hidden="true">
            {stages.map((value) => (
              <div key={value} data-drop={value}>
                <StageLabel value={value} />
              </div>
            ))}
          </div>
          {stages.map((value) => {
            const group = tasks.filter(
              (a) =>
                (a.status === 'cancelled'
                  ? (a.cancelledFrom ?? (a.photoId || a.videoId ? 'busy' : 'free'))
                  : stage(a)) === value,
            )
            if (value === 'processing' && !history)
              group.sort((a, b) => Number(pinnedFor(b, data)) - Number(pinnedFor(a, data)) || sortByDate(b, a))
            return (
              <section key={value} className="column" data-stage={value}>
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
      {!tasks.length && (!calendar || date) && (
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
