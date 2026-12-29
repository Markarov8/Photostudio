import type { State, Task, Media, Preferences, ShootClass, RoleNames } from './model'
import { parseLocal } from './parseLocal'
import { seal, selectKey, unseal } from './teamCache'

const team = import.meta.env.MODE === 'sites'
const signalName = 'kadr-session-change'
export function sessionListener(onChange: () => void) {
  function changed(event: StorageEvent) {
    if (event.key !== signalName) return
    selectKey()
    viewedAccount = undefined
    onChange()
  }
  if (team) window.addEventListener('storage', changed)
  return () => window.removeEventListener('storage', changed)
}
function notifySession() {
  if (!team) return
  selectKey()
  viewedAccount = undefined
  try { localStorage.setItem(signalName, crypto.randomUUID()) } catch { /* polling still revalidates */ }
}

// One durable snapshot of the last session and separate journals per account.
// No cookies, credentials, admin key or PushSubscription are stored here.
type Scope = 'state' | 'intake'
type Payload = Partial<Omit<Task, 'id'> & Preferences> & {
  id?: number | string
  comment?: string
  minutes?: number[] | null
  name?: string
  color?: string
} & {
  role?: Media
  throughId?: number
  take?: boolean
  taskId?: number
  pinned?: boolean
  text?: string
  submittedAt?: string
}
export type Change = {
  key: string
  path: string
  body: Payload
  localId: number
  at: string
  title: string
  error?: string
}
type Book = { items: Change[]; aliases: Record<number, number>; versions: Record<string, string> }
export type SyncStatus = {
  offline: boolean
  items: Change[]
  aliases: Record<number, number>
  storage?: boolean
}
const fresh = (): Book => ({ items: [], aliases: {}, versions: {} })
const journalKey = (s: State) => 'changes:' + s.studioId + ':' + (s.me?.id || 'public')
const reference = (o: Change) =>
  o.path.startsWith('tasks/') ? Number(o.path.split('/')[1]) : (o.body.taskId ?? o.localId)
const revision = (o: Change) => 'local-' + o.key
const idFor = (book: Book, id: number) => book.aliases[id] ?? id
const writable = /^(tasks(\/-?\d+(\/claim)?)?|preferences|reminders|read|pins|classes(\/[\da-f-]+)?|roles|request)$/

