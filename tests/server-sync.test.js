import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import test from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { employee, install, server, studioTask, temporary } from './server-helper.js'
import { digest } from '../server/security.js'

function headers(studioId, actor, key = randomUUID()) {
  return {
    'X-Kadr-Studio': studioId,
    'Idempotency-Key': key,
    ...(actor ? { 'X-Kadr-Actor': String(actor) } : {})
  }
}

test('the server binds a queue to the studio and current staff account before writing', async t => {
  const app = await install(t)
  const { director, client, db } = app
  const other = await employee(app, 'photo', true, false)
  const { studioId, me, sessionExpiresAt } = await director('state')
  const expiry = db.prepare('SELECT expires FROM sessions WHERE id=?')
    .get(digest(director.cookie().split('=')[1])).expires
  assert.equal(sessionExpiresAt, expiry)
  assert.ok(sessionExpiresAt > Date.now())
  assert.equal((await client()('state')).sessionExpiresAt, undefined)
  assert.deepEqual(await director('intake'), {
    studioId, me: null, timeZone: 'Europe/Moscow', allowRequests: true
  })
  const anotherStudio = await server(t, { demo: true, dir: join(temporary(t), 'demo') })
  const demo = await anotherStudio.client()('state')
  assert.notEqual(demo.studioId, studioId)
  assert.ok(demo.sessionExpiresAt > Date.now())

  const cleared = await director('tasks', studioTask)
  const path = 'tasks/' + cleared.id
  const prior = await other.call('state')
  for (const [route, body] of [
    ['tasks', studioTask], [path, { updatedAt: cleared.updatedAt, title: 'Changed' }],
    [path + '/claim', { role: 'photo', take: true }], ['pins', { taskId: cleared.id, pinned: true }],
    ['read', {}], ['preferences', { language: 'en', reminders: false, channel: 'off' }]
  ]) {
    await other.call(route, body, 403, headers(studioId, me.id))
    await other.call(route, body, 403, headers(demo.studioId, other.id))
    await client()(route, body, 401, headers(studioId, other.id))
  }
  await director('tasks', studioTask, 403, headers(studioId, '1.0'))
  await client()('request', { text: 'Фото' }, 403, headers(demo.studioId))
  await director('tasks', studioTask, 400, headers(studioId, me.id, 'broken'))
  assert.deepEqual(await other.call('state'), prior)
  assert.equal(db.prepare('SELECT count(*) AS n FROM receipts').get().n, 0)
})

test('concurrent retries create a single shoot, preserve the first revision, and survive a restart', async t => {
  const app = await install(t)
  const { director, db, password, dir } = app
  const { studioId, me } = await director('state')
  const key = headers(studioId, me.id)
  const payload = { ...studioTask, notes: 'а'.repeat(5000) }
  const reverse = Object.fromEntries(Object.entries(payload).reverse())
  const [created, replay] = await Promise.all([
    director('tasks', payload, 200, key),
    director('tasks', reverse, 200, key)
  ])
  assert.deepEqual(replay, created)
  assert.equal((await director('state')).tasks.length, 1)
  assert.equal((await director('state')).notifications.length, 1)
  assert.equal(db.prepare("SELECT count(*) AS n FROM audit WHERE action='create'").get().n, 1)
  assert.ok(db.prepare('SELECT length(response) AS n FROM receipts').get().n < 1000)
  await director('tasks', studioTask, 409, key)
  await director('read', {}, 409, key)
  await app.client()('request', { text: 'test' }, 403, { 'Idempotency-Key': key['Idempotency-Key'] })
  const path = 'tasks/' + created.id
  const editKey = headers(studioId, me.id)
  const patch = { updatedAt: created.updatedAt, title: 'Review' }
  const edited = await director(path, patch, 200, editKey)
  const live = await director(path, { updatedAt: edited.updatedAt, location: 'Another room' })
  await app.stop()

  const restarted = await server(t, { dir })
  const account = restarted.client()
  await account('login', { login: 'director', password })
  assert.equal((await account('state')).studioId, studioId)
  assert.deepEqual(await account('tasks', payload, 200, key), created)
  assert.deepEqual(await account(path, patch, 200, editKey), edited)
  await account(path, { updatedAt: edited.updatedAt, title: 'Stale change' }, 409, headers(studioId, me.id))
  assert.deepEqual((await account('state')).tasks, [live])
  assert.equal(restarted.db.prepare('SELECT count(*) AS n FROM receipts').get().n, 2)
})

