import { useEffect, useState } from 'react'
import {
  Bell,
  Check,
  Pin,
  UserPlus,
  History,
  Pencil,
  LogOut,
  ArrowUpRight,
  Copy,
  ChevronRight,
  Settings,
} from 'lucide-react'
import { deviceAccess } from './offline'
import { SettingsContent } from './Appearance'
import { noticeLabel } from './ReminderSettings'
import { api, names, roles, useStudio, titleOf, mine, type User } from './model'
import { Avatar, Dialog, Save, Empty, IconButton } from './ui'

export function Team({ search }: { search: string }) {
  const { t, open, data } = useStudio()
  return (
    <section className="team">
      {data.users
        .filter((u) => (u.name + ' ' + u.login).toLowerCase().includes(search.toLowerCase()))
        .map((u) => (
          <article key={u.id} className="panel stack">
            <div className="row">
              <Avatar user={u} size={48} />
              <div className="grow">
                <h3>{u.name}</h3>
                <p>{roles(u, t, data.roleNames)}</p>
              </div>
              {data.me.director && (
                <IconButton title={t('Изменить', 'Edit') + ' · ' + u.name} onClick={() => open('member', u.id)}>
                  <Pencil />
                </IconButton>
              )}
            </div>
            <div className="row">
              <small className="grow">{u.login}</small>
              {u.active ? (
                <span>
                  {t('В работе', 'Active shoots')} ·{' '}
                  {data.tasks.filter((a) => mine(a, u) && a.status === 'open').length}
                </span>
              ) : (
                <strong>{t('Отключён', 'Inactive')}</strong>
              )}
            </div>
          </article>
        ))}
      {data.me.director && <>
        <button className="outline addMember" onClick={() => open('member')}>
          <UserPlus />
          {t('Добавить сотрудника', 'Add team member')}
        </button>
        <button className="outline addMember" onClick={() => open('roles')}>
          <Pencil />
          {t('Названия ролей', 'Role names')}
        </button>
        {data.hosted && <button className="outline addMember" onClick={() => open('activity')}>
          <History />
          {t('Журнал действий', 'Activity log')}
        </button>}
      </>}
    </section>
  )
}

type Entry = { id:number; at:number; actor:number | null; action:string; target:number | null }

export function ActivityLog() {
  const { data, t, l } = useStudio()
  const [entries, set] = useState<Entry[]>()
  const [attempt, retry] = useState(0)
  const [failed, fail] = useState(false)
  useEffect(() => {
    let current = true
    fail(false)
    api<{ entries:Entry[] }>('activity')
      .then(reply => { if (current) set(reply.entries) })
      .catch(() => { if (current) fail(true) })
    return () => { current = false }
  }, [attempt])
  const labels: Record<string,string> = {
    login:t('Вход','Sign in'), logout:t('Выход','Sign out'), password:t('Пароль изменён','Password changed'),
    request:t('Новая заявка','Request received'), create:t('Новая съёмка','Shoot added'),
    claim:t('Запись на съёмку','Joined shoot'), release:t('Отказ от съёмки','Left shoot'),
    update:t('Изменение съёмки','Shoot edited'), delete:t('Удаление съёмки','Shoot deleted'),
    restore:t('Восстановление съёмки','Shoot restored'), comment:t('Комментарий','Comment'),
    cancel:t('Отмена съёмки','Shoot cancelled'), done:t('Съёмка завершена','Shoot completed'),
    add_member:t('Создание аккаунта','Account created'), member:t('Изменение профиля','Account edited'),
    disable:t('Аккаунт отключён','Account disabled'), enable:t('Аккаунт включён','Account enabled'),
    reset:t('Сброс пароля','Password reset'), roles:t('Изменение названий ролей','Role names edited'),
    categories:t('Изменение классов','Shoot classes edited'),
    open_intake:t('Приём заявок открыт','Intake opened'), close_intake:t('Приём заявок закрыт','Intake closed'),
  }
  const who = (id:number) => data.users.find(u => u.id === id)?.name || '#' + id
  const format = new Intl.DateTimeFormat(l === 'ru' ? 'ru-RU' : 'en-GB', {
    day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:data.timeZone,
  })
  return <Dialog title={t('Журнал действий','Activity log')}>
    <div className="stack activity">
      <div className="row">
        <small className="grow">{t('Последние 100 действий','Last 100 actions')} · {data.timeZone}</small>
        <button className="textBtn" onClick={() => retry(n => n+1)}>{t('Обновить','Refresh')}</button>
      </div>
      {failed ? <p role="alert">{t('Не удалось загрузить журнал.','Could not load the activity log.')}</p> :
        !entries ? <p>{t('Загрузка…','Loading…')}</p> : entries.map(item => {
          const member = ['add_member','member','disable','enable','reset'].includes(item.action)
          const target = !item.target ? '' : member ? who(item.target) : '#' + item.target
          return <div key={item.id} className="log">
            <small>{format.format(item.at)} · {item.actor ? who(item.actor) : t('Форма заявки','Intake form')}</small>
            <div>{labels[item.action] || item.action}{target && ' · ' + target}</div>
          </div>
        })}
    </div>
  </Dialog>
}