let connection: Promise<IDBDatabase> | undefined
function database() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(team ? 'kadr-team-v1' : 'kadr-local', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('studio')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}
async function read<T>(key: string): Promise<T | undefined> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const req = db.transaction('studio').objectStore('studio').get(key)
    req.onsuccess = () => resolve(team ? unseal(key, req.result) : req.result)
    req.onerror = () => reject(req.error)
  })
}
async function save(values: Record<string, unknown>) {
  const db = await database()
  const entries = Object.entries(values)
  if (team) await Promise.all(entries.map(async e => { e[1] = await seal(e[0], e[1]) }))
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('studio', 'readwrite')
    const table = tx.objectStore('studio')
    for (const [key, value] of entries) {
      if (value === undefined) table.delete(key)
      else table.put(value, key)
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(new Error('storage'))
  })
}
// Serialize window, preview iframe and worker attempts. The server independently
// deduplicates UUIDs, including retries after losing the response to a commit.
// Track the identity bound to this tab, independently of other windows.
let viewedAccount: string | undefined
let previous = Promise.resolve()
function serial<T>(fn: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request('kadr:sync', fn)
  const next = previous.then(fn, fn)
  previous = next.then(
    () => {},
    () => {},
  )
  return next
}
class Rejected extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
async function network<T>(path: string, body?: object, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(body ? 12000 : 4500),
    cache: 'no-store',
    redirect: 'error',
  })
  if (res.status === 204 && headers['X-Studio-Revision']) return undefined as T
  if (res.status >= 500) throw new Error('unavailable')
  const result = await res.json()
  if (!res.ok) throw new Rejected(result.error || 'invalid', res.status)
  if (team && path === 'state') {
    selectKey(result.me ? result.cacheKey : undefined)
    delete result.cacheKey
  }
  if (team && (path === 'login' || path === 'logout' || path === 'password')) notifySession()
  return result
}
function requestSync() {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.ready
    .then((reg) => {
      const sync = (reg as ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } }).sync
      return sync?.register('kadr-sync')
    })
    .catch(() => {})
}
function valid(s?: State): s is State {
  return Boolean(s && (!s.me || s.sessionExpiresAt > Date.now()))
}
function apply(state: State, o: Change, result?: Task) {
  const b = o.body,
    id = reference(o)
  if (o.path === 'preferences') state.preferences = { ...state.preferences, ...(b as Partial<Preferences>) }
  if (o.path === 'reminders') {
    if (b.minutes == null) delete state.taskReminders[id]
    else state.taskReminders[id] = b.minutes
  }
  if (o.path === 'roles') state.roleNames = b as unknown as RoleNames
  if (o.path.startsWith('classes')) {
    const next = { id: o.path.split('/')[1] || b.id, name: b.name, color: b.color } as ShootClass
    const index = state.classes.findIndex((c) => c.id === next.id)
    if (index < 0) state.classes.push(next)
    else state.classes[index] = next
  }
  if (o.path === 'pins') {
    state.pins = state.pins.filter((k) => k !== id)
    if (b.pinned) state.pins.unshift(id)
  }
  if (o.path === 'read')
    for (const n of state.notifications) if (b.id ? n.id === b.id : n.id <= (b.throughId ?? 0)) n.read = true
  if (!o.path.startsWith('tasks')) return
  const i = state.tasks.findIndex((a) => a.id === id)
  const a = state.tasks[i]
  let next: Task
  if (result) next = result
  else {
    if (o.path !== 'tasks' && !a) return
    if (o.path.endsWith('/claim')) {
      const k = b.role === 'photo' ? 'photoIds' : 'videoIds',
        me = state.me.id
      next = { ...a, [k]: b.take ? [...new Set([...a[k], me])] : a[k].filter((user) => user !== me) }
    } else if (o.path === 'tasks') {
      next = {
        // Defaults for older queued forms must not override explicit date ranges or class selections.
        endDate: '',
        classId: '',
        globalPin: false,
        archives: [],
        ...b,
        id,
        createdBy: state.me.id,
        createdAt: o.at,
        source: 'staff',
        status: 'open',
        comments: [],
        photoIds: [],
        videoIds: [],
      } as Task
    } else {
      const { comment, ...edits } = b
      next = { ...a, ...edits, id }
      if (comment) next.comments = [...a.comments, { text: comment, authorId: state.me.id, at: o.at }]
    }
    if (b.archive !== undefined && !b.archives)
      next.archives = [b.archive, ...(a?.archives || []).slice(1)].filter(Boolean)
    next.archive = next.archives?.[0] || ''
    if (!next.photo) next.photoIds = []
    if (!next.video) next.videoIds = []
    next.photoId = next.photoIds[0] ?? null
    next.videoId = next.videoIds[0] ?? null
    next.updatedAt = revision(o)
    next.missing = (['title', 'date', 'time', 'location', 'customer', 'contact'] as const).filter(
      (k) => !next[k]?.trim(),
    )
    if (!next.photo && !next.video) next.missing.push('media')
  }
  if (i >= 0) state.tasks[i] = next
  else if (!state.tasks.some((t) => t.id === next.id)) state.tasks.unshift(next)
}
// Upgrade old snapshots before projecting or applying successful queued writes.
function upgrade(state: State) {
  if (state.me) {
    state.classes ??= []
    state.roleNames ??= { director: '', photo: '', video: '' }
    state.taskReminders ??= {}
    state.preferences = Object.assign(
      {
        home: 'board',
        order: ['board', 'mine', 'calendar', 'history', 'team'],
        reminderMinutes: [1440, 60],
        mutedKinds: [],
      },
      state.preferences,
    )
    for (const a of state.tasks) {
      if (String(a.status) === 'processing') a.status = 'open'
      a.photoIds ??= a.photoId ? [a.photoId] : []
      a.videoIds ??= a.videoId ? [a.videoId] : []
      a.comments ??= []
      a.archives ??= a.archive ? [a.archive] : []
      a.endDate ??= ''
      a.classId ??= ''
      a.globalPin ??= false
    }
  }
}
function project(snapshot: State, book: Book, offline: boolean): State {
  const state = structuredClone(snapshot)
  upgrade(state)
  for (const item of book.items) if (!item.error) apply(state, item)
  state.sync = { offline, items: book.items, aliases: book.aliases }
  return state
}
function remap(book: Book, item: Change) {
  const ref = reference(item)
  if (ref < 0 && book.aliases[ref]) {
    if (item.path === 'pins' || item.path === 'reminders') item.body.taskId = idFor(book, ref)
    else item.path = item.path.replace('tasks/' + ref, 'tasks/' + idFor(book, ref))
  }
  const version = item.body.updatedAt
  if (version && book.versions[version]) item.body.updatedAt = book.versions[version]
}
function headers(state: State, item: Change) {
  const h: Record<string, string> = { 'Idempotency-Key': item.key, 'X-Kadr-Studio': state.studioId }
  if (state.me) h['X-Kadr-Actor'] = String(state.me.id)
  return h
}
async function drain(snapshot: State, book: Book, scope: Scope, immediate?: Change) {
  let reply: Task | undefined,
    offline = false,
    applied = false
  upgrade(snapshot)
  const blocked = new Set<number>()
  const persist = () => save({ [scope]: snapshot, [journalKey(snapshot)]: book })
  for (const o of [...book.items]) {
    remap(book, o)
    const id = reference(o)
    if (o.error || blocked.has(id)) {
      if (!o.error) o.error = 'dependency'
      blocked.add(id)
      continue
    }
    let result: Task
    try {
      result = await network<Task>(o.path, o.body, headers(snapshot, o))
    } catch (error) {
      if (!(error instanceof Rejected) || error.status === 429 || error.status === 401) {
        if (error instanceof Rejected && immediate === o) {
          book.items = book.items.filter((i) => i !== o)
          await persist()
          throw error
        }
        offline = true
        requestSync()
        break
      }
      if (immediate === o) {
        book.items = book.items.filter((i) => i !== o)
        await persist()
        throw error
      }
      o.error = error.message
      blocked.add(id)
      continue
    }
    if (immediate === o) reply = result
    if ((o.path === 'tasks' || o.path === 'request') && o !== immediate) book.aliases[o.localId] = result.id
    if (result.updatedAt && o !== immediate) book.versions[revision(o)] = result.updatedAt
    if (snapshot.me) {
      const base = snapshot.taskBase || snapshot.revision
      if (base) {
        const next = o.path.startsWith('tasks') ? base + ',' + result.id : base
        snapshot.taskBase = next.length <= 2048 ? next : undefined
      }
    }
    delete snapshot.revision
    apply(snapshot, o, result)
    applied = true
    book.items = book.items.filter((i) => i !== o)
    for (const next of book.items) remap(book, next)
    await persist()
  }
  if (!book.items.length) {
    // A form in another tab can still hold a local revision when syncing ends.
    book.versions = Object.fromEntries(Object.entries(book.versions).slice(-100))
    book.aliases = Object.fromEntries(Object.entries(book.aliases).slice(-100))
  }
  await persist()
  return { offline, reply, applied }
}

