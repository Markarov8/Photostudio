import { useState } from 'react'
import {
  Bell,
  Check,
  Pin,
  UserPlus,
  Pencil,
  LogOut,
  Sun,
  Moon,
  Monitor,
  MonitorSmartphone,
  ArrowUpRight,
  Copy,
  ChevronRight,
  Settings,
} from 'lucide-react'
import { api, names, roles, useStudio, titleOf, mine, type Preferences, type User } from './model'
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
                <p>{roles(u, t)}</p>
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
                  {data.tasks.filter((a) => mine(a, u) && ['open', 'processing'].includes(a.status)).length}
                </span>
              ) : (
                <strong>{t('Отключён', 'Inactive')}</strong>
              )}
            </div>
          </article>
        ))}
      {data.me.director && (
        <button className="outline addMember" onClick={() => open('member')}>
          <UserPlus />
          {t('Добавить сотрудника', 'Add team member')}
        </button>
      )}
    </section>
  )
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
        {(['director', 'photo', 'video', 'active'] as const).map((key) => (
          <label className="check" key={key}>
            <input
              type="checkbox"
              checked={values[key]}
              disabled={fixed || ((self || !user) && key === 'active') || (self && key === 'director')}
              onChange={(e) => set({ ...values, [key]: e.target.checked })}
            />
            {key === 'active' ? t('Аккаунт активен', 'Account active') : names(t)[key]}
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
        <Save disabled={!photo && !video && !director} />
      </form>
    </Dialog>
  )
}

export function Profile() {
  const { data, t, run, busy, open } = useStudio(),
    me = data.me
  const [password, setPass] = useState(''),
    [next, setNext] = useState('')
  return (
    <Dialog title={names(t).profile}>
      <div className="stack">
        <div className="row">
          <Avatar user={me} size={48} />
          <div>
            <h3>{me.name}</h3>
            <p>
              {roles(me, t)} · {me.login}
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
                    {u.name} · {roles(u, t)}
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
              {t(
                'Другие устройства выйдут из аккаунта. Подключите push заново.',
                'Other devices will sign out. Reconnect push notifications afterwards.',
              )}
            </small>
            <Save />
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
export function SettingsPanel() {
  const { t, theme, setTheme, data, busy, run, open } = useStudio(),
    p = data.preferences
  const save = (part: Partial<Preferences>) =>
    run(async () => {
      if (part.channel === 'push' && !data.pushEnabled) await enablePush(data.vapidKey)
      await api('preferences', { ...p, ...part })
    })
  return (
    <Dialog title={names(t).settings}>
      <div className="stack settings">
        <h4>{t('Тема на устройстве', 'Device theme')}</h4>
        <div className="toggle">
          {(['light', 'dark', 'auto'] as const).map((value, i) => {
            const Icon = [Sun, Moon, Monitor][i]
            return (
              <button key={value} className={theme === value ? 'on' : ''} onClick={() => setTheme(value)}>
                <Icon />
                {[t('Светлая', 'Light'), t('Тёмная', 'Dark'), t('Авто', 'Auto')][i]}
              </button>
            )
          })}
        </div>
        <label>
          {t('Язык', 'Language')}
          <select
            value={p.language}
            disabled={busy}
            onChange={(e) => save({ language: e.target.value as Preferences['language'] })}
          >
            <option value="ru">Русский</option>
            <option value="en">English</option>
          </select>
        </label>
        <label>
          {names(t).notifications}
          <select
            value={p.channel}
            disabled={busy}
            onChange={(e) => save({ channel: e.target.value as Preferences['channel'] })}
          >
            <option value="inapp">{t('В приложении', 'In app')}</option>
            <option value="push" disabled={data.demo}>
              {t('В приложении и push', 'In app and push')}
            </option>
            <option value="off">{t('Выключены', 'Off')}</option>
          </select>
        </label>
        {p.channel === 'push' && (
          <button
            className="outline"
            disabled={busy}
            onClick={() => run(() => (data.pushEnabled ? api('unsubscribe', {}) : enablePush(data.vapidKey)))}
          >
            {data.pushEnabled
              ? t('Отключить push на устройстве', 'Disconnect push on this device')
              : t('Разрешить push на устройстве', 'Enable push on this device')}
          </button>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={p.reminders}
            disabled={p.channel === 'off' || busy}
            onChange={(e) => save({ reminders: e.target.checked })}
          />
          {t('Напоминать за сутки и за час', 'Remind me one day and one hour before')}
        </label>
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
        <small>
          {t(
            'Закреплённые съёмки всегда видны в уведомлениях. Срок показа системных уведомлений зависит от устройства.',
            'Pinned shoots stay in the notification center. Your device controls system notification duration.',
          )}
        </small>
        <button className="outline" onClick={() => open('preview')}>
          <MonitorSmartphone />
          {names(t).preview}
        </button>
      </div>
    </Dialog>
  )
}
export function Alerts() {
  const { data, t, l, run, open, busy } = useStudio()
  const kinds: Record<string, string> = {
    new: t('Новая съёмка', 'New shoot'),
    assigned: t('Вам назначили съёмку', 'You were assigned a shoot'),
    unassigned: t('Назначение снято', 'Assignment removed'),
    available: t('Снова нужен исполнитель', 'Coverage needed again'),
    covered: t('Все роли закрыты', 'All roles filled'),
    changed: t('Изменения в карточке', 'Details changed'),
    cancelled: t('Съёмка отменена', 'Shoot cancelled'),
    reminder: t('Скоро съёмка', 'Upcoming shoot'),
    unclaimed: t('Съёмка скоро, нужен исполнитель', 'Upcoming shoot needs coverage'),
  }
  return (
    <Dialog title={names(t).notifications}>
      <div className="stack alerts">
        {data.pins.map((id) => (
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
                <strong>{kinds[n.kind]}</strong>
                <p>{titleOf(a, t)}</p>
                <small>
                  {new Date(n.createdAt).toLocaleString(l, { dateStyle: 'medium', timeStyle: 'short' })}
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
