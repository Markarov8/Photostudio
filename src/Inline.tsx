import { useState } from 'react'
import { CalendarDays, Check, Copy, Pencil, Phone, TriangleAlert, X } from 'lucide-react'
import { archiveName, simplifiedTitle } from '../shared/filename.js'
import { expandExtension } from '../shared/parse-contacts.js'
import { names, titleOf, useStudio, when, type Task } from './model'
import { WhenFields, invalidRange } from './When'
import { copy, useWorkspace } from './Workspace'

export const limits = { title: 200, location: 300, customer: 150, contact: 300, notes: 5000 }
type Key = keyof typeof limits
export const contactLines = (value: string) => value.split(/[,;\n]+(?!\s*(?:доб|ext)\.)|(?<=\S)\s+(?=[\w.+-]+@)|(?<=\.[a-z]{2,12})\s+(?=[+\d])/iu)
  .map(value => value.trim()).filter(Boolean).map(expandExtension)

export const normalizeContacts = (value: string) => contactLines(value).join(', ')
function dial(value: string) {
  const match = value.match(/^(\+?[\d ()–-]{3,30})(?:,?\s*(?:доб(?:авочный)?|ext|вн|x)\.?\s*(\d{1,7}))?$/iu)
  if (!match) return ''
  const tel = match[1].replace(/[^\d+]/g, '')
  if (tel.length < 3) return ''
  return 'tel:' + tel + (match[2] ? ';ext=' + match[2] : '')
}

export function Input({ field, value, set }: { field: Key; value: string; set: (s: string) => void }) {
  const { t } = useStudio()
  const placeholder = {
    title: t('Что предстоит снять?', 'What are we shooting?'),
    location: t('Где проводится мероприятие', 'Where is the event?'),
    customer: t('Ваше ФИО', 'Your full name'),
    contact: t('Телефон, добавочный или почта', 'Phone, extension or email'),
    notes: t('Уточнения по мероприятию', 'Additional event details'),
  }[field]
  const common = { 'aria-label': names(t)[field], placeholder, maxLength: limits[field], value, className: !value.trim() ? 'blank' : '' }
  return <label className={field === 'contact' || field === 'customer' ? '' : 'span2'}>
    {names(t)[field]}
    {field !== 'title'
      ? <textarea {...common} rows={field === 'notes' ? 3 : 1} onChange={e => set(e.target.value)}/>
      : <input {...common} onChange={e => set(e.target.value)}/>}
  </label>
}

function CopyButton({ value, name }: { value: string; name?: string }) {
  const { t, notify } = useStudio()
  const [copied, mark] = useState(false)
  const label = t('Скопировать', 'Copy') + ' · ' + value
  return <button type="button" className="icon copySmall" aria-label={name || label} title={label} onClick={async () => {
    if (await copy(value)) { if (name) notify(t('Скопировано · ','Copied · ') + value); mark(true); setTimeout(() => mark(false), 1300) }
    else notify(t('Нет доступа к буферу обмена', 'Clipboard unavailable'), true)
  }}>{copied ? <Check/> : <Copy/>}</button>
}
export function Clashes({ task }: { task: Task }) {
  const { data, conflicts, t } = useStudio()
  const list = conflicts.get(task.id)
  if (!list?.length) return null
  return <div className="notice clashList" role="status"><TriangleAlert/><div>
    <strong>{t('Накладка в расписании','Schedule conflict')}</strong>
    {list.map(({person, other, gap, uncertain}) => {
      const match = data.tasks.find(row => row.id === other)
      return <p key={person+':'+other}>{data.users.find(u => u.id === person)?.name}
        {' · '}{match && titleOf(match,t)} {match?.time} · {uncertain ?
        t('между началами ', 'starts ') + gap + t(' мин. Длительность неизвестна', ' min apart. Duration unknown') :
        gap < 0 ? t('время совпадает','overlap') :
        t('перерыв ', 'gap ') + gap + t(' мин',' min')}</p>
    })}
  </div></div>
}

