import { z } from 'zod'
import { fail } from './security.js'
import { positiveId } from './users.js'
import { parseRequest } from './parser.js'

const media = ['photo', 'video']
const required = ['title', 'date', 'time', 'location', 'customer', 'contact']
const day = z.union([z.literal(''), z.iso.date()])
const clock = z.union([z.literal(''), z.iso.time({ precision: -1 })])
const fields = z.strictObject({
  title: z.string().trim().max(200),
  date: day,
  time: clock,
  endDate: day.optional(),
  endTime: clock.optional(),
  location: z.string().trim().max(300),
  customer: z.string().trim().max(150),
  contact: z.string().trim().max(300),
  photo: z.boolean(),
  video: z.boolean(),
  notes: z.string().trim().max(5000)
})
const archive = z.string().trim().max(2000)
const editable = fields.extend({
  // Keep the original receipt fingerprint for previously queued requests.
  // The retired field is never persisted on new writes or sent to clients.
  kind: z.enum(['report', 'documents']).optional(),
  archive: archive.optional(),
  archives: z.array(archive).transform(values => values.filter(Boolean)).optional(),
  classId: z.union([z.literal(''), z.uuid().toLowerCase()]).optional(),
  globalPin: z.boolean().optional(),
  clarified: z.boolean(),
  cover: z.enum(['', 'campus', 'stage', 'lecture', 'sport', 'studio', 'conference'])
})
const create = editable.extend({
  clarified: editable.shape.clarified.default(false),
  cover: editable.shape.cover.default('')
})
const assignment = z.int().positive().nullable()
const team = z.array(z.int().positive()).max(2).refine(ids => new Set(ids).size === ids.length)
const patch = editable.extend({
  status: z.enum(['open', 'processing', 'done', 'cancelled']),
  photoId: assignment,
  videoId: assignment,
  photoIds: team,
  videoIds: team,
  comment: z.string().trim().min(1).max(5000)
}).partial().extend({ updatedAt: z.iso.datetime() })

const claim = z.strictObject({ role: z.enum(media), take: z.boolean() })
const request = z.strictObject({
  text: z.string().trim().min(1).max(5000),
  submittedAt: z.iso.datetime({ offset: true })
    .refine(timestamp => Date.parse(timestamp) <= Date.now() + 5 * 60000).optional()
})

function normalize({ kind, archive, archives, ...data }) {
  // Read earlier single-link rows and receipts without modifying their history.
  const links = archives ?? (archive ? [archive] : [])
  return {
    endDate: '', endTime: '', classId: '', globalPin: false, ...data,
    archives: links, archive: links[0] || ''
  }
}

function deserialize({ data, secondPhoto, secondVideo, ...columns }, comments) {
  const values = normalize(JSON.parse(data))
  const missing = required.filter(key => !values[key])
  if (!values.photo && !values.video) missing.push('media')
  return {
    ...columns, ...values, missing, comments,
    photoIds: [columns.photoId, secondPhoto].filter(Boolean),
    videoIds: [columns.videoId, secondVideo].filter(Boolean)
  }
}

function serialize({ id, photoId, videoId, photoIds, videoIds, createdBy, missing, comments, ...values }) {
  const [firstPhoto = null, secondPhoto = null] = photoIds ?? [photoId]
  const [firstVideo = null, secondVideo = null] = videoIds ?? [videoId]
  return [firstPhoto, firstVideo, secondPhoto, secondVideo, JSON.stringify(normalize(values))]
}

function validateRange({ date, time, endDate, endTime }) {
  if (date && endDate && endDate < date) fail(400, 'invalid')
  if ((!endDate || date === endDate) && time && endTime && endTime < time) fail(400, 'invalid')
}

function applyEdits(before, { comment, ...edits }, users) {
  const after = { ...before, ...edits }
  if(after.status === 'cancelled' && before.status !== 'cancelled') {
    after.cancelledFrom = before.status === 'processing' ? 'processing' : before.photoId || before.videoId ? 'busy' : 'free'
  } else if (after.status !== 'cancelled') delete after.cancelledFrom
  if (edits.archive !== undefined && edits.archives === undefined) {
    after.archives = [edits.archive, ...before.archives.slice(1)].filter(Boolean)
  }
  validateRange(after)
  for (const role of media) {
    const key = role + 'Ids'
    const single = edits[role + 'Id']
    if (single !== undefined || edits[key] !== undefined) {
      if (single !== undefined && edits[key] !== undefined) fail(400, 'invalid')
      if (single !== undefined) after[key] = single === null ? [] : [single]
      if (!after[role] && after[key].length) fail(400, 'invalid')
    }
    if (!after[role]) after[key] = []
    // Preserve historical credits. Reopening releases inactive members.
    after[key] = after[key].filter(id => {
      const owner = users.find(user => user.id === id)
      if (owner?.active && owner[role]) return true
      if (!before[key].includes(id)) fail(400, 'invalid')
      return after.status !== 'open'
    })
  }
  if (['processing', 'done'].includes(after.status) && !after.photoIds.length && !after.videoIds.length) {
    fail(400, 'invalid')
  }
  return after
}

