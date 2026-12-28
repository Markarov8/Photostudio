import { Router } from 'express'
import { z } from 'zod'
import { fail, rateLimiter } from './security.js'
import { atomic, DAY } from './storage.js'
import { createPush } from './notify-push.js'
import { changeKind, reminderKind, studioClock } from './notify-rules.js'

const defaults = { language: 'ru', channel: 'inapp', reminders: true }
const preferencesSchema = z.strictObject({
  language: z.enum(['ru', 'en']),
  channel: z.enum(['inapp', 'push', 'off']),
  reminders: z.boolean(),
})
const identifier = z.int().positive()

export function createNotifications({ db, mutation, allUsers, allTasks, timeZone, demo = false, send, onReminder }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS preferences (
      userId INTEGER PRIMARY KEY REFERENCES users(id),
      language TEXT NOT NULL, channel TEXT NOT NULL, reminders INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS pins (
      userId INTEGER NOT NULL REFERENCES users(id),
      taskId INTEGER NOT NULL REFERENCES tasks(id),
      PRIMARY KEY(userId,taskId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id),
      taskId INTEGER NOT NULL REFERENCES tasks(id), kind TEXT NOT NULL,
      createdAt INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, reminderKey TEXT,
      UNIQUE(userId,taskId,reminderKey)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS notifications_feed ON notifications(userId,id DESC);
  `)
  const push = createPush({ db, demo, send })
  const readPreferences = db.prepare('SELECT language,channel,reminders FROM preferences WHERE userId=?')
  const pinned = db.prepare('SELECT 1 FROM pins WHERE userId=? AND taskId=?')
  const pinList = db.prepare('SELECT taskId FROM pins WHERE userId=? ORDER BY taskId DESC')
  const feed = db.prepare(`
    SELECT id,taskId,kind,createdAt,read FROM notifications WHERE userId=? ORDER BY id DESC LIMIT 100
  `)
  function preferences(id) {
    const row = readPreferences.get(id)
    return row ? { ...row, reminders: !!row.reminders } : { ...defaults }
  }

  function state(user, sessionId) {
    return {
      notifications: feed.all(user.id).map(item => ({
        ...item, read: !!item.read, createdAt: new Date(item.createdAt).toISOString(),
      })),
      pins: pinList.all(user.id).map(row => row.taskId),
      preferences: preferences(user.id),
      vapidKey: push.key,
      pushEnabled: push.hasDevice(sessionId),
    }
  }

  const routes = Router()
  const limit = rateLimiter()
  function queued(schema, write) {
    return (req, res) => {
      const data = schema.parse(req.body)
      res.json(mutation(req, res, data).run(() => {
        write(req.user.id, data)
        return { ok: true }
      }))
    }
  }

  routes.post('/preferences', queued(preferencesSchema, (user, { language, channel, reminders }) => {
    if (demo && channel === 'push') fail(403, 'forbidden')
    db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?,?,?)').run(user, language, channel, +reminders)
    db.prepare(`DELETE FROM pushQueue WHERE noticeId IN (SELECT id FROM notifications
      WHERE userId=? AND (? != 'push' OR (?=0 AND reminderKey IS NOT NULL)))`)
      .run(user, channel, +reminders)
  }))
  const pinSchema = z.strictObject({ taskId: identifier, pinned: z.boolean() })
  routes.post('/pins', queued(pinSchema, (user, { taskId, pinned }) => {
    if (!db.prepare('SELECT 1 FROM tasks WHERE id=?').get(taskId)) fail(404, 'not_found')
    db.prepare(pinned ? 'INSERT OR IGNORE INTO pins VALUES(?,?)' : 'DELETE FROM pins WHERE userId=? AND taskId=?')
      .run(user, taskId)
  }))
  const readSchema = z.strictObject({
    id: identifier.optional(),
    throughId: z.int().nonnegative().optional()
  }).refine(input => input.id === undefined || input.throughId === undefined)
  routes.post('/read', queued(readSchema, (user, { id, throughId }) => {
    // An offline "read all" must leave later, unseen notifications unread.
    db.prepare(`UPDATE notifications SET read=1 WHERE userId=?
      AND (? IS NULL OR id=?) AND (? IS NULL OR id<=?)`)
      .run(user, id ?? null, id ?? null, throughId ?? null, throughId ?? null)
  }))
  routes.post('/subscribe', (req, res) => {
    limit(req.user.id, 12, 60000)
    push.subscribe(req.sessionId, req.body?.subscription)
    res.json({ ok: true })
  })
  routes.post('/unsubscribe', (req, res) => {
    const { endpoint } = z.strictObject({ endpoint: z.string().max(4096).optional() }).parse(req.body)
    push.unsubscribe(req.sessionId, endpoint)
    res.json({ ok: true })
  })

  const insert = db.prepare(`INSERT INTO notifications(userId,taskId,kind,createdAt,reminderKey)
    VALUES(?,?,?,?,?) ON CONFLICT(userId,taskId,reminderKey) DO NOTHING`)
  const supersede = db.prepare(`DELETE FROM pushQueue WHERE noticeId IN
    (SELECT id FROM notifications WHERE userId=? AND taskId=?)`)
  function notify(user, task, kind, prefs, now, reminderKey = null, deadline) {
    if (prefs.channel === 'off') return
    const result = insert.run(user.id, task.id, kind, now, reminderKey)
    if (!result.changes) return
    supersede.run(user.id, task.id)
    if (prefs.channel === 'push') push.queue(result.lastInsertRowid, user.id, now, deadline)
    return true
  }

  let timer, immediate
  function reportFailure() {
    console.error('Notification scheduler failed')
  }

  // Invoked inside the task write. The network stays outside the transaction.
  function changed(before, task, actorId) {
    const now = Date.now()
    for (const user of allUsers()) {
      if (!user.active) continue
      const watches = !!pinned.get(user.id, task.id)
      if (before && (task.status !== 'open' || user.id === actorId ||
          (!user.director && !reminderKind(task, user, watches)))) {
        supersede.run(user.id, task.id)
      }
      if (before && user.id === actorId) continue
      const kind = changeKind(before, task, user, watches)
      if (kind) notify(user, task, kind, preferences(user.id), now)
    }
    if (timer && !immediate) immediate = setImmediate(async () => {
      immediate = undefined
      try { await push.flush(Date.now()) } catch { reportFailure() }
    })
  }

  const recentlyNotified = db.prepare(`SELECT 1 FROM notifications
    WHERE userId=? AND taskId=? AND createdAt>? LIMIT 1`)
  function reminders(now) {
    let added = false
    const zone = timeZone()
    const toInstant = studioClock(zone)
    const users = allUsers().filter(user => user.active)
    for (const task of allTasks()) {
      if (task.status !== 'open') continue
      const start = toInstant(task)
      const remaining = start - now
      if (!(remaining > 0 && remaining <= DAY)) continue
      const window = remaining <= DAY / 24 ? 'hour' : 'day'
      const key = zone + ':' + start + ':' + window
      for (const user of users) {
        const kind = reminderKind(task, user, !!pinned.get(user.id, task.id))
        if (!kind || recentlyNotified.get(user.id, task.id, now - 300000)) continue
        const prefs = preferences(user.id)
        if (prefs.reminders && notify(user, task, kind, prefs, now, key, start)) added = true
      }
    }
    return added
  }
  async function tick(now = Date.now()) {
    if (atomic(db, () => reminders(now))) onReminder?.()
    await push.flush(now)
  }
  function start() {
    if (timer) return
    timer = setInterval(() => tick().catch(reportFailure), 30000)
    timer.unref()
    tick().catch(reportFailure)
  }
  async function stop() {
    clearInterval(timer)
    clearImmediate(immediate)
    timer = immediate = undefined
    await push.pending()
  }

  return { routes, state, changed, start, stop, tick }
}
