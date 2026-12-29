import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import test from 'node:test'
import { digest } from '../server/security.js'
import { cli, install, server, studioTask, temporary } from './server-helper.js'

const retry = () => ({ 'Idempotency-Key': randomUUID() })

async function studio(t) {
  const app = await server(t, { demo: true, dir: join(temporary(t), 'demo') })
  async function as(id) {
    const client = app.client()
    await client('demo', { id })
    return client
  }
  const director = await as(1)
  const photo = await as(2)
  const video = await as(4)
  return { ...app, director, photo, video }
}

test('all staff can manage shared classes while only the director can rename capabilities', async t => {
  const { director, photo, video } = await studio(t)
  const state = await director('state')
  assert.ok(state.classes.some(c => state.tasks.some(task => task.classId === c.id)))
  assert.deepEqual(state.roleNames, { director: '', photo: '', video: '' })
  const cls = { id: randomUUID(), name: 'Редакция', color: '#05A89C' }
  const key = retry()
  assert.deepEqual(await photo('classes', cls, 200, key), cls)
  assert.deepEqual(await photo('classes', cls, 200, key), cls)
  assert.equal((await video('state')).classes.filter(c => c.id === cls.id).length, 1)
  const edit = { name: 'Для газеты', color: '#123456' }
  const renamed = await video('classes/' + cls.id, edit)
  assert.deepEqual(renamed, { ...edit, id: cls.id })
  assert.deepEqual((await photo('state')).classes.find(c => c.id === cls.id), renamed)
  await video('classes', cls, 409)
  await photo('classes/' + randomUUID(), edit, 404)
  await video('classes', { ...cls, name: ' ' }, 400)
  await photo('classes', { ...cls, color: 'url(x)' }, 400)
  await video('tasks', { ...studioTask, classId: randomUUID() }, 400)
  const task = await photo('tasks', { ...studioTask, classId: cls.id })
  assert.equal(task.classId, cls.id)
  const path = 'tasks/' + task.id
  await video(path, { updatedAt: task.updatedAt, classId: randomUUID() }, 400)
  assert.equal((await video(path, { updatedAt: task.updatedAt, classId: '' })).classId, '')
  const names = { director: 'Редактор', photo: 'Фотокорреспондент', video: 'Оператор' }
  const roleKey = retry()
  await photo('roles', names, 403, roleKey)
  await director('roles', { ...names, photo: 'a'.repeat(51) }, 400)
  await director('roles', names, 200, roleKey)
  const employee = await photo('state')
  assert.deepEqual(employee.roleNames, names)
  assert.equal(employee.me.director, false)
  assert.equal(employee.me.photo, true)
  await video('roles', names, 403, roleKey)
  await director('roles', state.roleNames)
  assert.deepEqual(await director('roles', names, 200, roleKey), names)
  assert.deepEqual((await photo('state')).roleNames, state.roleNames)
})

test('staff can edit, credit, deliver and cancel another person’s incomplete multi-day event', async t => {
  const { director, photo, video } = await studio(t)
  const initial = {
    ...studioTask, title: '', location: '', customer: '', contact: '', video: true,
    date: '2030-12-31', endDate: '2031-01-02', time: '23:30', endTime: '01:00'
  }
  const task = await director('tasks', initial)
  assert.deepEqual(task.missing, ['title', 'location', 'customer', 'contact'])
  assert.equal(task.endDate, initial.endDate)
  assert.equal(task.endTime, undefined)
  assert.match(task.notes, /Окончание в 01:00/)
  const path = 'tasks/' + task.id
  for (const bad of [
    { status: 'processing' }, { status: 'done' }, { photoIds: [99999] }, { videoIds: [2] },
    { endDate: '2030-12-30' }, { endTime: '24:20' }
  ]) await video(path, { ...bad, updatedAt: task.updatedAt }, 400)

  const done = await video(path, { updatedAt: task.updatedAt, status: 'done', photoIds: [2], globalPin: true })
  assert.deepEqual(done.photoIds, [2])
  assert.deepEqual(done.videoIds, [])
  assert.equal(done.status, 'done')
  assert.equal(done.globalPin, true)
  assert.equal((await photo('state')).tasks.find(entry => entry.id === task.id).globalPin, true)
  await photo(path, { updatedAt: done.updatedAt, photoIds: [] }, 400)
  const changed = await photo(path, {
    updatedAt: done.updatedAt, photo: false, videoIds: [4], status: 'open', globalPin: false
  })
  assert.deepEqual(changed.photoIds, [])
  assert.deepEqual(changed.videoIds, [4])
  assert.equal(changed.globalPin, false)
  assert.equal(changed.status, 'open')
  const cancelled = await photo(path, { updatedAt: changed.updatedAt, status: 'cancelled' })
  assert.equal(cancelled.status, 'cancelled')
  assert.equal(cancelled.cancelledFrom, 'busy')
  assert.deepEqual(cancelled.videoIds, [4])
  assert.deepEqual((await director('state')).tasks.find(entry => entry.id === task.id), cancelled)
  const updated = await video(path, { updatedAt: cancelled.updatedAt, title: 'Новое название' })
  assert.equal(updated.status, 'cancelled')
  const restored = await director(path, { updatedAt: updated.updatedAt, status: 'open', videoIds: [] })
  assert.equal(restored.cancelledFrom, undefined)
  assert.deepEqual(restored.videoIds, [])
  await director('tasks', { ...initial, endDate: '2029-01-01' }, 400)
})

