import { localOptions } from './localOptions'
import { useEffect, useMemo, useState, useRef, useCallback, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import {
  Plus,
  Bell,
  Eye,
  EyeOff,
  Search,
  ArrowUpRight,
  ChevronsUpDown,
  X,
  Menu,
  Send,
  Check,
  Pin,
} from 'lucide-react'
import './fonts.css'
import './style.css'
import {
  api,
  Context,
  errorText,
  names,
  pinnedFor,
  roles,
  useStudio,
  titleOf,
  type Page,
  type State,
  type Helpers,
  type Theme,
  type View,
  type Panel,
  type Language,
  type Translate,
} from './model'
import { Brand, Avatar, IconButton, Save } from './ui'
import { Board, DateDialog, initial } from './Board'
import { Editor, Details, hint, example } from './Shoots'
import { Team, Profile, Member, RoleEditor, ActivityLog, SettingsPanel, Alerts, RequestLink } from './Accounts'
import { Queue, SyncBar } from './Sync'
import { MiniCalendar } from './Calendar'
import { Tabs, Upcoming } from './Navigation'
import { noticeLabel } from './ReminderSettings'
import './studio.css'
import { System } from './System'

import { rememberDevice, savedTeamView, sessionListener } from './offline'
import { Workspace, Links } from './Workspace'
import { HelpStrip } from './Appearance'
import { activeStage, collisions, studioMinute } from '../shared/schedule.js'
import './finish.css'

function Standalone({ request, language }: { request: boolean; language: () => void }) {
  const { t, l, data, run, busy } = useStudio()
  const [login, setLogin] = useState(''),
    [password, setPass] = useState(''),
    [visible, reveal] = useState(false),
    [personal, trust] = useState(true),
    [text, setText] = useState(''),
    [sent, submit] = useState(0)
  const realId = data.sync?.aliases[sent] || sent
  return (
    <main className="standalone">
      <div className="panel stack">
        <div className="row">
          <Brand en={l === 'en'} />
          <div className="grow" />
          <button className="outline small" onClick={language}>
            {l === 'ru' ? 'English' : 'Русский'}
          </button>
        </div>
        {request ? (
          <>
            <SyncBar />
            <h2>{t('Заявка на съёмку', 'Request a shoot')}</h2>
            {sent ? (
              <>
                <div className="notice ok">
                  <Check />
                  {realId < 0
                    ? t('В очереди · Отправим при подключении', 'Queued · Will send on reconnect')
                    : t('Заявка отправлена', 'Request sent') + ' · #' + realId}
                </div>
                <button
                  className="outline"
                  onClick={() => {
                    setText('')
                    submit(0)
                  }}
                >
                  {t('Отправить ещё одну', 'Send another')}
                </button>
              </>
            ) : data.allowRequests === false ? (
              <p>{t('Сейчас приём заявок закрыт.', 'Requests are currently closed.')}</p>
            ) : (
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault()
                  run(async () => submit((await api<{ id: number }>('request', { text })).id))
                }}
              >
                <p>{hint(t)}</p>
                <textarea
                  maxLength={5000}
                  required
                  rows={7}
                  aria-label={names(t).notes}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={example(t)}
                />
                <Save disabled={!text.trim()}>
                  <Send />
                  {busy ? t('Отправляем…', 'Sending…') : t('Отправить заявку', 'Send request')}
                </Save>
              </form>
            )}
          </>
        ) : (
          <>
            <div className="signInTitle">
              <h2>{t('Вход для сотрудников', 'Team sign in')}</h2>
              {data.hosted && <p>{t('Логин и пароль выдаёт директор фотостудии.', 'Ask the studio director for your login and password.')}</p>}
            </div>
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                reveal(false)
                if (data.hosted) rememberDevice(personal)
                run(() => api('login', { login, password }))
              }}
            >
              <label>
                {t('Логин', 'Login')}
                <input autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={80} required value={login} onChange={(e) => setLogin(e.target.value)} />
              </label>
              <div className="signInPassword">
                <label htmlFor="studio-password">{t('Пароль', 'Password')}</label>
                <div>
                  <input
                    id="studio-password"
                    autoComplete="current-password"
                    maxLength={128}
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    type={visible ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPass(e.target.value)}
                  />
                  <IconButton title={visible ? t('Скрыть ввод','Hide input') : t('Показать ввод','Show input')}
                    onClick={() => reveal(!visible)}>
                    {visible ? <EyeOff/> : <Eye/>}
                  </IconButton>
                </div>
              </div>
              {data.hosted && <label className="rememberDevice">
                <input type="checkbox" checked={personal} onChange={e => trust(e.target.checked)}/>
                <span>{t('Открывать расписание без интернета', 'Open the schedule offline')}
                  <small>{t('На общем устройстве снимите галочку.', 'Uncheck this on a shared device.')}</small>
                </span>
              </label>}
              <Save>{busy ? t('Входим…', 'Signing in…') : t('Войти', 'Sign in')}</Save>
            </form>
            {data.demo && (
              <button className="outline" onClick={() => run(() => api('demo', { id: 1 }))}>
                {t('Открыть демо', 'Open demo')}
              </button>
            )}
            {data.allowRequests && (
              <a href="/request">
                {t('Оставить заявку', 'Request a shoot')}
                <ArrowUpRight />
              </a>
            )}
          </>
        )}
      </div>
    </main>
  )
}

