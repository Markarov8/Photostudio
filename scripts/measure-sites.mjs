// Count SQL statements, returned schedule rows and response sizes with an
// in-memory D1 fixture. No Sites credentials, production URL or live data.
import { strict as assert } from 'node:assert'
import { api } from '../sites/api.js'
import { provision } from '../tests/sites-fixture.js'

async function measure(n) {
  const { env, admin } = await provision()
  let cookie = ''
  async function send(path, body, conditional) {
    const snapshot = { ...env.counts }
    const result = await api(new Request('https://studio.example/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { cookie,  'content-type':'application/json',
        ...(body ? { 'idempotency-key':crypto.randomUUID() } : {}),
        ...(conditional ? { 'X-Studio-Revision':conditional, 'X-Studio-Tasks':conditional } : {}) },
      body: body && JSON.stringify(body),
    }), env)
    if (result.headers.has('set-cookie')) cookie = result.headers.get('set-cookie').split(';')[0]
    const raw = await result.text()
    assert.ok(result.ok)
    return {
      data: raw ? JSON.parse(raw) : undefined,
      metrics: { status: result.status, bytes:Buffer.byteLength(raw),
        statements:env.counts.statements - snapshot.statements, returnedCards:env.counts.shootRows - snapshot.shootRows }
    }
  }
  try {
    await send('login', admin)
    await send('state')
    let card
    for (let i=0;i<n;i++) {
      const date = new Date(Date.UTC(2031,0,1+Math.floor(i/4))).toISOString().slice(0,10)
      const created = await send('tasks', {
        title:'Репортаж с мероприятия '+i, date, time:(10+i%4*2)+':00', photo:true, video:i%5===0,
        archives: i%2===0 ? ['https://example.org/studio/'+i] : [], location:'Корпус 1, аудитория '+(100+i%48),
        customer:'Кафедра '+(1+i%18), contact:'dept'+(i%18)+'@example.org, 8 (499) 600-80-80 доб. 55555',
        notes:'Условная заявка для локального теста расписания. Встреча участников, репортаж и общий кадр в зале.',
      })
      card = created.data
    }
    const cold = await send('state')
    assert.equal(cold.data.tasks.length, n)
    const revision = cold.data.revision
    const idle = await send('state', undefined, revision)
    assert.equal(idle.metrics.status, 204)
    const edit = await send('tasks/' + card.id, {updatedAt:card.updatedAt, title:'Смена темы'})
    const next = await send('state', undefined, revision)
    assert.deepEqual(next.data.tasks, [edit.data])
    assert.equal(next.data.delta.total,n)
    console.log(JSON.stringify({n, first:cold.metrics, idle:idle.metrics, edit:edit.metrics, refresh:next.metrics}))
  } finally { env.close() }
}
for (const n of [100, 500, 1000, 2000]) await measure(n)
