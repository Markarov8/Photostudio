import { Router } from 'express'
import { z } from 'zod'
import { fail, rateLimiter } from './security.js'
import { atomic } from './storage.js'
import { createPush } from './notify-push.js'
import { changeKind, reminderKind, studioClock } from './notify-rules.js'

const minute = 60000
const maxOffset = 365 * 24 * 60
const pages = ['board', 'mine', 'calendar', 'history', 'team']
const kinds = ['new', 'changed', 'rescheduled', 'comment', 'assigned', 'unassigned', 'claimed',
  'available', 'covered', 'cancelled', 'reminder', 'unclaimed']
const unique = values => new Set(values).size === values.length
const offsets = z.array(z.int().min(0).max(maxOffset)).max(32).refine(unique)
const defaults = {
  language: 'ru', channel: 'inapp', reminders: true,
  home: 'board', order: pages, mutedKinds: [], reminderMinutes: [1440, 60],
}
const preferencesSchema = z.strictObject({
  language: z.enum(['ru', 'en']),
  channel: z.enum(['inapp', 'push', 'off']),
  reminders: z.boolean(),
  reminderMinutes: offsets,
  mutedKinds: z.array(z.enum(kinds)).max(kinds.length).refine(unique),
  home: z.enum(pages),
  order: z.array(z.enum(pages)).length(pages.length).refine(unique),
}).partial().refine(input => Object.keys(input).length > 0)
const identifier = z.int().positive()

function descending(values) {
  return values.toSorted((a, b) => b - a)
}

// Reuse the old day/hour keys. Existing installations have already delivered
// these reminders, and upgrading must not send them again.
function reminderKey(zone, start, offset) {
  const label = offset === 1440 ? 'day' : offset === 60 ? 'hour' : offset
  return zone + ':' + start + ':' + label
}

function keyOffset(key) {
  const suffix = key.split(':').at(-1)
  return suffix === 'day' ? 1440 : suffix === 'hour' ? 60 : Number(suffix)
}

