import test from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { install, studioTask } from './server-helper.js'

async function stream(studio, user) {
  const response = await fetch(studio.base + '/api/events', {
    headers: { cookie: user.cookie() }, signal: AbortSignal.timeout(10000)
  })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /text\/event-stream/)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  assert.match((await reader.read()).value, /^: connected/)
  return reader
}

const signal = { done: false, value: 'event: refresh\ndata: 1\n\n' }

test('live refresh is authenticated, silent on reads, and carries no contact data', async t => {
  const studio = await install(t)
  const { director, client, password, notifications } = studio
  const another = client()
  await another('events', undefined, 401)
  await another('login', { login: 'director', password })
  const a = await stream(studio, director)
  const b = await stream(studio, another)

  const first = a.read()
  await director('state')
  await another('state')
  await director('tasks', { ...studioTask, date: 'invalid' }, 400)
  await director('parse', { text: 'Фото' })
  assert.equal(await Promise.race([first, delay(60, 'quiet')]), 'quiet')

  const key = { 'Idempotency-Key': randomUUID() }
  const task = await director('tasks', studioTask, 200, key)
  assert.deepEqual(await first, signal)
  assert.deepEqual(await b.read(), signal)
  assert.equal((await another('state')).tasks[0].id, task.id)
  const pending = a.read()
  assert.deepEqual(await director('tasks', studioTask, 200, key), task)
  assert.equal(await Promise.race([pending, delay(60, 'quiet')]), 'quiet')
  await notifications.tick(Date.parse(studioTask.date + 'T09:30:00+03:00'))
  assert.deepEqual(await pending, signal)
  assert.deepEqual(await b.read(), signal)
  assert.equal((await another('state')).notifications[0].kind, 'unclaimed')

  await another('logout', {})
  assert.deepEqual(await b.read(), signal)
  assert.equal((await b.read()).done, true)
  assert.deepEqual(await a.read(), signal)
  await another('request', { text: 'Заказчик Иван, телефон +7(900)000-00-00' })
  assert.deepEqual(await a.read(), signal)
  studio.disconnect()
  assert.equal((await a.read()).done, true)
})
