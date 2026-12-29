import { once } from 'node:events'
import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { strict as assert } from 'node:assert'
import { createApp } from '../server/app.js'
import { atomic, dbFile } from '../server/storage.js'

// Never accept a URL, credentials or a DB path. The whole benchmark is local,
// with a second Node process as HTTP client and temporary synthetic demo data.
const file = fileURLToPath(import.meta.url)
const round = value => Math.round(value * 100) / 100
async function serve(n) {
  const dir = mkdtempSync(join(tmpdir(),'studio-load-'))
  process.env.OLLAMA_MODEL = ''
  const {app,db,close,disconnect} = await createApp({dir,demo:true,background:false,backupDir:join(dir,'backups')})
  const insert = db.prepare('INSERT INTO tasks(createdBy,photoId,videoId,data) VALUES(1,2,NULL,?)')
  const count = db.prepare('SELECT count(*) AS n FROM tasks').get().n
  atomic(db,()=>{
    for (let i=count;i<n;i++) {
      const date = new Date(Date.UTC(2031,0,1+Math.floor(i/4))).toISOString().slice(0,10)
      insert.run(JSON.stringify({
        title:'Репортаж с мероприятия '+i,date,time:(10+i%4*2)+':00',photo:true,video:i%5===0,source:'staff',
        archives: i%2===0 ? ['https://example.org/studio/'+i] : [],location:'Корпус 1, аудитория '+(100+i%48),
        customer:'Кафедра '+(1+i%18),contact:'dept'+(i%18)+'@example.org, 8 (499) 600-80-80 доб. 55555',
        notes:'Условная заявка для локального теста расписания. Встреча участников, репортаж и общий кадр в зале.',
        clarified:false, status: i%3===0 ? 'done' : 'open', createdAt:'2026-01-03T02:05:04.000Z',updatedAt:'2026-01-03T02:05:04.000Z',
      }))
    }
  })
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  const server = app.listen(0,'127.0.0.1')
  await once(server,'listening')
  process.send({port:server.address().port,dbBytes:statSync(dbFile(dir)).size})
  process.on('message',async msg=>{
    if(msg==='stop') {
      disconnect()
      server.closeAllConnections()
      await new Promise(resolve=>server.close(resolve))
      await close()
      rmSync(dir,{recursive:true,force:true,maxRetries:5})
      process.disconnect()
    } else process.send({rss:round(process.memoryUsage.rss()/1048576),cpu:process.cpuUsage()})
  })
}

async function measure(n, users) {
  const child = fork(file,['serve',String(n)],{stdio:['ignore','ignore','inherit','ipc']})
  const ready = once(child,'message').then(([m])=>m)
  const exited = once(child,'exit')
  const meta = await Promise.race([ready,exited.then(()=>{throw Error('server stopped')})])
  const url = 'http://127.0.0.1:' + meta.port + '/api/'
  const sessions = []
  async function get(client, conditional=false, delta=false) {
    const headers = client ? {cookie:client.cookie} : {}
    if (conditional) headers['X-Studio-Revision']=client.rev
    if (delta) headers['X-Studio-Tasks']=client.rev
    const res = await fetch(url+'state',{headers,signal:AbortSignal.timeout(15000)})
    assert.equal(res.status,conditional?204:200)
    const raw = Buffer.from(await res.arrayBuffer())
    if (conditional) { assert.equal(raw.length,0); return }
    const value = JSON.parse(raw)
    if (delta) {
      assert.equal(value.delta.from,client.rev)
      assert.equal(value.delta.total,n)
      assert.equal(value.tasks.length,1)
    } else assert.equal(value.tasks.length,n)
    if(client) client.rev = value.revision
    return {raw,value,cookie:res.headers.get('set-cookie')?.split(';')[0]}
  }
  async function stats() {
    const msg=once(child,'message')
    child.send('stats')
    return (await msg)[0]
  }
  async function batch(loops,action) {
    const dt=[],start=performance.now()
    for(let i=0;i<loops;i++) await Promise.all(sessions.map(async client=>{
      const at = performance.now()
      await action(client)
      dt.push(performance.now()-at)
    }))
    dt.sort((a,b)=>a-b)
    return {requests:dt.length,rps:round(dt.length*1000/(performance.now()-start)),p50:round(dt[Math.ceil(dt.length*.5)-1]),p95:round(dt[Math.ceil(dt.length*.95)-1])}
  }
  try {
    let sample, item
    for(let i=0;i<users;i++) {
      const {raw,value,cookie}=await get()
      if(!sample){ sample=raw;item=value.tasks[0] }
      const ctrl=new AbortController()
      const stream=await fetch(url+'events',{headers:{cookie},signal:ctrl.signal})
      const reader=stream.body.getReader()
      assert.match(new TextDecoder().decode((await reader.read()).value),/connected/)
      sessions.push({cookie,rev:value.revision,reader,ctrl})
    }
    await batch(1,c=>get(c))
    const cached = await batch(15,c=>get(c,true))
    const full = await batch(5,c=>get(c))
    const writes=[]
    const bursts=[]
    const deltaBytes=[]
    for(let i=0;i<5;i++){
      const started=performance.now()
      const res = await fetch(url+'tasks/'+item.id,{method:'POST',
        headers:{cookie:sessions[0].cookie,'content-type':'application/json','idempotency-key':crypto.randomUUID()},
        body:JSON.stringify({updatedAt:item.updatedAt,title:'Задание '+n+' '+i})})
      assert.equal(res.status,200)
      item=await res.json()
      writes.push(round(performance.now()-started))
      await Promise.all(sessions.map(async c=>{
        const evt=new TextDecoder().decode((await c.reader.read()).value)
        assert.match(evt,/event: refresh/)
        const {raw,value}=await get(c,false,true)
        deltaBytes.push(raw.length)
        assert.equal(value.tasks[0].title,item.title)
      }))
      bursts.push(round(performance.now()-started))
    }
    const {rss}=await stats()
    return {n,users,bytes:sample.length,gzipBytes:gzipSync(sample).length,dbBytes:meta.dbBytes,serverRSSMiB:rss,
      cached,full,deltaBytesMax:Math.max(...deltaBytes),writeMaxMs:Math.max(...writes),allSessionsMaxMs:Math.max(...bursts)}
  } finally {
    for(const c of sessions) c.ctrl.abort()
    if(child.connected) child.send('stop')
    await exited
  }
}
if (process.argv[2]==='serve' && process.send) await serve(Number(process.argv[3]))
else {
  for (const [n,users] of [[100,5],[500,20],[1000,20],[2000,20]]) {
    console.log(JSON.stringify(await measure(n,users)))
  }
}
