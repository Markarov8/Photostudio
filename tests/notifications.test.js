import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { generateRequestDetails, generateVAPIDKeys } from 'web-push'
import { createApp } from '../server/app.js'
import { initializeDatabase, DAY } from '../server/storage.js'
import { digest } from '../server/security.js'
import { studioClock } from '../server/notify-rules.js'

const hour = DAY / 24
const profiles = ['director', 'photo', 'video', 'both', 'disabled', 'second']
const shoot = {
  title: 'Private event', date: '', time: '', photo: true, video: false, location: 'Lab',
  customer: 'Private name', contact: 'Private phone', notes: '', kind: 'report',
}
const preferences = { language: 'en', channel: 'push', reminders: true }
const subscription = endpoint => ({
  endpoint, expirationTime: null,
  keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') },
})

// The actual app handles HTTP, roles, session cookies and a disk
// database. Only the final hop to an external provider is replaced.
async function fixture(t, { send, demo = false } = {}) {
  mkdirSync('test-results', { recursive: true })
  const dir = mkdtempSync('test-results/notify-')
  if (!demo) initializeDatabase(dir, { adminDigest: digest('admin') })
  let app, server, origin
  const open = async () => {
    app = await createApp({ dir, demo, send, background: false })
    server = app.app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origin = 'http://127.0.0.1:' + server.address().port
  }
  const close = async () => {
    await new Promise(resolve => server.close(resolve))
    await app.close()
  }
  await open()
  t.after(async () => {
    await close()
    rmSync(dir, { recursive: true, force: true })
  })
  if (!demo) {
    for (const [index, login] of profiles.entries()) {
      app.db.prepare('INSERT INTO users(name,login,hash,director,photo,video,active) VALUES(?,?,?,?,?,?,?)')
        .run(login, login, 'test', +(index === 0), +[1, 3, 4, 5].includes(index), +[2, 3].includes(index), +(index !== 4))
      app.db.prepare('INSERT INTO sessions(id,userId,expires) VALUES(?,?,?)')
        .run(digest(login), index + 1, Date.now() + 30 * DAY)
    }
    app.db.prepare('INSERT INTO sessions(id,userId,expires) VALUES(?,?,?)')
      .run(digest('tablet'), 2, Date.now() + 30 * DAY)
  }
  async function request(login, path, body, expected = 200, headers = {}) {
    const response = await fetch(origin + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...headers, cookie: (demo ? 'kadr_demo=' : 'kadr=') + login, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const result = await response.json()
    assert.equal(response.status, expected, path + ' for ' + login + ' ' + JSON.stringify(result))
    return result
  }
  return {
    request, state: login => request(login, 'state'),
    async kinds(login) { return (await request(login, 'state')).notifications.map(n => n.kind) },
    restart: async () => { await close(); await open() },
    tick: now => app.notifications.tick(now),
    start: () => app.notifications.start(),
    get db() { return app.db },
  }
}

test('new tasks and changes reach exactly the relevant accounts and survive reopening', async t => {
  const { request, state, kinds, restart, db } = await fixture(t)
  const { id } = await request('director', 'tasks', shoot)
  assert.deepEqual(await kinds('director'), ['new'])
  assert.deepEqual(await kinds('photo'), ['new'])
  assert.deepEqual(await kinds('video'), [])
  assert.deepEqual(await kinds('both'), ['new'])
  assert.equal(db.prepare('SELECT count(*) AS n FROM notifications WHERE userId=5').get().n, 0)
  const task = 'tasks/' + id
  const claimed = await request('photo', task + '/claim', { role: 'photo', take: true })
  assert.deepEqual(await kinds('director'), ['covered', 'new'])
  const reassigned = await request('director', task, { photoId: 6, updatedAt: claimed.updatedAt })
  assert.deepEqual(await kinds('photo'), ['unassigned', 'new'])
  assert.deepEqual(await kinds('second'), ['assigned', 'new'])
  const edited = await request('director', task, { location: 'Other hall', updatedAt: reassigned.updatedAt })
  assert.deepEqual(await kinds('second'), ['changed', 'assigned', 'new'])
  assert.deepEqual(await kinds('video'), [])
  await request('second', task + '/claim', { role: 'photo', take: false })
  assert.deepEqual(await kinds('both'), ['available', 'new'])
  const before = await state('photo')
  await request('video', 'read', { id: before.notifications[0].id })
  assert.ok((await state('tablet')).notifications.every(n => !n.read))
  await request('tablet', 'read', { id: before.notifications[0].id })
  await request('tablet', 'pins', { taskId: edited.id, pinned: true })
  await request('tablet', 'pins', { taskId: edited.id, pinned: true })
  await restart()
  const after = await state('photo')
  assert.deepEqual(after.pins, [id])
  assert.deepEqual((await state('video')).pins, [])
  assert.deepEqual(after.notifications.map(n => n.read), [true, false, false])
  await request('photo', 'read', {})
  assert.ok((await state('tablet')).notifications.every(n => n.read))
  await request('photo', 'pins', { taskId: id, pinned: false })
  assert.deepEqual((await state('tablet')).pins, [])
  await request('photo', 'pins', { taskId: 999, pinned: true }, 404)
  await request('director', 'tasks', { ...shoot, video: true, photo: false })
  assert.deepEqual(await kinds('video'), ['new'])
  assert.deepEqual(await kinds('both'), ['new', 'available', 'new'])
  await request('director', 'tasks', { ...shoot, photo: false })
  assert.equal((await kinds('director'))[0], 'new')
  assert.deepEqual(await kinds('video'), ['new'])
})

test('one photographer maintains coverage after a teammate leaves, only the last release calls for help', async t => {
  const { request, kinds, tick } = await fixture(t)
  const { id } = await request('director', 'tasks', { ...shoot, date: '2090-11-15', time: '10:00' })
  const path = 'tasks/' + id + '/claim'
  await request('photo', path, { role: 'photo', take: true })
  const shared = await request('second', path, { role: 'photo', take: true })
  assert.deepEqual(shared.photoIds, [2, 6])
  assert.deepEqual(await kinds('director'), ['claimed', 'covered', 'new'])
  assert.deepEqual(await kinds('photo'), ['claimed', 'new'])
  assert.deepEqual(await kinds('both'), ['new'])
  const remaining = await request('photo', path, { role: 'photo', take: false })
  assert.deepEqual(remaining.photoIds, [6])
  assert.deepEqual(await kinds('second'), ['claimed', 'new'])
  await tick(Date.parse('2090-11-15T06:00Z'))
  assert.deepEqual(await kinds('second'), ['reminder', 'claimed', 'new'])
  assert.deepEqual(await kinds('both'), ['new'])
  assert.deepEqual(await kinds('director'), ['claimed', 'claimed', 'covered', 'new'])
  await request('second', path, { role: 'photo', take: false })
  assert.equal((await kinds('photo'))[0], 'available')
  assert.equal((await kinds('director'))[0], 'available')
  assert.deepEqual(await kinds('both'), ['available', 'new'])
})

test('all four assignees receive assignment and reminders, removal and cancellation use the current team', async t => {
  const { request, kinds, tick, restart } = await fixture(t)
  const task = await request('director', 'tasks', { ...shoot, video: true, date: '2090-11-15', time: '10:00' })
  const path = 'tasks/' + task.id
  const shared = await request('director', path, {
    photoIds: [2, 6], videoIds: [3, 4], updatedAt: task.updatedAt,
  })
  await restart()
  await tick(Date.parse('2090-11-14T07:00Z'))
  for (const login of ['photo', 'second', 'video', 'both']) {
    assert.deepEqual(await kinds(login), ['reminder', 'assigned', 'new'])
  }
  const reduced = await request('director', path, { photoIds: [2], videoIds: [4], updatedAt: shared.updatedAt })
  await tick(Date.parse('2090-11-15T06:00Z'))
  await request('director', path, { status: 'cancelled', updatedAt: reduced.updatedAt })
  for (const login of ['second', 'video']) {
    assert.deepEqual(await kinds(login), ['unassigned', 'reminder', 'assigned', 'new'])
  }
  for (const login of ['photo', 'both']) {
    assert.deepEqual(await kinds(login), ['cancelled', 'reminder', 'claimed', 'reminder', 'assigned', 'new'])
  }
})

test('reminders honor local time, role, pin, mute, cancellation and restart deduplication', async t => {
  const { request, state, kinds, restart, tick } = await fixture(t)
  await request('second', 'preferences', { ...preferences, channel: 'off' })
  await request('both', 'preferences', { ...preferences, channel: 'inapp', reminders: false })
  const task = await request('director', 'tasks', { ...shoot, date: '2090-11-15', time: '10:00' })
  await request('video', 'pins', { taskId: task.id, pinned: true })
  const start = Date.parse('2090-11-15T07:00Z') // 10:00 in Europe/Moscow
  await tick(start - DAY - 1)
  assert.deepEqual(await kinds('photo'), ['new'])
  await tick(start - DAY)
  await restart()
  await tick(start - DAY + hour)
  assert.deepEqual(await kinds('photo'), ['unclaimed', 'new'])
  assert.deepEqual(await kinds('director'), ['unclaimed', 'new'])
  assert.deepEqual(await kinds('video'), ['reminder'])
  assert.deepEqual(await kinds('both'), ['new'])
  assert.deepEqual(await kinds('second'), [])
  const claim = await request('photo', 'tasks/' + task.id + '/claim', { role: 'photo', take: true })
  await tick(start - hour)
  await tick(start - 1)
  await tick(start + 1)
  assert.deepEqual(await kinds('photo'), ['reminder', 'unclaimed', 'new'])
  assert.deepEqual(await kinds('director'), ['covered', 'unclaimed', 'new'])
  const later = await request('director', 'tasks/' + task.id, { time: '18:00', updatedAt: claim.updatedAt })
  await tick(start + 7 * hour)
  assert.equal((await kinds('photo'))[0], 'reminder')
  assert.equal((await kinds('photo')).filter(k => k === 'reminder').length, 2)
  await request('director', 'tasks/' + task.id, { status: 'cancelled', updatedAt: later.updatedAt })
  const count = (await state('video')).notifications.length
  await tick(start + 7.5 * hour)
  assert.equal((await kinds('video'))[0], 'cancelled')
  assert.equal((await state('video')).notifications.length, count)
})

test('wall clock conversion handles fractional and daylight-saving offsets', () => {
  assert.equal(studioClock('Asia/Kathmandu')({ date: '2026-02-01', time: '01:00' }), Date.parse('2026-01-31T19:15Z'))
  const berlin = studioClock('Europe/Berlin')
  assert.equal(berlin({ date: '2026-06-01', time: '12:00' }), Date.parse('2026-06-01T10:00Z'))
  assert.equal(berlin({ date: '2026-01-01', time: '12:00' }), Date.parse('2026-01-01T11:00Z'))
  assert.ok(Number.isNaN(berlin({ date: '2026-03-29', time: '02:30' })))
  assert.ok(Number.isNaN(berlin({ date: '2026-03-29', time: '' })))
})

test('Web Push uses real encrypted requests, protects private text, handles device revocation and retries', async t => {
  const calls = []
  const warning = t.mock.method(console, 'warn', () => {})
  const phone = subscription('https://fcm.googleapis.com/fcm/send/testing')
  const tablet = subscription('https://web.push.apple.com/test')
  const { request, state, restart, tick, db } = await fixture(t, {
    async send(sub, payload, options) {
      // Exercise VAPID signing and content encryption without contacting a provider.
      const wire = generateRequestDetails(sub, payload, options)
      calls.push({ endpoint: sub.endpoint, payload: JSON.parse(payload), wire })
      if (sub.endpoint === phone.endpoint && calls.filter(call => call.endpoint === phone.endpoint).length === 1) {
        throw Object.assign(new Error('Sensitive endpoint ' + sub.endpoint), { statusCode: 503 })
      }
      if (sub.endpoint === tablet.endpoint) throw Object.assign(new Error(), { statusCode: 410 })
    },
  })
  const before = await state('photo')
  assert.equal(before.pushEnabled, false)
  assert.equal(before.vapidKey.length, 87)
  await request('photo', 'subscribe', { subscription: phone })
  await request('photo', 'preferences', preferences)
  assert.equal((await state('tablet')).pushEnabled, false)
  assert.equal((await state('tablet')).preferences.channel, 'push')
  await request('tablet', 'subscribe', { subscription: tablet })
  const { id } = await request('director', 'tasks', shoot)
  await request('photo', 'pins', { taskId: id, pinned: true })
  assert.equal(db.prepare('SELECT count(*) AS n FROM pushQueue').get().n, 2)
  await restart()
  assert.equal((await state('photo')).vapidKey, before.vapidKey)
  const now = Date.now()
  await tick(now)
  assert.equal(calls.length, 2)
  assert.deepEqual(warning.mock.calls.map(call => call.arguments), [['Push delivery failed', 503]])
  for (const { payload, wire } of calls) {
    assert.deepEqual(payload, { kind: 'new', taskId: id, language: 'en', pinned: true })
    assert.match(wire.headers.Authorization, /^vapid /)
    assert.equal(wire.headers['Content-Encoding'], 'aes128gcm')
    assert.ok(wire.body.length > JSON.stringify(payload).length)
    assert.equal(wire.body.includes('taskId'), false)
    assert.equal(wire.headers.Topic, 'task-' + id)
  }
  assert.equal((await state('tablet')).pushEnabled, false)
  assert.equal((await state('photo')).pushEnabled, true)
  await tick(now + 59999)
  assert.equal(calls.length, 2)
  await tick(now + 60000)
  assert.equal(calls.length, 3)
  assert.equal(calls.at(-1).endpoint, phone.endpoint)
  await request('director', 'tasks', shoot)
  await request('photo', 'logout', {})
  await tick(now + 120000)
  assert.equal(calls.length, 3)
  assert.equal((await state('photo')).me, null)
})

test('queued offers become stale after assignment, mute, device disconnect, read or expiry', async t => {
  const calls = []
  const { request, state, tick, db } = await fixture(t, { send: async (...args) => { calls.push(args) } })
  const device = subscription('https://updates.push.services.mozilla.com/wpush/v2/x')
  await request('photo', 'preferences', preferences)
  await request('photo', 'subscribe', { subscription: device })
  const task = await request('director', 'tasks', shoot)
  await request('second', 'tasks/' + task.id + '/claim', { role: 'photo', take: true })
  await tick()
  await request('director', 'tasks', shoot)
  await request('photo', 'preferences', { ...preferences, channel: 'inapp' })
  await request('photo', 'preferences', preferences)
  await tick()
  await request('director', 'tasks', shoot)
  await request('photo', 'read', {})
  await tick()
  await request('director', 'tasks', shoot)
  await request('photo', 'unsubscribe', { endpoint: device.endpoint })
  assert.equal((await state('photo')).pushEnabled, false)
  await tick()
  await request('photo', 'subscribe', { subscription: device })
  await request('director', 'tasks', shoot)
  db.prepare('UPDATE sessions SET expires=0 WHERE id=?').run(digest('photo'))
  await tick()
  assert.equal(calls.length, 0)
})

test('slow Web Push never blocks a second task or delays it until the next timer', { timeout: 5000 }, async t => {
  const firstSend = Promise.withResolvers()
  const release = Promise.withResolvers()
  const calls = []
  const { request, start, tick, db } = await fixture(t, {
    async send(_, payload) {
      calls.push(JSON.parse(payload).taskId)
      if (calls.length === 1) {
        firstSend.resolve()
        await release.promise
      }
    },
  })
  start()
  await request('photo', 'preferences', preferences)
  await request('photo', 'subscribe', { subscription: subscription('https://web.push.apple.com/test') })
  const first = await request('director', 'tasks', shoot)
  await firstSend.promise
  let next, delivery
  try {
    next = await request('director', 'tasks', shoot)
    const later = Date.now() + 500
    db.prepare('UPDATE pushQueue SET due=? WHERE id=(SELECT MAX(id) FROM pushQueue)').run(later)
    delivery = tick(later)
  } finally {
    release.resolve()
  }
  await delivery
  assert.deepEqual(calls, [first.id, next.id])
})

test('invalid providers, unauthenticated callers and malformed keys cannot create subscriptions', async t => {
  const { request, state } = await fixture(t)
  const good = subscription('https://web.push.apple.com/test')
  await request('stranger', 'subscribe', { subscription: good }, 401)
  await request('disabled', 'subscribe', { subscription: good }, 401)
  for (const endpoint of [
    'http://web.push.apple.com/x',
    'https://127.0.0.1/x',
    'https://web.push.apple.com.evil.example/token',
    'https://fcm.googleapis.com@127.0.0.1/token',
    'https://web.push.apple.com:5000/x',
    'https://fcm.googleapis.com/admin',
  ]) await request('photo', 'subscribe', { subscription: { ...good, endpoint } }, 400)
  const invalid = { ...good, keys: { ...good.keys, p256dh: Buffer.alloc(65).toString('base64url') } }
  await request('photo', 'subscribe', { subscription: invalid }, 400)
  await request('photo', 'preferences', { ...preferences, language: 'invalid' }, 400)
  assert.equal((await state('photo')).pushEnabled, false)
})

test('demo accepts no external push subscriptions', async t => {
  const { request, db } = await fixture(t, { demo: true })
  db.prepare('INSERT INTO sessions(id,userId,expires) VALUES(?,?,?)').run(digest('demo'), 1, Date.now() + DAY)
  const state = await request('demo', 'state')
  assert.equal(state.vapidKey, '')
  assert.ok(state.notifications.some(n => n.kind === 'new'))
  await request('demo', 'preferences', preferences, 403)
  await request('demo', 'subscribe', { subscription: subscription('https://web.push.apple.com/test') }, 403)
})

test('partial settings merge with legacy rows and offline replays never reset newer navigation or reminders', async t => {
  const { request, state, restart, db } = await fixture(t)
  db.prepare('INSERT INTO preferences(userId,language,channel,reminders) VALUES(2,?,?,?)').run('en', 'inapp', 0)
  const original = (await state('photo')).preferences
  assert.deepEqual(original, {
    language: 'en', channel: 'inapp', reminders: false,
    home: 'board', order: ['board', 'mine', 'calendar', 'history', 'team'], mutedKinds: [], reminderMinutes: [1440, 60],
  })
  const old = { language: 'ru', channel: 'inapp', reminders: true }
  const header = { 'Idempotency-Key': randomUUID() }
  const update = { home: 'calendar', order: [...original.order].reverse(), mutedKinds: ['changed', 'new'] }
  await request('photo', 'preferences', update)
  await request('tablet', 'preferences', old, 200, header)
  await request('photo', 'preferences', { reminderMinutes: [0, 1440, 17], language: 'en' })
  const { id } = await request('director', 'tasks', shoot)
  const queued = { taskId: id, minutes: [30, 12] }
  const change = { 'Idempotency-Key': randomUUID() }
  await request('tablet', 'reminders', queued, 200, change)
  await request('photo', 'reminders', { taskId: id, minutes: [] })
  await restart()
  await request('tablet', 'preferences', old, 200, header)
  await request('tablet', 'reminders', queued, 200, change)
  const saved = await state('tablet')
  assert.deepEqual(saved.preferences, { ...old, ...update, language: 'en', reminderMinutes: [1440, 17, 0] })
  assert.deepEqual(saved.taskReminders, { [id]: [] })
  const other = await state('second')
  assert.deepEqual(other.taskReminders, {})
  assert.deepEqual(other.preferences.order, original.order)
  assert.equal(other.preferences.home, 'board')
  for (const body of [
    {}, { home: 'settings' }, { order: ['team'] }, { order: Array(5).fill('board') }, { mutedKinds: ['other'] },
    { mutedKinds: ['new', 'new'] }, { reminderMinutes: [1.5] }, { reminderMinutes: [-10] },
    { reminderMinutes: [5, 5] }, { reminderMinutes: [525601] }, { reminderMinutes: Array.from({ length: 33 }, (_, i) => i) },
  ]) await request('photo', 'preferences', body, 400)
  await request('photo', 'reminders', { taskId: id, minutes: ['30'] }, 400)
  await request('photo', 'reminders', { taskId: 9001, minutes: [] }, 404)
  await request('stranger', 'reminders', queued, 401)
  assert.deepEqual((await state('photo')).preferences, saved.preferences)
})

test('custom minute, hour and week schedules, silence and inheritance are independent per user and task', async t => {
  const { request, tick, state, restart } = await fixture(t)
  const start = Date.parse('2090-11-15T07:00Z')
  const event = { ...shoot, date: '2090-11-15', time: '10:00', endDate: '2090-11-17', endTime: '17:00' }
  const a = await request('director', 'tasks', event)
  const b = await request('director', 'tasks', event)
  const c = await request('director', 'tasks', event)
  const d = await request('director', 'tasks', event)
  for (const task of [a, b, c, d]) {
    await request('director', 'tasks/' + task.id, { photoIds: [2], updatedAt: task.updatedAt })
  }
  const minute = 60000
  await request('photo', 'preferences', { reminderMinutes: [0, 1, 180, 10080] })
  await request('photo', 'reminders', { taskId: b.id, minutes: [2, 1, 0] })
  await request('photo', 'reminders', { taskId: c.id, minutes: [] })
  await request('photo', 'reminders', { taskId: d.id, minutes: [99] })
  await request('photo', 'reminders', { taskId: d.id, minutes: null })
  await request('video', 'preferences', { reminderMinutes: [] })
  await request('video', 'reminders', { taskId: b.id, minutes: [1] })
  const reminders = async (login, task) => (await state(login)).notifications
    .filter(item => item.taskId === task.id && item.kind === 'reminder')
    .map(item => (start - Date.parse(item.createdAt)) / minute)
  await tick(start - 7 * DAY - 1)
  assert.deepEqual(await reminders('photo', a), [])
  await tick(start - 7 * DAY)
  await restart()
  await tick(start - 7 * DAY + 20000)
  for (const offset of [180, 99, 2, 1, 0]) {
    await tick(start - offset * minute)
    await tick(start - offset * minute + 20000)
  }
  await tick(start + DAY)
  assert.deepEqual(await reminders('photo', a), [0, 1, 180, 10080])
  assert.deepEqual(await reminders('photo', b), [0, 1, 2])
  assert.deepEqual(await reminders('photo', c), [])
  assert.deepEqual(await reminders('photo', d), [0, 1, 180, 10080])
  assert.equal((await state('photo')).taskReminders[d.id], undefined)
  assert.deepEqual(await reminders('video', b), [1])
  assert.deepEqual(await reminders('video', a), [])
})

test('reschedules, comments, archives and shared pin changes are routed by type and preference', async t => {
  const { request, state, kinds, tick } = await fixture(t)
  await request('photo', 'preferences', { mutedKinds: ['new', 'changed', 'comment', 'reminder', 'unclaimed'] })
  await request('video', 'preferences', { mutedKinds: ['rescheduled', 'cancelled'], reminderMinutes: [0] })
  let task = await request('director', 'tasks', { ...shoot, date: '2090-11-15', time: '10:00' })
  const update = async change => {
    task = await request('director', 'tasks/' + task.id, { updatedAt: task.updatedAt, ...change })
  }
  await update({ globalPin: true })
  await update({ time: '11:00' })
  await update({ endDate: '2090-11-17', endTime: '17:00' })
  await update({ comment: 'Bring a tripod' })
  await update({ archives: ['one'] })
  await update({ archives: ['one', 'two'] })
  await tick(Date.parse('2090-11-15T07:00Z'))
  await tick(Date.parse('2090-11-15T08:00Z'))
  await update({ status: 'cancelled' })
  assert.deepEqual(await kinds('photo'), ['cancelled', 'rescheduled', 'rescheduled'])
  assert.deepEqual(await kinds('video'), ['reminder', 'changed', 'changed', 'comment', 'changed'])
  assert.deepEqual((await state('video')).pins, [])
})

test('push filters cancel pending retries and keep zero-minute reminders deliverable for shared pins', async t => {
  const calls = []
  const { request, db, tick } = await fixture(t, {
    async send(sub, payload, options) {
      calls.push({ payload: JSON.parse(payload), ttl: options.TTL })
    },
  })
  const base = Date.now() + DAY
  const when = new Date(base + 3 * hour).toISOString()
  const start = Date.parse(when.slice(0, 16) + ':00+03:00')
  await request('video', 'preferences', { ...preferences, reminderMinutes: [10, 0] })
  await request('video', 'subscribe', { subscription: subscription('https://web.push.apple.com/test') })
  const task = await request('director', 'tasks', {
    ...shoot, globalPin: true, date: when.slice(0, 10), time: when.slice(11, 16),
  })
  const pending = () => db.prepare('SELECT COUNT(*) AS count FROM pushQueue').get().count
  assert.equal(pending(), 1)
  await request('video', 'preferences', { mutedKinds: ['new'] })
  assert.equal(pending(), 0)
  await tick(start - 10 * 60000)
  await tick(start + 22500)
  await tick(start + 31000)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].payload, { taskId: task.id, kind: 'reminder', language: 'en', pinned: true })
  assert.deepEqual(calls[1].payload, { ...calls[0].payload, atStart: true })
  assert.equal(calls[1].ttl, 38)
})