type StateResponse = State & { delta?: { from: string; total: number; removed: number[] } }

async function reconcile(scope: Scope, cached?: State) {
  const headers: Record<string, string> = {}
  if (valid(cached)) {
    if (cached.revision) headers['X-Studio-Revision'] = cached.revision
    const base = cached.taskBase || cached.revision
    if (base && scope === 'state' && cached.me && cached.tasks) headers['X-Studio-Tasks'] = base
  }
  const value = await network<StateResponse | undefined>(scope, undefined, headers)
  if (!value?.delta) return value
  const { delta, ...latest } = value
  if (cached && journalKey(latest) === journalKey(cached) && delta.from === headers['X-Studio-Tasks']?.split(',')[0]) {
    const tasks = new Map(cached.tasks.map(t => [t.id, t]))
    for (const id of delta.removed) tasks.delete(id)
    for (const task of latest.tasks) tasks.set(task.id, task)
    if (tasks.size === delta.total) {
      latest.tasks = [...tasks.values()].sort((a, b) => b.id - a.id)
      return latest
    }
  }
  // Recover from a partial browser snapshot with a fresh authenticated read.
  return network<State>(scope)
}

async function refresh(scope: Scope): Promise<State> {
  const cached = await read<State>(scope)
  let current: State
  let unchanged = false
  try {
    const latest = await reconcile(scope, cached)
    unchanged = !latest
    current = latest ?? cached!
  } catch (error) {
    if (error instanceof Rejected) throw error
    if (!valid(cached)) {
      await save({ [scope]: undefined })
      throw new Error('expired')
    }
    const book = (await read<Book>(journalKey(cached))) || fresh()
    return project(cached, book, true)
  }
  if (scope === 'state' && !current.me) {
    await save({
      state: undefined,
      intake: {
        me: null,
        studioId: current.studioId,
        timeZone: current.timeZone,
        allowRequests: current.allowRequests,
      },
    })
    return current
  }
  const book = (await read<Book>(journalKey(current))) || fresh()
  let offline = false
  if (book.items.length) {
    unchanged = false
    const flushed = await drain(current, book, scope)
    offline = flushed.offline
    if (flushed.applied && !offline) {
      // Get server-computed recipients, read states and assignments once.
      try {
        const after = await reconcile(scope, current) ?? current
        if (journalKey(current) !== journalKey(after)) {
          await save({ [scope]: undefined })
          return after
        }
        current = after
      } catch {
        offline = true
      }
    }
  }
  const values: Record<string, unknown> = { [scope]: current }
  if (scope === 'state') {
    const { studioId, timeZone, allowRequests } = current
    values.intake = { studioId, timeZone, allowRequests, me: null, hosted: current.hosted }
    // Resume forms left in other tabs even on browsers without Background Sync.
    const intake = values.intake as State
    const requests = await read<Book>(journalKey(intake))
    if (requests?.items.some((o) => !o.error) && !offline) await drain(intake, requests, 'intake')
  }
  if (!unchanged) await save(values)
  return project(current, book, offline)
}