type Edit = 'when' | Key
export function Inline({ task: a, change }: { task: Task; change: (p: Partial<Task>) => Promise<boolean> }) {
  const { t, l, today, data, busy, notify } = useStudio()
  const { settings } = useWorkspace()
  const [edit, set] = useState<Edit>()
  const [draft, update] = useState(a)
  const labels = { ...names(t), when: t('Когда','When') }
  function start(key: Edit) { set(key); update(a) }
  async function save() {
    if (!edit || busy || (edit === 'when' && invalidRange(draft))) return
    if ((data.sync?.versions?.[draft.updatedAt] || draft.updatedAt) !== a.updatedAt) {
      notify(t('Карточка изменилась. Скопируйте правку и откройте поле заново.', 'This shoot changed. Copy your edit and reopen the field.'), true)
      return
    }
    const { date, time, endDate } = draft
    const values = edit === 'when' ? { date, time, endDate: endDate === date ? '' : endDate }
      : edit === 'title' ? { title:draft.title.trim(), shortTitle:draft.shortTitle?.trim() || '' }
      : { [edit]: edit === 'contact' ? normalizeContacts(draft.contact) : draft[edit].trim() }
    if (await change(values)) set(undefined)
  }
  function field(key: Edit) {
    if (key === edit) return <form key={key} className="quickEdit" onSubmit={e => { e.preventDefault(); save() }}
      onKeyDown={e => {
        if (e.key === 'Escape' && !(e.target as HTMLElement).closest('.pickerSheet')) {
          e.preventDefault(); e.stopPropagation(); set(undefined)
        }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save() }
      }}>
      {key === 'when' ? <WhenFields value={draft} patch={p => update({ ...draft, ...p })}/>
        : <Input field={key} value={draft[key]} set={value => update({ ...draft, [key]: value })}/>}
      {key === 'title' && <>
        <label>{t('Краткое название для копирования','Short name for copying')}
          <textarea maxLength={180} rows={1} placeholder={simplifiedTitle(draft) || t('Автоматически','Automatic')}
            value={draft.shortTitle || ''} onChange={e => update({ ...draft, shortTitle:e.target.value })}/>
        </label>
        <div className="namePreview row"><span className="grow">{archiveName(draft)}</span>
          <CopyButton name={t('Скопировать результат','Copy preview')} value={archiveName(draft)}/>
        </div>
      </>}
      <div className="row end">
        <button type="button" className="plain" onClick={() => set(undefined)}><X/>{t('Отмена','Cancel')}</button>
        <button type="submit" className="primary small" disabled={busy || (key === 'when' && invalidRange(draft))}>
          <Check/>{t('Сохранить','Save')}</button>
      </div>
    </form>
    const label = labels[key]
    const value = key === 'when' ? when(a,today,l,true) : a[key]
    const missing = key === 'when' ? !a.date || !a.time : !value
    const editButton = (text: string) => <button type="button" disabled={!!edit} className="editable" onClick={() => start(key)}
      aria-label={t('Изменить','Edit') + ' · ' + label}>{text || t('Не указано','Not provided')}<Pencil/></button>
    if (key === 'title') return <div className="row shootTitle" data-task-id={a.id}>
      <h2 className="titleEdit grow" aria-label={titleOf(a,t)}>{editButton(titleOf(a,t))}</h2>
      <CopyButton name={t('Скопировать название','Copy shoot name')} value={archiveName(a)} />
    </div>
    return <div key={key} className={'inlineRow ' + (missing ? 'incomplete ' : '') + key}>
      <button type="button" disabled={!!edit} onClick={() => start(key)} className="inlineLabel">{label}</button>
      <div className="inlineValue">
        {key === 'when' && <CalendarDays/>}
        {key === 'contact' && value ? <div className="contactStack">
          {contactLines(value).map((text,i) => {
            const phone = dial(text)
            return <div key={i} className="contactItem">
              {phone ? <a href={phone} title={t('Позвонить','Call')}><Phone/>{text}</a> : <span>{text}</span>}
              <CopyButton value={text}/>
            </div>
          })}
        </div> : editButton(value)}
        {key === 'contact' && value && <button className="icon" title={t('Изменить контакты','Edit contact details')} disabled={!!edit} onClick={() => start(key)}><Pencil/></button>}
        {key === 'customer' && value && <CopyButton value={value}/>}
      </div>
    </div>
  }
  return <>
    {field('title')}
    {settings.tips && <p className="learn">{t('Нажмите на значение, чтобы изменить его. Для контактов нажмите на название поля или карандаш.','Click any value to edit. Click the contact label or pencil to edit contact details.')}</p>}
    <div className="inlineFields">
      {field('when')}{field('location')}{field('customer')}{field('contact')}{field('notes')}
      <small>{t('Источник','Source')} · {a.source === 'request' ? labels.requestLink : data.users.find(u => u.id === a.createdBy)?.name}</small>
    </div>
    <Clashes task={a}/>
  </>
}
