import { z } from 'zod'
import { fail } from './errors.js'

const media = ['photo', 'video']
export const required = ['title', 'date', 'time', 'location', 'customer', 'contact']
const day = z.union([z.literal(''), z.iso.date()])
const clock = z.union([z.literal(''), z.iso.time({ precision: -1 })])
export const fields = z.strictObject({
  title: z.string().trim().max(200),
  date: day,
  time: clock,
  endDate: day.optional(),
  endTime: clock.optional(), // Legacy queued requests only. Moved to notes by normalize().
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
  shortTitle: z.string().trim().max(180).optional(),
  kind: z.enum(['report', 'documents']).optional(),
  archive: archive.optional(),
  archives: z.array(archive).transform(values => values.filter(Boolean)).optional(),
  classId: z.union([z.literal(''), z.uuid().toLowerCase()]).optional(),
  globalPin: z.boolean().optional(),
  clarified: z.boolean(),
  cover: z.enum(['', 'campus', 'stage', 'lecture', 'sport', 'studio', 'conference'])
})
export const create = editable.extend({
  clarified: editable.shape.clarified.default(false),
  cover: editable.shape.cover.default('')
})
const assignment = z.int().positive().nullable()
const team = z.array(z.int().positive()).refine(ids => new Set(ids).size === ids.length)
export const patch = editable.extend({
  status: z.enum(['open', 'done', 'cancelled']),
  deleted: z.boolean(),
  photoId: assignment,
  videoId: assignment,
  photoIds: team,
  videoIds: team,
  comment: z.string().trim().min(1).max(5000)
}).partial().extend({ updatedAt: z.iso.datetime() })

export const claim = z.strictObject({ role: z.enum(media), take: z.boolean() })
export const request = z.strictObject({
  text: z.string().trim().min(1).max(5000),
  submittedAt: z.iso.datetime({ offset: true })
    .refine(timestamp => Date.parse(timestamp) <= Date.now() + 5 * 60000).optional()
})

export function normalize({ kind, cover, archive, archives, endTime, ...data }) {
  // Retain a manually entered time from an old installation without rewriting
  // its source description, or duplicating a range already in the letter.
  if (endTime && !data.notes?.includes(endTime)) {
    data.notes = [data.notes, 'Окончание в ' + endTime].filter(Boolean).join('\n')
  }
  // Read earlier single-link rows and receipts without modifying their history.
  if (data.status === 'processing') data.status = 'open'
  if (data.cancelledFrom === 'processing') delete data.cancelledFrom
  if (data.date && data.date === data.endDate) data.endDate = ''
  const links = archives ?? (archive ? [archive] : [])
  return {
    endDate: '', classId: '', globalPin: false, ...data,
    archives: links, archive: links[0] || ''
  }
}

export function validateRange({ date, endDate }) {
  if (date && endDate && endDate < date) fail(400, 'invalid')
}

export function applyEdits(before, { comment, ...edits }, users, actor) {
  // A deleted record can only be restored with its latest revision.
  if (before.deleted && edits.deleted !== false) fail(404, 'not_found')
  if (edits.deleted !== undefined && (comment || Object.keys(edits).length !== 2)) fail(400, 'invalid')
  const after = { ...before, ...edits }
  if(after.status === 'cancelled' && before.status !== 'cancelled') {
    after.cancelledFrom = before.photoId || before.videoId ? 'busy' : 'free'
  } else if (after.status !== 'cancelled') delete after.cancelledFrom
  if (edits.archive !== undefined && edits.archives === undefined) {
    after.archives = [edits.archive, ...before.archives.slice(1)].filter(Boolean)
  }
  validateRange(after)
  const byId = new Map(users.map(user => [user.id, user]))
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
      const owner = byId.get(id)
      if (owner?.active) {
        if (!owner[role] && !actor.director && actor.id !== id && !before[key].includes(id)) fail(400, 'invalid')
        return true
      }
      if (!before[key].includes(id)) fail(400, 'invalid')
      return after.status !== 'open'
    })
  }
  if (after.status === 'done' && !after.photoIds.length && !after.videoIds.length) {
    fail(400, 'invalid')
  }
  return after
}

export function applyClaim(task, { role, take }, actor) {
  if (task.deleted) fail(404, 'not_found')
  if (!task[role]) fail(403, 'forbidden')
  if (task.status !== 'open') fail(409, 'conflict')
  const key = role + 'Ids'
  const ids = task[key]
  if (take && ids.includes(actor.id)) fail(409, 'taken')
  if (!take && !ids.includes(actor.id)) fail(403, 'forbidden')
  return { ...task, [key]: take ? [...ids, actor.id] : ids.filter(id => id !== actor.id) }
}

export function enrich(input) {
  const values = normalize(input)
  const missing = required.filter(key => !values[key])
  if (!values.photo && !values.video) missing.push('media')
  const photoIds = values.photoIds ?? [values.photoId].filter(Boolean)
  const videoIds = values.videoIds ?? [values.videoId].filter(Boolean)
  return { ...values, missing, photoIds, videoIds, photoId: photoIds[0] ?? null, videoId: videoIds[0] ?? null }
}