test('lost claim and release replies do not change a later assignment or cross users', async t => {
  const { client, db } = await server(t, { demo: true, dir: join(temporary(t), 'demo') })
  const director = client()
  const { users, studioId } = await director('state')
  const [first, second] = users.filter(user => user.photo)
  const a = client(), b = client()
  await a('demo', { id: first.id })
  await b('demo', { id: second.id })
  const task = await director('tasks', studioTask)
  const path = 'tasks/' + task.id + '/claim'
  const take = { role: 'photo', take: true }
  const leave = { role: 'photo', take: false }
  const key = headers(studioId, first.id)
  const [claim, retry] = await Promise.all([a(path, take, 200, key), a(path, take, 200, key)])
  assert.deepEqual(claim, retry)
  await b(path, take, 403, headers(studioId, second.id, key['Idempotency-Key']))
  await a(path, leave, 409, key)
  assert.deepEqual((await a('state')).tasks.find(t => t.id === task.id).photoIds, [first.id])
  const releaseKey = headers(studioId, first.id)
  const released = await a(path, leave, 200, releaseKey)
  assert.deepEqual(await a(path, take, 200, key), claim)
  const next = await b(path, take)
  assert.deepEqual(next.photoIds, [second.id])
  assert.deepEqual(await a(path, leave, 200, releaseKey), released)
  assert.deepEqual((await b('state')).tasks.find(t => t.id === task.id), next)
  assert.equal(db.prepare("SELECT count(*) AS n FROM audit WHERE action='claim' AND actor=?").get(first.id).n, 1)
})

test('replaying preferences, pins or read-all does not undo newer work', async t => {
  const { client } = await server(t, { demo: true, dir: join(temporary(t), 'demo') })
  const user = client()
  const { studioId, me, tasks } = await user('state')
  const pin = { taskId: tasks[0].id, pinned: true }
  const preferences = { language: 'en', channel: 'inapp', reminders: false }
  const pinKey = headers(studioId, me.id)
  const prefKey = headers(studioId, me.id)
  const readKey = headers(studioId, me.id)
  await user('pins', pin, 200, pinKey)
  await user('preferences', preferences, 200, prefKey)
  await user('read', {}, 200, readKey)
  await user('pins', { ...pin, pinned: false })
  await user('preferences', { ...preferences, language: 'ru' })
  const task = await user('tasks', studioTask)
  await user('pins', pin, 200, pinKey)
  await user('preferences', preferences, 200, prefKey)
  await user('read', {}, 200, readKey)
  const latest = await user('state')
  assert.equal(latest.preferences.language, 'ru')
  assert.deepEqual(latest.pins, [])
  assert.deepEqual(latest.notifications.filter(item => !item.read).map(item => item.taskId), [task.id])
})

test('public intake uses the original studio day, deduplicates receipts and retains no text in them', async t => {
  const { client, db } = await server(t, { demo: true, dir: join(temporary(t), 'demo') })
  const guest = client()
  const { studioId } = await guest('intake')
  const key = headers(studioId)
  const submission = { text: 'Завтра нужна фотосъёмка в 10:30, Анна +79990001122', submittedAt: '2024-03-01T23:15:00Z' }
  await guest('request', { ...submission, submittedAt: new Date(Date.now() + 3600000).toISOString() }, 400, key)
  await guest('request', { ...submission, submittedAt: 'yesterday' }, 400, key)
  const [receipt, repeated] = await Promise.all([
    guest('request', submission, 200, key), guest('request', submission, 200, key)
  ])
  assert.deepEqual(Object.keys(receipt), ['id'])
  assert.deepEqual(repeated, receipt)
  await guest('request', { ...submission, text: 'Other order' }, 409, key)
  const director = client()
  const tasks = (await director('state')).tasks.filter(task => task.notes === submission.text)
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].id, receipt.id)
  assert.equal(tasks[0].date, '2024-03-03')
  assert.equal((await director('parse', submission)).date, '2024-03-03')
  assert.ok(Date.parse(tasks[0].createdAt) > Date.parse(submission.submittedAt))
  const stored = db.prepare('SELECT * FROM receipts').get()
  assert.equal(stored.actor, null)
  assert.deepEqual(JSON.parse(inflateRawSync(stored.response)), receipt)
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM audit').all()).includes(submission.text), false)
})

test('a delayed read-all leaves notifications received during disconnection unread', async t => {
  const { client } = await server(t, { demo: true, dir: join(temporary(t), 'demo') })
  const user = client()
  const { studioId, me, notifications } = await user('state')
  assert.ok(notifications.some(item => !item.read))
  const throughId = Math.max(...notifications.map(item => item.id))
  const incoming = await user('tasks', studioTask)
  await user('read', { throughId: -1 }, 400)
  await user('read', { throughId, id: throughId }, 400)
  await user('read', { throughId: 0 })
  const before = (await user('state')).notifications
  assert.equal(before.filter(n => !n.read).length, notifications.filter(n => !n.read).length + 1)
  await user('read', { throughId }, 200, headers(studioId, me.id))
  const current = (await user('state')).notifications
  assert.deepEqual(current.filter(n => !n.read).map(n => n.taskId), [incoming.id])
})
