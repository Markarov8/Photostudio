import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { api } from '../sites/api.js'
import { checkCloud } from '../scripts/check-cloud.mjs'
import { adapter, provision } from './sites-fixture.js'
import { configuration, expiredFiles, initialize, latest, makeBackup, publicKey, restore, startCloudBackup } from '../server/cloud-backup.js'

const origin='https://studio.example.chatgpt.site'
const task={title:'Репетиция', date:'2041-11-04', time:'11:05', photo:true, video:false, contact:'', customer:'', location:'', notes:''}
async function fixture(t) {
  const {env,admin}=await provision()
  const root=mkdtempSync(join(tmpdir(),'studio-archive-'))
  t.after(()=>{ env.close(); rmSync(root,{recursive:true,force:true}) })
  const file=join(root,'keys','settings.json'), dir=join(root,'cloud')
  env.STUDIO_BACKUP_PUBLIC=initialize(file,origin,dir)
  assert.equal(env.STUDIO_BACKUP_PUBLIC,publicKey(file))
  const cfg=configuration(file)
  const fetcher=(url,options)=>api(new Request(url,options),env)
  let cookie=''
  async function send(path,body) {
    const response=await fetcher(origin+'/api/'+path,{method:'POST',
      headers:{ origin, cookie, 'content-type':'application/json','idempotency-key':randomUUID() },body:JSON.stringify(body)})
    if (response.headers.get('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0]
    return response
  }
  assert.equal((await send('login',admin)).status,200)
  return {cfg,dir,file,env,root,send,fetcher,admin}
}

test('A director cookie does not grant exports. Each valid signature is single-use, page and origin bound',async t=>{
  const {cfg,send,fetcher,env,file,dir}=await fixture(t)
  assert.equal((await send('backup',{})).status,401)
  assert.throws(()=>initialize(file,origin,dir),/ALREADY_CONFIGURED/)
  assert.throws(()=>initialize(file,'http://studio.example',dir),/SITE_ORIGIN/)
  const data=await makeBackup(cfg,async(url,o)=>{
    const args=JSON.parse(o.body)
    const other='https://different.example.chatgpt.site'
    assert.equal((await fetcher(other+'/api/backup',{...o,headers:{...o.headers,origin:other}})).status,401)
    for (const delta of [{table:'team_accounts'},{offset:100},{at:1},{nonce:randomUUID()}]) {
      assert.equal((await fetcher(url,{...o,body:JSON.stringify({...args,...delta})})).status,401)
    }
    const value=await fetcher(url,o)
    assert.equal(value.status,200)
    assert.match(value.headers.get('cache-control'),/no-store/)
    assert.equal((await fetcher(url,o)).status,401)
    return value
  })
  assert.equal(data.sessions,0)
  delete env.STUDIO_BACKUP_PUBLIC
  await assert.rejects(makeBackup(cfg,fetcher),/HTTP_401/)
  assert.equal(latest(dir),join(dir,data.file))
})

test('Round-trip D1 migrations, users, passwords, shoots, receipts, history and pagination without granting sessions',async t=>{
  const {cfg,dir,env,root,send,fetcher,admin}=await fixture(t)
  assert.equal((await send('users',{login:'staff',name:'Оператор',director:false,photo:true,video:false,password:randomUUID()})).status,200)
  assert.equal((await send('tasks',task)).status,200)
  await env.DB.prepare('INSERT INTO workspaces VALUES(?,?,?,?)').bind('archive',randomUUID(),'{}',0).run()
  for (let i=1;i<=200;i++) {
    await env.DB.prepare('INSERT INTO shoots VALUES(?,?,?,?)').bind('archive',i,JSON.stringify({id:i,deleted:true}),1).run()
  }
  let calls=0
  const report=await makeBackup(cfg,async(url,o)=>{
    calls++
    if (calls===2) assert.equal((await send('tasks',{...task,title:'Событие'})).status,200)
    return fetcher(url,o)
  })
  assert.equal(calls,5,'raced snapshot restarted with new revision')
  assert.equal(report.integrity,'ok')
  assert.equal(report.accounts,2)
  assert.equal(report.events,2)
  assert.equal(report.counts.receipts,2)
  assert.equal(report.counts.shoots,202)
  const path=latest(dir), target=join(root,'check.sqlite'), bytes=readFileSync(path)
  assert.ok(!bytes.includes('Репетиция') && !bytes.includes('director'))
  assert.deepEqual({file:report.file,...restore(path,cfg.key,target)},report)
  const db=new DatabaseSync(target,{readOnly:true})
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    assert.equal(db.prepare('SELECT count(*) n FROM team_sessions').get().n,0)
    assert.equal(db.prepare('SELECT count(*) n FROM team_limits').get().n,0)
    const account=db.prepare('SELECT * FROM team_accounts WHERE userId=1').get()
    assert.equal(account.login,admin.login)
    assert.deepEqual(account,await env.DB.prepare('SELECT * FROM team_accounts WHERE userId=1').bind().first())
    assert.equal(db.prepare('SELECT count(*) n FROM team_activity').get().n,report.counts.team_activity)
  } finally { db.close() }
  // Use the restored file in isolation with the real worker. Test a new
  // session, a calendar read and a write, not just physical table counts.
  const recovered=adapter(new DatabaseSync(target))
  try {
    const signIn=await api(new Request(origin+'/api/login',{
      method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(admin)
    }),recovered)
    assert.equal(signIn.status,200)
    const cookie=signIn.headers.get('set-cookie').split(';')[0]
    const state=await (await api(new Request(origin+'/api/state',{headers:{cookie}}),recovered)).json()
    assert.equal(state.tasks.length,report.events)
    assert.equal(state.users.length,report.accounts)
    assert.equal((await api(new Request(origin+'/api/tasks',{
      method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(task)
    }),recovered)).status,200)
    assert.equal((await env.DB.prepare('SELECT count(*) n FROM shoots').bind().first()).n,202)
  } finally { recovered.close() }
  assert.throws(()=>restore(path,cfg.key,target),/DEST_EXISTS/)
  assert.throws(()=>restore(path,randomBytes(32)))
  const bad=join(dir,'damaged.fsbk')
  bytes[bytes.length-1]^=1
  writeFileSync(bad,bytes)
  assert.throws(()=>restore(bad,cfg.key))
  assert.equal(latest(dir),path)
})

test('Reject incomplete or inconsistent pages, never rotate the good file after a failure',async t=>{
  const {cfg,dir,send,fetcher}=await fixture(t)
  await send('tasks',task)
  const first=await makeBackup(cfg,fetcher)
  for(const [mutate,code] of [
    [v=>v.rows.team_accounts.pop(),/PAGE_MISSING/],
    [v=>v.rows.shoots[0].id++,/SHOOT/],
    [v=>v.rows.team_accounts[0].active=0,/ACCOUNT/],
    [v=>v.migration='different',/FORMAT/],
  ]) {
    await assert.rejects(makeBackup(cfg,async(url,o)=>{
      const data=await (await fetcher(url,o)).json()
      mutate(data)
      return Response.json(data)
    }),code)
  }
  assert.deepEqual(readdirSync(dir),[first.file])
  assert.deepEqual({file:first.file,...restore(latest(dir),cfg.key)},first)
})

test('Host attempts on startup, retries after an outage, deduplicates concurrent ticks and remembers success on restart',async t=>{
  const {file,dir,fetcher}=await fixture(t)
  const status=()=>JSON.parse(readFileSync(join(dir,'status.json'),'utf8'))
  let ok=false, requests=0
  const config={fetcher:(...a)=>{requests++; return ok ? fetcher(...a) : new Response('',{status:403})}}
  const sync=startCloudBackup(file,config)
  await sync.tick()
  assert.equal(status().code,'HTTP_403')
  assert.equal(status().ok,false)
  ok=true
  await Promise.all([sync.tick(),sync.tick(),sync.tick()])
  assert.equal(status().ok,true)
  assert.equal(latest(dir),join(dir,status().lastSuccess.file))
  await sync.close()
  const restart=startCloudBackup(file,config)
  await restart.close()
  assert.equal(requests,2)
})

test('Health check opens the scheduled archive offline, never lets a manual copy hide an outage or corrupt file',async t=>{
  const {file,cfg,dir,send,fetcher}=await fixture(t)
  assert.equal(checkCloud(file).ok,false)
  const status=join(dir,'status.json')
  const sync=startCloudBackup(file,{fetcher})
  const scheduled=await sync.tick()
  await sync.close()
  const at=Date.parse(scheduled.at)
  const contents=readFileSync(status,'utf8')
  const report=JSON.parse(contents)
  const result=checkCloud(file,at+60000)
  assert.equal(result.ok,true)
  assert.match(result.lines.join(' '),/Событий общей команды — 0/)
  assert.match(result.lines.join(' '),/МСК/)
  assert.equal(readFileSync(status,'utf8'),contents)
  assert.equal((await send('tasks',task)).status,200)
  const manual=await makeBackup(cfg,fetcher)
  assert.equal(manual.events,1)
  assert.deepEqual(checkCloud(file,at+60000),result)
  assert.equal(checkCloud(file,at+66*60000).ok,false)
  assert.equal(checkCloud(file,at-2*60000).ok,false)
  assert.equal(checkCloud(file,at+60*60000).ok,true)
  writeFileSync(status,JSON.stringify({...report,ok:false,code:'HTTP_403'}))
  const blocked=checkCloud(file)
  assert.equal(blocked.ok,false)
  assert.match(blocked.lines.join(' '),/403/)
  assert.match(blocked.lines.join(' '),/Целостность/)
  writeFileSync(status,JSON.stringify({...report,lastSuccess:{...scheduled,file:'../keys/reader.pem'}}))
  assert.equal(checkCloud(file).ok,false)
  writeFileSync(status,contents)
  const original=join(dir,scheduled.file)
  writeFileSync(original,'broken')
  const bad=checkCloud(file)
  assert.equal(bad.ok,false)
  assert.match(bad.lines.join(' '),/Не удалось восстановить/)
  assert.equal(readFileSync(original,'utf8'),'broken')
  assert.equal(restore(join(dir,manual.file),cfg.key).events,1)
  assert.deepEqual(readdirSync(dir).sort(),[manual.file,scheduled.file,'status.json'].sort())
})

test('Keep all recent copies and last of each UTC day for 30 days, leave unrelated files alone',()=>{
  const now=Date.parse('2040-09-10T12:00:00Z')
  const name=h=>'studio-'+new Date(now-h*3600000).toISOString().replace(/[:.]/g,'-')+'-12345678.fsbk'
  const files=[0,1,44,45,54,55,80,81,744].map(name).concat(['manual.fsbk','status.json',name(800)+'.partial'])
  assert.deepEqual(expiredFiles(files,now),[54,55,81,744].map(name))
})
