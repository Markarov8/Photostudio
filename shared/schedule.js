import { finishInNotes } from './parse-calendar.js'

// Compare wall-clock minutes in the studio's zone, not the viewer's time zone.
export function studioMinute(zone, now = Date.now()) {
  const values = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(({ type, value }) => [type, value]))
  return values.year + '-' + values.month + '-' + values.day + 'T' + values.hour + ':' + values.minute
}
export function activeStage(task, minute) {
  if (task.date && task.time && task.date + 'T' + task.time <= minute) return 'shooting'
  if ((!task.photo && !task.video) || (task.photo && !task.photoIds.length) || (task.video && !task.videoIds.length)) return 'free'
  return 'busy'
}

function slot(task) {
  if (!task.date || !task.time) return null
  const start = Date.parse(task.date + 'T' + task.time + 'Z') / 60000
  const last = task.endDate || task.date
  const until = finishInNotes(task.notes, task.time)
  const known = !!until || last !== task.date
  const stop = until || (last === task.date ? task.time : '23:59')
  let end = Date.parse(last + 'T' + stop + 'Z') / 60000
  if (end < start) end += 1440
  return { start, end, known }
}
export function collisions(tasks) {
  const byPerson = new Map()
  for (const task of tasks) {
    if (task.status !== 'open' || task.deleted) continue
    const interval = slot(task)
    if (!interval) continue
    for (const person of new Set([...task.photoIds, ...task.videoIds])) {
      if (!byPerson.has(person)) byPerson.set(person, [])
      byPerson.get(person).push({ ...interval, task })
    }
  }
  const conflicts = new Map()
  function record(id, person, other, gap, uncertain) {
    if (!conflicts.has(id)) conflicts.set(id, [])
    conflicts.get(id).push({ person, other, gap, uncertain })
  }
  for (const [person, entries] of byPerson) {
    entries.sort((a, b) => a.start - b.start)
    for (let i = 0; i < entries.length; i++) {
      const current = entries[i]
      for (let j = i + 1; j < entries.length; j++) {
        const next = entries[j]
        const gap = next.start === current.start ? -1 : next.start - current.end
        if (gap >= 30) break
        record(current.task.id, person, next.task.id, gap, !current.known && next.start !== current.start)
        record(next.task.id, person, current.task.id, gap, !current.known && next.start !== current.start)
      }
    }
  }
  return conflicts
}