async function mutate(scope: Scope, path: string, body: Payload) {
  const snapshot = await read<State>(scope)
  if (!valid(snapshot) || (scope === 'state' && !snapshot.me)) throw new Error('unauthorized')
  const key = journalKey(snapshot)
  if (viewedAccount !== key) throw new Error('unauthorized')
  const book = (await read<Book>(key)) || fresh()
  const at = new Date().toISOString()
  const o: Change = {
    path,
    body: { ...body },
    key: crypto.randomUUID(),
    localId: -Date.now(),
    at,
    title: body.title || body.name || '',
  }
  if (path === 'request') o.body.submittedAt = at
  if (path === 'read' && !o.body.id) o.body.throughId = snapshot.notifications[0]?.id ?? 0
  remap(book, o)
  const id = reference(o)
  if (id && book.items.some((item) => reference(item) === id && item.error)) throw new Error('dependency')
  const state = project(snapshot, book, true)
  const target = state.tasks?.find((a) => a.id === id)
  o.title ||= target?.title || ''
  // Prevent a stale form from overwriting an edit made in another local tab.
  if (o.body.updatedAt && target?.updatedAt !== o.body.updatedAt && !(o.body.deleted === false && !target)) throw new Error('conflict')
  if (target && o.path === 'tasks/' + target.id) {
    // Removing a format in the editor also removes its assignees. Reject a
    // locally invalid stage transition before it blocks the offline queue.
    const next = { ...target, ...o.body }
    if (
      next.status === 'done' &&
      !((next.photo && next.photoIds.length) || (next.video && next.videoIds.length))
    )
      throw new Error('performer')
  }
  book.items.push(o)
  await save({ [key]: book })
  const { reply } = await drain(snapshot, book, scope, o)
  if (reply) return reply
  if (o.path.startsWith('classes')) return { ...o.body, id: o.body.id || o.path.split('/')[1] }
  if (o.path === 'request') return { id: o.localId }
  if (o.path.startsWith('tasks')) return project(snapshot, book, true).tasks.find((a) => a.id === reference(o))
  return { ok: true }
}

