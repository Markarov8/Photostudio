import { useState, type FormEvent } from 'react'
import {
  Camera,
  Video,
  Check,
  CalendarRange,
  TriangleAlert,
  Pencil,
  Sparkles,
  ChevronRight,
  Clock3,
} from 'lucide-react'
import {
  api,
  ids,
  stage,
  media,
  names,
  warning,
  when,
  useStudio,
  titleOf,
  type Fields,
  type Media,
  type Task,
  type Translate,
} from './model'
import { Dialog, Badges, Avatar, Cover, covers, StageLabel, PinButton, Save } from './ui'

import { ClassPicker, Materials } from './Materials'
import { TaskReminders } from './ReminderSettings'

const empty: Fields = {
  title: '',
  date: '',
  time: '',
  customer: '',
  contact: '',
  location: '',
  notes: '',
  photo: true,
  video: false,
  endDate: '',
  endTime: '',
  classId: '',
  clarified: false,
  cover: '',
}
const detailKeys = ['title', 'date', 'time', 'location', 'customer', 'contact'] as const
const limits = { title: 200, location: 300, customer: 150, contact: 300, date: 10, time: 5 }
export const example = (t: Translate) =>
  t(
    '12 марта в 14:30 в ауд. 301 состоится конференция «День науки». Нужны фотограф и видеограф. Заказчик Анна Иванова, +7 (999) 123-45-67.',
    'On 12 March at 14:30 in room 301 we are holding a conference “Science Day”. We need a photographer and a videographer. Contact Anna Ivanova at anna@example.org.',
  )
export const hint = (t: Translate) =>
  t(
    'Укажите мероприятие, дату, время, место, своё имя, почту и/или телефоны. Напишите, что нужно снять — фото, видео или оба формата.',
    'Include the event, date, time, venue, your name, email and/or phone numbers. Tell us if you need photos, video or both.',
  )