function Studio({ view }: { view?: View }) {
  const { data, t, l, today, open, close } = useStudio()
  const [page, setPage] = useState<Page>(data.preferences.home || 'board'),
    [drawer, toggle] = useState(false)
  const [draftTime, setTime] = useState('')
  useEffect(() => { if (view?.panel !== 'create') setTime('') }, [view?.panel])
  const [month, setMonth] = useState(today),
    [date, setDate] = useState('')
  const [filter, update] = useState(initial),
    [search, find] = useState(''),
    [searching, expand] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const labels = names(t)
  const reset = () => {
    update(initial)
    find('')
  }
  const selectDate = (s: string) => {
    setDate(s)
    if (s) setMonth(s)
    toggle(false)
  }
  function go(p: Page) {
    setPage(p)
    window.scrollTo(0, 0)
    reset()
    selectDate('')
    setMonth(today)
    toggle(false)
    expand(false)
  }
  const tools = { page, date, selectDate, month, setMonth, filter, update, reset }
  const sideOpen = (panel: Panel) => {
    toggle(false)
    open(panel)
  }
  const panel = view?.panel
  const task = data.tasks.find((a) => a.id === view?.id)
  const unread = data.notifications.some((n) => !n.read)
  const pinned = data.tasks.filter((a) => pinnedFor(a, data) && a.status !== 'done' && a.status !== 'cancelled')
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        toggle(false)
        expand(false)
      }
      if (
        view ||
        e.metaKey ||
        e.altKey ||
        e.ctrlKey ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)
      )
        return
      if (e.key === '/') {
        e.preventDefault()
        expand(true)
        requestAnimationFrame(() => input.current?.focus())
      }
      if (e.key === 'n' || e.key === 'т') {
        e.preventDefault()
        open('create')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [view, open])
  return (
    <Workspace jump={day => { close(); go('calendar'); selectDate(day) }}
      create={(day, time) => { selectDate(day); setTime(time || ''); open('create') }}>
    <div className="shell">
      {drawer && <div className="shade" onClick={() => toggle(false)} />}
      <aside className={drawer ? 'shown' : ''}>
        <div className="row sideTop">
          <Brand en={l === 'en'} home={() => go(data.preferences.home || 'board')} />
          <IconButton className="mobile" title={t('Закрыть', 'Close')} onClick={() => toggle(false)}>
            <X />
          </IconButton>
        </div>
        <Tabs page={page} go={go} />
        <div className="mini">
          <MiniCalendar
            tasks={data.tasks}
            month={month}
            setMonth={setMonth}
            value={date}
            select={(s) => {
              if (page === 'team' || page === 'history') go('board')
              selectDate(s)
            }}
          />
        </div>
        <Links settings={() => sideOpen('settings')}/>
        <button className="person" onClick={() => sideOpen('profile')} aria-label={labels.profile}>
          <Avatar user={data.me} size={38} />
          <div>
            <strong>{data.me.name}</strong>
            <small>{roles(data.me, t, data.roleNames)}</small>
          </div>
          <ChevronsUpDown />
        </button>
      </aside>
      <main className="workspace">
        <header className="top">
          <IconButton title={t('Меню', 'Menu')} className="mobile" onClick={() => toggle(true)}>
            <Menu />
          </IconButton>
          <h1>{page === 'board' ? t('Съёмки', 'Shoots') : labels[page]}</h1>
          <Upcoming />
          <div className={'search' + (searching ? ' searching' : '')}>
            <Search />
            <input
              ref={input}
              type="search"
              value={search}
              placeholder={
                page === 'team' ? t('Поиск по команде', 'Search team') : t('Поиск съёмок', 'Search shoots')
              }
              onChange={(e) => find(e.target.value)}
            />
            {searching || search ? (
              <IconButton
                title={t('Очистить', 'Clear')}
                onClick={() => {
                  find('')
                  expand(false)
                }}
              >
                <X />
              </IconButton>
            ) : (
              <kbd>/</kbd>
            )}
          </div>
          <IconButton
            className="searchIcon"
            active={!!search}
            title={t('Поиск', 'Search')}
            onClick={() => {
              expand(true)
              requestAnimationFrame(() => input.current?.focus())
            }}
          >
            <Search />
          </IconButton>
          <IconButton
            className={'bell' + (unread ? ' unread' : '')}
            title={labels.notifications}
            onClick={() => open('notifications')}
          >
            <Bell />
          </IconButton>
          <button
            className="primary create"
            title={labels.create + ' (N)'}
            aria-label={labels.create}
            onClick={() => open('create')}
          >
            <Plus />
            <span>{labels.create}</span>
          </button>
        </header>
        <SyncBar />
        <HelpStrip page={page}/>
        {!!pinned.length && (
          <div className="pins">
            {pinned.map((a) => (
              <button key={a.id} data-task-id={a.id} onClick={() => open('details', a.id)}>
                <Pin />
                {titleOf(a, t)}
              </button>
            ))}
          </div>
        )}
        {page === 'team' ? <Team search={search} /> : <Board {...tools} search={search} />}
      </main>
      <div key={panel === 'edit' ? panel : String(panel) + String(panel === 'details'
        ? Object.keys(data.sync?.aliases || {}).find(k => data.sync?.aliases[Number(k)] === view?.id) || view?.id
        : view?.id)} className="portal">
        {panel === 'sync' && <Queue />}
        {(panel === 'create' || panel === 'fromText') && <Editor date={date} time={draftTime} fromText={panel === 'fromText'} />}
        {panel === 'edit' && task && <Editor task={task} date={date} />}
        {panel === 'details' && task && <Details a={task} />}
        {panel === 'roles' && data.me.director && <RoleEditor />}
        {panel === 'activity' && data.hosted && data.me.director && <ActivityLog />}
        {panel === 'dates' && <DateDialog {...tools} />}
        {panel === 'profile' && <Profile />}
        {panel === 'settings' && <SettingsPanel />}
        {panel === 'notifications' && <Alerts />}
        {panel === 'requestLink' && <RequestLink />}
        {panel === 'member' && data.me.director && <Member user={data.users.find((u) => u.id === view?.id)} />}
      </div>
    </div>
    </Workspace>
  )
}