export function createNotifications({ db, mutation, allUsers, allTasks, timeZone, demo = false, send, onReminder }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS preferences (
      userId INTEGER PRIMARY KEY REFERENCES users(id),
      language TEXT NOT NULL, channel TEXT NOT NULL, reminders INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS accountSettings (
      userId INTEGER PRIMARY KEY REFERENCES users(id),
      config TEXT NOT NULL CHECK(json_valid(config))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS taskReminders (
      userId INTEGER NOT NULL REFERENCES users(id),
      taskId INTEGER NOT NULL REFERENCES tasks(id),
      offsets TEXT NOT NULL CHECK(json_valid(offsets)),
      PRIMARY KEY(userId,taskId)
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
  const readPreferences = db.prepare(`SELECT language,channel,reminders,config FROM preferences
    LEFT JOIN accountSettings USING(userId) WHERE userId=?`)
  const readOverrides = db.prepare('SELECT taskId,offsets FROM taskReminders WHERE userId=?')
  const pinned = db.prepare('SELECT 1 FROM pins WHERE userId=? AND taskId=?')
  const pinList = db.prepare('SELECT taskId FROM pins WHERE userId=? ORDER BY taskId DESC')
  const feed = db.prepare(`
    SELECT id,taskId,kind,createdAt,read FROM notifications WHERE userId=? ORDER BY id DESC LIMIT 100
  `)
  function preferences(id) {
    const row = readPreferences.get(id)
    if (!row) return { ...defaults }
    const { config, ...basic } = row
    return { ...defaults, ...basic, reminders: !!basic.reminders, ...JSON.parse(config || '{}') }
  }
  function overrides(id) {
    return Object.fromEntries(readOverrides.all(id).map(row => [row.taskId, JSON.parse(row.offsets)]))
  }

  function state(user, sessionId) {
    return {
      notifications: feed.all(user.id).map(item => ({
        ...item, read: !!item.read, createdAt: new Date(item.createdAt).toISOString(),
      })),
      pins: pinList.all(user.id).map(row => row.taskId),
      preferences: preferences(user.id),
      taskReminders: overrides(user.id),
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

  // Don't retry a push that was muted or removed while the provider was down.
  const pending = db.prepare(`SELECT q.id,n.kind,n.taskId,n.reminderKey FROM pushQueue q
    JOIN notifications n ON q.noticeId=n.id WHERE n.userId=?`)
  const discard = db.prepare('DELETE FROM pushQueue WHERE id=?')
  function prune(user, prefs) {
    const custom = overrides(user)
    for (const job of pending.all(user)) {
      const schedule = custom[job.taskId] ?? prefs.reminderMinutes
      if (prefs.channel !== 'push' || prefs.mutedKinds.includes(job.kind)
          || (job.reminderKey && (!prefs.reminders || !schedule.includes(keyOffset(job.reminderKey))))) {
        discard.run(job.id)
      }
    }
  }
  routes.post('/preferences', queued(preferencesSchema, (user, patch) => {
    // Merge inside the write transaction. A queued legacy client only knows
    // language/channel/reminders and must not reset personal navigation.
    const prefs = { ...preferences(user), ...patch }
    const { language, channel, reminders, ...extra } = prefs
    if (demo && channel === 'push') fail(403, 'forbidden')
    extra.reminderMinutes = descending(extra.reminderMinutes)
    db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?,?,?)').run(user, language, channel, +reminders)
    db.prepare('INSERT OR REPLACE INTO accountSettings VALUES(?,?)').run(user, JSON.stringify(extra))
    prune(user, prefs)
  }))
  const reminderSchema = z.strictObject({ taskId: identifier, minutes: offsets.nullable() })
  routes.post('/reminders', queued(reminderSchema, (user, { taskId, minutes }) => {
    if (!db.prepare('SELECT 1 FROM tasks WHERE id=? AND COALESCE(data->>\'deleted\',0)=0').get(taskId)) fail(404, 'not_found')
    if (minutes === null) db.prepare('DELETE FROM taskReminders WHERE userId=? AND taskId=?').run(user, taskId)
    else db.prepare('INSERT OR REPLACE INTO taskReminders VALUES(?,?,?)')
      .run(user, taskId, JSON.stringify(descending(minutes)))
    prune(user, preferences(user))
  }))
  const pinSchema = z.strictObject({ taskId: identifier, pinned: z.boolean() })
  routes.post('/pins', queued(pinSchema, (user, { taskId, pinned }) => {
    if (!db.prepare('SELECT 1 FROM tasks WHERE id=? AND COALESCE(data->>\'deleted\',0)=0').get(taskId)) fail(404, 'not_found')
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
    if (prefs.channel === 'off' || prefs.mutedKinds.includes(kind)) return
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
      if (task.deleted) { supersede.run(user.id, task.id); continue }
      const watches = task.globalPin || !!pinned.get(user.id, task.id)
      if (before && (task.status !== 'open' || user.id === actorId || before.date !== task.date || before.time !== task.time ||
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

  function reminders(now) {
    let added = false
    const zone = timeZone()
    const toInstant = studioClock(zone)
    const users = allUsers().filter(user => user.active).map(user => ({
      user, prefs: preferences(user.id), custom: overrides(user.id),
    })).filter(({ prefs }) => prefs.reminders && prefs.channel !== 'off')
    for (const task of allTasks()) {
      if (task.status !== 'open') continue
      const start = toInstant(task)
      const remaining = start - now
      if (!(remaining > -minute && remaining <= maxOffset * minute)) continue
      for (const { user, prefs, custom } of users) {
        const schedule = custom[task.id] ?? prefs.reminderMinutes
        // Offsets are unique and descending. After a server outage only the
        // latest due time is still relevant. Zero has its own one-minute slot.
        const offset = remaining <= 0 ? schedule.find(value => value === 0)
          : schedule.findLast(value => value * minute >= remaining)
        if (offset === undefined) continue
        const due = start - offset * minute
        if (now - due >= minute && Date.parse(task.createdAt) > due) continue
        const watches = !!custom[task.id] || task.globalPin || !!pinned.get(user.id, task.id)
        const kind = reminderKind(task, user, watches)
        if (!kind) continue
        const key = reminderKey(zone, start, offset)
        const deadline = offset === 0 ? start + minute : start
        if (notify(user, task, kind, prefs, now, key, deadline)) added = true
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
