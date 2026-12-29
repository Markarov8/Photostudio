import type { State, Task, Media, Preferences, ShootClass, RoleNames } from './model'
import { locked, writeIfOwned } from './cacheLock'
import { parseLocal } from './parseLocal'
import { authorize, grant, seal, selectKey, unseal, type Grant } from './teamCache'

const team = import.meta.env.MODE === 'sites'
const signalName = 'kadr-session-change'
const savedName = 'kadr-saved'
let offlineTeam = false
let personal = true
let localAction = false
let identity: Record<string,string> | undefined
function setIdentity(s?:State) {
  identity = s?.me ? { 'X-Kadr-Studio':s.studioId, 'X-Kadr-Actor':String(s.me.id) } : undefined
}

// No content or credentials travel between tabs. Each one must read its own
// authenticated snapshot. Clearing a session also drops in-memory access.
export function sessionListener(onChange: () => void, onSaved: () => void) {
  function changed(event: StorageEvent) {
    if (event.key === savedName) { onSaved(); return }
    if (event.key !== signalName) return
    selectKey()
    viewedAccount = undefined
    setIdentity()
    onChange()
  }
  if (team) {
    window.addEventListener('storage', changed)
    window.addEventListener(savedName, onSaved)
    window.addEventListener('pagehide', leave)
  }
  return () => {
    window.removeEventListener('storage', changed)
    window.removeEventListener(savedName, onSaved)
    window.removeEventListener('pagehide', leave)
  }
}
function notifySaved() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(savedName))
  try { localStorage.setItem(savedName, crypto.randomUUID()) } catch { /* next foreground poll */ }
}
function notifySession() {
  if (!team) return
  selectKey()
  viewedAccount = undefined
  setIdentity()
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
  personal?: boolean
  versions?: Record<string, string>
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
    writeIfOwned(tx, () => {
      for (const [key, value] of entries) {
        if (value === undefined) table.delete(key)
        else table.put(value, key)
      }
    })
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
  const run = team ? async () => locked(await database(),'data',fn) : fn
  const next = previous.then(run, run)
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
  // A captive portal or unavailable hosting edge can return HTML with a
  // 200/403 status. This is not an authoritative sign-out or a rejected edit.
  if (team && !res.headers.get('content-type')?.toLowerCase().includes('application/json')) throw new Error('unavailable')
  const result = await res.json()
  if (!res.ok) throw new Rejected(result.error || 'invalid', res.status)
  if (team && path === 'state' && (!result.hosted || typeof result.studioId !== 'string' || !('me' in result))) throw new Error('unavailable')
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
  state.sync = { offline, items: book.items, aliases: book.aliases, ...(team && state.me ? { personal, versions:book.versions } : {}) }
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
function applyReply(snapshot:State, book:Book, o:Change, result:Task, delayed:boolean) {
  if ((o.path === 'tasks' || o.path === 'request') && delayed) book.aliases[o.localId] = result.id
  if (result.updatedAt && delayed) book.versions[revision(o)] = result.updatedAt
  if (snapshot.me) {
    const base = snapshot.taskBase || snapshot.revision
    if (base) {
      const next = o.path.startsWith('tasks') ? base + ',' + result.id : base
      snapshot.taskBase = next.length <= 2048 ? next : undefined
    }
  }
  delete snapshot.revision
  apply(snapshot, o, result)
  book.items = book.items.filter((i) => i !== o)
  for (const next of book.items) remap(book, next)
}
function trimBook(book:Book) {
  if (!book.items.length) {
    // A form in another tab can still hold a local revision when syncing ends.
    book.versions = Object.fromEntries(Object.entries(book.versions).slice(-100))
    book.aliases = Object.fromEntries(Object.entries(book.aliases).slice(-100))
  }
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
    applyReply(snapshot,book,o,result,o !== immediate)
    applied = true
    await persist()
  }
  trimBook(book)
  await persist()
  return { offline, reply, applied }
}

type StateResponse = State & { cacheKey?:string; delta?: { from: string; total: number; removed: number[] } }

async function reconcile(scope: Scope, cached?: State): Promise<StateResponse | undefined> {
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
    localId: -parseInt(crypto.randomUUID().replaceAll('-', '').slice(0,12), 16) || -Date.now(),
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
  if (team) {
    localAction = true
    scheduleFlush()
  } else {
    const { reply } = await drain(snapshot, book, scope, o)
    if (reply) return reply
  }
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
    if (team) { localAction = true; scheduleFlush() }
  })
}

// Hosted mode uses a short storage lock and a separate network lock. A
// 12-second connection timeout must not make subsequent edits wait 12s.
// The worker and other tabs use the same order: network -> storage, never
// the reverse. Server receipts remain the fallback when Web Locks are absent.
let sending = Promise.resolve()
function wire<T>(fn: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request('kadr:delivery', fn)
  const fallback = async () => locked(await database(),'delivery',fn)
  const next = sending.then(fallback, fallback)
  sending = next.then(() => {}, () => {})
  return next
}

