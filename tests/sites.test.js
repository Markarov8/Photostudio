import test from 'node:test'
import assert from 'node:assert/strict'
import { api } from '../sites/api.js'
import { initial, reminders } from '../sites/studio.js'
import { database, provision } from './sites-fixture.js'

const task = { title:'Кафедра', date:'2040-01-03', time:'10:00', photo:true, video:false, contact:'', customer:'', location:'', notes:'' }
const example = 'На полигоне занятия 17.12 с 09:17 фото институт прокуратуры так мед ( ППС и аспиранты)'
function browser(env) {
  let cookie = ''
  const call = async (url, body, expected=200, headers={}) => {
    const res = await api(new Request('https://studio.example/api/' + url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin:'https://studio.example', cookie, 'content-type':'application/json', ...headers },
      body: JSON.stringify(body),
    }), env)
    const result = res.status === 204 ? undefined : await res.json()
    assert.equal(res.status, expected, url + ' ' + JSON.stringify(result)?.slice(0,100))
    const set = res.headers.get('set-cookie')
    if (set) {
      assert.match(set, /^__Host-studio-session=[^;]*; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Lax$/)
      cookie = set.split(';')[0]
    }
    assert.match(res.headers.get('cache-control'), /no-store/)
    return result
  }
  call.cookie = () => cookie
  return call
}
async function session(t, db = database()) {
  t.after(db.close)
  const { env, admin } = await provision(db)
  const call = browser(env)
  await call('login', admin)
  return Object.assign(call,{ env, admin })
}
const employee = () => ({ login:'staff', name:'Фотограф', director:false, photo:true, video:false, password:crypto.randomUUID() })

test('Sites protects identities, validates writes, keeps intake separate, and skips unchanged snapshots', async t => {
  const call = await session(t)
  const b = { 'oai-authenticated-user-id':'owner-b' }
  const guest = browser(call.env)
  assert.equal((await guest('state',undefined,200,b)).me,null)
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
  const first = await guest('request',{text:example},200,key)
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
  assert.equal(other.studioId,state.studioId)
  assert.equal(other.tasks.length,1)
  await guest('tasks/1',{updatedAt:next.tasks[0].updatedAt,deleted:true},401,b)
  await guest('login',{},400)
})
test('Sites supports unlimited credits, reminders, shared classes, comments and reversible deletion', async t => {
  const call = await session(t)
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
    people.push(await call('users',{name:'Сотрудник '+i, login:'staff'+i,password:crypto.randomUUID(),active:true,director:false,photo:false,video:true}))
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
  const call = await session(t)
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
  assert.equal(s.profiles[1].notifications.length,1)
  assert.equal(reminders(s,[a],start-hour),0)
  assert.equal(s.profiles[1].notifications.length,2)
})