export function Member({ user }: { user?: User }) {
  const { t, data, run, close } = useStudio()
  const [values, set] = useState(
    user || { id: 0, name: '', login: '', photo: true, video: false, director: false, active: true },
  )
  const [password, pass] = useState('')
  const fixed = !!user && data.demo && user.id <= 5,
    self = user?.id === data.me.id
  const { name, login, photo, video, director, active } = values
  const tooLong = data.hosted && new TextEncoder().encode(password).length > 72
  return (
    <Dialog title={names(t).member}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          const fields = { name, login, photo, video, director }
          if (
            await run(
              () =>
                api(
                  user ? 'users/' + user.id : 'users',
                  user ? { ...fields, active, ...(password ? { password } : {}) } : { ...fields, password },
                ),
              t('Сохранено', 'Saved'),
            )
          )
            close()
        }}
      >
        <label>
          {t('Имя и фамилия', 'Full name')}
          <input required maxLength={80} value={name} onChange={(e) => set({ ...values, name: e.target.value })} />
        </label>
        <label>
          {t('Логин', 'Login')}
          <input
            required
            disabled={fixed}
            minLength={3}
            maxLength={80}
            value={login}
            autoComplete="off"
            pattern="[A-Za-z0-9._@\-]{3,80}"
            onChange={(e) => set({ ...values, login: e.target.value })}
          />
        </label>
        <small>
          {t(
            'От 3 символов. Латиница, цифры и знаки . _ @ -',
            'At least 3 characters. Latin letters, digits and . _ @ -',
          )}
        </small>
        {!fixed && !self && (
          <label>
            {user ? t('Новый пароль (необязательно)', 'New password (optional)') : t('Пароль', 'Password')}
            <input
              required={!user}
              minLength={12}
              maxLength={128}
              type="password"
              autoComplete="new-password"
              value={password}
              placeholder={t('От 12 символов', 'At least 12 characters')}
              onChange={(e) => pass(e.target.value)}
            />
          </label>
        )}
        {tooLong && <small role="alert">{t('Сократите пароль до 72 байт. Кириллица занимает 2 байта на букву.', 'Shorten the password to 72 UTF-8 bytes.')}</small>}
        {data.hosted && !self && <small>{user
          ? t('Новый пароль завершит все сеансы сотрудника.', 'Setting a new password signs this person out on all devices.')
          : t('Передайте сотруднику логин и пароль лично. Свой пароль он сможет изменить в профиле.', 'Share credentials privately. The employee can change the password in their profile.')}</small>}
        {(['director', 'photo', 'video', 'active'] as const).filter(key => !data.hosted || key !== 'director' || self).map((key) => (
          <label className="check" key={key}>
            <input
              type="checkbox"
              checked={values[key]}
              disabled={fixed || ((self || !user) && key === 'active') || (self && key === 'director')}
              onChange={(e) => set({ ...values, [key]: e.target.checked })}
            />
            {key === 'active' ? t('Аккаунт активен', 'Account active') : data.roleNames[key] || names(t)[key]}
          </label>
        ))}
        {fixed && (
          <small>
            {t(
              'В демонстрационном профиле можно менять только имя.',
              'Only the display name can be changed for demo profiles.',
            )}
          </small>
        )}
        {!active && (
          <div className="notice">
            {t(
              'Сеансы будут закрыты, открытые съёмки освобождены.',
              'This will end sessions and release upcoming assignments.',
            )}
          </div>
        )}
        <Save disabled={tooLong || (!photo && !video && !director)} />
      </form>
    </Dialog>
  )
}

