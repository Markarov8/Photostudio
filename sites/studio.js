// The private Site owner is the only login. Team members are scheduling profiles.
import { z } from 'zod'
import { fail } from '../shared/errors.js'
import { readRequest } from '../shared/parse-request.js'
import { applyClaim, applyEdits, claim, create, enrich, fields, patch, request, validateRange } from '../shared/tasks.js'
import { category, details, identifier, labels } from '../shared/catalog.js'
import { defaults, preferencesSchema, offsets } from '../shared/preferences.js'
import { reminderKind, studioClock } from '../server/notify-rules.js'

const member = z.strictObject({
  name: z.string().trim().min(1).max(80),
  login: z.string().trim().toLowerCase().regex(/^[a-z0-9._@-]{3,80}$/),
  director: z.boolean(), photo: z.boolean(), video: z.boolean(), active: z.boolean(),
})
const positive = z.int().positive()
const zone = 'Europe/Moscow'
const toInstant = studioClock(zone)
const newest = (a,b) => b - a
const available = task => task && !task.deleted

export function initial() {
  return {
    studioId: crypto.randomUUID(), timeZone: zone, allowRequests: false,
    users: [{ id: 1, name: 'Директор', login: 'director', director: true, active: true, photo: false, video: false }],
    classes: [], roleNames: { director: '', photo: '', video: '' },
    preferences: { ...defaults }, taskReminders: {}, pins: [], notifications: [],
    seen: {}, nextTask: 1, nextNotice: 1,
  }
}

export function view(s, tasks, revision, intake, delta) {
  const { studioId, allowRequests, timeZone, classes, roleNames, users, preferences, pins, notifications, taskReminders } = s
  const base = { hosted: true, demo: false, studioId, revision, timeZone, allowRequests, me: null }
  if (intake) return base
  const active = new Set(delta ? s.visibleRefs : tasks.map(a => a.id))
  return { ...base, me: users[0], classes, roleNames, users, preferences, taskReminders, tasks, ...(delta && { delta }),
    pins: pins.filter(id => active.has(id)), notifications: notifications.filter(n => active.has(n.taskId)),
    sessionExpiresAt: Date.now() + 86400000, pushEnabled: false, vapidKey: '' }
}

function notice(s, task, kind, now) {
  if (s.preferences.channel === 'off' || s.preferences.mutedKinds.includes(kind)) return
  s.notifications.unshift({ id: s.nextNotice++, taskId: task.id, createdAt: new Date(now).toISOString(), kind, read: false })
  s.notifications.length = Math.min(150, s.notifications.length)
}

// No background poll or external job. Return the next due timestamp so idle
// tabs do not need to fetch and parse every task every 15 seconds.
export function reminders(s, tasks, now = Date.now()) {
  const p = s.preferences
  let next = 0
  if (!p.reminders || p.channel === 'off') return next
  for (const task of tasks) {
    if (!available(task) || task.status !== 'open' || !task.date || !task.time) continue
    const custom = s.taskReminders[task.id]
    const kind = reminderKind(task, s.users[0], !!custom || task.globalPin || s.pins.includes(task.id))
    if (!kind || p.mutedKinds.includes(kind)) continue
    const start = toInstant(task)
    if (!Number.isFinite(start) || now >= start + 60000) continue
    let recent
    for (const offset of custom ?? p.reminderMinutes) {
      const due = start - offset * 60000
      if (due > now) {
        next = next ? Math.min(next, due) : due
      } else if ((offset === 0 || start > now) && (recent === undefined || recent < due)) recent = due
    }
    if (recent === undefined || (now - recent >= 60000 && Date.parse(task.createdAt) > recent)) continue
    if (s.seen[task.id] === recent) continue
    s.seen[task.id] = recent
    notice(s, task, kind, now)
  }
  return next
}

export function parse(input) {
  const { text, submittedAt } = request.parse(input)
  return fields.parse(readRequest(text, submittedAt ? new Date(submittedAt) : new Date(), zone).finish())
}

