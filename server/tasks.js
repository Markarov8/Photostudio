import { z } from 'zod'
import { fail } from './security.js'
import { atomic } from './storage.js'
import { positiveId } from './users.js'
import { parseRequest } from './parser.js'

const media = ['photo', 'video']
const required = ['title', 'date', 'time', 'location', 'customer', 'contact']
const fields = z.strictObject({
  title: z.string().trim().max(200),
  date: z.union([z.literal(''), z.iso.date()]),
  time: z.union([z.literal(''), z.iso.time({ precision: -1 })]),
  location: z.string().trim().max(300),
  customer: z.string().trim().max(150),
  contact: z.string().trim().max(300),
  photo: z.boolean(),
  video: z.boolean(),
  kind: z.enum(['report', 'documents']),
  notes: z.string().trim().max(5000)
})
const create = fields.extend({
  clarified: z.boolean().default(false),
  cover: z.enum(['', 'campus', 'stage', 'lecture', 'sport', 'studio', 'conference']).default('')
})
const assignment = z.int().positive().nullable()
const patch = fields.extend({
  clarified: z.boolean(),
  cover: create.shape.cover.removeDefault(),
  archive: z.union([z.literal(''), z.string().max(2000).refine(link => {
    if (!/^https?:\/\//i.test(link) || !URL.canParse(link)) return false
    const url = new URL(link)
    return !url.password && !url.username
  })]),
  status: z.enum(['open', 'processing', 'done', 'cancelled']),
  photoId: assignment,
  videoId: assignment
}).partial().extend({ updatedAt: z.iso.datetime() })

const claim = z.strictObject({ role: z.enum(media), take: z.boolean() })
const request = z.strictObject({ text: z.string().trim().min(1).max(5000) })

function deserialize({ data, ...columns }) {
  const values = JSON.parse(data)
  const missing = required.filter(key => !values[key])
  if (!values.photo && !values.video) missing.push('media')
  return { ...columns, ...values, missing }
}

function serialize({ id, photoId, videoId, createdBy, missing, ...values }) {
  return JSON.stringify(values)
}

function validateAssignments(before, after, actor, users) {
  for (const role of media) {
    const key = role + 'Id'
    if (!after[role]) after[key] = null
    if (after[key] !== before[key] && !actor.director && before[key] !== actor.id) fail(403, 'forbidden')
    if (after.status === 'processing' || after.status === 'done') {
      if (after[role] && !after[key] || !after.photo && !after.video) fail(400, 'invalid')
      if (before.status !== 'open' && (after[key] !== before[key] || after[role] !== before[role])) fail(409, 'conflict')
    }
    if (!after[key]) continue
    const owner = users.find(user => user.id === after[key])
    // Keep historical assignments even when a team member no longer shoots.
    if ((after[key] !== before[key] || after.status === 'open') && (!owner?.active || !owner[role])) {
      if (after[key] !== before[key]) fail(400, 'invalid')
      after[key] = null
    }
  }
}

export function createTasks({ db, audit, rate, timeZone, accounts, changed }) {
  const select = db.prepare('SELECT * FROM tasks WHERE id=?')
  const insert = db.prepare('INSERT INTO tasks(createdBy,photoId,videoId,data) VALUES(?,?,?,?)')
  const update = db.prepare('UPDATE tasks SET photoId=?,videoId=?,data=? WHERE id=?')
  const allTasks = () => db.prepare('SELECT * FROM tasks ORDER BY id DESC').all().map(deserialize)

  function lookup(id) {
    const row = select.get(id)
    if (!row) fail(404, 'not_found')
    return deserialize(row)
  }

  function createTask(input, { fixture = false } = {}) {
    const now = new Date().toISOString()
    const task = {
      title: '', date: '', time: '', location: '', customer: '', contact: '',
      photo: false, video: false, kind: 'report', notes: '', cover: '', clarified: false,
      status: 'open', archive: '', source: 'staff', createdBy: 1, photoId: null,
      videoId: null, ...input, createdAt: input.createdAt || now, updatedAt: input.updatedAt || now
    }
    const { lastInsertRowid: id } = insert.run(task.createdBy, task.photoId, task.videoId, serialize(task))
    audit(task.createdBy, task.source === 'request' ? 'request' : 'create', id)
    if (!fixture || task.status === 'open') changed(null, lookup(id), task.createdBy)
    return id
  }

  function save(before, values, actor, action) {
    // ISO times also serve as revision tokens, including two saves within one millisecond.
    const next = Math.max(Date.now(), Date.parse(before.updatedAt) + 1)
    values.updatedAt = new Date(next).toISOString()
    update.run(values.photoId, values.videoId, serialize(values), before.id)
    const result = lookup(before.id)
    audit(actor, action, result.id)
    changed(before, result, actor)
    return result
  }

  function releaseIneligible(user, actor) {
    for (const task of allTasks()) {
      if (task.status !== 'open') continue
      const updated = { ...task }
      for (const role of media) {
        const key = role + 'Id'
        if (task[key] === user.id && (!user.active || !user[role])) updated[key] = null
      }
      if (updated.videoId !== task.videoId || updated.photoId !== task.photoId) save(task, updated, actor, 'release')
    }
  }

  async function parse(req) {
    rate('parser:' + req.ip, 40, 60000)
    const { text } = request.parse(req.body)
    // Parser output is untrusted. Never accept status, archive links, IDs, or
    // privilege fields from a model, even if a future adapter returns them.
    return fields.parse(await parseRequest(text, { timeZone: timeZone() }))
  }

  function mountPublic(app) {
    app.post('/api/request', async (req, res) => {
      rate('requests:' + req.ip, 12, 60000)
      const values = await parse(req)
      const id = atomic(db, () => createTask({ ...values, source: 'request', createdBy: null }))
      res.json({ id })
    })
  }

  function mountPrivate(app) {
    app.post('/api/parse', async (req, res) => {
      const result = await parse(req)
      accounts.recheck(req)
      res.json(result)
    })

    app.post('/api/tasks', (req, res) => {
      const values = create.parse(req.body)
      const id = atomic(db, () => createTask({ ...values, createdBy: req.user.id }))
      res.json(lookup(id))
    })

    app.post('/api/tasks/:id', (req, res) => {
      const id = positiveId(req.params.id)
      const edits = patch.parse(req.body)
      const actor = req.user
      const result = atomic(db, () => {
        const before = lookup(id)
        if (!actor.director && (edits.photoId !== undefined || edits.videoId !== undefined ||
            ![before.createdBy, before.photoId, before.videoId].includes(actor.id))) fail(403, 'forbidden')
        if (edits.updatedAt !== before.updatedAt) fail(409, 'conflict')
        const after = { ...before, ...edits }
        validateAssignments(before, after, actor, accounts.allUsers())
        return save(before, after, actor.id, 'update')
      })
      res.json(result)
    })

    app.post('/api/tasks/:id/claim', (req, res) => {
      const id = positiveId(req.params.id)
      const { role, take } = claim.parse(req.body)
      const key = role + 'Id'
      const actor = req.user
      const result = atomic(db, () => {
        const task = lookup(id)
        if (!task[role] || !actor[role]) fail(403, 'forbidden')
        if (task.status !== 'open') fail(409, 'conflict')
        if (take && task[key]) fail(409, 'taken')
        if (!take && task[key] !== actor.id) fail(403, 'forbidden')
        const after = { ...task, [key]: take ? actor.id : null }
        return save(task, after, actor.id, take ? 'claim' : 'release')
      })
      res.json(result)
    })
  }
  return { allTasks, createTask, releaseIneligible, mountPublic, mountPrivate }
}
