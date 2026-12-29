import { generateRequestDetails, generateVAPIDKeys, sendNotification } from 'web-push'
import { fail } from './security.js'
import { pushSubscription } from './notify-validation.js'

const HOUR = 3600000
const BATCH_SIZE = 8

// Each subscription belongs to a single browser session. Logging out, resetting
// a password or restoring a backup invalidates the device and pending jobs.
export function createPush({ db, demo, send = sendNotification }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vapid (
      id INTEGER PRIMARY KEY CHECK(id=1), publicKey TEXT NOT NULL, privateKey TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS pushDevices (
      sessionId TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      keys TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS pushQueue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sessionId TEXT NOT NULL REFERENCES pushDevices(sessionId) ON DELETE CASCADE,
      noticeId INTEGER NOT NULL REFERENCES notifications(id),
      due INTEGER NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS push_due ON pushQueue(due);
  `)
  const selectKeys = db.prepare('SELECT publicKey, privateKey FROM vapid')
  if (!demo && !selectKeys.get()) {
    const { publicKey, privateKey } = generateVAPIDKeys()
    db.prepare('INSERT OR IGNORE INTO vapid VALUES(1,?,?)').run(publicKey, privateKey)
  }
  const vapidDetails = { ...selectKeys.get(), subject: process.env.VAPID_SUBJECT || 'mailto:admin@example.org' }
  const hasDevice = db.prepare('SELECT 1 FROM pushDevices WHERE sessionId=?')
  const unregister = db.prepare('DELETE FROM pushDevices WHERE sessionId=? AND endpoint=?')
  const enqueue = db.prepare(`
    INSERT INTO pushQueue(sessionId,noticeId,due,expires)
    SELECT s.id,?,?,? FROM sessions s JOIN pushDevices d ON d.sessionId=s.id
    WHERE s.userId=? AND s.expires>?
  `)

  function subscribe(sessionId, raw) {
    if (demo) fail(403, 'forbidden')
    const sub = pushSubscription.parse(raw)
    try {
      // Validate the device keys with the same library used for delivery.
      generateRequestDetails(sub, '{}', { vapidDetails })
    } catch {
      fail(400, 'invalid')
    }
    const keys = JSON.stringify(sub.keys)
    if (db.prepare('SELECT 1 FROM pushDevices WHERE sessionId=? AND endpoint=? AND keys=?')
      .get(sessionId, sub.endpoint, keys)) return
    db.prepare('INSERT OR REPLACE INTO pushDevices(sessionId, endpoint, keys) VALUES(?,?,?)')
      .run(sessionId, sub.endpoint, keys)
  }

  function unsubscribe(sessionId, endpoint) {
    if (endpoint) unregister.run(sessionId, endpoint)
    else db.prepare('DELETE FROM pushDevices WHERE sessionId=?').run(sessionId)
  }

  function queue(noticeId, userId, now, deadline = Infinity) {
    if (!demo) enqueue.run(noticeId, now, Math.min(now + HOUR, deadline), userId, now)
  }

  // Never send a stale alert when the state has changed during an outage.
  const due = db.prepare(`
    SELECT q.id,q.attempts,q.expires,d.sessionId,d.endpoint,d.keys,n.taskId,n.kind,p.language,
      (EXISTS(SELECT 1 FROM pins WHERE userId=n.userId AND taskId=n.taskId) OR
        EXISTS(SELECT 1 FROM tasks WHERE id=n.taskId AND json_extract(data, '$.globalPin')=1)) AS pinned,
      n.reminderKey
    FROM pushQueue q JOIN pushDevices d ON q.sessionId=d.sessionId
      JOIN sessions s ON s.id=d.sessionId
      JOIN notifications n ON n.id=q.noticeId AND n.userId=s.userId
      JOIN users u ON n.userId=u.id
      JOIN preferences p ON n.userId=p.userId
    WHERE q.due<=? AND q.expires>? AND s.expires>? AND u.active=1 AND n.read=0
      AND p.channel='push' AND (n.reminderKey IS NULL OR p.reminders=1)
    ORDER BY q.id LIMIT ?
  `)
  const done = db.prepare('DELETE FROM pushQueue WHERE id=?')
  const retry = db.prepare('UPDATE pushQueue SET attempts=attempts+1,due=? WHERE id=?')
  async function deliver(job, now) {
    const subscription = { endpoint: job.endpoint, keys: JSON.parse(job.keys) }
    // A lock screen should never show the customer's text, name or contacts.
    const payload = JSON.stringify({
      taskId: job.taskId, kind: job.kind, language: job.language, pinned: !!job.pinned,
      atStart: job.reminderKey?.endsWith(':0') || undefined,
    })
    try {
      await send(subscription, payload, {
        vapidDetails, TTL: Math.ceil((job.expires - now) / 1000),
        timeout: 8000, urgency: 'high', topic: 'task-' + job.taskId,
      })
    } catch (error) {
      if ([404, 410].includes(error.statusCode)) {
        unregister.run(job.sessionId, job.endpoint)
        return
      }
      // Never log the full exception, which can contain a bearer URL.
      console.warn('Push delivery failed', error.statusCode || 'transport')
      const delay = [60000, 300000, 900000][job.attempts]
      if (delay && now + delay < job.expires) {
        retry.run(now + delay, job.id)
        return
      }
    }
    done.run(job.id)
  }

  let pending, requested
  async function flush() {
    // Recheck the cutoff after each batch, including tasks added while a
    // previous batch was awaiting the provider. Run one dispatcher at a time.
    while (requested !== undefined) {
      const now = requested
      requested = undefined
      db.prepare('DELETE FROM pushQueue WHERE expires<=?').run(now)
      const jobs = due.all(now, now, now, BATCH_SIZE)
      if (jobs.length === BATCH_SIZE) requested = now
      await Promise.all(jobs.map(job => deliver(job, now)))
    }
  }

  return {
    key: demo ? '' : vapidDetails.publicKey,
    hasDevice: sessionId => !demo && !!sessionId && !!hasDevice.get(sessionId),
    subscribe, unsubscribe, queue,
    flush(now) {
      if (demo) return
      requested = now
      if (!pending) pending = flush().finally(() => { pending = undefined })
      return pending
    },
    pending: () => pending,
  }
}
