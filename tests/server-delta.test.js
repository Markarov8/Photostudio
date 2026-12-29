import test from 'node:test'
import assert from 'node:assert/strict'
import { install, studioTask } from './server-helper.js'

test('conditional state returns updates only for a valid previous session snapshot', async t => {
  const { director, client, password, base } = await install(t)
  const second = client()
  await second('login', { login: 'director', password })
  const a = await director('tasks', studioTask)
  const b = await director('tasks', { ...studioTask, title: 'Вторая' })
  const initial = await director('state')
  const rev = initial.revision
  const headers = { 'X-Studio-Revision': rev, 'X-Studio-Tasks': rev }
  const check = await fetch(base + '/api/state', { headers: { cookie: director.cookie(), ...headers } })
  assert.equal(check.status, 204)
  assert.equal(await check.text(), '')
  for (const call of [client(), second]) {
    const different = await call('state', undefined, 200, headers)
    assert.equal(different.delta, undefined)
    assert.notEqual(different.revision, rev)
    if (!different.me) assert.equal(different.tasks, undefined)
    else assert.deepEqual(different.tasks, initial.tasks)
  }
  const updated = await second('tasks/' + a.id, { updatedAt: a.updatedAt, comment: 'Открытие в 10' })
  const next = await director('state', undefined, 200, headers)
  assert.deepEqual(next.delta, { from: rev, total: 2, removed: [] })
  assert.deepEqual(next.tasks, [updated])
  assert.notEqual(next.revision, rev)
  const deleted = await director('tasks/' + b.id, { updatedAt: b.updatedAt, deleted: true })
  const hidden = await director('state', undefined, 200, { 'X-Studio-Tasks': next.revision + ',' + b.id })
  assert.deepEqual(hidden.delta, { from: next.revision, total: 1, removed: [b.id] })
  assert.deepEqual(hidden.tasks, [])
  const restored = await second('tasks/' + b.id, { updatedAt: deleted.updatedAt, deleted: false })
  const restoredState = await director('state', undefined, 200, { 'X-Studio-Tasks': hidden.revision })
  assert.deepEqual(restoredState.tasks, [restored])
  const replay = await director('state', undefined, 200, { 'X-Studio-Tasks': restoredState.revision + ',' + a.id })
  assert.deepEqual(replay.tasks, [updated])
  assert.deepEqual((await director('state', undefined, 200, headers)).tasks, [restored, updated])
  for (const invalid of ['', '1,2', rev + ',,', rev + ',0', rev + ',1'.repeat(1024)]) {
    const full = await director('state', undefined, 200, { 'X-Studio-Tasks': invalid })
    assert.deepEqual(full.tasks, [restored, updated])
    assert.equal(full.delta, undefined)
  }
  for (let i=0;i<14;i++) {
    await director('pins', { taskId: a.id, pinned: i % 2 === 0 })
    await director('state')
  }
  const expired = await director('state', undefined, 200, headers)
  assert.equal(expired.delta, undefined)
  assert.deepEqual(expired.tasks, [restored, updated])
})
