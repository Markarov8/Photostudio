import { z } from 'zod'

export const maxOffset = 365 * 24 * 60
const pages = ['board', 'mine', 'calendar', 'history', 'team']
const kinds = ['new', 'changed', 'rescheduled', 'comment', 'assigned', 'unassigned', 'claimed',
  'available', 'covered', 'cancelled', 'reminder', 'unclaimed']
const unique = values => new Set(values).size === values.length
export const offsets = z.array(z.int().min(0).max(maxOffset)).max(32).refine(unique)
export const defaults = {
  language: 'ru', channel: 'inapp', reminders: true,
  home: 'board', order: pages, mutedKinds: [], reminderMinutes: [1440, 60],
}
export const preferencesSchema = z.strictObject({
  language: z.enum(['ru', 'en']),
  channel: z.enum(['inapp', 'push', 'off']),
  reminders: z.boolean(),
  reminderMinutes: offsets,
  mutedKinds: z.array(z.enum(kinds)).max(kinds.length).refine(unique),
  home: z.enum(pages),
  order: z.array(z.enum(pages)).length(pages.length).refine(unique),
}).partial().refine(input => Object.keys(input).length > 0)
