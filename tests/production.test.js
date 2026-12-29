import test from 'node:test'
import assert from 'node:assert/strict'
import { install, employee, studioTask } from './server-helper.js'

test('director assigns any active crew and a deleted shoot is hidden until restored', async t => {
  const studio = await install(t)
  const { director, client } = studio
  const p = await employee(studio, 'photo.a', true, false)
  const q = await employee(studio, 'video.a', false, true)
  const task = await director('tasks', { ...studioTask, video: true })
  const path = 'tasks/' + task.id
  const team = [p.id, 1, q.id]
  const saved = await director(path, { updatedAt: task.updatedAt, photoIds: team, videoIds: team })
  assert.deepEqual(saved.videoIds, team)
  const edited = await p.call(path, { updatedAt: saved.updatedAt, notes: 'План' })
  assert.deepEqual(edited.photoIds, team)
  const removed = await director(path, { updatedAt: edited.updatedAt, deleted: true })
  assert.equal((await p.call('state')).tasks.length, 0)
  await q.call(path + '/claim', { role: 'photo', take: true }, 404)
  await director(path, { updatedAt: edited.updatedAt, deleted: false }, 409)
  await director(path, { updatedAt: removed.updatedAt, deleted: false })
  assert.deepEqual((await director('state')).tasks[0].photoIds, team)
  await q.call('intake/settings', { allowRequests: false }, 403)
  await director('intake/settings', { allowRequests: false })
  await client()('request', { text: 'Фото' }, 403)
  await director('intake/settings', { allowRequests: true })
  await client()('request', { text: 'Фото' })
})
