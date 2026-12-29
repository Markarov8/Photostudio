import { useState } from 'react'
import { BellRing, Check, ChevronDown, Plus, Settings2 } from 'lucide-react'
import { api, names, useStudio, type Preferences, type Task, type Translate } from './model'
import './reminders.css'

const kinds = [
  'new',
  'changed',
  'rescheduled',
  'comment',
  'assigned',
  'unassigned',
  'claimed',
  'available',
  'covered',
  'cancelled',
  'reminder',
  'unclaimed',
] as const

export function noticeLabel(kind: string, t: Translate) {
  const labels: Record<string, string> = {
    new: t('Новая съёмка', 'New shoot'),
    changed: t('Изменения в карточке', 'Details changed'),
    rescheduled: t('Перенос съёмки', 'Shoot rescheduled'),
    comment: t('Новый комментарий', 'New comment'),
    assigned: t('Вам назначили съёмку', 'You were assigned a shoot'),
    unassigned: t('Назначение снято', 'Assignment removed'),
    claimed: t('Состав команды изменился', 'Shoot team updated'),
    available: t('Снова нужен исполнитель', 'Coverage needed again'),
    covered: t('Все роли закрыты', 'All roles filled'),
    cancelled: t('Съёмка отменена', 'Shoot cancelled'),
    reminder: t('Напоминание о съёмке', 'Shoot reminder'),
    unclaimed: t('К началу съёмки нужны исполнители', 'Upcoming shoot needs coverage'),
  }
  return labels[kind] || t('Уведомление', 'Notification')
}

const presets = [0, 5, 10, 15, 30, 60, 120, 1440, 10080]
const maxMinutes = 365 * 1440
const maxCount = 32

function interval(minutes: number, t: Translate) {
  if (minutes === 0) return t('В начале', 'At start')
  if (minutes % 10080 === 0) return minutes / 10080 + t(' нед.', ' wk')
  if (minutes % 1440 === 0) return minutes / 1440 + t(' дн.', ' d')
  if (minutes % 60 === 0) return minutes / 60 + t(' ч', ' h')
  return minutes + t(' мин', ' min')
}

function scheduleText(minutes: number[], t: Translate) {
  if (!minutes.length) return t('Без напоминаний', 'No reminders')
  const text = minutes
    .slice(0, 2)
    .map((value) => interval(value, t))
    .join(', ')
  return text + (minutes.length > 2 ? ' +' + (minutes.length - 2) : '')
}

type ScheduleProps = {
  task?: Task
  minutes: number[]
  inherited?: boolean
  change: (minutes: number[]) => void
  reset?: () => void
}

function Schedule({ task, minutes, inherited, change, reset }: ScheduleProps) {
  const { data, t, busy } = useStudio()
  const [amount, setAmount] = useState('')
  const [unit, setUnit] = useState(1)
  const custom = Number(amount) * unit
  const duplicate = amount !== '' && minutes.includes(custom)
  const invalid = amount !== '' && (!Number.isInteger(Number(amount)) || custom < 0 || custom > maxMinutes)
  const full = minutes.length === maxCount
  const options = [...new Set([...presets, ...minutes])].sort((a, b) => a - b)
  function toggle(value: number) {
    change(minutes.includes(value) ? minutes.filter((m) => m !== value) : [...minutes, value].sort((a, b) => b - a))
  }
  function add() {
    if (busy || full || !amount || duplicate || invalid) return
    toggle(custom)
    setAmount('')
  }
  const title = task ? t('Мои напоминания', 'My reminders') : t('Напоминания по умолчанию', 'Default reminders')
  const disabled = data.preferences.channel === 'off' || !data.preferences.reminders
  return (
    <details className="reminder-panel">
      <summary>
        <BellRing />
        <span>
          {title}
          <small>
            {inherited && t('По умолчанию · ', 'Default · ')}
            {scheduleText(minutes, t)}
          </small>
        </span>
        <ChevronDown />
      </summary>
      <div className="reminder-body">
        {disabled && (
          <small className="reminder-warning">
            {t(
              'Уведомления или напоминания выключены в настройках.',
              'Notifications or reminders are off in settings.',
            )}
          </small>
        )}
        {task && (!task.date || !task.time) && (
          <small className="reminder-warning">
            {t(
              'Напоминания начнут работать, когда появятся дата и время.',
              'Reminders need a start date and time.',
            )}
          </small>
        )}
        <small>
          {t(
            'Выберите одно или несколько напоминаний до начала.',
            'Choose one or more reminders before the start.',
          )}
        </small>
        <div className="reminder-chips" role="group" aria-label={title}>
          {options.map((value) => {
            const selected = minutes.includes(value)
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                disabled={busy || (full && !selected)}
                onClick={() => toggle(value)}
              >
                {selected && <Check />}
                {interval(value, t)}
              </button>
            )
          })}
        </div>
        <div className="reminder-custom">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={Math.floor(maxMinutes / unit)}
            step={1}
            placeholder="0"
            value={amount}
            aria-label={t('Свой интервал', 'Custom interval')}
            onChange={(e) => setAmount(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                add()
              }
            }}
          />
          <select
            value={unit}
            onChange={(e) => setUnit(Number(e.target.value))}
            aria-label={t('Единица времени', 'Time unit')}
          >
            <option value={1}>{t('Минуты', 'Minutes')}</option>
            <option value={60}>{t('Часы', 'Hours')}</option>
            <option value={1440}>{t('Дни', 'Days')}</option>
            <option value={10080}>{t('Недели', 'Weeks')}</option>
          </select>
          <button
            type="button"
            className="outline"
            onClick={add}
            disabled={busy || full || !amount || duplicate || invalid}
            aria-label={t('Добавить напоминание', 'Add reminder')}
          >
            <Plus />
            <span>{t('Добавить', 'Add')}</span>
          </button>
        </div>
        {(full || invalid || duplicate) && (
          <small role="status">
            {full
              ? t('Можно выбрать до 32 напоминаний.', 'Choose up to 32 reminders.')
              : invalid
                ? t('Введите целое число. Максимум 365 дней.', 'Enter a whole number up to 365 days.')
                : t('Этот интервал уже выбран.', 'This interval is already selected.')}
          </small>
        )}
        <div className="row wrap">
          <button
            type="button"
            className="textBtn"
            disabled={busy || (!minutes.length && !inherited)}
            onClick={() => change([])}
          >
            {t('Без напоминаний', 'No reminders')}
          </button>
          {reset && (
            <button type="button" className="textBtn" disabled={busy || inherited} onClick={reset}>
              {t('Как в настройках', 'Use defaults')}
            </button>
          )}
        </div>
      </div>
    </details>
  )
}