test('comments have server-set authors, ordered revisions, immutable replay and free-form archive entries', async t => {
  const { director, photo, video, db } = await studio(t)
  const links = ['Сетевой диск / Выпускной', 'https://example.org/альбом', 'javascript:alert(1)']
  const task = await director('tasks', { ...studioTask, archives: links })
  const path = 'tasks/' + task.id
  assert.deepEqual(task.archives, links)
  assert.equal(task.archive, links[0])
  assert.deepEqual(task.comments, [])
  for (const invalid of [
    { comment: ' ' }, { comment: 'text', authorId: 3 }, { comments: [] },
    { comment: 'a'.repeat(5001) }, { archives: ['a'.repeat(2001)] }
  ]) await photo(path, { ...invalid, updatedAt: task.updatedAt }, 400)
  const body = { updatedAt: task.updatedAt, comment: 'Готово', archive: 'Диск Б' }
  const key = retry()
  const first = await video(path, body, 200, key)
  assert.deepEqual(first.archives, ['Диск Б', ...links.slice(1)])
  assert.deepEqual(first.comments, [{ text: 'Готово', authorId: 4, at: first.updatedAt }])
  await photo(path, body, 409)
  await photo(path, body, 403, key)
  const second = await photo(path, { updatedAt: first.updatedAt, comment: 'Спасибо', archives: [] })
  assert.deepEqual(second.comments, [...first.comments, { text: 'Спасибо', authorId: 2, at: second.updatedAt }])
  assert.equal(second.archive, '')
  assert.ok(second.updatedAt > first.updatedAt)
  assert.deepEqual(await video(path, body, 200, key), first)
  assert.deepEqual((await director('state')).tasks.find(entry => entry.id === task.id), second)
  assert.equal(db.prepare('SELECT count(*) AS total FROM taskComments WHERE taskId=?').get(task.id).total, 2)
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM audit').all()).includes('Готово'), false)
})

test('the older single-link format and queued receipts survive an upgrade and backup restoration', async t => {
  const { db, director, dir, root, key, password } = await install(t)
  const data = {
    ...studioTask, kind: 'documents', archive: 'https://example.org/old', cover: '', clarified: false,
    source: 'staff', status: 'open', createdAt: '2020-01-01T00:00:00.000Z', updatedAt: '2020-01-01T00:00:00.000Z'
  }
  const { lastInsertRowid: id } = db.prepare('INSERT INTO tasks(createdBy,data) VALUES(1,?)').run(JSON.stringify(data))
  const stored = { id, ...data, missing: [], createdBy: 1, photoId: null, videoId: null, photoIds: [], videoIds: [] }
  const payload = { ...studioTask, kind: 'documents', cover: '', clarified: false }
  const fields = Object.keys(payload).sort().map(name => [name, payload[name]])
  const requestId = randomUUID()
  db.prepare('INSERT INTO receipts(key,actor,fingerprint,response) VALUES(?,1,?,?)')
    .run(requestId, digest(JSON.stringify(['/api/tasks', fields])), deflateRawSync(JSON.stringify(stored)))
  const upgraded = (await director('state')).tasks[0]
  assert.equal('kind' in upgraded, false)
  assert.deepEqual(upgraded.archives, [data.archive])
  assert.deepEqual(upgraded.comments, [])
  assert.equal(upgraded.globalPin, false)
  assert.deepEqual(await director('tasks', payload, 200, { 'Idempotency-Key': requestId }), upgraded)
  const cls = await director('classes', { id: randomUUID(), name: 'Архив', color: '#123456' })
  const names = await director('roles', { director: 'Координатор', photo: '', video: '' })
  const current = await director('tasks/' + id, {
    updatedAt: upgraded.updatedAt, classId: cls.id, comment: 'Проверено', globalPin: true
  })
  const { name } = await director('system/backup', {}, 200, { 'x-admin-key': key })
  const destination = join(root, 'restored')
  cli(root, 'restore', join(dir, 'backups', name), destination)
  const recovered = await server(t, { dir: join(destination, 'live') })
  const login = recovered.client()
  await login('login', { login: 'director', password })
  const state = await login('state')
  assert.deepEqual(state.tasks, [current])
  assert.deepEqual(state.classes, [cls])
  assert.deepEqual(state.roleNames, names)
})
