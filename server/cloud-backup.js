// An authenticated, versioned logical backup of the Site's durable D1 data.
// Archive keys stay on the host. A site cannot issue a restore or a shell command.
import { DatabaseSync } from 'node:sqlite'
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync,
  randomBytes, randomUUID, sign } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { archiveTables, format, migration, pageRows, signatureInput } from '../shared/cloud-schema.js'

const magic = Buffer.from('STUDIOD1\x01','binary')
const tables = Object.keys(archiveTables)
const ms = 3600000
const check = (v,code) => { if (!v) throw Object.assign(Error(code),{code}) }
const schemaPath = new URL('../drizzle/',import.meta.url)
const migrations = JSON.parse(readFileSync(new URL('meta/_journal.json',schemaPath),'utf8')).entries
const filePattern = /^studio-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9]{8}\.fsbk$/

function saveNew(path,bytes) {
  const fd = openSync(path,'wx',0o600)
  try { writeFileSync(fd,bytes); fsyncSync(fd) }
  finally { closeSync(fd) }
}
function seal(value,key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(magic)
  const payload = gzipSync(Buffer.from(JSON.stringify(value)))
  const data = Buffer.concat([cipher.update(payload),cipher.final()])
  return Buffer.concat([magic,iv,cipher.getAuthTag(),data])
}
function unseal(bytes,key) {
  check(bytes.subarray(0,magic.length).equals(magic) && bytes.length > magic.length + 28,'ARCHIVE_HEADER')
  const k = magic.length
  const cipher = createDecipheriv('aes-256-gcm',key,bytes.subarray(k,k+12))
  cipher.setAAD(magic)
  cipher.setAuthTag(bytes.subarray(k+12,k+28))
  const payload = Buffer.concat([cipher.update(bytes.subarray(k+28)),cipher.final()])
  return JSON.parse(gunzipSync(payload,{maxOutputLength:512*1024*1024}).toString('utf8'))
}

function originOf(raw) {
  const url = new URL(raw)
  check(url.protocol === 'https:' && url.origin===raw && url.hostname.endsWith('.chatgpt.site'),'SITE_ORIGIN')
  return url.origin
}
export function initialize(configFile,site,folder) {
  const origin = originOf(site)
  const keys = dirname(resolve(configFile))
  mkdirSync(keys,{recursive:true,mode:0o700})
  const dir = resolve(folder)
  mkdirSync(dir,{recursive:true, mode:0o700})
  check(!existsSync(configFile) && !existsSync(join(keys,'reader.pem')) && !existsSync(join(keys,'archive.key')),'ALREADY_CONFIGURED')
  const pair = generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  saveNew(join(keys,'reader.pem'),pair.privateKey.export({format:'pem',type:'pkcs8'}))
  saveNew(join(keys,'archive.key'),randomBytes(32))
  // Deliberately keep keys out of the rotation directory.
  saveNew(configFile,JSON.stringify({origin,dir,intervalMinutes:60},null,2)+'\n')
  return publicKey(configFile)
}
export function publicKey(configFile) {
  const key = readFileSync(join(dirname(resolve(configFile)),'reader.pem'))
  return createPublicKey(key).export({format:'der',type:'spki'}).toString('base64')
}
export function configuration(configFile) {
  const root = dirname(resolve(configFile))
  const {origin,dir,intervalMinutes} = JSON.parse(readFileSync(configFile,'utf8'))
  check(dir && resolve(dir)===dir && intervalMinutes >= 15 && intervalMinutes <= 1440,'CONFIG')
  return { origin:originOf(origin),dir,intervalMinutes,
    reader:createPrivateKey(readFileSync(join(root,'reader.pem'))), key:readFileSync(join(root,'archive.key')) }
}
async function request(config, fetcher, table='all', offset=0) {
  const args = {at:Date.now(),nonce:randomUUID(),table,offset}
  const text = signatureInput(config.origin,args)
  const proof = sign('sha256',Buffer.from(text),{key:config.reader,dsaEncoding:'ieee-p1363'}).toString('base64')
  const response = await fetcher(config.origin + '/api/backup',{
    method:'POST', headers:{'content-type':'application/json',origin:config.origin},
    body:JSON.stringify({...args,proof}),redirect:'error',signal:AbortSignal.timeout(45000),
  })
  check(response.status===200,'HTTP_'+response.status)
  check(response.headers.get('content-type')?.startsWith('application/json'),'NOT_JSON')
  const part = await response.json()
  check(part.format===format && part.migration===migration && part.offset===offset,'FORMAT')
  return part
}

