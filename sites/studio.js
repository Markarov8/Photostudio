// Shared schedule and directory. Every member has their own notification and planning preferences.
import { z } from 'zod'
import { fail } from '../shared/errors.js'
import { readRequest } from '../shared/parse-request.js'
import { applyClaim, applyEdits, claim, create, enrich, fields, patch, request, validateRange } from '../shared/tasks.js'
import { category, details, identifier, labels } from '../shared/catalog.js'
import { defaults, preferencesSchema, offsets } from '../shared/preferences.js'
import { changeKind, reminderKind, studioClock } from '../server/notify-rules.js'

const positive = z.int().positive()
const zone = 'Europe/Moscow'
const toInstant = studioClock(zone)
const newest = (a,b) => b - a
const available = task => task && !task.deleted

function profile() {
  return { cacheKey:btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))),
    preferences: { ...defaults }, taskReminders: {}, pins: [], notifications: [], seen: {}, nextNotice: 1 }
}

export function initial() {
  return {
    studioId: crypto.randomUUID(), timeZone: zone, allowRequests: false,
    users: [{ id: 1, name: 'Директор', login: 'director', director: true, active: true, photo: false, video: false }],
    classes: [], roleNames: { director: '', photo: '', video: '' },
    profiles: { 1: profile() }, nextTask: 1, recent: [], visibleRefs: [], taskCount: 0,
  }
}

export function guest(row) {
  return { hosted: true, demo: false, timeZone: zone, me: null,
    allowRequests: !!row?.allowRequests, studioId: row?.allowRequests ? row.studioId : '' }
}

export function view(s, tasks, revision, session, delta) {
  const { studioId, allowRequests, timeZone, classes, roleNames } = s
  const me = s.users.find(u => u.id === session.userId && u.active)
  if (!me) fail(401, 'unauthorized')
  const { preferences, pins, notifications, taskReminders, cacheKey } = s.profiles[me.id]
  const active = new Set(delta ? s.visibleRefs : tasks.map(a => a.id))
  const users = s.users.map(u => me.director || me.id === u.id ? u : { ...u, login:'' })
  return { hosted:true, demo:false, studioId, revision:session.client + '.' + revision, timeZone, allowRequests,
    me, classes, roleNames, users, cacheKey, preferences, taskReminders, tasks, ...(delta && { delta }),
    pins: pins.filter(id => active.has(id)), notifications: notifications.filter(n => active.has(n.taskId)),
    sessionExpiresAt: session.expires, pushEnabled: false, vapidKey: '' }
}

function notice(p, task, kind, now) {
  if (!kind || p.preferences.channel === 'off' || p.preferences.mutedKinds.includes(kind)) return
  p.notifications.unshift({ id: p.nextNotice++, taskId: task.id, createdAt: new Date(now).toISOString(), kind, read: false })
  p.notifications.length = Math.min(100, p.notifications.length)
}

// Only wake a poll for scheduled reminders when one becomes due.
export function reminders(s, tasks, now = Date.now()) {
  let next = 0
  for (const task of tasks) {
    if (!available(task) || task.status !== 'open' || !task.date || !task.time) continue
    const start = toInstant(task)
    if (!Number.isFinite(start) || now >= start + 60000) continue
    for (const user of s.users) {
      if (!user.active) continue
      const item = s.profiles[user.id]
      const p = item.preferences
      if (!p.reminders || p.channel === 'off') continue
      const custom = item.taskReminders[task.id]
      const kind = reminderKind(task, user, !!custom || task.globalPin || item.pins.includes(task.id))
      if (!kind || p.mutedKinds.includes(kind)) continue
      let recent
      for (const offset of custom ?? p.reminderMinutes) {
        const due = start - offset * 60000
        if (due > now) {
          next = next ? Math.min(next, due) : due
        } else if ((offset === 0 || start > now) && (recent === undefined || recent < due)) recent = due
      }
      if (recent === undefined || (now - recent >= 60000 && Date.parse(task.createdAt) > recent)) continue
      if (item.seen[task.id] === recent) continue
      item.seen[task.id] = recent
      notice(item, task, kind, now)
    }
  }
  return next
}

