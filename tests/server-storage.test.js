import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { statSync, writeFileSync, readdirSync, readFileSync } from 'node:fs'
import { checkDatabase, initializeDatabase, createBackupManager, DAY, dbFile, makeAudit, openDatabase } from '../server/storage.js'
import { server, temporary, install, cli, studioTask } from './server-helper.js'

test('director plus admin secret required, audit avoids sensitive payloads, settings survive restore', async t => {
  const { director, key, password, root, dir, db } = await install(t, true)
  const headers = { 'x-admin-key': key }
  await director('system', undefined, 403)
  await director('system/backup', {}, 403, { 'x-admin-key': 'demo-admin' })
  const info = await director('system', undefined, 200, headers)
  assert.equal(info.intervalDays, 14)
  assert.equal(info.timeZone, 'Europe/Moscow')
  assert.equal(info.backups.length, 1)
  assert.equal(new Date(info.lastBackup).toISOString(), info.lastBackup)
  for (const bad of [{ intervalDays: 0, timeZone: 'UTC' }, { intervalDays: 31, timeZone: 'wrong-zone' },
    { intervalDays: 1, timeZone: 'UTC', dir: '/arbitrary' }]) {
    await director('system', bad, 400, headers)
  }
  await director('system', { intervalDays: 7, timeZone: 'Asia/Irkutsk' }, 200, headers)
  assert.equal((await director('state')).timeZone, 'Asia/Irkutsk')
  const task = await director('tasks', studioTask)
  await director('tasks/' + task.id + '/claim', { role: 'video', take: true }, 403)
  const { name } = await director('system/backup', {}, 200, headers)
  assert.ok(name.endsWith('.sqlite'))
  const status = await director('system', undefined, 200, headers)
  assert.ok(status.audit.some(a => a.action === 'create' && a.detail === String(task.id)))
  assert.ok(status.audit.some(a => a.action === 'admin_failed'))
  assert.ok(status.audit.some(a => a.action === 'backup' && a.actor === 1 && a.detail === name))
  assert.equal(status.backups.length, 2)
  for (const value of [password, key, task.contact, task.customer]) {
    assert.equal(JSON.stringify(status).includes(value), false)
  }
  const file = join(dir, 'backups', name)
  checkDatabase(file)
  const bytes = readFileSync(file)
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o400)
  await director('tasks', { ...studioTask, title: 'After snapshot' })
  assert.equal((await director('state')).tasks.length, 2)
  assert.throws(() => cli(root, 'init'), /Existing database protected/)
  assert.throws(() => cli(root, 'restore', file, root), /Existing database protected/)
  assert.equal((await director('state')).tasks.length, 2)

  const destination = join(root, 'recovered')
  const secrets = cli(root, 'restore', file, destination)
  assert.notEqual(secrets.key, key)
  const recovered = await server(t, { dir: join(destination, 'live') })
  const login = recovered.client()
  assert.equal((await login('state', undefined, 200, { cookie: director.cookie() })).me, null)
  await login('login', { login: 'director', password })
  assert.deepEqual((await login('state')).tasks, [task])
  await login('system', undefined, 403, headers)
  const snapshot = await login('system', undefined, 200, { 'x-admin-key': secrets.key })
  assert.equal(snapshot.intervalDays, 7)
  assert.equal(snapshot.timeZone, 'Asia/Irkutsk')
  assert.ok(snapshot.audit.some(entry => entry.action === 'restore'))
  assert.deepEqual(readFileSync(file), bytes)
  assert.ok(db.isOpen)
})

test('real snapshots verify before publication, scheduler resumes after downtime, protections reject deletion', async t => {
  const root = temporary(t)
  cli(root, 'init')
  const dir = join(root, 'live')
  const db = openDatabase(dir)
  try {
    const snapshots = join(dir, 'backups')
    const manager = createBackupManager({ db, dir: snapshots, audit: makeAudit(db), interval: () => 14 })
    assert.deepEqual(manager.list(), [])
    await manager.tick()
    const first = manager.list()[0]
    await manager.tick(first.at + 14 * DAY - 1)
    assert.equal(manager.list().length, 1)
    const active = manager.tick(first.at + 14 * DAY)
    assert.throws(() => manager.run(), /busy/)
    await active
    assert.equal(manager.list().length, 2)
    await manager.tick(first.at + 56 * DAY)
    assert.equal(manager.list().length, 3)
    for (const file of manager.list()) checkDatabase(join(snapshots, file.name))
    assert.ok(readdirSync(snapshots).every(item => item.endsWith('.sqlite')))

    db.prepare(`INSERT INTO tasks(data) VALUES('{}')`).run()
    for (const table of ['tasks', 'users', 'audit']) {
      assert.throws(() => db.prepare('DELETE FROM ' + table).run(), /Protected/)
    }
    assert.throws(() => db.exec("UPDATE audit SET action='forged'"), /Protected/)
    const bad = join(root, 'bad.sqlite')
    writeFileSync(bad, 'not a snapshot')
    const fresh = join(root, 'fresh')
    assert.throws(() => cli(root, 'restore', bad, fresh))
    assert.throws(() => statSync(dbFile(join(fresh, 'live'))), /ENOENT/)
  } finally {
    db.close()
  }
})