export function TaskReminders({ task }: { task: Task }) {
  const { data, run } = useStudio()
  const custom = data.taskReminders[task.id]
  const save = (minutes: number[] | null) => run(() => api('reminders', { taskId: task.id, minutes }))
  return (
    <Schedule
      task={task}
      minutes={custom ?? data.preferences.reminderMinutes}
      inherited={custom === undefined}
      change={save}
      reset={() => save(null)}
    />
  )
}

async function enablePush(key: string) {
  try {
    if (
      !('serviceWorker' in navigator) ||
      !('PushManager' in window) ||
      !key ||
      (await Notification.requestPermission()) !== 'granted'
    )
      throw new Error()
    await navigator.serviceWorker.register('/sw.js')
    const reg = await navigator.serviceWorker.ready
    const subscription =
      (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
    await api('subscribe', { subscription })
  } catch {
    throw new Error('push')
  }
}

export function NotificationSettings() {
  const { data, busy, run, t } = useStudio()
  const p = data.preferences
  const save = (patch: Partial<Preferences>) =>
    run(async () => {
      if (patch.channel === 'push' && !data.pushEnabled) await enablePush(data.vapidKey)
      await api('preferences', patch)
    })
  function toggle(kind: string) {
    const mutedKinds = p.mutedKinds.includes(kind)
      ? p.mutedKinds.filter((item) => item !== kind)
      : [...p.mutedKinds, kind]
    save({ mutedKinds })
  }
  return (
    <>
      <label>
        {names(t).notifications}
        <select
          value={p.channel}
          disabled={busy}
          onChange={(e) => save({ channel: e.target.value as Preferences['channel'] })}
        >
          <option value="inapp">{t('В приложении', 'In app')}</option>
          <option value="push" disabled={data.demo || data.hosted}>
            {t('В приложении и push', 'In app and push')}
          </option>
          <option value="off">{t('Выключены', 'Off')}</option>
        </select>
      </label>
      {p.channel === 'push' && (
        <button
          type="button"
          className="outline"
          disabled={busy}
          onClick={() => run(() => (data.pushEnabled ? api('unsubscribe', {}) : enablePush(data.vapidKey)))}
        >
          {data.pushEnabled
            ? t('Отключить push на устройстве', 'Disconnect push on this device')
            : t('Разрешить push на устройстве', 'Enable push on this device')}
        </button>
      )}
      <small>
        {data.demo
          ? t(
              'В демо доступны только уведомления внутри приложения.',
              'Only in-app alerts are available in demo mode.',
            )
          : t(
              'Для push нужен HTTPS. На iPhone с iOS 16.4 или новее добавьте приложение на экран «Домой» и откройте с него.',
              'Push requires HTTPS. On iOS 16.4 or later add this app to your Home Screen and launch it from there.',
            )}
      </small>
      <label className="check">
        <input
          type="checkbox"
          checked={p.reminders}
          disabled={p.channel === 'off' || busy}
          onChange={(e) => save({ reminders: e.target.checked })}
        />
        {t('Напоминать о начале съёмок', 'Remind me when shoots are coming up')}
      </label>
      <Schedule minutes={p.reminderMinutes} change={(reminderMinutes) => save({ reminderMinutes })} />
      <details className="reminder-panel">
        <summary>
          <Settings2 />
          <span>
            {t('Типы уведомлений', 'Notification types')}
            <small>
              {kinds.length - p.mutedKinds.length} {t('из', 'of')} {kinds.length}
            </small>
          </span>
          <ChevronDown />
        </summary>
        <div className="reminder-kinds">
          {kinds.map((kind) => (
            <button
              type="button"
              role="switch"
              key={kind}
              aria-checked={!p.mutedKinds.includes(kind)}
              disabled={busy || p.channel === 'off' || (!p.reminders && ['reminder', 'unclaimed'].includes(kind))}
              onClick={() => toggle(kind)}
            >
              {noticeLabel(kind, t)}
              <span aria-hidden="true" />
            </button>
          ))}
        </div>
      </details>
      <small>
        {t(
          'Закреплённые съёмки остаются в уведомлениях приложения. Длительность системных уведомлений зависит от устройства.',
          'Pinned shoots stay in the notification center. Your device controls system notification duration.',
        )}
      </small>
    </>
  )
}