async function unlock() {
  if (!grant()) selectKey(await read<Grant>('device'))
}
async function localTeam() {
  await unlock()
  const snapshot = await read<State>('state')
  if (!valid(snapshot) || !snapshot.me) return
  personal = (await read<boolean>('personal')) !== false
  const key = journalKey(snapshot)
  const book = await read<Book>(key) || fresh()
  return { snapshot, key, book }
}
export async function savedTeamView() {
  if (!team || !viewedAccount) return
  return serial(async () => {
    const local = await localTeam()
    if (local?.key === viewedAccount && local)
      return project(local.snapshot, local.book, offlineTeam || navigator.onLine === false)
  })
}
async function lockDevice(extra:Record<string,unknown> = {}) {
  selectKey()
  await save({ state: undefined, device: undefined, ...extra })
  localAction = false
}

// A logout erases the local key before contacting the server. If connectivity
// is lost, the marker prevents the old cookie from reopening this device.
const signedOut = () => read<string>('pendingLogout')
async function confirmLogout() {
  const marker = await signedOut()
  if (!marker) return
  await network('logout',{})
  await serial(async () => {
    if (await signedOut() === marker) await save({ pendingLogout:undefined })
  })
}
function closeSessionLater() {
  void wire(confirmLogout).catch(requestSync)
}

// Only run while holding the delivery lock. A public/expired cookie returned
// by the app revokes access, while a connection failure keeps a valid copy.
async function pullTeam(): Promise<State> {
  await confirmLogout()
  const local = await serial(localTeam)
  let response: StateResponse | undefined
  try {
    response = await reconcile('state',local?.snapshot)
  } catch (error) {
    offlineTeam = true
    if (error instanceof Rejected && [401,403].includes(error.status)) {
      await serial(lockDevice)
      throw new Error('expired')
    }
    // A worker or a second tab without a key must never erase the first
    // tab's encrypted copy on a timeout, network gate or rate limit.
    if (!local) throw new Error('expired')
    return serial(async () => {
      const current = await localTeam()
      if (!current || current.key !== local.key) throw new Error('expired')
      return project(current.snapshot,current.book,true)
    })
  }
  offlineTeam = false
  return serial(async () => {
    if (await signedOut()) throw new Error('expired')
    const current = response ?? local?.snapshot
    if (!current) throw new Error('expired')
    if (!current.me) {
      await lockDevice()
      if (local) notifySession()
      return current
    }
    if (!valid(current)) {
      await lockDevice()
      throw new Error('expired')
    }
    if (response) {
      const value = response.cacheKey
      delete response.cacheKey
      if (!value) {
        await lockDevice()
        throw new Error('expired')
      }
      const access = await authorize(value,current.sessionExpiresAt)
      personal = (await read<boolean>('personal')) !== false
      const { studioId, timeZone, allowRequests } = current
      const intake = { studioId, timeZone, allowRequests, me:null, hosted:true }
      try {
        await save({ state:current, device:personal ? access : undefined, intake })
      } catch (error) {
        // Some private browsers cannot clone CryptoKeys. Keep online use
        // working, and never fall back to storing an extractable string.
        if (!personal || !(error instanceof DOMException) || error.name !== 'DataCloneError') throw error
        personal = false
        await save({ state:current, device:undefined, intake, personal })
      }
    }
    // A user could have pressed Save while this GET was in flight.
    const book = await read<Book>(journalKey(current)) || fresh()
    return project(current,book,false)
  })
}

// Called only after a confirmed write. Read the latest journal, including
// edits made while the server was processing this operation. Remap local
// IDs and revisions in the same transaction that removes the acknowledged item.
async function acknowledge(owner:string, sent:Change, result?:Task, failure?:string) {
  return serial(async () => {
    const local = await localTeam()
    if (!local || owner !== local.key) return false
    const {snapshot,book,key} = local
    const item = book.items.find(o => o.key === sent.key)
    if (!item) return false
    if (failure) {
      const id = reference(item)
      item.error = failure
      for (const other of book.items)
        if (!other.error && reference(other) === id) other.error = 'dependency'
    } else if (result) {
      applyReply(snapshot,book,item,result,true)
      trimBook(book)
    } else return false
    await save({ state:snapshot, [key]:book })
    return true
  })
}