export function change(path, body, s, tasks, updated, now = Date.now()) {
  const [action, rawId, step, ...extra] = path.split('/')
  if (extra.length || (step !== undefined && (action !== 'tasks' || step !== 'claim')) ||
      (rawId !== undefined && !['tasks','users','classes'].includes(action))) fail(404, 'not_found')
  const owner = s.users[0]
  const at = new Date(now).toISOString()
  function taskById(id, allowDeleted = false) {
    const task = tasks.find(t => t.id === id)
    if (!task || (task.deleted && !allowDeleted)) fail(404, 'not_found')
    return task
  }
  function save(before, values, comment) {
    if (values.classId && !s.classes.some(c => c.id === values.classId)) fail(400, 'invalid')
    validateRange(values)
    const updatedAt = before ? new Date(Math.max(now, Date.parse(before.updatedAt) + 1)).toISOString() : at
    const result = enrich({ ...values, updatedAt })
    if (comment) result.comments = [...before.comments, { authorId: owner.id, at: updatedAt, text: comment }]
    if (before) tasks[tasks.indexOf(before)] = result
    else tasks.unshift(result)
    updated.push(result)
    return result
  }
  if (action === 'request' || (action === 'tasks' && rawId === undefined)) {
    const intake = action === 'request'
    if (intake && !s.allowRequests) fail(403, 'forbidden')
    const values = create.parse(intake ? parse(body) : body)
    const result = save(null, { ...values, id: s.nextTask++, comments: [], status: 'open',
      createdAt: at, createdBy: intake ? null : owner.id, source: intake ? 'request' : 'staff' })
    if (!intake) return result
    notice(s, result, 'new', now)
    return { id: result.id }
  }
  if (action === 'tasks') {
    const task = taskById(positive.parse(Number(rawId)), true)
    if (step === 'claim') return save(task, applyClaim(task, claim.parse(body), owner))
    const edits = patch.parse(body)
    if (edits.updatedAt !== task.updatedAt) fail(409, 'conflict')
    return save(task, applyEdits(task, edits, s.users, owner), edits.comment)
  }
  if (action === 'users') {
    const fields = member.parse(body)
    const prior = rawId === undefined ? null : s.users.find(u => u.id === positive.parse(Number(rawId)))
    if (!prior && rawId !== undefined) fail(404, 'not_found')
    if (s.users.some(u => u.id !== prior?.id && u.login === fields.login)) fail(409, 'duplicate')
    if (prior === owner && (!fields.director || !fields.active)) fail(400, 'invalid')
    if (!prior) s.users.push({ ...fields, id: s.users.length + 1 })
    else {
      Object.assign(prior, fields)
      if (!fields.active) for (const a of tasks) {
        if (a.status !== 'open' || a.deleted || ![...a.photoIds,...a.videoIds].includes(prior.id)) continue
        save(a, { ...a, photoIds: a.photoIds.filter(id => id !== prior.id), videoIds: a.videoIds.filter(id => id !== prior.id) })
      }
    }
    return prior || s.users.at(-1)
  }
  if (action === 'classes') {
    if (rawId === undefined) {
      const value = category.parse(body)
      if (s.classes.some(c => c.id === value.id)) fail(409, 'duplicate')
      s.classes.push(value)
      return value
    }
    const value = s.classes.find(c => c.id === identifier.parse(rawId))
    if (!value) fail(404, 'not_found')
    return Object.assign(value, details.parse(body))
  }
  if (action === 'roles') return s.roleNames = labels.parse(body)
  if (action === 'preferences') {
    const prefs = preferencesSchema.parse(body)
    if (prefs.channel === 'push') fail(400, 'invalid')
    if (prefs.reminderMinutes) prefs.reminderMinutes.sort(newest)
    Object.assign(s.preferences, prefs)
  } else if (action === 'reminders') {
    const { taskId, minutes } = z.strictObject({ taskId: positive, minutes: offsets.nullable() }).parse(body)
    taskById(taskId)
    if (minutes === null) delete s.taskReminders[taskId]
    else s.taskReminders[taskId] = minutes.sort(newest)
  } else if (action === 'pins') {
    const { taskId, pinned } = z.strictObject({ taskId: positive, pinned: z.boolean() }).parse(body)
    taskById(taskId)
    s.pins = s.pins.filter(id => id !== taskId)
    if (pinned) s.pins.unshift(taskId)
  } else if (action === 'read') {
    const { id, throughId } = z.strictObject({ id: positive.optional(), throughId: z.int().nonnegative().optional() }).parse(body)
    if (id && throughId !== undefined) fail(400, 'invalid')
    for (const n of s.notifications) if (id ? n.id === id : throughId === undefined || n.id <= throughId) n.read = true
  } else if (action === 'intake') {
    s.allowRequests = z.strictObject({ allowRequests: z.boolean() }).parse(body).allowRequests
  } else fail(404, 'not_found')
  return { ok: true }
}