function Missing({ fields }: { fields: string[] }) {
  const { t } = useStudio()
  return (
    <div className="notice">
      <TriangleAlert />
      <span>
        {t('Не указано', 'Missing')} — {fields.map((k) => names(t)[k as 'title'].toLowerCase()).join(', ')}
      </span>
    </div>
  )
}
export function Editor({ task, date }: { task?: Task; date: string }) {
  const { t, open, close, run, busy } = useStudio()
  const labels = names(t)
  const [values, set] = useState<Fields>(() =>
    task
      ? (Object.fromEntries(Object.keys(empty).map((k) => [k, task[k as keyof Fields]])) as Fields)
      : { ...empty, date },
  )
  const [mode, setMode] = useState('form'),
    [text, setText] = useState('')
  const [range, expand] = useState(!!(task?.endDate || task?.endTime))
  const invalidRange =
    !!(values.date && values.endDate && values.endDate < values.date) ||
    !!(
      (!values.endDate || values.date === values.endDate) &&
      values.time &&
      values.endTime &&
      values.endTime < values.time
    )
  const [original] = useState(task)
  const [showCovers, toggle] = useState(!!values.cover)
  const missing: string[] = detailKeys.filter((key) => !values[key].trim())
  if (!values.photo && !values.video) missing.push('media')
  const patch = (part: Partial<Fields>) => set({ ...values, ...part })
  const back = () => (task ? open('details', task.id) : close())
  function submit(e: FormEvent) {
    e.preventDefault()
    if (mode === 'text') {
      run(async () => {
        const fields = await api<Fields>('parse', { text })
        set({ ...empty, ...fields })
        expand(!!(fields.endDate || fields.endTime))
        setMode('form')
      })
      return
    }
    if (invalidRange) return
    run(
      async () => {
        const payload = { ...values, clarified: !!missing.length && values.clarified }
        const patch = Object.fromEntries(
          Object.entries(payload).filter(([k, v]) => original?.[k as keyof Task] !== v),
        )
        const saved = await api<Task>(
          task ? 'tasks/' + task.id : 'tasks',
          task ? { ...patch, updatedAt: original?.updatedAt } : payload,
        )
        open('details', saved.id)
      },
      task ? t('Изменения сохранены', 'Changes saved') : t('Съёмка создана', 'Shoot created'),
    )
  }
  const coverLabels = t(
    'Университет|Сцена|Лекция|Спорт|Студия|Конференция',
    'Campus|Stage|Lecture|Sports|Studio|Conference',
  ).split('|')
  return (
    <Dialog title={task ? labels.edit : labels.create} back={task ? back : undefined}>
      <form className="stack" onSubmit={submit}>
        {!task && (
          <div className="toggle">
            <button type="button" className={mode === 'form' ? 'on' : ''} onClick={() => setMode('form')}>
              {t('Вручную', 'Manually')}
            </button>
            <button type="button" className={mode === 'text' ? 'on' : ''} onClick={() => setMode('text')}>
              <Sparkles />
              {t('Из текста', 'From text')}
            </button>
          </div>
        )}
        {mode === 'text' ? (
          <>
            <p>{hint(t)}</p>
            <textarea
              required
              rows={7}
              maxLength={5000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={labels.notes}
              placeholder={example(t)}
            />
            <Save disabled={!text.trim()}>
              {busy ? t('Разбираем текст…', 'Reading…') : t('Заполнить карточку', 'Fill in details')}
              <ChevronRight />
            </Save>
          </>
        ) : (
          <>
            <div className="formGrid">
              {detailKeys.map((k) => (
                <div className="fieldWrap" key={k}>
                  <label key={k} className={['location', 'title'].includes(k) ? 'span2' : ''}>
                    {labels[k]}
                    <input
                      aria-label={labels[k]}
                      maxLength={limits[k]}
                      type={k === 'date' || k === 'time' ? k : 'text'}
                      value={values[k]}
                      onChange={(e) => patch({ [k]: e.target.value })}
                      placeholder={
                        k === 'title'
                          ? t('Что предстоит снять?', 'What are we shooting?')
                          : k === 'contact'
                            ? t('Телефоны, почта', 'Phones, email')
                            : ''
                      }
                    />
                  </label>
                  {k === 'time' && (
                    <>
                      {!range ? (
                        <button type="button" className="textBtn span2" onClick={() => expand(true)}>
                          <CalendarRange />
                          {t('Указать окончание', 'Add end date and time')}
                        </button>
                      ) : (
                        <>
                          <label>
                            {labels.endDate}
                            <input
                              type="date"
                              min={values.date}
                              value={values.endDate}
                              onChange={(e) => patch({ endDate: e.target.value })}
                            />
                          </label>
                          <label>
                            {labels.endTime}
                            <input
                              type="time"
                              value={values.endTime}
                              onChange={(e) => patch({ endTime: e.target.value })}
                            />
                          </label>
                          <button
                            className="textBtn span2"
                            type="button"
                            onClick={() => {
                              expand(false)
                              patch({ endTime: '', endDate: '' })
                            }}
                          >
                            {t('Убрать окончание', 'Remove end')}
                          </button>
                          {invalidRange && (
                            <div className="notice span2">
                              {t(
                                'Окончание не может быть раньше начала.',
                                'The end cannot be earlier than the start.',
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
              ))}
              <div className="span2 row wrap">
                {media.map((m) => (
                  <button
                    type="button"
                    key={m}
                    className={'outline' + (values[m] ? ' active' : '')}
                    aria-pressed={values[m]}
                    onClick={() => patch({ [m]: !values[m] })}
                  >
                    {m === 'photo' ? <Camera /> : <Video />}
                    {labels[m]}
                    {values[m] && <Check />}
                  </button>
                ))}
              </div>
              <ClassPicker value={values.classId} choose={(classId) => set((v) => ({ ...v, classId }))} />
              <label className="span2">
                {labels.notes}
                <textarea
                  rows={2}
                  maxLength={5000}
                  value={values.notes}
                  onChange={(e) => patch({ notes: e.target.value })}
                />
              </label>
            </div>
            <button type="button" className="textBtn" onClick={() => toggle(!showCovers)}>
              {showCovers ? t('Скрыть обложки', 'Hide covers') : t('+ Обложка', '+ Cover')}
            </button>
            {showCovers && (
              <div className="covers">
                <button
                  type="button"
                  className={!values.cover ? 'chosen' : ''}
                  onClick={() => patch({ cover: '' })}
                >
                  {t('Без обложки', 'No cover')}
                </button>
                {covers.map((c, i) => (
                  <button
                    type="button"
                    aria-label={coverLabels[i]}
                    key={c}
                    className={values.cover === c ? 'chosen' : ''}
                    onClick={() => patch({ cover: c })}
                  >
                    <Cover cover={c} />
                  </button>
                ))}
              </div>
            )}
            {!!missing.length && (
              <>
                <Missing fields={missing} />
                <label className="check">
                  <input
                    type="checkbox"
                    checked={values.clarified}
                    onChange={(e) => patch({ clarified: e.target.checked })}
                  />
                  {t('Не подсвечивать пропуски', 'Dismiss missing details warning')}
                </label>
              </>
            )}
            <div className="row end">
              <button type="button" onClick={back}>
                {t('Отмена', 'Cancel')}
              </button>
              <Save disabled={invalidRange || (!detailKeys.some((k) => values[k].trim()) && !values.notes.trim())}>
                {task ? t('Сохранить', 'Save') : t('Создать съёмку', 'Create shoot')}
              </Save>
            </div>
          </>
        )}
      </form>
    </Dialog>
  )
}
function Assignment({ a, role }: { a: Task; role: Media }) {
  const { data, t, run, busy } = useStudio()
  const selected = ids(a, role),
    me = data.me
  const chosen = selected.includes(me.id)
  const enabled = a.status === 'open'
  const canRemove = enabled || a.status === 'cancelled' || a.photoIds.length + a.videoIds.length > 1
  const allowed = data.users.filter((u) => u.active && u[role] && !selected.includes(u.id))
  const claim = (take: boolean) =>
    run(
      () => api('tasks/' + a.id + '/claim', { role, take }),
      take ? t('Вы взяли съёмку', 'Shoot claimed') : t('Вы отказались от съёмки', 'Shoot released'),
    )
  const assign = (team: number[]) =>
    run(() => api('tasks/' + a.id, { [role + 'Ids']: team, updatedAt: a.updatedAt }))
  return (
    <div className="slot">
      <strong>
        {role === 'photo' ? <Camera /> : <Video />}
        {data.roleNames[role] || names(t)[role]}
      </strong>
      <div className="grow stack">
        {!selected.length && <p>{t('Не назначен', 'Unassigned')}</p>}
        {selected.map((id) => {
          const user = data.users.find((u) => u.id === id)!
          return (
            <div className="row" key={id}>
              <Avatar user={user} />
              <span className="grow">{user.name}</span>
              {canRemove && (
                <button
                  disabled={busy}
                  className="textBtn"
                  onClick={() =>
                    enabled && id === me.id ? claim(false) : assign(selected.filter((i) => i !== id))
                  }
                >
                  {enabled && id === me.id ? t('Отказаться', 'Release') : t('Снять', 'Remove')}
                </button>
              )}
            </div>
          )
        })}
        {selected.length < 2 && (
          <div className="row wrap">
            {enabled && me[role] && !chosen && (
              <button className="primary small" disabled={busy} onClick={() => claim(true)}>
                {selected.length ? t('Присоединиться', 'Join') : t('Взять съёмку', 'Claim shoot')}
              </button>
            )}
            {!!allowed.length && (
              <select
                value=""
                className="grow"
                aria-label={t('Назначить', 'Assign') + ' · ' + names(t)[role]}
                disabled={busy}
                onChange={(e) => assign([...selected, +e.target.value])}
              >
                <option value="" disabled>
                  {selected.length ? t('+ Ещё сотрудник', '+ Another assignee') : t('Назначить', 'Assign')}
                </option>
                {allowed.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
export function Details({ a }: { a: Task }) {
  const { data, t, today, l, open, run, busy } = useStudio()
  const [confirm, setConfirm] = useState(false)
  const labels = names(t)
  function change(part: Partial<Task>) {
    return run(() => api('tasks/' + a.id, { ...part, updatedAt: a.updatedAt }), t('Сохранено', 'Saved'))
  }
  const status = stage(a)
  return (
    <Dialog title={labels.details + (a.id < 0 ? t(' · На устройстве', ' · Local') : ' #' + a.id)}>
      <div className="stack">
        <div className="row">
          <StageLabel value={status} />
          <div className="grow" />
          <PinButton a={a} />
          <button className="outline small" onClick={() => open('edit', a.id)}>
            <Pencil />
            {t('Изменить', 'Edit')}
          </button>
        </div>
        <Cover cover={a.cover} />
        <h2>{titleOf(a, t)}</h2>
        <div className="row wrap">
          <Badges a={a} />
        </div>
        {!!a.missing.length && (
          <div className="stack tight">
            {warning(a) && <Missing fields={a.missing} />}
            <button className="textBtn" disabled={busy} onClick={() => change({ clarified: !a.clarified })}>
              {warning(a)
                ? t('Снять отметку об уточнении', 'Dismiss warning')
                : t('Вернуть отметку об уточнении', 'Restore warning')}
            </button>
          </div>
        )}
        <dl>
          <dt>{t('Когда', 'When')}</dt>
          <dd>{when(a, today, l, true)}</dd>
          {(['location', 'customer', 'contact'] as const).map((key) => (
            <div key={key}>
              <dt>{labels[key]}</dt>
              <dd>{a[key] || t('Не указано', 'Not provided')}</dd>
            </div>
          ))}
          <dt>{t('Источник', 'Source')}</dt>
          <dd>
            {a.source === 'request' ? labels.requestLink : data.users.find((u) => u.id === a.createdBy)?.name}
          </dd>
        </dl>
        {a.notes && (
          <section>
            <h4>{labels.notes}</h4>
            <p className="pre">{a.notes}</p>
          </section>
        )}
        {media.map((m) => a[m] && <Assignment key={m} a={a} role={m} />)}
        <TaskReminders task={a} />
        <Materials task={a} />
        <footer className="actions row wrap">
          {confirm ? (
            <div className="confirmCancel row wrap">
              <strong>{t('Отменить съёмку?', 'Cancel shoot?')}</strong>
              <button className="keep" onClick={() => setConfirm(false)}>
                {t('Нет', 'No')}
              </button>
              <button
                className="danger"
                disabled={busy}
                onClick={() => {
                  change({ status: 'cancelled' })
                  setConfirm(false)
                }}
              >
                {t('Да, отменить', 'Yes, cancel')}
              </button>
            </div>
          ) : (
            <>
              {(a.status === 'open' || a.status === 'processing') && (
                <button className="danger" onClick={() => setConfirm(true)}>
                  {t('Отменить съёмку', 'Cancel shoot')}
                </button>
              )}
              {a.status !== 'open' && (
                <button className="outline" disabled={busy} onClick={() => change({ status: 'open' })}>
                  {t('Вернуть в работу', 'Reopen')}
                </button>
              )}
              {status === 'busy' && (
                <button className="outline" disabled={busy} onClick={() => change({ status: 'processing' })}>
                  <Clock3 />
                  {t('На обработку', 'Start editing')}
                </button>
              )}
              {(status === 'processing' || status === 'busy') && (
                <button className="complete small" disabled={busy} onClick={() => change({ status: 'done' })}>
                  <Check />
                  {t('Съёмка сдана', 'Delivered')}
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </Dialog>
  )
}