function DeviceCopy() {
  const { data, busy, run, t, l } = useStudio()
  const enabled = !!data.sync?.personal
  const [requested,request] = useState<boolean>()
  const [ready, setReady] = useState<boolean>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const channel = new MessageChannel()
    setReady(undefined)
    const timeout = setTimeout(() => setReady(false), 6000)
    channel.port1.onmessage = event => {
      clearTimeout(timeout)
      if (!cancelled) setReady(!!event.data?.ready)
    }
    void navigator.serviceWorker?.ready.then(registration => {
      if (!cancelled) registration.active?.postMessage({ type:'kadr-offline-status' },[channel.port2])
    }).catch(()=>{if (!cancelled) setReady(false)})
    return () => { cancelled=true; clearTimeout(timeout); channel.port1.close() }
  }, [enabled,attempt])
  if (data.sync?.storage === false) return <small>{t('Браузер запретил сохранение данных. Доступна работа с сетью.', 'Storage is blocked. Online use only.')}</small>
  const expires = new Date(data.sessionExpiresAt).toLocaleString(l === 'ru' ? 'ru-RU' : 'en-GB', {
    day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit',
  })
  return <section className="deviceCopy">
    <label className="switchLine">
      {t('Открывать без интернета','Open offline')}
      <input type="checkbox" className="switchControl" role="switch" checked={requested ?? enabled} disabled={busy}
        onChange={event => {
          const value = event.target.checked
          request(value)
          void run(()=>deviceAccess(value)).finally(()=>request(undefined))
        }}/>
    </label>
    <small role="status">{!enabled
      ? t('На общем устройстве оставьте выключенным. Для повторного запуска понадобится сеть.', 'Leave off on shared devices. Reopening requires an internet connection.')
      : ready === undefined ? t('Проверяем файлы на устройстве…','Checking files on this device…')
      : ready ? t('Копия готова. Офлайн-доступ до ','Ready to open offline until ') + expires
      : t('Установка не завершена. Проверьте соединение и свободное место.', 'Installation incomplete. Check your connection and free space.')}</small>
    {enabled && ready === false && <button className="textBtn" onClick={()=>{
      void navigator.serviceWorker?.register('/sw.js').then(reg=>reg.update()).catch(()=>{})
      retry(n=>n+1)
    }}>{t('Проверить ещё раз','Check again')}</button>}
  </section>
}

export function Profile() {
  const { data, t, run, busy, open } = useStudio(),
    me = data.me
  const [password, setPass] = useState(''),
    [next, setNext] = useState('')
  const tooLong = data.hosted && new TextEncoder().encode(next).length > 72
  return (
    <Dialog title={names(t).profile}>
      <div className="stack">
        <div className="row">
          <Avatar user={me} size={48} />
          <div>
            <h3>{me.name}</h3>
            <p>
              {roles(me, t, data.roleNames)} · {me.login}
            </p>
          </div>
        </div>
        {data.demo && (
          <label>
            {t('Демо · Сменить сотрудника', 'Demo · Switch account')}
            <select value={me.id} disabled={busy} onChange={(e) => run(() => api('demo', { id: +e.target.value }))}>
              {data.users
                .filter((u) => u.active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} · {roles(u, t, data.roleNames)}
                  </option>
                ))}
            </select>
          </label>
        )}
        <button className="outline" onClick={() => open('settings')}>
          <Settings />
          {names(t).settings}
          <ChevronRight />
        </button>
        {data.hosted && <DeviceCopy/>}
        <details>
          <summary>{t('Сменить пароль', 'Change password')}</summary>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault()
              if (
                await run(
                  () => api('password', { password, newPassword: next }),
                  t('Пароль изменён', 'Password changed'),
                )
              ) {
                setPass('')
                setNext('')
              }
            }}
          >
            <label>
              {t('Текущий пароль', 'Current password')}
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPass(e.target.value)}
              />
            </label>
            <label>
              {t('Новый пароль', 'New password')}
              <input
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                placeholder={t('От 12 символов', 'At least 12 characters')}
                value={next}
                onChange={(e) => setNext(e.target.value)}
              />
            </label>
            <small>
              {data.hosted ? t('На других устройствах потребуется войти заново.', 'Other devices will need to sign in again.') : t(
                'Другие устройства выйдут из аккаунта. Подключите push заново.',
                'Other devices will sign out. Reconnect push notifications afterwards.',
              )}
            </small>
            {tooLong && <small role="alert">{t('Сократите пароль до 72 байт. Кириллица занимает 2 байта на букву.', 'Shorten the password to 72 UTF-8 bytes.')}</small>}
            <Save disabled={tooLong || (!!data.hosted && next === password)} />
          </form>
        </details>
        <button className="danger" disabled={busy} onClick={() => run(() => api('logout', {}))}>
          <LogOut />
          {t('Выйти на этом устройстве', 'Sign out on this device')}
        </button>
      </div>
    </Dialog>
  )
}