export function parse(input) {
  const { text, submittedAt } = request.parse(input)
  return fields.parse(readRequest(text, submittedAt ? new Date(submittedAt) : new Date(), zone).finish())
}

export function change(path, body, s, tasks, updated, actor, now = Date.now()) {
  const [action, rawId, step, ...extra] = path.split('/')
  if (extra.length || (step !== undefined && (action !== 'tasks' || step !== 'claim')) ||
      (rawId !== undefined && !['tasks','users','classes'].includes(action))) fail(404, 'not_found')
  if (action !== 'request' && !actor?.active) fail(401, 'unauthorized')
  if (['users','roles','intake'].includes(action) && !actor?.director) fail(403, 'forbidden')
  const personal = actor && s.profiles[actor.id]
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
    if (comment) result.comments = [...before.comments, { authorId: actor.id, at: updatedAt, text: comment }]
    if (before) tasks[tasks.indexOf(before)] = result
    else tasks.unshift(result)
    updated.push(result)
    if (!result.deleted) for (const user of s.users) {
      if (!user.active || user.id === actor?.id) continue
      const item = s.profiles[user.id]
      const kind = changeKind(before, result, user, result.globalPin || item.pins.includes(result.id))
      notice(item, result, kind, now)
    }
    return result
  }
  if (action === 'request' || (action === 'tasks' && rawId === undefined)) {
    const intake = action === 'request'
    if (intake && !s.allowRequests) fail(403, 'forbidden')
    const values = create.parse(intake ? parse(body) : body)
    const result = save(null, { ...values, id: s.nextTask++, comments: [], status: 'open',
      createdAt: at, createdBy: intake ? null : actor.id, source: intake ? 'request' : 'staff' })
    if (!intake) return result
    return { id: result.id }
  }
  if (action === 'tasks') {
    const task = taskById(positive.parse(Number(rawId)), true)
    if (step === 'claim') return save(task, applyClaim(task, claim.parse(body), actor))
    const edits = patch.parse(body)
    if (edits.updatedAt !== task.updatedAt) fail(409, 'conflict')
    return save(task, applyEdits(task, edits, s.users, actor), edits.comment)
  }
  if (action === 'users') {
    const fields = body // validated without credentials by prepareMember()
    const prior = rawId === undefined ? null : s.users.find(u => u.id === positive.parse(Number(rawId)))
    if (!prior && rawId !== undefined) fail(404, 'not_found')
    if (s.users.some(u => u.id !== prior?.id && u.login === fields.login)) fail(409, 'duplicate')
    if (prior === actor && (!fields.director || !fields.active)) fail(400, 'invalid')
    if (!prior) {
      const id = s.users.length + 1
      s.users.push({ ...fields, id })
      s.profiles[id] = profile()
    } else {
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
    Object.assign(personal.preferences, prefs)
  } else if (action === 'reminders') {
    const { taskId, minutes } = z.strictObject({ taskId: positive, minutes: offsets.nullable() }).parse(body)
    taskById(taskId)
    if (minutes === null) delete personal.taskReminders[taskId]
    else personal.taskReminders[taskId] = minutes.sort(newest)
  } else if (action === 'pins') {
    const { taskId, pinned } = z.strictObject({ taskId: positive, pinned: z.boolean() }).parse(body)
    taskById(taskId)
    personal.pins = personal.pins.filter(id => id !== taskId)
    if (pinned) personal.pins.unshift(taskId)
  } else if (action === 'read') {
    const { id, throughId } = z.strictObject({ id: positive.optional(), throughId: z.int().nonnegative().optional() }).parse(body)
    if (id && throughId !== undefined) fail(400, 'invalid')
    for (const n of personal.notifications) if (id ? n.id === id : throughId === undefined || n.id <= throughId) n.read = true
  } else if (action === 'intake') {
    s.allowRequests = z.strictObject({ allowRequests: z.boolean() }).parse(body).allowRequests
  } else fail(404, 'not_found')
  return { ok: true }
}
