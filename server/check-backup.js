import { DatabaseSync } from 'node:sqlite'
import { join, resolve, dirname } from 'node:path'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { createApp } from './app.js'
import { createBackupManager, checkDatabase, dbFile, restoreDatabase } from './storage.js'
import { randomToken, digest } from './security.js'

// Read the live database with SQLite's online backup API. Run the new code only
// against the disposable restore. No HTTP listener, notifications or model calls.
export async function verifiedBackup(dir, base = process.env.BACKUP_DIR) {
  const target = base ? resolve(base, 'live') : join(dir, 'backups')
  const db = new DatabaseSync(dbFile(dir), { readOnly: true })
  let name
  try {
    if (db.prepare('SELECT demo FROM settings').get()?.demo !== 0) throw Error('Expected production database')
    const manager = createBackupManager({ db, dir: target, audit: () => {}, interval: () => 14 })
    name = await manager.run()
  } finally { db.close() }

  const file = join(target, name)
  const copy = mkdtempSync(join(target, '.restore-test-'))
  try {
    await restoreDatabase(file, copy, digest(randomToken()))
    const test = await createApp({ dir:copy, backupDir:join(copy,'backups'), background:false })
    try {
      if (!test.db.prepare('SELECT 1 FROM users WHERE active=1 AND director=1').get()) throw Error('No active director')
      if (test.db.prepare('SELECT 1 FROM sessions').get()) throw Error('Unexpected restored session')
      const original = new DatabaseSync(file, { readOnly:true })
      try {
        for (const table of ['users','tasks']) {
          const count = 'SELECT count(*) AS n FROM ' + table
          if (test.db.prepare(count).get().n !== original.prepare(count).get().n) throw Error('Row count mismatch')
        }
      } finally { original.close() }
    } finally { await test.close() }
    checkDatabase(dbFile(copy))
    return { file, bytes: statSync(file).size, integrity: 'ok', restore: 'ok' }
  } finally {
    if (dirname(copy) === target && copy.startsWith(join(target, '.restore-test-'))) {
      rmSync(copy, { recursive:true, force:true, maxRetries:5 })
    }
  }
}
