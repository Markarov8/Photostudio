import { digest } from './security.js'

// Only the current set of shared cards is kept in memory. Previous versions
// retain IDs and timestamps, never old content, users, sessions or private feeds.
// A session-bound validator must match before we can omit unchanged cards.
export function taskSnapshots(db, allTasks, revision) {
  const versions = []
  const changes = db.prepare('SELECT total_changes() AS n')
  const external = db.prepare('PRAGMA data_version')
  const stamp = () => revision() + ':' + external.get().data_version + ':' + changes.get().n
  const token = (version, session) => digest(version + ':' + session)
  let current
  return function stateTasks(req) {
    const key = stamp()
    const session = req.sessionId
    const revision = token(key, session)
    if (req.get('X-Studio-Revision') === revision) return null
    if (key !== current?.key) {
      const tasks = allTasks()
      const index = new Map(tasks.map(t => [t.id, t.updatedAt]))
      current = { key, index, tasks }
      versions.unshift({ key, index })
      // Bound the optional history independently of the size of the studio.
      versions.length = Math.min(versions.length, 12, Math.max(1, Math.floor(100000 / Math.max(1, tasks.length))))
    }
    const header = req.get('X-Studio-Tasks') || ''
    if (header.length <= 2048 && /^[a-f0-9]{64}(?:,[1-9]\d{0,15})*$/.test(header)) {
      const [from, ...changed] = header.split(',')
      const base = versions.find(v => token(v.key, session) === from)
      if (base) {
        // A writer may have applied a receipt locally, including an old replay.
        // Include its affected IDs even if the two server snapshots agree.
        const forced = new Set(changed.map(Number))
        const tasks = current.tasks.filter(t => forced.has(t.id) || base.index.get(t.id) !== t.updatedAt)
        const removed = Array.from(new Set([...base.index.keys(), ...forced])).filter(id => !current.index.has(id))
        return { revision, tasks, delta: { from, removed, total: current.tasks.length } }
      }
    }
    return { revision, tasks: current.tasks }
  }
}
