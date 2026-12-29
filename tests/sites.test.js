import test from 'node:test'
import assert from 'node:assert/strict'
import { api } from '../sites/api.js'
import { initial, reminders } from '../sites/studio.js'
import { database } from './sites-fixture.js'

const task = { title:'Кафедра', date:'2040-01-03', time:'10:00', photo:true, video:false, contact:'', customer:'', location:'', notes:'' }
const example = 'На полигоне занятия 17.12 с 09:17 фото институт прокуратуры так мед ( ППС и аспиранты)'
function session(t, env = database()) {
  t.after(env.close)
  return async (url, body, expected=200, headers={}) => {
    const res = await api(new Request('https://studio.example/api/' + url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'oai-authenticated-user-id':'owner-a', 'content-type':'application/json', ...headers },
      body: JSON.stringify(body),
    }), env)
    const result = res.status === 204 ? undefined : await res.json()
    assert.equal(res.status, expected, url + ' ' + JSON.stringify(result)?.slice(0,100))
    return result
  }
}
test('Sites protects identities, validates writes, keeps intake separate, and skips unchanged snapshots', async t => {
  const call = session(t)
  const b = { 'oai-authenticated-user-id':'owner-b' }
  await call('state', undefined, 401, { 'oai-authenticated-user-id':'' })
  const state = await call('state')
  assert.equal(state.hosted, true)
  assert.equal(state.tasks.length, 0)
  assert.equal(state.me.director, true)
  await call('state',undefined,204,{ 'X-Studio-Revision':state.revision })
  await call('tasks', task,403,{origin:'https://other.invalid'})
  await call('tasks', task,403,{'X-Kadr-Actor':'5'})
  await call('tasks', task,403,{'X-Kadr-Studio':'wrong'})
  await call('tasks', { ...task, notes:'x'.repeat(50000) },413)
  await call('request',{text:example},403)
  await call('intake/settings',{allowRequests:true})
  const intake = await call('intake')
  assert.equal(intake.me,null)
  assert.equal('tasks' in intake,false)
  const key = { 'idempotency-key':crypto.randomUUID() }
  const first = await call('request',{text:example},200,key)
  assert.deepEqual(Object.keys(first), ['id'])
  await call('intake/settings',{allowRequests:false})
  assert.deepEqual(first, await call('request',{text:example},200,key))
  await call('request',{text:'other'},409,key)
  const next = await call('state',undefined,200,{'X-Studio-Revision':state.revision})
  assert.equal(next.tasks.length,1)
  assert.equal(next.tasks[0].customer,'Институт прокуратуры')
  assert.equal(next.tasks[0].location,'полигон')
  assert.equal(next.notifications[0].kind,'new')
  await call('read',{throughId:next.notifications[0].id})
  assert.equal((await call('state')).notifications[0].read,true)
  const other = await call('state',undefined,200,b)
  assert.notEqual(other.studioId,state.studioId)
  assert.equal(other.tasks.length,0)
  await call('tasks/1',{updatedAt:next.tasks[0].updatedAt,deleted:true},404,b)
  await call('login',{},404)
})
test('Sites supports unlimited credits, reminders, shared classes, comments and reversible deletion', async t => {
  const call = session(t)
  const parsed = await call('parse',{text:'Фото «Репортаж» 18.06.2031 с 10:00 до 22:30 в холле МИРЭА, 20521'})
  assert.equal(parsed.time,'10:00')
  assert.equal(parsed.endTime,undefined)
  assert.match(parsed.notes,/22:30/)
  const id = crypto.randomUUID()
  await call('classes',{ id, name:'Кампус', color:'#00eeff' })
  await call('classes/'+id,{name:'Занятия', color:'#00aaff'})
  await call('roles',{director:'Руководитель',photo:'Фото',video:'Видео'})
  await call('preferences',{language:'en', reminderMinutes:[5,60]})
  await call('preferences',{channel:'push'},400)
  const a = await call('tasks',{...task,classId:id})
  const url = 'tasks/'+a.id
  const people = []
  for (let i=0;i<5;i++) {
    people.push(await call('users',{name:'Сотрудник '+i, login:'staff'+i,active:true,director:false,photo:false,video:true}))
  }
  const team = await call(url,{updatedAt:a.updatedAt,photoIds:people.map(u => u.id)})
  assert.equal(team.photoIds.length,5)
  await call(url,{updatedAt:a.updatedAt,comment:'stale'},409)
  const mine = await call(url+'/claim',{role:'photo',take:true})
  assert.equal(mine.photoIds.length,6)
  await call('pins',{taskId:a.id,pinned:true})
  await call('reminders',{taskId:a.id,minutes:[15,0]})
  await call('users/'+people[0].id,{name:'Первый',login:'staff0',active:false,director:false,photo:false,video:true})
  const state = await call('state')
  assert.equal(state.tasks[0].photoIds.length,5)
  assert.equal(state.classes[0].name,'Занятия')
  assert.equal(state.roleNames.photo,'Фото')
  assert.equal(state.preferences.language,'en')
  assert.deepEqual(state.taskReminders[a.id],[15,0])
  assert.deepEqual(state.pins,[a.id])
  const thread = await call(url,{updatedAt:state.tasks[0].updatedAt,comment:'Проверить'})
  const done = await call(url,{updatedAt:thread.updatedAt,status:'done'})
  assert.equal((await call('state')).tasks[0].status,'done')
  const gone = await call(url,{updatedAt:done.updatedAt,deleted:true})
  assert.equal((await call('state')).tasks.length,0)
  const restored = await call(url,{updatedAt:gone.updatedAt,deleted:false})
  assert.equal(restored.comments[0].text,'Проверить')
})
test('Sites concurrent writers retain one edit, deduplicate identical retries and preserve independent writes',async t=>{
  const call = session(t)
  const key = {'idempotency-key':crypto.randomUUID()}
  const [a,b] = await Promise.all([call('tasks',task,200,key),call('tasks',task,200,key)])
  assert.deepEqual(a,b)
  const edit = {updatedAt:a.updatedAt,title:'План'}
  await Promise.all([call('tasks/'+a.id,edit),call('tasks/'+a.id,{...edit,title:'Другое'},409)])
  await Promise.all([call('tasks',task),call('tasks',task),call('tasks',task)])
  assert.equal((await call('state')).tasks.length,4)
})
test('Sites checks in-app reminders at the next due time without duplicate alerts',()=>{
  const s = initial()
  const a = { ...task, id:2, status:'open', photoIds:[],videoIds:[], createdAt:'2039-10-10T00:00:00Z' }
  const hour = 3600000, start=Date.parse('2040-01-03T07:00:00Z')
  assert.equal(reminders(s,[a],start-25*hour),start-24*hour)
  assert.equal(reminders(s,[a],start-24*hour),start-hour)
  reminders(s,[a],start-24*hour+1000)
  assert.equal(s.notifications.length,1)
  assert.equal(reminders(s,[a],start-hour),0)
  assert.equal(s.notifications.length,2)
})