export function RoleEditor() {
  const { data, t, run, close } = useStudio()
  const [values, set] = useState(data.roleNames)
  const labels = {
    director: names(t).director,
    photo: t('Фотограф', 'Photographer'),
    video: t('Видеограф', 'Videographer'),
  }
  return (
    <Dialog title={t('Названия ролей', 'Role names')}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          if (await run(() => api('roles', values), t('Сохранено', 'Saved'))) close()
        }}
      >
        <p>
          {t(
            'Названия видны всей команде. Очистите поле, чтобы вернуть стандартное название. Права сотрудников сохранятся.',
            'These names are shared with the team. Clear a field to restore its default. Permissions stay the same.',
          )}
        </p>
        {(['director', 'photo', 'video'] as const).map((key) => (
          <label key={key}>
            {labels[key]}
            <input
              maxLength={50}
              placeholder={labels[key]}
              value={values[key]}
              onChange={(e) => set({ ...values, [key]: e.target.value })}
            />
          </label>
        ))}
        <Save />
      </form>
    </Dialog>
  )
}
export function SettingsPanel() {
  const { t } = useStudio()
  return <Dialog wide title={names(t).settings}><SettingsContent /></Dialog>
}
export function Alerts() {
  const { data, t, l, run, open, busy } = useStudio()
  return (
    <Dialog title={names(t).notifications}>
      <div className="stack alerts">
        {[...new Set([...data.pins, ...data.tasks.filter((a) => a.globalPin).map((a) => a.id)])].map((id) => (
          <button className="pinned" key={id} onClick={() => open('details', id)}>
            <Pin />
            {titleOf(
              data.tasks.find((a) => a.id === id)!,
              t,
            )}
          </button>
        ))}
        <div className="row">
          <button
            className="textBtn"
            disabled={busy || !data.notifications.some((n) => !n.read)}
            onClick={() => run(() => api('read', {}))}
          >
            <Check />
            {t('Прочитать все', 'Mark all read')}
          </button>
          <div className="grow" />
          <IconButton title={names(t).settings} onClick={() => open('settings')}>
            <Settings />
          </IconButton>
        </div>
        {!data.notifications.length && <Empty>{t('Пока нет уведомлений', 'No notifications yet')}</Empty>}
        {data.notifications.map((n) => {
          const a = data.tasks.find((a) => a.id === n.taskId)!
          return (
            <button
              key={n.id}
              className={'alertRow' + (!n.read ? ' unread' : '')}
              onClick={() => {
                open('details', a.id)
                if (!n.read) run(() => api('read', { id: n.id }))
              }}
            >
              <Bell />
              <div className="grow">
                <strong>{noticeLabel(n.kind, t)}</strong>
                <p>{titleOf(a, t)}</p>
                <small>
                  {new Date(n.createdAt).toLocaleString(l === 'ru' ? 'ru-RU' : 'en-GB', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' })}
                </small>
              </div>
            </button>
          )
        })}
      </div>
    </Dialog>
  )
}
export function RequestLink() {
  const { data, t, notify } = useStudio()
  const url = location.origin + '/request'
  return (
    <Dialog title={names(t).requestLink}>
      <div className="stack">
        {data.allowRequests === false ? (
          <p>{t('Приём заявок отключён администратором.', 'Requests are disabled by the administrator.')}</p>
        ) : (
          <>
            <p>
              {t(
                'Передайте ссылку заказчику. Вход не требуется. Расписание и данные других заявок ему недоступны.',
                'Share this link with a client. No login is needed. The schedule and other requests stay private.',
              )}
            </p>
            <input value={url} readOnly aria-label={t('Ссылка', 'URL')} onFocus={(e) => e.target.select()} />
            <div className="row wrap">
              <button
                className="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url)
                    notify(t('Ссылка скопирована', 'Link copied'))
                  } catch {
                    notify(t('Выделите ссылку и скопируйте вручную', 'Select the link and copy it manually'), true)
                  }
                }}
              >
                <Copy />
                {t('Скопировать', 'Copy')}
              </button>
              <a className="primary" href="/request" target="_blank" rel="noopener">
                {t('Открыть форму', 'Open form')}
                <ArrowUpRight />
              </a>
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}
