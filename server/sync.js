import { randomUUID } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { z } from 'zod'
import { digest, fail } from './security.js'
import { atomic } from './storage.js'

const uuid = z.uuid()

// A retry is scoped to one studio, authenticated account (or public intake),
// route and validated payload. A UUID alone never authorizes a staff action.
export function createSync(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS studio (
      id INTEGER PRIMARY KEY CHECK(id=1), uuid TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS receipts (
      key TEXT PRIMARY KEY, actor INTEGER REFERENCES users(id),
      fingerprint TEXT NOT NULL, response BLOB NOT NULL
    ) STRICT;
  `)
  db.prepare('INSERT OR IGNORE INTO studio VALUES(1,?)').run(randomUUID())
  const studioId = db.prepare('SELECT uuid FROM studio').get().uuid
  const lookup = db.prepare('SELECT actor,fingerprint,response FROM receipts WHERE key=?')
  const insert = db.prepare('INSERT INTO receipts(key,actor,fingerprint,response) VALUES(?,?,?,?)')

  function requireStudio(req, _res, next) {
    const expected = req.get('X-Kadr-Studio')
    if (expected !== undefined && expected !== studioId) fail(403, 'forbidden')
    next()
  }

  function requireActor(req, _res, next) {
    const expected = req.get('X-Kadr-Actor')
    if (expected !== undefined && expected !== String(req.user.id)) fail(403, 'forbidden')
    next()
  }

  function mutation(req, res, payload, actor = req.user.id) {
    const header = req.get('Idempotency-Key')
    if (header === undefined) return { previous: () => null, run: write => atomic(db, write) }
    const key = uuid.parse(header).toLowerCase()
    // Validated bodies have only scalar fields and ordered arrays of IDs.
    const fields = Object.keys(payload).sort().map(name => [name, payload[name]])
    const fingerprint = digest(JSON.stringify([req.originalUrl.split('?')[0], fields]))
    function previous() {
      const receipt = lookup.get(key)
      if (!receipt) return null
      if (receipt.actor !== actor) fail(403, 'forbidden')
      if (receipt.fingerprint !== fingerprint) fail(409, 'conflict')
      res.locals.replayed = true
      return JSON.parse(inflateRawSync(receipt.response, { maxOutputLength: 128 * 1024 }).toString('utf8'))
    }

    function run(write) {
      // Recheck inside the same transaction as the mutation, even if another
      // intake finished while this request was waiting for the local parser.
      return atomic(db, () => {
        const replay = previous()
        if (replay) return replay
        const result = write()
        // Keep the original revision for chained offline changes. Re-reading
        // the current task could silently bypass an intervening staff edit.
        const compressed = deflateRawSync(JSON.stringify(result), { level: 1 })
        insert.run(key, actor, fingerprint, compressed)
        return result
      })
    }
    return { previous, run }
  }

  return { studioId, requireStudio, requireActor, mutation }
}
