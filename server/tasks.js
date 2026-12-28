import { z } from 'zod'
import { fail } from './security.js'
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
const team = z.array(z.int().positive()).max(2).refine(ids => new Set(ids).size === ids.length)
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
  videoId: assignment,
  photoIds: team,
  videoIds: team
}).partial().extend({ updatedAt: z.iso.datetime() })

const claim = z.strictObject({ role: z.enum(media), take: z.boolean() })
const request = z.strictObject({
  text: z.string().trim().min(1).max(5000),
  submittedAt: z.iso.datetime({ offset: true })
    .refine(timestamp => Date.parse(timestamp) <= Date.now() + 5 * 60000).optional()
})

function deserialize({ data, secondPhoto, secondVideo, ...columns }) {
  const values = JSON.parse(data)
  const missing = required.filter(key => !values[key])
  if (!values.photo && !values.video) missing.push('media')
  return {
    ...columns, ...values, missing,
    photoIds: [columns.photoId, secondPhoto].filter(Boolean),
    videoIds: [columns.videoId, secondVideo].filter(Boolean)
  }
}

function serialize({ id, photoId, videoId, photoIds, videoIds, createdBy, missing, ...values }) {
  // Old clients and seed fixtures may still supply a single performer.
  const [firstPhoto = null, secondPhoto = null] = photoIds ?? [photoId]
  const [firstVideo = null, secondVideo = null] = videoIds ?? [videoId]
  return [firstPhoto, firstVideo, secondPhoto, secondVideo, JSON.stringify(values)]
}

function applyEdits(before, edits, actor, users) {
  if (!actor.director && ![before.createdBy, ...before.photoIds, ...before.videoIds].includes(actor.id)) {
    fail(403, 'forbidden')
  }
  const after = { ...before, ...edits }
  for (const role of media) {
    const key = role + 'Ids'
    const single = edits[role + 'Id']
    if (single !== undefined || edits[key] !== undefined) {
      if (!actor.director) fail(403, 'forbidden')
      if (single !== undefined && edits[key] !== undefined) fail(400, 'invalid')
      if (single !== undefined) after[key] = single === null ? [] : [single]
      if (!after[role] && after[key].length) fail(400, 'invalid')
    }
    if (!after[role]) {
      if (!actor.director && before[key].some(id => id !== actor.id)) fail(403, 'forbidden')
      after[key] = []
    }
    if (after.status === 'processing' || after.status === 'done') {
      if ((after[role] && !after[key].length) || (!after.photo && !after.video)) fail(400, 'invalid')
      if (before.status !== 'open' && (after[key].join() !== before[key].join() || after[role] !== before[role])) {
        fail(409, 'conflict')
      }
    }
    // Preserve historical credits. Reopening releases inactive members.
    after[key] = after[key].filter(id => {
      const owner = users.find(user => user.id === id)
      if (owner?.active && owner[role]) return true
      if (!before[key].includes(id)) fail(400, 'invalid')
      return after.status !== 'open'
    })
  }
  return after
}

export function createTasks({ db, audit, rate, config, accounts, mutation, changed }) {
  const select = db.prepare('SELECT * FROM tasks WHERE id=?')
  const insert = db.prepare('INSERT INTO tasks(createdBy,photoId,videoId,secondPhoto,secondVideo,data) VALUES(?,?,?,?,?,?)')
  const update = db.prepare('UPDATE tasks SET photoId=?,videoId=?,secondPhoto=?,secondVideo=?,data=? WHERE id=?')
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
    const { lastInsertRowid: id } = insert.run(task.createdBy, ...serialize(task))
    audit(task.createdBy, task.source === 'request' ? 'request' : 'create', id)
    if (!fixture || task.status === 'open') changed(null, lookup(id), task.createdBy)
    return id
  }

  function save(before, values, actor, action) {
    // ISO times also serve as revision tokens, including two saves within one millisecond.
    const next = Math.max(Date.now(), Date.parse(before.updatedAt) + 1)
    values.updatedAt = new Date(next).toISOString()
    update.run(...serialize(values), before.id)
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
        const key = role + 'Ids'
        if (!user.active || !user[role]) updated[key] = task[key].filter(id => id !== user.id)
      }
      if (updated.videoIds.length !== task.videoIds.length || updated.photoIds.length !== task.photoIds.length) {
        save(task, updated, actor, 'release')
      }
    }
  }

  async function parse(req, { text, submittedAt } = request.parse(req.body)) {
    rate('parser:' + req.ip, 40, 60000)
    const now = submittedAt ? new Date(submittedAt) : new Date()
    // Parser output is untrusted. Never accept status, archive links, IDs, or
    // privilege fields from a model, even if a future adapter returns them.
    const { timeZone, useModel } = config()
    return fields.parse(await parseRequest(text, { now, timeZone, model: useModel ? process.env.OLLAMA_MODEL : '' }))
  }

  function mountPublic(app) {
    app.post('/api/request', async (req, res) => {
      const input = request.safeParse(req.body)
      // Retries of completed requests neither consume intake quota nor re-run
      // the model. Reject malformed submissions within the same rate limit.
      const operation = input.success ? mutation(req, res, input.data, null) : null
      const replay = operation?.previous()
      if (replay) return res.json(replay)
      if (!config().allowRequests) fail(403, 'forbidden')
      rate('requests:' + req.ip, 12, 60000)
      if (!input.success) throw input.error
      const values = await parse(req, input.data)
      res.json(operation.run(() => {
        if (!config().allowRequests) fail(403, 'forbidden')
        return { id: createTask({ ...values, source: 'request', createdBy: null }) }
      }))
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
      res.json(mutation(req, res, values).run(() =>
        lookup(createTask({ ...values, createdBy: req.user.id }))
      ))
    })

    app.post('/api/tasks/:id', (req, res) => {
      const id = positiveId(req.params.id)
      const edits = patch.parse(req.body)
      const actor = req.user
      const result = mutation(req, res, edits).run(() => {
        const before = lookup(id)
        if (edits.updatedAt !== before.updatedAt) fail(409, 'conflict')
        const after = applyEdits(before, edits, actor, accounts.allUsers())
        return save(before, after, actor.id, 'update')
      })
      res.json(result)
    })

    app.post('/api/tasks/:id/claim', (req, res) => {
      const id = positiveId(req.params.id)
      const { role, take } = claim.parse(req.body)
      const key = role + 'Ids'
      const actor = req.user
      const result = mutation(req, res, { role, take }).run(() => {
        const task = lookup(id)
        if (!task[role] || !actor[role]) fail(403, 'forbidden')
        if (task.status !== 'open') fail(409, 'conflict')
        const ids = task[key]
        if (take && (ids.length >= 2 || ids.includes(actor.id))) fail(409, 'taken')
        if (!take && !ids.includes(actor.id)) fail(403, 'forbidden')
        const after = { ...task, [key]: take ? [...ids, actor.id] : ids.filter(id => id !== actor.id) }
        return save(task, after, actor.id, take ? 'claim' : 'release')
      })
      res.json(result)
    })
  }
  return { allTasks, createTask, releaseIneligible, mountPublic, mountPrivate }
}