function Toast({ children }: { children: ReactNode }) {
  const [host, set] = useState<HTMLElement | null>(null)
  useEffect(() => {
    set(document.getElementById('dialogToast'))
  }, [])
  return host ? createPortal(children, host) : children
}

const isRequest = location.pathname.replace(/\/$/, '') === '/request'
const isSystem = location.pathname.replace(/\/$/, '') === '/system'
function App() {
  const [data, setData] = useState<State>()
  const [offline, fail] = useState(false),
    [busy, setBusy] = useState(false)
  const [theme, themeTo] = useState<Theme>((localOptions.getItem('kadr-theme') as Theme) || 'auto')
  const [language, setLanguage] = useState<Language>(localOptions.getItem('kadr-lang') === 'en' ? 'en' : 'ru')
  const [alert, setAlert] = useState<State['notifications'][number]>()
  const latestNotice = useRef<number | undefined>(undefined)
  const [toast, show] = useState<{ msg: string; error: boolean }>()
  const [view, setView] = useState<View>()
  const open = useCallback((panel: Panel, id?: number) => {
    show(undefined)
    setView({ panel, id })
  }, [])
  const close = () => {
    show(undefined)
    setView(undefined)
  }
  const connected = useRef(false),
    seq = useRef(0),
    account = useRef<number | undefined>(undefined),
    locked = useRef(false)
  const l = (!isRequest && data?.preferences?.language) || language
  const t: Translate = (ru, en) => (l === 'ru' ? ru : en)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localOptions.setItem('kadr-theme', theme)
    document.documentElement.lang = l
    localOptions.setItem('kadr-lang', l)
    document.title = l === 'ru' ? 'Фотостудия' : 'Photo studio'
  }, [theme, l])
  useEffect(() => {
    if (!toast) return
    const handle = setTimeout(() => show(undefined), toast.error ? 6500 : 3000)
    return () => clearTimeout(handle)
  }, [toast])
  useEffect(() => {
    const n = data?.notifications?.[0]
    const latest = latestNotice.current
    latestNotice.current = n?.id ?? (data?.me ? 0 : undefined)
    if (!n || latest === undefined || latest >= n.id || n.read || isSystem || isRequest) return
    setAlert(n)
    const timer = setTimeout(() => setAlert(undefined), 8000)
    return () => {
      clearTimeout(timer)
      setAlert(undefined)
    }
  }, [data?.me?.id, data?.notifications?.[0]?.id, data?.notifications?.[0]?.read])
  const notify = (msg: string, error = false) => show({ msg, error })
  const refresh = useCallback(async (source?: unknown) => {
    const s = ++seq.current
    try {
      const latest = (source === 'saved' && !isRequest && await savedTeamView())
        || await api<State>(isRequest ? 'intake' : 'state')
      if (s !== seq.current) return
      if (account.current !== latest.me?.id) {
        latestNotice.current = undefined
        setAlert(undefined)
        account.current = latest.me?.id
        setView(undefined)
        const id = Number(new URLSearchParams(location.search).get('task'))
        if (id && latest.tasks?.some((a) => a.id === id)) {
          open('details', id)
          history.replaceState(null, '', '/')
        }
      }
      const aliases = latest.sync?.aliases
      if (aliases) setView((v) => (v?.id && aliases[v.id] ? { ...v, id: aliases[v.id] } : v))
      fail(false)
      document.documentElement.dataset.hosted = latest.hosted ? 'true' : ''
      setData(prev => prev?.revision && prev.revision === latest.revision &&
        !prev.sync?.items.length && !latest.sync?.items.length &&
        prev.sync?.personal === latest.sync?.personal && prev.sync?.offline === latest.sync?.offline ? prev : latest)
    } catch (error) {
      if (s !== seq.current) return
      if (error instanceof Error && error.message === 'expired') setData(undefined)
      fail(true)
    }
  }, [open])
  useEffect(() => {
    // Keep an infrequent reconciliation even when the stream is healthy.
    if (!data?.me || data.hosted || isRequest || !window.EventSource) return
    const stream = new EventSource('/api/events')
    let timer: number
    const changed = () => {
      window.clearTimeout(timer)
      const before = seq.current
      timer = window.setTimeout(() => {
        if (before === seq.current && !locked.current && !document.hidden) refresh()
      }, 80)
    }
    stream.addEventListener('refresh', changed)
    stream.onopen = () => {
      connected.current = true
      changed()
    }
    stream.onerror = () => {
      connected.current = false
    }
    return () => {
      stream.close()
      connected.current = false
      clearTimeout(timer)
    }
  }, [data?.me?.id, data?.hosted, refresh])
  const run: Helpers['run'] = async (action, msg) => {
    if (locked.current) return false
    locked.current = true
    setBusy(true)
    show(undefined)
    try {
      await action()
      await refresh()
      if (msg) notify(msg)
      return true
    } catch (error) {
      notify(errorText(error, t), true)
      await refresh()
      return false
    } finally {
      setBusy(false)
      locked.current = false
    }
  }
  useEffect(() => {
    refresh()
    let repaint = 0
    const saved = () => {
      if (isRequest) return
      clearTimeout(repaint)
      if (locked.current) repaint = window.setTimeout(saved, 50)
      else void refresh('saved')
    }
    const unsubscribe = sessionListener(() => {
      ++seq.current
      account.current = undefined
      setData(undefined)
      setView(undefined)
      setAlert(undefined)
      refresh()
    }, saved)
    let pending = 0
    const poll = () => {
      clearTimeout(pending)
      if (!document.hidden && !locked.current) pending = window.setTimeout(() => {
        if (!document.hidden && !locked.current) refresh()
      }, 50)
    }
    let ticks = 0
    const timer = setInterval(() => {
      const every = isRequest || !account.current || connected.current ? 6 : document.documentElement.dataset.hosted ? 3 : 1
      if (++ticks % every === 0) poll()
    }, 5000)
    const receive = (e: MessageEvent) => {
      if (e.data?.type === 'kadr-synced') poll()
    }
    navigator.serviceWorker?.addEventListener('message', receive)
    window.addEventListener('online', poll)
    window.addEventListener('offline', poll)
    window.addEventListener('focus', poll)
    document.addEventListener('visibilitychange', poll)
    if ('serviceWorker' in navigator && window.isSecureContext)
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    return () => {
      unsubscribe()
      clearTimeout(repaint)
      clearInterval(timer)
      clearTimeout(pending)
      navigator.serviceWorker?.removeEventListener('message', receive)
      window.removeEventListener('focus', poll)
      window.removeEventListener('online', poll)
      window.removeEventListener('offline', poll)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [refresh])
  const [clock, updateClock] = useState(Date.now)
  useEffect(() => {
    const timeout = setTimeout(() => updateClock(Date.now()), 60005 - Date.now() % 60000)
    const wake = () => updateClock(Date.now())
    document.addEventListener('visibilitychange', wake)
    return () => { clearTimeout(timeout); document.removeEventListener('visibilitychange', wake) }
  }, [clock])
  useEffect(() => {
    if (!data?.hosted || !data.me || !data.sessionExpiresAt) return
    const timer = setTimeout(() => {
      setData(undefined)
      setAlert(undefined)
      setView(undefined)
      void refresh()
    }, Math.max(0, data.sessionExpiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [data?.hosted,data?.me?.id,data?.sessionExpiresAt,refresh])
  const currentMinute = studioMinute(data?.timeZone || 'Europe/Moscow', clock)
  const visible = useMemo(() => (data?.tasks || []).filter(a => !a.deleted), [data?.tasks])
  const visibleIds = useMemo(() => new Set(visible.map(a => a.id)), [visible])
  const conflicts = useMemo(() => collisions(visible), [visible])
  const tasks = useMemo(() => visible.map(task => ({
    ...task, boardStage: activeStage(task, currentMinute)
  })), [visible, currentMinute])
  if (!data)
    return (
      <div className="standalone">
        <Brand en={l === 'en'} />
        {offline && <div className="panel stack noConnection">
          <h2>{t('Нет связи с фотостудией', 'Studio unavailable')}</h2>
          <p>{t('На этом устройстве нет доступной копии. Для первого входа и обновления расписания подключитесь к интернету и проверьте доступ к сайту.', 'No accessible copy on this device. Connect to the internet and check that the site is reachable to sign in or update the schedule.')}</p>
          <button className="primary" onClick={refresh}>{t('Повторить', 'Retry')}</button>
        </div>}
      </div>
    )
  const value = {
    conflicts,
    data: { ...data, tasks, pins: data.pins?.filter(id => visibleIds.has(id)),
      notifications: data.notifications?.filter(n => visibleIds.has(n.taskId)) },
    l,
    t,
    theme,
    setTheme: themeTo,
    notify,
    busy,
    run,
    refresh,
    today: currentMinute.slice(0,10),
    open,
    close,
  }
  return (
    <Context.Provider value={value}>
      {isRequest || !data.me ? (
        <Standalone request={isRequest} language={() => setLanguage(l === 'ru' ? 'en' : 'ru')} />
      ) : isSystem && !data.hosted ? (
        <System key={data.me.id} />
      ) : (
        <Studio key={data.me.id} view={view} />
      )}
      {isRequest && view?.panel === 'sync' && <Queue request />}
      {alert && !view && data.me && visibleIds.has(alert.taskId) && (
        <div className="liveAlert" aria-live="polite">
          <button
            onClick={() => {
              open('details', alert.taskId)
              setAlert(undefined)
              run(() => api('read', { id: alert.id }))
            }}
          >
            <Bell />
            <div>
              <strong>{noticeLabel(alert.kind, t)}</strong>
              <p>{data.tasks.find((a) => a.id === alert.taskId)?.title || '#' + alert.taskId}</p>
            </div>
          </button>
          <IconButton title={t('Закрыть', 'Close')} onClick={() => setAlert(undefined)}>
            <X />
          </IconButton>
        </div>
      )}
      {offline && (
        <div className="offline">
          {t('Связь потеряна. Данные могут устареть.', 'Connection lost. Data may be stale.')}
        </div>
      )}
      {toast && (
        <Toast key={String(view?.panel) + toast.msg}>
          <div role="status" className={'toast' + (toast.error ? ' error' : '')}>
            {toast.msg}
          </div>
        </Toast>
      )}
    </Context.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