async function download(config, fetcher) {
  const first = await request(config,fetcher)
  const { rows, counts, revision, lastEvent, studioId } = first
  check(typeof studioId==='string' && typeof revision==='string' && counts.team_state===1,'TEAM_MISSING')
  for (const table of tables) {
    const total = counts[table]
    const list = rows[table]
    check(Number.isSafeInteger(total) && total >= 0 && Array.isArray(list) && list.length===Math.min(pageRows,total),'PAGE_MISSING')
    for (let offset=pageRows;offset<total;offset+=pageRows) {
      const part = await request(config,fetcher,table,offset)
      // Password changes or logins advance the activity cursor, normal
      // edits advance the calendar revision. Never mix two snapshots.
      check(part.studioId===studioId && part.revision===revision && part.lastEvent===lastEvent,'CLOUD_CHANGED')
      const next = part.rows[table]
      check(next?.length===Math.min(pageRows,total-offset),'PAGE_MISSING')
      list.push(...next)
    }
  }
  return {format, migration, studioId, revision, lastEvent, counts, rows, at:new Date().toISOString()}
}

export function importSnapshot(snapshot,db) {
  const { rows, counts, studioId, migration:tag, revision } = snapshot
  check(snapshot.format===format && tag===migration,'FORMAT')
  check(!db.prepare("SELECT name FROM sqlite_master WHERE type='table'").get(),'DEST_NOT_EMPTY')
  db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
  try {
    let found = false
    for (const entry of migrations) {
      db.exec(readFileSync(new URL(entry.tag+'.sql',schemaPath),'utf8'))
      if (entry.tag===tag) {found=true; break}
    }
    check(found,'SCHEMA_MISSING')
    for (const table of tables) {
      const cols = archiveTables[table]
      check(Array.isArray(rows[table]) && counts[table]===rows[table].length,'COUNT')
      const insert = db.prepare('INSERT INTO '+table+'('+cols.join(',')+') VALUES('+cols.map(()=>'?').join(',')+')')
      for (const row of rows[table]) {
        check(Object.keys(row).length===cols.length && cols.every(k=>Object.hasOwn(row,k)),'COLUMNS')
        insert.run(...cols.map(k=>row[k]))
      }
    }
    const meta = db.prepare('SELECT * FROM team_state WHERE id=1').get()
    check(meta && meta.revision===revision && meta.studioId===studioId,'TEAM_STATE')
    const s = JSON.parse(meta.data)
    const accounts = db.prepare('SELECT userId,login,active FROM team_accounts ORDER BY userId').all()
    check(s.studioId===studioId && +s.allowRequests===meta.allowRequests && s.users.length===accounts.length,'DIRECTORY')
    for (const a of accounts) {
      const u = s.users.find(u=>u.id===a.userId)
      check(u && u.login===a.login && +u.active===a.active && !!s.profiles[u.id],'ACCOUNT')
    }
    check(s.users.some(u=>u.id===1 && u.active && u.director),'DIRECTOR')
    let events = 0
    for (const row of db.prepare('SELECT owner,id,body,deleted FROM shoots').iterate()) {
      const task = JSON.parse(row.body)
      check(task.id===row.id && Number(!!task.deleted)===row.deleted,'SHOOT')
      if (row.owner==='team:'+studioId && !row.deleted) events++
    }
    check(s.taskCount===events,'SHOOT_COUNT')
    check(db.prepare('SELECT coalesce(max(id),0) AS last FROM team_activity').get().last===snapshot.lastEvent,'ACTIVITY')
    check(db.prepare('SELECT count(*) AS total FROM team_sessions').get().total===0,'OLD_SESSIONS')
    check(!db.prepare('PRAGMA foreign_key_check').get(),'FOREIGN_KEY')
    db.exec('COMMIT')
    check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok','INTEGRITY')
    return { at:snapshot.at,events,accounts:accounts.length,counts,integrity:'ok',sessions:0 }
  } catch(e) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw e
  }
}

// Re-read and authenticate the archive first. A named restore can only
// create a fresh file; verification uses an isolated SQLite instance.
export function restore(path,key,destination,inspect) {
  const value = unseal(readFileSync(path),key)
  if (destination) {
    check(!existsSync(destination),'DEST_EXISTS')
    saveNew(destination,Buffer.alloc(0))
  }
  const db = new DatabaseSync(destination || ':memory:')
  try {
    const report = importSnapshot(value,db)
    if (inspect) inspect(db)
    return report
  } finally { db.close() }
}