let flushTimer: ReturnType<typeof setTimeout> | undefined
let flushing = false
let queued = false
function leave() {
  if (flushing || queued) requestSync()
}
function scheduleFlush() {
  queued = true
  if (navigator.onLine === false) { offlineTeam = true; requestSync(); return }
  if (flushTimer || flushing || typeof window === 'undefined') return
  flushTimer = setTimeout(() => {
    flushTimer = undefined
    flushing = true
    queued = false
    void wire(flushTeam).then(more => { if (more) queued = true }).catch(() => {
      offlineTeam = true
      requestSync()
    }).finally(() => {
      flushing = false
      notifySaved()
      if (queued) scheduleFlush()
    })
  }, 50)
}
async function flushTeam():Promise<boolean> {
  let changed = false
  // Bound a batch to let account changes and manual refresh through.
  for (let count = 0; count < 24; count++) {
    const local = await serial(localTeam)
    const item = local?.book.items.find(o => !o.error)
    if (!local || !item) break
    remap(local.book,item)
    let result: Task
    try {
      result = await network<Task>(item.path,item.body,headers(local.snapshot,item))
    } catch (error) {
      if (!(error instanceof Rejected) || error.status === 429) throw error
      if (error.status === 401) {
        await pullTeam()
        return false
      }
      if (!await acknowledge(local.key,item,undefined,error.message)) break
      changed = true
      continue
    }
    if (!await acknowledge(local.key,item,result)) break
    changed = true
  }
  if (changed && !await signedOut()) {
    // Recipients and alerts come from a single delta after the whole burst.
    const latest = await pullTeam()
    if (latest.sync?.offline) throw new Error('unavailable')
    return !!latest.sync?.items.some(o=>!o.error)
  }
  return false
}

async function teamView() {
  if (await signedOut()) {
    closeSessionLater()
    if (navigator.onLine === false) throw new Error('expired')
    return { hosted:true, me:null, studioId:'', timeZone:'Europe/Moscow', allowRequests:false } as unknown as State
  }
  if (localAction) {
    localAction = false
    const local = await savedTeamView()
    if (local) return local
  }
  const current = await wire(pullTeam)
  if (current.sync?.items.some(o=>!o.error)) {
    if (current.sync.offline) requestSync()
    else scheduleFlush()
  }
  return current
}

export async function backgroundSync() {
  if (team) {
    return wire(async () => {
      // Revalidate the cookie and unlock this member's journal from the
      // server before sending anything from the worker.
      const current = await pullTeam()
      if (current.sync?.offline) throw new Error('unavailable')
      if (!current.me) return
      if (await flushTeam()) throw new Error('pending')
    })
  }
  await serial(async () => {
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

export function rememberDevice(enabled:boolean) { personal = enabled }

export async function deviceAccess(enabled:boolean) {
  if (!team) return
  await serial(async () => {
    const current = await localTeam()
    if (!current || current.key !== viewedAccount) throw new Error('unauthorized')
    const access = grant()
    if (!access) throw new Error('expired')
    await save({ personal:enabled, device:enabled ? access : undefined })
    personal = enabled
    localAction = true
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
  if (team && body && !['login','logout','demo'].includes(path)) {
    if (!identity) throw new Error('unauthorized')
    Object.assign(headers,identity)
  }
  if (!storage) {
    if (team && body && writable.test(path)) headers['Idempotency-Key'] = crypto.randomUUID()
    const data = await network<T>(path, body, headers)
    if (team && ['login','logout','password'].includes(path)) notifySession()
    if (team && path === 'state') {
      delete (data as StateResponse).cacheKey
      setIdentity(data as State)
    }
    if (path === 'state' || path === 'intake')
      (data as State).sync = { storage: false, items: [], aliases: {}, offline: false }
    return data
  }
  if (path === 'state' || path === 'intake') {
    const state = team
      ? path === 'state' ? await teamView() : await network<State>('intake')
      : await serial(() => refresh(path))
    if (team && path === 'state') setIdentity(state)
    viewedAccount = journalKey(state)
    return state as T
  }
  if (body && writable.test(path))
    return serial(() => mutate(path === 'request' ? 'intake' : 'state', path, body)) as Promise<T>
  if (path === 'parse' && body) {
    if (team) {
      const cached = await savedTeamView()
      if (cached) {
        localAction = true
        return parseLocal((body as { text:string }).text,cached.timeZone) as T
      }
    }
    try {
      return await network<T>(path, body)
    } catch (error) {
      if (error instanceof Rejected) throw error
      const cached = await read<State>('state')
      if (!valid(cached)) throw error
      return parseLocal((body as { text: string }).text, cached.timeZone) as T
    }
  }
  if (team && path === 'logout') {
    await serial(async () => {
      await lockDevice({pendingLogout:crypto.randomUUID()})
      notifySession()
    })
    // The following refresh sees the marker immediately, even while the
    // previous delivery is waiting for its HTTP response.
    closeSessionLater()
    return { ok:true } as T
  }
  if (team && ['login','password'].includes(path)) {
    return wire(async () => {
      const result = await network<T>(path,body,headers)
      await serial(async () => {
        await lockDevice({pendingLogout:undefined,...(path === 'login' ? { personal } : {})})
        notifySession()
      })
      return result
    })
  }
  if (['login', 'logout', 'demo'].includes(path)) {
    return serial(async () => {
      const result = await network<T>(path, body)
      await save({ state: undefined })
      return result
    })
  }
  return network<T>(path, body, headers)
}