test('CLI resets the director account and invalidates existing keys and devices', async t => {
  const { root, director, password, key } = await install(t)
  const reset = cli(root, 'reset', 'director')
  assert.notEqual(reset.password, password)
  assert.notEqual(reset.key, key)
  assert.equal((await director('state')).me, null)
  await director('login', { login: 'director', password }, 401)
  await director('login', { login: 'director', password: reset.password })
  await director('system', undefined, 403, { 'x-admin-key': key })
  await director('system', undefined, 200, { 'x-admin-key': reset.key })
})

test('admin controls free-text intake and availability of the local model', async t => {
  const prior = process.env.OLLAMA_MODEL
  t.after(() => {
    if (prior === undefined) delete process.env.OLLAMA_MODEL
    else process.env.OLLAMA_MODEL = prior
  })
  delete process.env.OLLAMA_MODEL
  const { director, key, client } = await install(t)
  const guest = client()
  const headers = { 'x-admin-key': key }
  const base = { intervalDays: 14, timeZone: 'UTC' }
  const config = () => director('system', undefined, 200, headers)
  assert.equal((await config()).allowRequests, true)
  assert.equal((await config()).modelAvailable, false)
  assert.equal((await config()).useModel, false)
  await director('system', { ...base, useModel: true }, 400, headers)
  await director('system', { ...base, allowRequests: false }, 200, headers)
  assert.equal((await guest('state')).allowRequests, false)
  await guest('request', { text: 'Фото' }, 403)
  assert.deepEqual((await director('state')).tasks, [])
  assert.equal((await director('parse', { text: 'Фото' })).photo, true)
  process.env.OLLAMA_MODEL = 'local-test'
  assert.equal((await config()).modelAvailable, true)
  assert.equal((await config()).useModel, true)
  await director('system', { ...base, allowRequests: true, useModel: false }, 200, headers)
  assert.equal((await config()).useModel, false)
  await guest('request', { text: 'Фото' })
  assert.equal((await director('state')).tasks.length, 1)
})

test('opening an older database preserves single assignments and the audit log', async t => {
  const dir = temporary(t)
  // initializeDatabase creates the v1 baseline. Insert a historical assignment
  // before the migration normally run by openDatabase at startup.
  initializeDatabase(dir, { adminDigest: 'a'.repeat(64) })
  const legacy = new DatabaseSync(dbFile(dir))
  legacy.exec(`
    INSERT INTO users (name,login,hash,director,photo,video,active) VALUES ('Pilot','pilot','test',1,1,1,1);
    INSERT INTO tasks (createdBy,photoId,videoId,data) VALUES (1,1,1,'{"title":"History","status":"done"}');
    INSERT INTO audit (at,actor,action,detail) VALUES ('2010-01-01',1,'create','1');
  `)
  legacy.close()
  const db = openDatabase(dir)
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2)
    const row = db.prepare('SELECT * FROM tasks').get()
    assert.equal(row.photoId, 1)
    assert.equal(row.videoId, 1)
    assert.equal(row.secondPhoto, null)
    assert.equal(row.secondVideo, null)
    assert.equal(JSON.parse(row.data).title, 'History')
    assert.equal(db.prepare('SELECT action FROM audit').get().action, 'create')
    assert.throws(() => db.exec('UPDATE tasks SET secondPhoto=photoId'), /CHECK constraint/)
    assert.throws(() => db.exec('UPDATE tasks SET secondVideo=132'), /FOREIGN KEY/)
  } finally {
    db.close()
  }
})

test('private initialization and verified online backup preserve the live session and remove only the trial restore', async t => {
  const { verifiedBackup } = await import('../server/check-backup.js')
  const root = temporary(t)
  const dir = join(root, 'live')
  const { password } = cli(root, 'init', '--private')
  const studio = await server(t, { dir, backupDir:join(root, 'copies') })
  const client = studio.client()
  await client('login', { login:'director', password })
  const created = await client('tasks', studioTask)
  const snapshot = await verifiedBackup(dir, join(root, 'copies'))
  assert.equal(snapshot.integrity, 'ok')
  assert.equal(snapshot.restore, 'ok')
  assert.equal(readdirSync(join(root, 'copies','live')).length, 1)
  checkDatabase(snapshot.file)
  const live = await client('state')
  assert.equal(live.allowRequests, false)
  assert.deepEqual(live.tasks,[created])
  assert.equal(live.me.director,true)
})
