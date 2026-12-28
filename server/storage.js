import { DatabaseSync, backup } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fail } from './security.js'

export const DAY = 86400000
export const dbFile = dir => join(dir, 'studio.sqlite')
const snapshotName = /^studio-\d{13}-[\da-f-]{36}\.sqlite$/

export function dataPath(demo) {
  return resolve(process.env.DATA_DIR || 'data', demo ? 'demo' : 'live')
}

function reserveFile(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  closeSync(openSync(dbFile(dir), 'wx', 0o600))
}

export function checkDatabase(file) {
  const snapshot = new DatabaseSync(file, { readOnly: true })
  try {
    if (snapshot.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        snapshot.prepare('PRAGMA foreign_key_check').get() ||
        ![1, 2].includes(snapshot.prepare('PRAGMA user_version').get().user_version)) {
      throw new Error('Invalid database')
    }
  } finally {
    snapshot.close()
  }
}

export function createBackupManager({ db, dir, audit, interval }) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  let running
  let lastError = null

  function list() {
    return readdirSync(dir).filter(name => snapshotName.test(name)).sort().reverse().map(name => ({
      name, size: statSync(join(dir, name)).size, at: Number(name.split('-')[1])
    }))
  }

  async function create(actor) {
    const name = `studio-${Date.now()}-${randomUUID()}.sqlite`
    const dest = join(dir, name)
    const temp = dest + '.partial'
    try {
      closeSync(openSync(temp, 'wx', 0o600))
      await backup(db, temp)
      // A standalone snapshot must also open on a read-only drive. WAL mode
      // would create sidecar files during integrity checks and recovery.
      const copy = new DatabaseSync(temp)
      try {
        copy.exec('PRAGMA journal_mode=DELETE')
      } finally {
        copy.close()
      }
      checkDatabase(temp)
      chmodSync(temp, 0o400)
      renameSync(temp, dest)
      audit(actor, 'backup', name)
      lastError = null
      return name
    } catch (error) {
      lastError = Date.now()
      audit(actor, 'backup_failed', name)
      throw error
    }
  }

  function run(actor = null) {
    if (running) fail(409, 'busy')
    running = create(actor).finally(() => { running = undefined })
    return running
  }

  async function tick(now = Date.now()) {
    if (running) return
    const latest = list()[0]
    if (!latest || now >= latest.at + interval() * DAY) await run()
  }

  return { list, run, tick, pending: () => running, lastError: () => lastError }
}

export function atomic(db, operation) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = operation()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function initializeDatabase(dir, { demo = false, adminDigest }) {
  // Exclusive file creation prevents an accidental re-install in place.
  reserveFile(dir)
  const db = new DatabaseSync(dbFile(dir))
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA user_version = 1;
    CREATE TABLE settings (
      id INTEGER PRIMARY KEY CHECK(id=1),
      demo INTEGER NOT NULL,
      adminDigest TEXT NOT NULL,
      intervalDays INTEGER NOT NULL DEFAULT 14 CHECK(intervalDays BETWEEN 1 AND 365),
      timeZone TEXT NOT NULL DEFAULT 'Europe/Moscow'
    ) STRICT;
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      login TEXT NOT NULL UNIQUE,
      hash TEXT NOT NULL,
      director INTEGER NOT NULL,
      photo INTEGER NOT NULL,
      video INTEGER NOT NULL,
      active INTEGER NOT NULL,
      fixture INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      userId INTEGER NOT NULL REFERENCES users(id),
      expires INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX sessions_user ON sessions(userId);
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY,
      createdBy INTEGER REFERENCES users(id),
      photoId INTEGER REFERENCES users(id),
      videoId INTEGER REFERENCES users(id),
      data TEXT NOT NULL CHECK(json_valid(data))
    ) STRICT;
    CREATE TABLE audit (
      id INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      actor INTEGER REFERENCES users(id),
      action TEXT NOT NULL,
      detail TEXT NOT NULL
    ) STRICT;
    CREATE TRIGGER protect_tasks BEFORE DELETE ON tasks BEGIN SELECT RAISE(ABORT, 'Protected'); END;
    CREATE TRIGGER protect_users BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT, 'Protected'); END;
    CREATE TRIGGER protect_audit BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'Protected'); END;
    CREATE TRIGGER immutable_audit BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'Protected'); END;
  `)
  db.prepare('INSERT INTO settings (id,demo,adminDigest) VALUES(1,?,?)').run(+demo, adminDigest)
  db.close()
}

export function openDatabase(dir, demo = false) {
  const file = dbFile(dir)
  if (!existsSync(file)) throw new Error('Database missing. Run node server/cli.js init on first install.')
  const db = new DatabaseSync(file)
  try {
    const version = db.prepare('PRAGMA user_version').get().user_version
    if (![1, 2].includes(version) ||
        db.prepare('SELECT demo FROM settings').get()?.demo !== +demo) {
      throw new Error('Wrong database version or mode')
    }
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;')
    if (version === 1) {
      // Preserve first assignees and history when opening an older snapshot.
      atomic(db, () => db.exec(`
        ALTER TABLE tasks ADD COLUMN secondPhoto INTEGER REFERENCES users(id)
          CHECK(secondPhoto IS NULL OR (photoId IS NOT NULL AND secondPhoto != photoId));
        ALTER TABLE tasks ADD COLUMN secondVideo INTEGER REFERENCES users(id)
          CHECK(secondVideo IS NULL OR (videoId IS NOT NULL AND secondVideo != videoId));
        ALTER TABLE settings ADD COLUMN allowRequests INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE settings ADD COLUMN useModel INTEGER NOT NULL DEFAULT 1;
        PRAGMA user_version = 2;
      `))
    }
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function makeAudit(db) {
  const statement = db.prepare('INSERT INTO audit (at,actor,action,detail) VALUES(?,?,?,?)')
  return (actor, action, detail = '') => statement.run(new Date().toISOString(), actor, action, String(detail))
}

export async function restoreDatabase(source, dir, adminDigest) {
  checkDatabase(source)
  const snapshot = new DatabaseSync(source, { readOnly: true })
  try {
    if (snapshot.prepare('SELECT demo FROM settings').get()?.demo !== 0) throw new Error('Cannot restore demo data')
    reserveFile(dir)
    await backup(snapshot, dbFile(dir))
  } finally {
    snapshot.close()
  }
  const database = openDatabase(dir)
  try {
    atomic(database, () => {
      database.exec('DELETE FROM sessions')
      database.prepare('UPDATE settings SET adminDigest=?').run(adminDigest)
      makeAudit(database)(null, 'restore')
    })
  } finally {
    database.close()
  }
  checkDatabase(dbFile(dir))
}
