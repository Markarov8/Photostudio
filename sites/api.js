import { z } from 'zod'
import { fail } from '../shared/errors.js'
import { initial, change, reminders, view, parse } from './studio.js'

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
const unchanged = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
const guard = ' WHERE EXISTS (SELECT 1 FROM workspaces WHERE owner=? AND revision=?)'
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
  const refs = new Set([...s.pins, ...s.notifications.map(n => n.taskId)])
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

async function execute(req, db) {
  // Only the authenticated Sites gateway supplies the scoped owner ID.
  const owner = req.headers.get('oai-authenticated-user-id')
  if (!owner || !owner.trim()) fail(401, 'unauthorized')
  const path = new URL(req.url).pathname.slice('/api/'.length)
  const { headers, method } = req
  const get = method === 'GET'
  if (get && path !== 'state' && path !== 'intake') fail(404, 'not_found')
  if (!get && method !== 'POST') fail(405, 'invalid')
  const body = get ? undefined : await payload(req)
  if (path === 'intake' && !get) fail(404, 'not_found')
  const scope = headers.get('X-Kadr-Studio')
  const actor = headers.get('X-Kadr-Actor')
  if (actor && actor !== '1') fail(403, 'forbidden')
  const key = !get && headers.has('Idempotency-Key') ? z.uuid().parse(headers.get('Idempotency-Key')).toLowerCase() : ''
  const hash = key ? await fingerprint(path, body) : ''
  const conditional = headers.get('X-Studio-Revision')
  const read = db.prepare('SELECT revision, data, nextCheck FROM workspaces WHERE owner=?').bind(owner)
  let meta = await read.first()
  if (!meta) {
    await db.prepare('INSERT OR IGNORE INTO workspaces(owner,revision,data,nextCheck) VALUES(?,?,?,0)')
      .bind(owner, crypto.randomUUID(), JSON.stringify(initial())).run()
    meta = await read.first()
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) meta = await read.first()
    const { revision, data, nextCheck } = meta
    const s = JSON.parse(data)
    if (scope && s.studioId !== scope) fail(403, 'forbidden')
    if (get && (path === 'intake' || !nextCheck || Date.now() < nextCheck)) {
      if (conditional === revision) return unchanged()
      if (path === 'intake') return json(view(s, [], revision, true))
      const delta = changesAfter(s, revision, headers.get('X-Studio-Tasks'))
      if (delta) {
        const { from, ids } = delta
        let changed = []
        if (ids.length) {
          const slots = ids.map(() => '?').join(',')
          const [rows, stamp] = await db.batch([
            db.prepare('SELECT body FROM shoots WHERE owner=? AND deleted=0 AND id IN (' + slots + ') ORDER BY id DESC').bind(owner, ...ids),
            db.prepare('SELECT revision FROM workspaces WHERE owner=?').bind(owner),
          ])
          if (stamp.results[0].revision !== revision) continue
          changed = rows.results.map(row => JSON.parse(row.body))
        }
        const found = new Set(changed.map(t => t.id))
        return json(view(s, changed, revision, false, {
          from, removed: ids.filter(id => !found.has(id)), total: s.taskCount
        }))
      }
    }
    if (!get && path === 'parse') return json(parse(body))
    if (key) {
      const prior = await db.prepare('SELECT fingerprint,response FROM receipts WHERE owner=? AND key=?').bind(owner, key).first()
      if (prior) {
        if (hash !== prior.fingerprint) fail(409, 'conflict')
        return json(JSON.parse(prior.response))
      }
    }
    // Common writes only need one indexed card. Read the entire schedule
    // on first use, for global changes and whenever a reminder is due.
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
      db.prepare('SELECT revision FROM workspaces WHERE owner=?').bind(owner),
    ])
    if (stamp.results[0].revision !== revision) continue
    const tasks = rows.results.map(row => JSON.parse(row.body))
    const prior = narrow ? new Set(tasks.filter(t => !t.deleted).map(t => t.id)) : null
    const changed = []
    const result = get ? null : change(path === 'intake/settings' ? 'intake' : path, body, s, tasks, changed)
    if (get && (!nextCheck || Date.now() < nextCheck)) return json(view(s, tasks, revision, false))
    const candidate = reminders(s, tasks)
    // A rescheduled/deleted card can leave an early wake-up. Never postpone
    // an earlier reminder on a card we did not load for this mutation.
    const next = narrow && nextCheck ? Math.min(candidate || nextCheck, nextCheck) : candidate
    // Each batch is one transaction. If a simultaneous edit won the update,
    // the revision guard makes ALL of our other writes no-ops.
    remember(s, tasks, revision, changed, prior)
    const token = crypto.randomUUID()
    const writes = [
      db.prepare('UPDATE workspaces SET revision=?,data=?,nextCheck=? WHERE owner=? AND revision=?')
        .bind(token, JSON.stringify(s), next, owner, revision),
      ...changed.map(t => db.prepare('INSERT OR REPLACE INTO shoots(owner,id,body,deleted) SELECT ?,?,?,?' + guard)
        .bind(owner, t.id, JSON.stringify(t), Number(!!t.deleted), owner, token)),
    ]
    if (key) writes.push(db.prepare('INSERT INTO receipts(owner,key,fingerprint,response) SELECT ?,?,?,?' + guard)
      .bind(owner, key, hash, JSON.stringify(result), owner, token))
    const [receipt] = await db.batch(writes)
    if (receipt.meta.changes === 1) return json(get ? view(s, tasks, token, false) : result)
  }
  fail(409, 'conflict')
}

export async function api(req, env) {
  try { return await execute(req, env.DB) }
  catch (error) {
    if (error instanceof z.ZodError) return json({ error: 'invalid' }, 400)
    if (error.status >= 400 && error.status < 500) return json({ error: error.code }, error.status)
    console.error('Sites request failed', error.name)
    return json({ error: 'internal' }, 500)
  }
}