function copies(dir) {
  return readdirSync(dir,{withFileTypes:true}).filter(i=>i.isFile() && filePattern.test(i.name)).map(i=>i.name).sort().reverse()
}
export function latest(dir) {
  const name = copies(dir)[0]
  check(!!name,'NO_BACKUP')
  return join(dir,name)
}
export function expiredFiles(files,now) {
  const days = new Set()
  return [...files].sort().reverse().filter(file=>{
    if (!filePattern.test(file)) return false
    const time = Date.parse(file.slice(7,31).replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/,'T$1:$2:$3.$4Z'))
    if (!Number.isFinite(time)) return false
    const day = file.slice(7,17)
    if (time > now-48*ms) { days.add(day); return false }
    if (time < now-30*24*ms || days.has(day)) return true
    days.add(day)
    return false
  })
}
export async function makeBackup(config,fetcher=fetch) {
  let snapshot
  for (let attempt=0;attempt<3;attempt++) {
    try { snapshot = await download(config,fetcher); break }
    catch(e) { if(e.code!=='CLOUD_CHANGED' || attempt===2) throw e }
  }
  const { dir,key } = config
  mkdirSync(dir,{recursive:true,mode:0o700})
  const name = 'studio-'+snapshot.at.replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8)+'.fsbk'
  const temp = join(dir,name+'.partial')
  saveNew(temp,seal(snapshot,key))
  try {
    const checked = restore(temp,key)
    renameSync(temp,join(dir,name))
    for (const old of expiredFiles(copies(dir),Date.now())) unlinkSync(join(dir,old))
    return { file:name,...checked }
  } finally { if (existsSync(temp)) unlinkSync(temp) }
}

function stateFile(dir) { return join(dir,'status.json') }
function report(dir,value) {
  const tmp = join(dir,'.status-'+randomUUID())
  saveNew(tmp,JSON.stringify(value,null,2)+'\n')
  renameSync(tmp,stateFile(dir))
}
export function startCloudBackup(file,{ fetcher=fetch, every=5*60000 }={}) {
  const config = configuration(file)
  let running, last
  try { last=JSON.parse(readFileSync(stateFile(config.dir),'utf8')).lastSuccess } catch { /* first run */ }
  const tick = () => {
    if (running) return running
    if (last && Date.parse(last.at)<=Date.now() && Date.now()-Date.parse(last.at)<config.intervalMinutes*60000 &&
        filePattern.test(last.file) && existsSync(join(config.dir,last.file))) return Promise.resolve(last)
    running = makeBackup(config,fetcher).then(value=>{
      last = value
      report(config.dir,{lastAttempt:new Date().toISOString(),lastSuccess:last,ok:true})
      return last
    }).catch(e=>{
      const code=String(e.cause?.code || e.code || 'FAILED').replace(/[^A-Z0-9_]/g,'').slice(0,32)
      console.error('Cloud backup:',code)
      try { report(config.dir,{lastAttempt:new Date().toISOString(),lastSuccess:last,ok:false,code}) }
      catch { console.error('Cannot write cloud backup status') }
    }).finally(()=>{running=undefined})
    return running
  }
  let timer, closed = false
  async function checkDue() {
    await tick()
    if (closed) return
    const delay = last && Date.parse(last.at) + config.intervalMinutes*60000 - Date.now()
    const next = delay > 0 ? Math.min(every,delay) : every
    timer = setTimeout(checkDue,Math.max(1,next))
    timer.unref()
  }
  void checkDue()
  return { tick, close:async()=>{closed=true; clearTimeout(timer); await running} }
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [action,file,a,b]=process.argv.slice(2)
  try {
    check(!!file,'CONFIG')
    if (action==='init') console.log(initialize(file,a,b))
    else if (action==='public') console.log(publicKey(file))
    else if (action==='recover' && a && b) {
      // Only the archive key is needed after a host failure. No network
      // endpoint, signing key or credentials from the prior host required.
      console.log(JSON.stringify(restore(resolve(a),readFileSync(file),resolve(b))))
    }
    else if (action==='due') {
      // One normal scheduler check for hosts that cannot restart immediately.
      const reader=startCloudBackup(file)
      try {
        const result=await reader.tick()
        if (!result) process.exitCode=1
        else console.log(JSON.stringify(result))
      } finally { await reader.close() }
    }
    else {
      const cfg=configuration(file)
      if (action==='run') console.log(JSON.stringify(await makeBackup(cfg)))
      else if (action==='verify') console.log(JSON.stringify(restore(a || latest(cfg.dir),cfg.key)))
      else if (action==='restore' && a && b) console.log(JSON.stringify(restore(resolve(a),cfg.key,resolve(b))))
      else throw Error('USAGE')
    }
  } catch(e) {console.error('Cloud backup:',e.cause?.code || e.code || 'FAILED');process.exitCode=1}
}
