import { useState } from 'react'
import { CloudOff, CloudUpload, RefreshCw, TriangleAlert } from 'lucide-react'
import { errorText, names, useStudio, type Task } from './model'
import { resolveChange, type Change } from './offline'
import { Dialog } from './ui'

function QueuedItem({ item, request }: { item: Change; request: boolean }) {
  const { t, l, busy, run, data } = useStudio()
  const labels = names(t)
  const id = Number(item.path.split('/')[1]) || item.body.taskId
  const task = data.tasks?.find((a) => a.id === id)
  const action = item.path.startsWith('classes')
    ? labels.classId
    : item.path === 'roles'
      ? t('Названия ролей', 'Role names')
      : item.path === 'reminders'
        ? t('Напоминания', 'Reminders')
        : item.path === 'request'
          ? t('Заявка', 'Request')
          : item.path === 'tasks'
            ? labels.create
            : item.path === 'pins'
              ? t('Закрепление', 'Pin')
              : item.path === 'read'
                ? t('Прочтение', 'Mark read')
                : item.path === 'preferences'
                  ? labels.settings
                  : item.body.role
                    ? (item.body.take ? t('Взять', 'Claim') : t('Отказаться', 'Release')) +
                      ' · ' +
                      labels[item.body.role]
                    : labels.edit
  const fields: Record<string, string> = {
    ...labels,
    photoIds: t('Фотографы', 'Photographers'),
    videoIds: t('Видеографы', 'Videographers'),
    text: t('Заявка', 'Request'),
    archives: t('Архивы', 'Archives'),
    globalPin: t('Закрепить для всех', 'Pin for everyone'),
    comment: t('Комментарий', 'Comment'),
    minutes: t('Напоминания', 'Reminders'),
    name: t('Название', 'Name'),
    color: t('Цвет', 'Color'),
    cover: t('Обложка', 'Cover'),
    archive: t('Архив', 'Archive'),
    status: t('Статус', 'Status'),
    clarified: t('Без подсветки', 'Warning dismissed'),
  }
  function readable(key: string, value: unknown) {
    if (key === 'status' && value === 'open') return t('Открыта', 'Open')
    if (key === 'status' && typeof value === 'string' && value in labels)
      return labels[value as keyof typeof labels]
    if (key === 'cover' && value) {
      const index = ['campus', 'stage', 'lecture', 'sport', 'studio', 'conference'].indexOf(String(value))
      return t(
        'Университет|Сцена|Лекция|Спорт|Студия|Конференция',
        'Campus|Stage|Lecture|Sports|Studio|Conference',
      ).split('|')[index]
    }
    if (key === 'classId') return data.classes.find((c) => c.id === value)?.name || '—'
    if ((key === 'archives' || key === 'minutes') && Array.isArray(value)) return value.join(', ') || '—'
    if (Array.isArray(value)) return value.map((i) => data.users.find((u) => u.id === i)?.name).join(', ') || '—'
    if (typeof value === 'boolean') return value ? t('Да', 'Yes') : t('Нет', 'No')
    return String(value ?? '') || '—'
  }
  const changes = Object.entries(item.body).filter(
    ([k, v]) => fields[k] && (!task || JSON.stringify(task[k as keyof Task]) !== JSON.stringify(v)),
  )
  function decide(local: boolean) {
    const confirm = local
      ? t('Применить сохранённые изменения к текущей карточке?', 'Apply your saved changes to the current shoot?')
      : t(
          'Отбросить эту локальную правку? При отказе от новой съёмки связанные правки тоже будут удалены.',
          'Discard this local change? Discarding a new shoot also removes its dependent changes.',
        )
    if (window.confirm(confirm))
      run(() => resolveChange(request ? 'intake' : 'state', item.key, local, task?.updatedAt))
  }
  return (
    <section className="stack syncEntry">
      <strong>
        {action}
        {item.title ? ' · ' + item.title : ''}
      </strong>
      <small>{new Date(item.at).toLocaleString(l)}</small>
      {item.error && (
        <>
          <div className="notice">{errorText(new Error(item.error), t)}</div>
          {changes.map(([key, value]) => (
            <div key={key}>
              <h4>{fields[key]}</h4>
              {task && (
                <p>
                  {t('Сервер', 'Server')} · {readable(key, task[key as keyof Task])}
                </p>
              )}
              <div>
                {t('На устройстве', 'On device')} · {readable(key, value)}
              </div>
            </div>
          ))}
          {item.error !== 'dependency' && (
            <div className="row wrap">
              <button className="outline small" disabled={busy} onClick={() => decide(false)}>
                {t('Оставить серверную версию', 'Keep server version')}
              </button>
              <button className="primary small" disabled={busy} onClick={() => decide(true)}>
                {item.body.updatedAt ? t('Применить мою', 'Apply mine') : t('Повторить', 'Retry')}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

export function SyncBar() {
  const { data, t, open } = useStudio()
  const s = data.sync
  if (!s) return null
  const conflict = s.items.some((c) => c.error)
  if (s.storage === false)
    return (
      <small>
        {t(
          'Для работы без сети нужен HTTPS и доступ к хранилищу браузера.',
          'Offline mode requires HTTPS and browser storage.',
        )}
      </small>
    )
  if (!s.offline && !s.items.length) return null
  return (
    <div className={'syncBar' + (conflict ? ' conflict' : '')} aria-live="polite">
      {conflict ? <TriangleAlert /> : s.offline ? <CloudOff /> : <CloudUpload />}
      <span className="grow">
        {conflict
          ? t('Конфликт синхронизации', 'Sync conflict')
          : s.offline
            ? t('Нет связи · Работа на устройстве', 'Offline · Working locally')
            : t('Ожидание синхронизации', 'Awaiting sync')}
        {!!s.items.length && <> · {s.items.length}</>}
      </span>
      <button className="textBtn" onClick={() => open('sync')}>
        {t('Открыть очередь', 'Open queue')}
      </button>
    </div>
  )
}
export function Queue({ request = false }: { request?: boolean }) {
  const { data, t, busy, refresh } = useStudio()
  const [loading, set] = useState(false)
  const items = data.sync?.items || []
  return (
    <Dialog title={t('Синхронизация', 'Sync')}>
      <div className="stack">
        <p>
          {!items.length
            ? t('В очереди нет изменений.', 'No queued changes.')
            : t(
                'Сохранено на этом устройстве. После подключения отправим изменения на сервер. До подтверждения назначения видны только здесь.',
                'Saved on this device. Changes will sync on reconnect. Unconfirmed assignments are only visible here.',
              )}
        </p>
        {items.map((i) => (
          <QueuedItem key={i.key} request={request} item={i} />
        ))}
        <button
          className="outline"
          disabled={loading || busy}
          onClick={async () => {
            set(true)
            await refresh()
            set(false)
          }}
        >
          <RefreshCw />
          {t('Проверить связь', 'Check connection')}
        </button>
      </div>
    </Dialog>
  )
}