test('Sites synchronizes changed IDs, preserves pins and excludes other owners and deleted shoots', async t => {
  const call = session(t)
  const first = await call('tasks', task)
  const other = await call('tasks', { ...task, title: 'Вторая' })
  await call('pins', { taskId:first.id, pinned:true })
  const before = await call('state')
  const base = { 'X-Studio-Tasks':before.revision }
  const changed = await call('tasks/' + other.id, { updatedAt:other.updatedAt, title:'Текст изменён' })
  const latest = await call('state', undefined, 200, base)
  assert.deepEqual(latest.tasks, [changed])
  assert.deepEqual(latest.pins, [first.id])
  assert.deepEqual(latest.delta, { from:before.revision, removed:[], total:2 })
  const away = await call('state', undefined, 200, { ...base, 'oai-authenticated-user-id':'another' })
  assert.equal(away.delta, undefined)
  assert.deepEqual(away.tasks, [])
  const deleted = await call('tasks/' + first.id, { updatedAt:first.updatedAt, deleted:true })
  const hidden = await call('state', undefined, 200, base)
  assert.deepEqual(hidden.delta, { from:before.revision, removed:[first.id], total:1 })
  assert.deepEqual(hidden.tasks, [changed])
  assert.deepEqual(hidden.pins, [])
  await call('tasks/' + first.id, { updatedAt:deleted.updatedAt, deleted:false })
  const back = await call('state', undefined, 200, { 'X-Studio-Tasks':hidden.revision })
  assert.equal(back.tasks.length, 1)
  assert.equal(back.tasks[0].id, first.id)
  assert.deepEqual(back.pins, [first.id])
  await call('read', {})
  const meta = await call('state', undefined, 200, { 'X-Studio-Tasks':back.revision })
  assert.deepEqual(meta.tasks, [])
  assert.deepEqual(meta.pins, [first.id])
  for (let i=0;i<17;i++) await call('read', {})
  const expired = await call('state', undefined, 200, base)
  assert.equal(expired.delta, undefined)
  assert.equal(expired.tasks.length, 2)
})

test('Sites reads only the edited card and keeps earlier reminders while mutating another task', async t => {
  const env = database(), call = session(t, env)
  const future = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0,10)
  const first = await call('tasks', { ...task, date:future(5) })
  await call('pins', {taskId:first.id,pinned:true})
  const next = async () => (await env.DB.prepare('SELECT nextCheck FROM workspaces WHERE owner=?').bind('owner-a').first()).nextCheck
  const earliest = await next()
  assert.ok(earliest > Date.now())
  const existing = []
  for (let i=0;i<20;i++) existing.push(await call('tasks', { ...task, date:future(9+i) }))
  const initial = await call('state')
  const target = existing.at(-1)
  const before = env.counts.shootRows
  const edited = await call('tasks/'+target.id, { updatedAt:target.updatedAt, title:'Смена темы' })
  assert.equal(earliest, await next())
  assert.equal(env.counts.shootRows-before, 1)
  const delta = await call('state', undefined, 200, { 'X-Studio-Tasks':initial.revision })
  assert.deepEqual(delta.tasks, [edited])
  assert.equal(delta.delta.total, 21)
  assert.deepEqual(delta.pins,[first.id])
  assert.equal(env.counts.shootRows-before, 2)
  await call('state', undefined, 204, { 'X-Studio-Revision':delta.revision })
  assert.equal(env.counts.shootRows-before, 2)
  await call('reminders',{taskId:target.id, minutes:[120]})
  await call('tasks/'+target.id, { updatedAt:edited.updatedAt, date:future(2) })
  assert.ok((await next()) < earliest)
})