export function createTasks({ db, audit, rate, config, accounts, catalog, mutation, changed }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS taskComments (
      taskId INTEGER NOT NULL REFERENCES tasks(id),
      at TEXT NOT NULL, authorId INTEGER NOT NULL REFERENCES users(id),
      text TEXT NOT NULL, PRIMARY KEY(taskId, at)
    ) STRICT;
  `)
  const select = db.prepare('SELECT * FROM tasks WHERE id=?')
  const insert = db.prepare('INSERT INTO tasks(createdBy,photoId,videoId,secondPhoto,secondVideo,data) VALUES(?,?,?,?,?,?)')
  const update = db.prepare('UPDATE tasks SET photoId=?,videoId=?,secondPhoto=?,secondVideo=?,data=? WHERE id=?')
  const append = db.prepare('INSERT INTO taskComments(taskId,at,authorId,text) VALUES(?,?,?,?)')
  const thread = db.prepare('SELECT authorId,at,text FROM taskComments WHERE taskId=? AND at<=? ORDER BY at')
  const rows = db.prepare('SELECT * FROM tasks ORDER BY id DESC')
  const messages = db.prepare('SELECT taskId,authorId,at,text FROM taskComments ORDER BY taskId,at')

  function allTasks() {
    const threads = new Map()
    for (const { taskId, ...comment } of messages.all()) {
      if (!threads.has(taskId)) threads.set(taskId, [])
      threads.get(taskId).push(comment)
    }
    return rows.all().map(row => deserialize(row, threads.get(row.id) ?? []))
  }

  // The immutable thread is stored once. Replaying a receipt reads only the
  // comments visible at that revision and never duplicates a comment.
  function respond(req, res, payload, write) {
    const result = mutation(req, res, payload).run(() => {
      const { comments, ...task } = write()
      return task
    })
    res.json({ ...normalize(result), comments: thread.all(result.id, result.updatedAt) })
  }

  function lookup(id) {
    const row = select.get(id)
    if (!row) fail(404, 'not_found')
    const task = deserialize(row, [])
    task.comments = thread.all(id, task.updatedAt)
    return task
  }

  function createTask(input, { fixture = false } = {}) {
    const now = new Date().toISOString()
    const task = {
      title: '', date: '', time: '', location: '', customer: '', contact: '',
      photo: false, video: false, notes: '', cover: '', clarified: false,
      status: 'open', archive: '', source: 'staff', createdBy: 1, photoId: null,
      videoId: null, ...input, createdAt: input.createdAt || now, updatedAt: input.updatedAt || now
    }
    catalog.checkClass(task.classId)
    validateRange(task)
    const { lastInsertRowid: id } = insert.run(task.createdBy, ...serialize(task))
    audit(task.createdBy, task.source === 'request' ? 'request' : 'create', id)
    if (!fixture || task.status === 'open') changed(null, lookup(id), task.createdBy)
    return id
  }

  function save(before, values, actor, action, comment) {
    // ISO times also serve as revision tokens, including two saves within one millisecond.
    const next = Math.max(Date.now(), Date.parse(before.updatedAt) + 1)
    values.updatedAt = new Date(next).toISOString()
    update.run(...serialize(values), before.id)
    if (comment) append.run(before.id, values.updatedAt, actor, comment)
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
      respond(req, res, values, () => lookup(createTask({ ...values, createdBy: req.user.id })))
    })

    app.post('/api/tasks/:id', (req, res) => {
      const id = positiveId(req.params.id)
      const edits = patch.parse(req.body)
      const actor = req.user
      respond(req, res, edits, () => {
        const before = lookup(id)
        if (edits.updatedAt !== before.updatedAt) fail(409, 'conflict')
        catalog.checkClass(edits.classId)
        const after = applyEdits(before, edits, accounts.allUsers())
        return save(before, after, actor.id, edits.comment ? 'comment' : 'update', edits.comment)
      })
    })

    app.post('/api/tasks/:id/claim', (req, res) => {
      const id = positiveId(req.params.id)
      const { role, take } = claim.parse(req.body)
      const key = role + 'Ids'
      const actor = req.user
      respond(req, res, { role, take }, () => {
        const task = lookup(id)
        if (!task[role] || !actor[role]) fail(403, 'forbidden')
        if (task.status !== 'open') fail(409, 'conflict')
        const ids = task[key]
        if (take && (ids.length >= 2 || ids.includes(actor.id))) fail(409, 'taken')
        if (!take && !ids.includes(actor.id)) fail(403, 'forbidden')
        const after = { ...task, [key]: take ? [...ids, actor.id] : ids.filter(id => id !== actor.id) }
        return save(task, after, actor.id, take ? 'claim' : 'release')
      })
    })
  }
  return { allTasks, createTask, releaseIneligible, mountPublic, mountPrivate }
}
