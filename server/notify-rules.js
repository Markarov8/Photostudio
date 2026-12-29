const roles = ['photo', 'video']
// One person covers a role. A second member can join, gets reminders and
// keeps that role covered even if the first member leaves.
const members = (task, role) => task[role + 'Ids'] ?? (task[role + 'Id'] ? [task[role + 'Id']] : [])
const available = (task, role) => task.status === 'open' && task[role] && members(task, role).length === 0
const mine = (task, role, user) => members(task, role).includes(user.id)
function teamChanged(before, task, role) {
  const left = members(before, role)
  const right = members(task, role)
  return left.length !== right.length || left.some(id => !right.includes(id))
}
const canCover = (task, user) => roles.some(role => available(task, role) && user[role])
const covered = task => task.status === 'open' && (task.photo || task.video)
  && !roles.some(role => available(task, role))

// Choose one most pertinent reason, even for people who have both skills.
export function changeKind(before, task, user, pinned) {
  const assigned = roles.some(role => mine(task, role, user))
  if (!before) {
    if (task.status !== 'open') return
    if (assigned) return 'assigned'
    if (user.director || pinned || canCover(task, user)) return 'new'
    return
  }
  const watched = assigned || pinned || user.director || user.id === task.createdBy ||
    roles.some(role => mine(before, role, user))
  if (task.status === 'cancelled') {
    if (before.status !== 'cancelled' && watched) return 'cancelled'
    return
  }
  if (roles.some(role => mine(task, role, user) && !mine(before, role, user))) return 'assigned'
  if (roles.some(role => mine(before, role, user) && !mine(task, role, user))) return 'unassigned'
  if (roles.some(role => available(task, role) && !available(before, role) && (user.director || user[role]))) {
    return 'available'
  }
  if (user.director && covered(task) && !covered(before)) return 'covered'
  const audience = watched || canCover(task, user)
  if (audience && ['date', 'time', 'endDate', 'endTime'].some(key => task[key] !== before[key])) return 'rescheduled'
  if (watched && (task.comments?.length ?? 0) > (before.comments?.length ?? 0)) return 'comment'
  if (watched && roles.some(role => teamChanged(before, task, role))) return 'claimed'
  const details = ['title', 'location', 'photo', 'video', 'status', 'classId', 'clarified', 'cover', 'globalPin']
  if (audience && details.some(key => task[key] !== before[key])) return 'changed'
  if (watched && ['contact', 'customer', 'archive', 'notes'].some(key => task[key] !== before[key])) return 'changed'
  if (watched && JSON.stringify(task.archives) !== JSON.stringify(before.archives)) return 'changed'
}

export function reminderKind(task, user, pinned) {
  if (canCover(task, user) || (user.director && !covered(task))) return 'unclaimed'
  if (pinned || roles.some(role => mine(task, role, user))) return 'reminder'
}

// Resolve the studio's wall time against its IANA zone, not the server's.
export function studioClock(timeZone) {
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  return task => {
    if (!task.date || !task.time) return NaN
    const wall = Date.parse(task.date + 'T' + task.time + 'Z')
    if (!Number.isFinite(wall)) return NaN
    let instant = wall
    for (let i = 0; i < 3; i++) {
      const { year, month, day, hour, minute } = Object.fromEntries(
        clock.formatToParts(instant).map(part => [part.type, part.value]),
      )
      const shown = Date.parse(year.padStart(4, '0') + '-' + month + '-' + day + 'T' + hour + ':' + minute + 'Z')
      if (!Number.isFinite(shown)) return NaN
      if (shown === wall) return instant
      instant += wall - shown
    }
    // A skipped local hour in spring has no exact match.
    return NaN
  }
}