test('Sites synchronizes changed IDs, preserves pins and excludes guests and deleted shoots', async t => {
  const call = await session(t)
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
  const away = await browser(call.env)('state', undefined, 200, { ...base, 'oai-authenticated-user-id':'another' })
  assert.equal(away.delta, undefined)
  assert.equal(away.tasks, undefined)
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
  const env = database(), call = await session(t, env)
  const future = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0,10)
  const first = await call('tasks', { ...task, date:future(5) })
  await call('pins', {taskId:first.id,pinned:true})
  const next = async () => (await env.DB.prepare('SELECT nextCheck FROM team_state WHERE id=?').bind(1).first()).nextCheck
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

test('Public visitors only see the login shell. A ChatGPT header never grants a session or access to old workspaces', async t => {
  const { env, admin } = await provision()
  t.after(env.close)
  const old = 'person-from-v1'
  await env.DB.prepare('INSERT INTO workspaces(owner,revision,data,nextCheck) VALUES(?,?,?,0)')
    .bind(old, crypto.randomUUID(), JSON.stringify(initial())).run()
  await env.DB.prepare('INSERT INTO shoots(owner,id,body,deleted) VALUES(?,1,?,0)').bind(old, JSON.stringify(task)).run()
  const visit = browser(env)
  const identity = { 'oai-authenticated-user-id':old, 'X-Kadr-Actor':'1' }
  for (const path of ['state','intake']) {
    const guest = await visit(path, undefined, 200, identity)
    assert.deepEqual(guest, { me:null, allowRequests:false, studioId:'', timeZone:'Europe/Moscow', demo:false, hosted:true })
  }
  for (const path of ['register','signup','users','users/1','tasks','tasks/1','password','intake/settings','parse','roles','preferences']) {
    await visit(path, {}, 401, identity)
  }
  await visit('activity',undefined,401,identity)
  await visit('request',{text:example},403)
  await visit('login',admin,403,{origin:'https://example.net'})
  await visit('login',admin,403,{'sec-fetch-site':'cross-site'})
  await visit('login',admin,415,{'content-type':'text/plain'})
  await visit('login',{login:'director',password:crypto.randomUUID()},401)
  await visit('login',{login:'nobody',password:crypto.randomUUID()},401)
  await visit('login',admin)
  const state = await visit('state',undefined,200,identity)
  assert.equal(state.tasks.length,0)
  assert.equal(state.users.length,1)
  assert.equal(state.me.director,true)
  assert.equal((await env.DB.prepare('SELECT owner FROM shoots WHERE owner=?').bind(old).first()).owner, old)
  assert.ok(!JSON.stringify(state).includes(admin.password))
  assert.ok(!JSON.stringify(state).includes('$2b$'))
  const token = visit.cookie().split('=')[1]
  assert.ok(!JSON.stringify(state).includes(token))
  assert.ok(!(await env.DB.prepare('SELECT userId FROM team_sessions WHERE digest=?').bind(token).first()))
  await visit('logout',{})
  assert.equal((await visit('state',undefined,200,{cookie:'__Host-studio-session='+token})).me,null)
})

test('Staff share the director calendar, never gain admin rights, keep personal alerts, settings and receipts', async t => {
  const call = await session(t)
  const account = employee()
  await call('users',{...account,director:true},403)
  await call('users',{...account,password:'tiny'},400)
  await call('users',{...account,password:'ф'.repeat(37)},400)
  await call('users',{...account,password:undefined},400)
  const user = await call('users',account)
  assert.equal(user.director,false)
  assert.ok(!('hash' in user) && !('password' in user))
  await call('users',{...account,login:account.login.toUpperCase()},409)
  const director = await call('state')
  const { id, ...self } = director.me
  assert.equal(id,1)
  await call('users/1',{...self,active:false},403)
  await call('users/1',{...self,director:false},403)
  await call('users/1',{...self,password:crypto.randomUUID()},403)
  const staff = browser(call.env)
  await staff('login',{login:' STAFF ',password:account.password})
  const first = await staff('state', undefined, 200, {
    'X-Studio-Revision':director.revision, 'X-Studio-Tasks':director.revision,
  })
  assert.equal(first.me.id,user.id)
  assert.equal(first.me.director,false)
  assert.equal(first.studioId,director.studioId)
  assert.notEqual(first.revision,director.revision)
  assert.equal(first.delta,undefined)
  assert.equal(first.users.find(u => u.id === 1).login,'')
  await staff('activity',undefined,403)
  for (const path of ['users','users/1','users/2','roles','intake/settings']) {
    await staff(path,{...account,director:true},403)
  }
  await staff('users/0',account,404)
  await staff('tasks',task,403,{'X-Kadr-Actor':'1'})
  await staff('tasks',{...task,createdBy:1},400)
  const key = { 'idempotency-key':crypto.randomUUID() }
  const created = await call('tasks',task,200,key)
  const state = await staff('state',undefined,200,{ 'X-Studio-Tasks':first.revision })
  assert.equal(state.tasks[0].id,created.id)
  assert.equal(state.notifications[0].kind,'new')
  assert.equal(state.delta.total,1)
  const taken = await staff('tasks/'+created.id+'/claim',{role:'photo',take:true})
  const commented = await staff('tasks/'+created.id,{updatedAt:taken.updatedAt,comment:'Приду'})
  assert.equal(commented.comments[0].authorId,user.id)
  await staff('preferences',{language:'en'})
  await staff('pins',{taskId:created.id,pinned:true})
  await staff('reminders',{taskId:created.id,minutes:[15]})
  await staff('read',{})
  const latest = await call('state')
  assert.deepEqual(latest.tasks[0].photoIds,[user.id])
  assert.equal(latest.tasks[0].comments[0].text,'Приду')
  assert.equal(latest.preferences.language,'ru')
  assert.deepEqual(latest.pins,[])
  assert.deepEqual(latest.taskReminders,{})
  assert.equal(latest.notifications[0].kind,'comment')
  assert.equal(latest.notifications[0].read,false)
  assert.equal((await staff('state')).preferences.language,'en')
  const second = await staff('tasks',task,200,key)
  assert.notEqual(second.id,created.id)
  assert.equal(second.createdBy,user.id)
  const log = await call('activity')
  assert.ok(log.entries.some(row => row.actor === user.id && row.action === 'claim' && row.target === created.id))
  assert.ok(!JSON.stringify(log).includes(account.password))
  await call('intake/settings',{allowRequests:true})
  const visitor = browser(call.env)
  const open = await visitor('intake')
  assert.ok(open.allowRequests)
  assert.deepEqual(Object.keys(await visitor('request',{text:example})),['id'])
  assert.ok(!('tasks' in await visitor('state')))
  await call('intake/settings',{allowRequests:false})
  await visitor('request',{text:example},403)
})

test('Password changes rotate sessions. Resets, disabling and expiry revoke access on every device', async t => {
  const call = await session(t)
  const one = browser(call.env), two = browser(call.env)
  const { login, password, ...details } = employee()
  const { id, ...fields } = await call('users',{ login, password, ...details })
  await one('login',{login,password})
  await two('login',{login,password})
  const old = one.cookie()
  const next = crypto.randomUUID()
  await one('password',{ password:crypto.randomUUID(),newPassword:next },401)
  await one('password',{ password,newPassword:password },400)
  await one('password',{ password,newPassword:next })
  assert.notEqual(old,one.cookie())
  assert.equal((await one('state',undefined,200,{cookie:old})).me,null)
  assert.equal((await one('state')).me.id,id)
  assert.equal((await two('state')).me,null)
  await two('tasks',task,401)
  await two('login',{login,password},401)
  await two('login',{login,password:next})
  const reset = crypto.randomUUID()
  await call('users/'+id,{...fields,password:reset})
  assert.equal((await one('state')).me,null)
  await two('tasks',task,401)
  await two('login',{login,password:next},401)
  await two('login',{login,password:reset})
  await call('users/'+id,{...fields,active:false})
  await two('tasks',task,401)
  await two('login',{login,password:reset},401)
  await call('users/'+id,fields)
  await two('tasks',task,401)
  await two('login',{login,password:reset})
  await call.env.DB.prepare('UPDATE team_sessions SET expires=1 WHERE userId=?').bind(id).run()
  assert.equal((await two('state')).me,null)
  const fresh = crypto.randomUUID()
  await call('password',{password:call.admin.password, newPassword:fresh})
  await one('login',call.admin,401)
  await one('login',{login:'director',password:fresh})
  assert.equal((await one('state')).me.director,true)
})

test('Login attempt limits survive an isolated browser and expire without a server restart', async t => {
  const call = await session(t)
  for (let i=0;i<10;i++) await browser(call.env)('login',{login:'visitor',password:crypto.randomUUID()},401)
  await browser(call.env)('login',{login:'VISITOR',password:crypto.randomUUID()},429)
  await call.env.DB.prepare('UPDATE team_limits SET expires=?').bind(1).run()
  await browser(call.env)('login',{login:'visitor',password:crypto.randomUUID()},401)
})

test('Two first logins create one director. A revoked session cannot commit an already started edit', async t => {
  const {env,admin,proof} = await provision(database(), false)
  t.after(env.close)
  const a = browser(env), b = browser(env)
  const h = {'x-studio-provision':proof}
  await a('login',admin,401)
  await b('login',{...admin,password:crypto.randomUUID()},401,h)
  await a('login',admin,401,{'x-studio-provision':'x'.repeat(88)})
  assert.equal(await env.DB.prepare('SELECT id FROM team_state WHERE id=?').bind(1).first(),undefined)
  await Promise.all([a('login',admin,200,h),b('login',admin,200,h)])
  assert.equal((await a('state')).studioId,(await b('state')).studioId)
  assert.equal((await b('state')).users.length,1)
  const batch = env.DB.batch
  let interrupted = false
  env.DB.batch = async writes => {
    if (!interrupted && writes.length >= 4) {
      interrupted = true
      await env.DB.prepare('DELETE FROM team_sessions WHERE userId=?').bind(1).run()
    }
    return batch(writes)
  }
  await a('tasks',task,401)
  assert.ok(interrupted)
  await b('login',admin)
  assert.equal((await b('state')).tasks.length,0)
  assert.equal((await b('activity')).entries.filter(n=>n.action==='create').length,0)
})
