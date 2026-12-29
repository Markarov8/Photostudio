import { z } from 'zod'
import { exportPage } from './backup.js'
import { fail } from '../shared/errors.js'
import { accountWrites, activity, guard, history, changePassword, limit, live, prepareMember, signIn, signOut, tokenOf } from './auth.js'
import { guest, change, reminders, view, parse } from './studio.js'

const headers = { 'cache-control':'private, no-store', 'x-content-type-options':'nosniff', 'vary':'Cookie' }
const json = (body, status = 200, extra) => Response.json(body, { status, headers:{ ...headers, ...extra } })
const unchanged = () => new Response(null, { status: 204, headers })
async function fingerprint(path, body) {
  const values = Object.keys(body).sort().map(k => [k, body[k]])
  const bytes = new TextEncoder().encode(JSON.stringify([path, values]))
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('')
}
async function payload(req) {
  const origin = req.headers.get('origin')
  const site = req.headers.get('sec-fetch-site')
  if ((origin && origin !== new URL(req.url).origin) || (site && site !== 'same-origin' && site !== 'none')) fail(403, 'forbidden')
  if (!/^application\/json(?:;|$)/i.test(req.headers.get('content-type') || '')) fail(415, 'invalid')
  if (!req.body) fail(400, 'invalid')
  let size = 0, text = ''
  const decode = new TextDecoder()
  for await (const chunk of req.body) {
    if ((size += chunk.byteLength) > 48 * 1024) fail(413, 'invalid')
    text += decode.decode(chunk, { stream: true })
  }
  let value
  try { value = JSON.parse(text + decode.decode()) } catch { fail(400, 'invalid') }
  if (!value || Array.isArray(value) || typeof value !== 'object') fail(400, 'invalid')
  return value
}
// A bounded list of changed IDs lives in the same versioned workspace row.
// Returning to a very old snapshot simply performs a full read.
function remember(s, tasks, revision, changed, prior) {
  const active = new Set(tasks.filter(t => !t.deleted).map(t => t.id))
  const refs = new Set(Object.values(s.profiles).flatMap(p => [...p.pins, ...p.notifications.map(n => n.taskId)]))
  const visible = new Set(prior ? s.visibleRefs : [])
  if (prior) for (const id of prior) visible.delete(id)
  for (const id of active) visible.add(id)
  s.visibleRefs = [...refs].filter(id => visible.has(id))
  s.taskCount = (prior ? s.taskCount - prior.size : 0) + active.size
  s.recent = changed.length > 75 ? [] :
    [[revision, changed.map(t => t.id)], ...(s.recent || [])].slice(0, 16)
}

function changesAfter(s, revision, header = '') {
  if (!header || !s.recent || header.length > 2048 || !/^[a-f0-9-]{36}(?:,[1-9]\d{0,15})*$/.test(header)) return
  const [from, ...forced] = header.split(',')
  const ids = new Set(forced.map(Number))
  if (from !== revision) {
    const index = s.recent.findIndex(([key]) => key === from)
    if (index < 0) return
    for (const [, update] of s.recent.slice(0, index + 1)) for (const id of update) ids.add(id)
  }
  if (ids.size <= 75) return { from, ids: [...ids] }
}

function eventFor(path, body, result, old) {
  if (path === 'request') return ['request', result.id]
  if (path === 'tasks') return ['create', result.id]
  if (path.endsWith('/claim')) return [body.take ? 'claim' : 'release', result.id]
  if (path.startsWith('tasks/')) return [body.deleted ? 'delete' : body.deleted === false ? 'restore' :
    body.comment ? 'comment' : body.status === 'cancelled' ? 'cancel' : body.status === 'done' ? 'done' : 'update', result.id]
  if (path === 'users') return ['add_member', result.id]
  if (path.startsWith('users/')) return [!result.active ? 'disable' : body.password ? 'reset' :
    !old.active ? 'enable' : 'member', result.id]
  if (path === 'roles') return ['roles']
  if (path === 'intake/settings') return [body.allowRequests ? 'open_intake' : 'close_intake']
  if (path.startsWith('classes')) return ['categories']
}