export async function resolveChange(scope: Scope, key: string, keepLocal: boolean, revision?: string) {
  await serial(async () => {
    const s = await read<State>(scope)
    if (!valid(s)) throw new Error('unauthorized')
    const book = await read<Book>(journalKey(s))
    const item = book?.items.find((i) => i.key === key)
    if (!item || !book) return
    if (!keepLocal) {
      // Drop the dependent chain only when explicitly discarding a failed create.
      book.items = book.items.filter((i) => i !== item && !(item.path === 'tasks' && reference(i) === item.localId))
    } else {
      if (item.body.updatedAt && revision) item.body.updatedAt = revision
      delete item.error
    }
    for (const next of book.items)
      if (next.error === 'dependency' && reference(item) === reference(next)) {
        delete next.error
        if (!keepLocal && next.body.updatedAt === 'local-' + key) next.body.updatedAt = revision
      }
    await save({ [journalKey(s)]: book })
  })
}

export async function backgroundSync() {
  await serial(async () => {
    if (team) {
      // The service worker has no tab storage. Revalidate the cookie and
      // obtain this account's key before touching a private journal.
      const current = await refresh('state')
      if (current.sync?.offline) throw new Error('unavailable')
      return
    }
    for (const scope of ['state', 'intake'] as const) {
      const s = await read<State>(scope)
      if (!valid(s)) continue
      const book = await read<Book>(journalKey(s))
      if (!book?.items.some((o) => !o.error)) continue
      const updated = await refresh(scope)
      if (updated.sync?.offline) throw new Error('unavailable')
    }
  })
}

export async function studioApi<T>(path: string, body?: object, key?: string): Promise<T> {
  const headers: Record<string, string> = key ? { 'x-admin-key': key } : {}
  // A public form must not leave the customer's contact details on the device.
  if (team && path === 'request' && body)
    return network<T>(path, body, { 'Idempotency-Key':crypto.randomUUID() })
  const storage =
    !!globalThis.isSecureContext &&
    typeof crypto.randomUUID === 'function' &&
    (await database().then(
      () => true,
      () => false,
    ))
  if (!storage) {
    const data = await network<T>(path, body, headers)
    if (path === 'state' || path === 'intake')
      (data as State).sync = { storage: false, items: [], aliases: {}, offline: false }
    return data
  }
  if (path === 'state' || path === 'intake') {
    const state = await serial(() => refresh(path))
    viewedAccount = journalKey(state)
    return state as T
  }
  if (body && writable.test(path))
    return serial(() => mutate(path === 'request' ? 'intake' : 'state', path, body)) as Promise<T>
  if (path === 'parse' && body) {
    try {
      return await network<T>(path, body)
    } catch (error) {
      if (error instanceof Rejected) throw error
      const cached = await read<State>('state')
      if (!valid(cached)) throw error
      return parseLocal((body as { text: string }).text, cached.timeZone) as T
    }
  }
  if (['login', 'logout', 'demo'].includes(path) || (team && path === 'password')) {
    return serial(async () => {
      const result = await network<T>(path, body)
      await save({ state: undefined })
      return result
    })
  }
  return network<T>(path, body, headers)
}
