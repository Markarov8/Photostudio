import { fail } from './security.js'
import { positiveId } from './users.js'
import { parseRequest } from './parser.js'

import { fields, request, create, patch, claim, normalize, enrich, validateRange, applyEdits, applyClaim } from '../shared/tasks.js'

const media = ['photo','video']

// Keep both original SQLite slots and put any further assignments in the
// existing JSON payload. Old databases and their snapshots need no rewrite.
function deserialize({ data, secondPhoto, secondVideo, ...columns }, comments) {
  const { extraPhoto = [], extraVideo = [], ...values } = JSON.parse(data)
  return enrich({
    ...columns, ...values, comments,
    photoIds: [columns.photoId, secondPhoto, ...extraPhoto].filter(Boolean),
    videoIds: [columns.videoId, secondVideo, ...extraVideo].filter(Boolean)
  })
}

function serialize({ id, photoId, videoId, photoIds, videoIds, createdBy, missing, comments, ...values }) {
  const [firstPhoto = null, secondPhoto = null, ...extraPhoto] = photoIds ?? [photoId]
  const [firstVideo = null, secondVideo = null, ...extraVideo] = videoIds ?? [videoId]
  return [firstPhoto, firstVideo, secondPhoto, secondVideo, JSON.stringify(normalize({ ...values, extraPhoto, extraVideo }))]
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
  const rows = db.prepare('SELECT * FROM tasks WHERE COALESCE(data->>\'deleted\',0)=0 ORDER BY id DESC')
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
      photo: false, video: false, notes: '', clarified: false,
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
        if (!user.active) updated[key] = task[key].filter(id => id !== user.id)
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
        const after = applyEdits(before, edits, accounts.allUsers(), actor)
        return save(before, after, actor.id, edits.deleted ? 'delete' : before.deleted ? 'restore' : edits.comment ? 'comment' : 'update', edits.comment)
      })
    })

    app.post('/api/tasks/:id/claim', (req, res) => {
      const id = positiveId(req.params.id)
      const { role, take } = claim.parse(req.body)
      const actor = req.user
      respond(req, res, { role, take }, () => {
        const task = lookup(id)
        const after = applyClaim(task, { role, take }, actor)
        return save(task, after, actor.id, take ? 'claim' : 'release')
      })
    })
  }
  return { allTasks, createTask, releaseIneligible, mountPublic, mountPrivate }
}