// State and session are read at a single point in time. A client revision
// belongs to one login only. Never return 204 or a delta on account switch.
const snapshot = 'SELECT ss.userId,ss.client,ss.expires,w.nextCheck,w.revision,' +
  " CASE WHEN ?=ss.client||'.'||w.revision AND (w.nextCheck=0 OR w.nextCheck>?) THEN NULL ELSE w.data END AS data" +
  ' FROM team_state w, team_sessions ss JOIN team_accounts acct ON acct.userId=ss.userId AND acct.version=ss.version' +
  ' WHERE w.id=1 AND ss.digest=? AND ss.expires>? AND acct.active=1'

async function execute(req, env) {
  const db = env.DB
  const path = new URL(req.url).pathname.slice('/api/'.length)
  const { headers, method } = req
  const get = method === 'GET'
  if (get && !['state','intake','activity'].includes(path)) fail(404, 'not_found')
  if (!get && method !== 'POST') fail(405, 'invalid')
  if (!get && ['intake','state','activity'].includes(path)) fail(404, 'not_found')
  const publicView = async () => json(guest(await db.prepare('SELECT studioId,allowRequests FROM team_state WHERE id=?').bind(1).first()))
  if (get && path === 'intake') return publicView()
  if (path === 'backup' && !get) return json(await exportPage(env, new URL(req.url).origin, await payload(req)))
  const token = await tokenOf(req)
  if (get && path === 'state' && !token) return publicView()
  const intake = path === 'request'
  if (!token && !intake && !['login','logout'].includes(path)) fail(401, 'unauthorized')
  const body = get ? undefined : await payload(req)
  const cookie = value => json({ ok:true }, 200, { 'set-cookie':value })
  if (path === 'login') return cookie(await signIn(env, req, body, token))
  if (path === 'logout') return cookie(await signOut(db, token))
  if (path === 'password') return cookie(await changePassword(env, req, body, token))
  if (path === 'activity') return json(await history(db, token))

  const scope = headers.get('X-Kadr-Studio')
  const acting = headers.get('X-Kadr-Actor')
  const managing = /^users(?:\/[1-9]\d*)?$/.test(path)
  if (path.startsWith('users') && !managing) fail(404, 'not_found')
  // Passwords, credential fingerprints and sessions must never enter receipts.
  const key = !get && !managing && headers.has('Idempotency-Key') ? z.uuid().parse(headers.get('Idempotency-Key')).toLowerCase() : ''
  const hash = key ? await fingerprint(path, body) : ''
  const conditional = get ? headers.get('X-Studio-Revision') || '' : ''
  let prepared, charged = false
  for (let attempt = 0; attempt < 5; attempt++) {
    const now = Date.now()
    const meta = intake
      ? await db.prepare('SELECT data,revision,nextCheck FROM team_state WHERE id=?').bind(1).first()
      : await db.prepare(snapshot).bind(conditional, now, token, now).first()
    if (!meta) {
      if (get) return publicView()
      if (intake) fail(403, 'forbidden')
      fail(401,'unauthorized')
    }
    const { revision, data, nextCheck, userId, client } = meta
    if (acting && String(userId) !== acting) fail(403,'forbidden')
    if (data === null) return unchanged()
    const s = JSON.parse(data)
    if (scope && s.studioId !== scope) fail(403, 'forbidden')
    const actor = intake ? null : s.users.find(u => u.id === userId && u.active)
    if (!intake && !actor) fail(401,'unauthorized')
    if ((managing || path === 'intake/settings' || path === 'roles') && !actor?.director) fail(403, 'forbidden')
    if (managing && !prepared) prepared = prepareMember(path, body, actor)
    const owner = 'team:' + s.studioId
    const receiptOwner = owner + ':' + (userId || 0)
    if (get && (!nextCheck || now < nextCheck)) {
      const base = headers.get('X-Studio-Tasks')
      const delta = base?.startsWith(client + '.') && changesAfter(s, revision, base.slice(client.length+1))
      if (delta) {
        const { from, ids } = delta
        let changed = []
        if (ids.length) {
          const slots = ids.map(() => '?').join(',')
          const [rows, stamp] = await db.batch([
            db.prepare('SELECT body FROM shoots WHERE owner=? AND deleted=0 AND id IN (' + slots + ') ORDER BY id DESC').bind(owner, ...ids),
            db.prepare('SELECT revision FROM team_state WHERE id=?').bind(1),
          ])
          if (stamp.results[0].revision !== revision) continue
          changed = rows.results.map(row => JSON.parse(row.body))
        }
        const found = new Set(changed.map(t => t.id))
        return json(view(s, changed, revision, meta, {
          from:client + '.' + from, removed: ids.filter(id => !found.has(id)), total: s.taskCount
        }))
      }
    }
    if (path === 'parse') return json(parse(body))
    if (key) {
      const prior = await db.prepare('SELECT fingerprint,response FROM receipts WHERE owner=? AND key=?').bind(receiptOwner, key).first()
      if (prior) {
        if (hash !== prior.fingerprint) fail(409, 'conflict')
        return json(JSON.parse(prior.response))
      }
    }
    if (intake) {
      if (!s.allowRequests) fail(403,'forbidden')
      if (!charged) await limit(db, req, 'request')
      charged = true
    }
    // Read the full calendar only on first load, global edits or when due.
    const narrow = !get && !!s.recent && (!nextCheck || Date.now() < nextCheck) &&
      /^(?:tasks(?:\/\d+(?:\/claim)?)?|request|pins|read|reminders|intake\/settings|roles|classes(?:\/[a-f0-9-]+)?)$/i.test(path)
    const target = Number(path.match(/^tasks\/(\d+)(?:\/claim)?$/)?.[1] ||
      (['pins','reminders'].includes(path) && Number.isSafeInteger(body?.taskId) ? body.taskId : 0))
    if (!Number.isSafeInteger(target)) fail(400, 'invalid')
    const query = narrow
      ? 'SELECT body FROM shoots WHERE owner=? AND id=?'
      : 'SELECT body FROM shoots WHERE owner=? AND (deleted=0 OR id=?) ORDER BY id DESC'
    const [rows, stamp] = await db.batch([
      db.prepare(query).bind(owner, target),
      db.prepare('SELECT revision FROM team_state WHERE id=?').bind(1),
    ])
    if (stamp.results[0].revision !== revision) continue
    const tasks = rows.results.map(row => JSON.parse(row.body))
    const prior = narrow ? new Set(tasks.filter(t => !t.deleted).map(t => t.id)) : null
    const previous = managing ? structuredClone(s.users.find(u => u.id === Number(path.split('/')[1]))) : null
    const changed = []
    const result = get ? null : change(path === 'intake/settings' ? 'intake' : path, prepared?.fields ?? body, s, tasks, changed, actor)
    if (get && (!nextCheck || Date.now() < nextCheck)) return json(view(s, tasks, revision, meta))
    const candidate = reminders(s, tasks)
    const next = narrow && nextCheck ? Math.min(candidate || nextCheck, nextCheck) : candidate
    remember(s, tasks, revision, changed, prior)
    const stampId = crypto.randomUUID()
    // Re-check the session in the same transaction. A logout, reset or
    // concurrent edit makes every dependent statement a no-op.
    const writes = [
      db.prepare('UPDATE team_state SET revision=?,data=?,nextCheck=?,allowRequests=? WHERE id=1 AND revision=?' +
        (intake ? ' AND allowRequests=1' : ' AND EXISTS (SELECT 1' + live + ')'))
        .bind(stampId, JSON.stringify(s), next, +s.allowRequests, revision, ...(intake ? [] : [token, Date.now()])),
      ...changed.map(t => db.prepare('INSERT OR REPLACE INTO shoots(owner,id,body,deleted) SELECT ?,?,?,?' + guard)
        .bind(owner, t.id, JSON.stringify(t), Number(!!t.deleted), stampId)),
    ]
    if (managing) writes.push(...accountWrites(db, result, previous, prepared.hash, stampId))
    if (key) writes.push(db.prepare('INSERT INTO receipts(owner,key,fingerprint,response) SELECT ?,?,?,?' + guard)
      .bind(receiptOwner, key, hash, JSON.stringify(result), stampId))
    const event = !get && eventFor(path, body, result, previous)
    if (event) writes.push(...activity(db, actor?.id ?? null, event[0], event[1], guard, stampId))
    const [receipt] = await db.batch(writes)
    if (receipt.meta.changes === 1) return json(get ? view(s, tasks, stampId, meta) : result)
  }
  fail(409, 'conflict')
}

export async function api(req, env) {
  try { return await execute(req, env) }
  catch (error) {
    if (error instanceof z.ZodError) return json({ error: 'invalid' }, 400)
    if (error.status >= 400 && error.status < 500) return json({ error: error.code }, error.status)
    console.error('Sites request failed', error.name)
    return json({ error: 'internal' }, 500)
  }
}
