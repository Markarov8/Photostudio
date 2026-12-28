import { useEffect, useState, useRef, useCallback, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import {
  LayoutGrid,
  CalendarDays,
  UserRound,
  UsersRound,
  History,
  Settings,
  Plus,
  Bell,
  Search,
  ArrowUpRight,
  ChevronsUpDown,
  X,
  SquarePen,
  Menu,
  Send,
  Check,
  Pin,
  MonitorSmartphone,
  ArrowLeft,
} from 'lucide-react'
import '@fontsource-variable/inter'
import '@fontsource-variable/manrope'
import './style.css'
import {
  api,
  Context,
  errorText,
  names,
  roles,
  useStudio,
  todayAt,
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
import { Brand, Avatar, IconButton, CalendarGrid, Save } from './ui'
import { Board, FilterDialog, DateDialog, initial } from './Board'
import { Editor, Details, hint, example } from './Shoots'
import { Team, Profile, Member, SettingsPanel, Alerts, RequestLink } from './Accounts'
import { Queue, SyncBar } from './Sync'
import { System } from './System'

function Preview() {
  const { close, t } = useStudio()
  const [width, w] = useState(390),
    [height, h] = useState(844)
  const [size, resize] = useState([innerWidth, innerHeight])
  useEffect(() => {
    const update = () => resize([innerWidth, innerHeight])
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  const scale = Math.min(1, (size[0] - 24) / width, (size[1] - (size[0] > 760 ? 110 : 205)) / height)
  return (
    <div className="preview">
      <div className="row wrap">
        <button onClick={close}>
          <ArrowLeft />
          {t('Назад', 'Back')}
        </button>
        <label>
          {t('Ширина', 'Width')} · {width}px
          <input type="range" min={320} max={1920} step={1} value={width} onChange={(e) => w(+e.target.value)} />
        </label>
        <label>
          {t('Высота', 'Height')} · {height}px
          <input type="range" min={320} max={1200} value={height} onChange={(e) => h(+e.target.value)} />
        </label>
        <button
          className="outline"
          onClick={() => {
            w(height)
            h(Math.min(1200, width))
          }}
        >
          <MonitorSmartphone />
          {t('Повернуть', 'Rotate')}
        </button>
      </div>
      <div style={{ width: width * scale, height: height * scale }}>
        <iframe
          width={width}
          height={height}
          title={names(t).preview}
          src="/?preview=1"
          style={{ transform: 'scale(' + scale + ')', transformOrigin: 'top left' }}
        />
      </div>
    </div>
  )
}

function Standalone({ request, language }: { request: boolean; language: () => void }) {
  const { t, l, data, run, busy } = useStudio()
  const [login, setLogin] = useState(''),
    [password, setPass] = useState(''),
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
            <h2>{t('Вход для сотрудников', 'Team sign in')}</h2>
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                run(() => api('login', { login, password }))
              }}
            >
              <label>
                {t('Логин', 'Login')}
                <input autoComplete="username" required value={login} onChange={(e) => setLogin(e.target.value)} />
              </label>
              <label>
                {t('Пароль', 'Password')}
                <input
                  autoComplete="current-password"
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPass(e.target.value)}
                />
              </label>
              <Save>{t('Войти', 'Sign in')}</Save>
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
  const { data, t, l, today, open } = useStudio()
  const [page, setPage] = useState<Page>('board'),
    [drawer, toggle] = useState(false)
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
    reset()
    selectDate('')
    setMonth(today)
    toggle(false)
    expand(false)
  }
  const tools = { page, date, selectDate, month, setMonth, filter, update, reset }
  const navigation = [
    ['board', LayoutGrid],
    ['mine', UserRound],
    ['calendar', CalendarDays],
    ['history', History],
    ['team', UsersRound],
  ] as const
  const sideOpen = (panel: Panel) => {
    toggle(false)
    open(panel)
  }
  const panel = view?.panel
  const task = data.tasks.find((a) => a.id === view?.id)
  const unread = data.notifications.some((n) => !n.read)
  const pinned = data.tasks.filter(
    (a) => data.pins.includes(a.id) && a.status !== 'done' && a.status !== 'cancelled',
  )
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
    <div className="shell">
      {drawer && <div className="shade" onClick={() => toggle(false)} />}
      <aside className={drawer ? 'shown' : ''}>
        <div className="row sideTop">
          <Brand en={l === 'en'} />
          <IconButton className="mobile" title={t('Закрыть', 'Close')} onClick={() => toggle(false)}>
            <X />
          </IconButton>
        </div>
        <nav>
          {navigation.map(([p, Icon]) => (
            <button key={p} aria-current={page === p ? 'page' : undefined} onClick={() => go(p)}>
              <Icon />
              {labels[p]}
            </button>
          ))}
        </nav>
        <div className="mini">
          <CalendarGrid
            tasks={data.tasks.filter((a) => a.status === 'open')}
            month={month}
            setMonth={setMonth}
            value={date}
            select={(s) => {
              if (page === 'team' || page === 'history') go('board')
              selectDate(s)
            }}
          />
        </div>
        <div className="lower">
          {window.top === window && (
            <button className="sizeLink" onClick={() => sideOpen('preview')}>
              <MonitorSmartphone />
              {labels.preview}
            </button>
          )}
          <button onClick={() => sideOpen('requestLink')}>
            <SquarePen />
            {labels.requestLink}
            <ArrowUpRight />
          </button>
          <button onClick={() => sideOpen('settings')}>
            <Settings />
            {labels.settings}
          </button>
        </div>
        <button className="person" onClick={() => sideOpen('profile')} aria-label={labels.profile}>
          <Avatar user={data.me} size={38} />
          <div>
            <strong>{data.me.name}</strong>
            <small>{roles(data.me, t)}</small>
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
        {!!pinned.length && (
          <div className="pins">
            {pinned.map((a) => (
              <button key={a.id} onClick={() => open('details', a.id)}>
                <Pin />
                {titleOf(a, t)}
              </button>
            ))}
          </div>
        )}
        {page === 'team' ? <Team search={search} /> : <Board {...tools} search={search} />}
      </main>
      <div key={panel === 'edit' ? panel : String(panel) + String(view?.id)} className="portal">
        {panel === 'sync' && <Queue />}
        {panel === 'create' && <Editor date={date} />}
        {panel === 'edit' && task && <Editor task={task} date={date} />}
        {panel === 'details' && task && <Details a={task} />}
        {panel === 'filters' && <FilterDialog {...tools} />}
        {panel === 'dates' && <DateDialog {...tools} />}
        {panel === 'profile' && <Profile />}
        {panel === 'settings' && <SettingsPanel />}
        {panel === 'preview' && <Preview />}
        {panel === 'notifications' && <Alerts />}
        {panel === 'requestLink' && <RequestLink />}
        {panel === 'member' && <Member user={data.users.find((u) => u.id === view?.id)} />}
      </div>
    </div>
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
  const [theme, themeTo] = useState<Theme>((localStorage.getItem('kadr-theme') as Theme) || 'auto')
  const [language, setLanguage] = useState<Language>(localStorage.getItem('kadr-lang') === 'en' ? 'en' : 'ru')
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
    localStorage.setItem('kadr-theme', theme)
    document.documentElement.lang = l
    localStorage.setItem('kadr-lang', l)
    document.title = l === 'ru' ? 'Кадр · Фотостудия' : 'Kadr · Photo studio'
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
  const refresh = useCallback(async () => {
    const s = ++seq.current
    try {
      const latest = await api<State>(isRequest ? 'intake' : 'state')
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
      setData(latest)
    } catch (error) {
      if (s !== seq.current) return
      if (error instanceof Error && error.message === 'expired') setData(undefined)
      fail(true)
    }
  }, [open])
  useEffect(() => {
    // Keep an infrequent reconciliation even when the stream is healthy.
    if (!data?.me || isRequest || !window.EventSource) return
    const stream = new EventSource('/api/events')
    let timer: number
    const changed = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (!locked.current && !document.hidden) refresh()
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
  }, [data?.me?.id, refresh])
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
    const poll = () => {
      if (!document.hidden && !locked.current) refresh()
    }
    let ticks = 0
    const timer = setInterval(() => {
      if (!connected.current || ++ticks % 6 === 0) poll()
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
      clearInterval(timer)
      navigator.serviceWorker?.removeEventListener('message', receive)
      window.removeEventListener('focus', poll)
      window.removeEventListener('online', poll)
      window.removeEventListener('offline', poll)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [refresh])
  if (!data)
    return (
      <div className="standalone">
        <Brand en={l === 'en'} />
        {offline && <button onClick={refresh}>{t('Нет связи. Повторить', 'Offline. Retry')}</button>}
      </div>
    )
  const value = {
    data,
    l,
    t,
    theme,
    setTheme: themeTo,
    notify,
    busy,
    run,
    refresh,
    today: todayAt(data.timeZone),
    open,
    close,
  }
  return (
    <Context.Provider value={value}>
      {isRequest || !data.me ? (
        <Standalone request={isRequest} language={() => setLanguage(l === 'ru' ? 'en' : 'ru')} />
      ) : isSystem ? (
        <System key={data.me.id} />
      ) : (
        <Studio key={data.me.id} view={view} />
      )}
      {isRequest && view?.panel === 'sync' && <Queue request />}
      {alert && !view && data.me && (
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
              <strong>{alert.kind === 'new' ? names(t).create : t('Уведомление', 'Notification')}</strong>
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
