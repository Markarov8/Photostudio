import { useState, type FormEvent } from 'react'
import {
  Camera,
  Video,
  Check,
  TriangleAlert,
  Pencil,
  Sparkles,
  ChevronRight,
  Trash2,
} from 'lucide-react'
import {
  api,
  ids,
  stage,
  media,
  names,
  warning,
  useStudio,
  type Fields,
  type Media,
  type Task,
  type Translate,
} from './model'
import { Dialog, Badges, Avatar, StageLabel, PinButton, Save } from './ui'

import { Input, Inline, normalizeContacts } from './Inline'
import { WhenFields, invalidRange as invalid } from './When'
import { useWorkspace } from './Workspace'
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
  classId: '',
  clarified: false,
}
const detailKeys = ['title', 'date', 'time', 'location', 'customer', 'contact'] as const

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
export function Editor({ task, date, time = '', fromText = false }: { task?: Task; date: string; time?: string; fromText?: boolean }) {
  const { t, open, close, run, busy } = useStudio()
  const labels = names(t)
  const [values, set] = useState<Fields>(() =>
    task
      ? (Object.fromEntries(Object.keys(empty).map((k) => [k, task[k as keyof Fields]])) as Fields)
      : { ...empty, date, time },
  )
  const [mode, setMode] = useState(fromText ? 'text' : 'form'),
    [text, setText] = useState(task?.notes || '')
  const [parsed, markParsed] = useState(false)
  const invalidRange = invalid(values)
  const [original] = useState(task)
  const missing: string[] = detailKeys.filter((key) => !values[key].trim())
  if (!values.photo && !values.video) missing.push('media')
  const patch = (part: Partial<Fields>) => set({ ...values, ...part })
  const back = () => (task ? open('details', task.id) : close())
  function submit(e: FormEvent) {
    e.preventDefault()
    if (mode === 'text') {
      run(async () => {
        const fields = await api<Fields>('parse', { text })
        // Only stage proposed corrections. Keep manual details and assigned
        // roles unless the user explicitly changes them before saving.
        const next = { ...values, ...fields, date: fields.date || values.date, time: fields.time || values.time }
        if (task) {
          for (const k of detailKeys) if (!fields[k]) next[k] = values[k]
          next.endDate = fields.endDate || (next.date === values.date ? values.endDate : '')
          next.photo = values.photo || fields.photo
          next.video = values.video || fields.video
        }
        set(next)
        markParsed(true)
        setMode('form')
      })
      return
    }
    if (invalidRange) return
    run(
      async () => {
        const payload = { ...values, contact: normalizeContacts(values.contact), endDate: values.date === values.endDate ? '' : values.endDate, clarified: !!missing.length && values.clarified }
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
  return (
    <Dialog title={task ? labels.edit : labels.create} back={task ? back : undefined}>
      <form className="stack shootForm" onSubmit={submit}>
        <div className="toggle">
            <button type="button" className={mode === 'form' ? 'on' : ''} onClick={() => setMode('form')}>
              {t('Вручную', 'Manually')}
            </button>
            <button type="button" className={mode === 'text' ? 'on' : ''} onClick={() => {
              if (values.notes && mode !== 'text') setText(values.notes)
              setMode('text')
            }}>
              <Sparkles />
              {task ? t('Разобрать описание', 'Read description') : t('Из текста', 'From text')}
            </button>
          </div>
        {mode === 'text' ? (
          <>
            <p>{task ? t('Проверьте предложенные поля. Карточка изменится после сохранения.', 'Review the proposed fields before saving your changes.') : hint(t)}</p>
            {!task && !text && <button className="textBtn" type="button" onClick={() => setText(example(t))}>{t('Вставить пример','Use example')}</button>}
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
              {parsed && task && <small className="span2 inferred">{t('Проверьте поля и нажмите «Сохранить».', 'Review the fields before saving.')}</small>}
              <Input field="title" value={values.title} set={title => patch({title})}/>
              <WhenFields value={values} patch={patch}/>
              {parsed && text && values.date && !/\b(?:19|20)\d{2}\b/.test(text) && (
                <small className="span2 inferred">{t('Год определён автоматически. Проверьте дату.', 'Year inferred. Check the date.')}</small>
              )}
              {(['location','customer','contact'] as const).map(k =>
                <Input key={k} field={k} value={values[k]} set={value => patch({ [k]: value })}/>)}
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
              <Input field="notes" value={values.notes} set={notes => patch({notes})}/>
            </div>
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
  const allowed = data.users.filter((u) => u.active && (me.director || u[role]) && !selected.includes(u.id))
  const specialty = data.roleNames[role] || (role === 'photo' ? t('фотограф', 'photographer') : t('видеограф', 'videographer'))
  const mismatch = t('Нужна другая специальность', 'Different specialty required') + ' · ' + specialty
  const claim = (take: boolean) =>
    run(
      () => api('tasks/' + a.id + '/claim', { role, take }),
      take ? (!me[role] ? mismatch : t('Вы взяли съёмку', 'Shoot claimed')) : t('Вы отказались от съёмки', 'Shoot released'),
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
              <span className="grow">{user.name}{!user[role] && <small className="skillWarning">{mismatch}</small>}</span>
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
        {enabled && !chosen && !me[role] && <small className="skillWarning">{mismatch}</small>}
        {(enabled || allowed.length > 0) && (
          <div className="row wrap">
            {enabled && !chosen && (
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
                    {u.name}{!u[role] && ' · ⚠ ' + t('другая роль','different role')}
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
  const { t, open, run, busy } = useStudio()
  const { remove } = useWorkspace()
  const [confirm, setConfirm] = useState(false)
  const labels = names(t)
  function change(part: Partial<Task>) {
    return run(() => api('tasks/' + a.id, { ...part, updatedAt: a.updatedAt }), t('Сохранено', 'Saved'))
  }
  const status = stage(a)
  return (
    <Dialog title={labels.details + (a.id < 0 ? t(' · На устройстве', ' · Local') : ' #' + a.id)}>
      <div className="stack detailsStack">
        <div className="row" data-task-id={a.id}>
          <StageLabel value={status} />
          <div className="grow" />
          <PinButton a={a} />
          <button type="button" className="icon dangerIcon" aria-label={t('Удалить','Delete')} onClick={() => remove(a)}><Trash2/></button>
          <button className="outline small" onClick={() => open('edit', a.id)}>
            <Pencil />
            {t('Изменить', 'Edit')}
          </button>
        </div>
        <div className="row wrap">
          <Badges a={a} />
        </div>
        <Inline task={a} change={change}/>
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
              {a.status === 'open' && (
                <button className="danger" onClick={() => setConfirm(true)}>
                  {t('Отменить съёмку', 'Cancel shoot')}
                </button>
              )}
              {a.status !== 'open' && (
                <button className="outline" disabled={busy} onClick={() => change({ status: 'open' })}>
                  {t('Вернуть в работу', 'Reopen')}
                </button>
              )}
              {a.status === 'open' && !!(a.photoId || a.videoId) && (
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
