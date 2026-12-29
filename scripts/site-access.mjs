// Admin-only tool. Reads a pipe from the Windows credential helper, never
// accepts a password on the command line and never prints any credentials.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [command, root, origin] = process.argv.slice(2)
const check = (condition, name) => { if (!condition) throw new Error('check:' + name) }
async function run() {
  const values = JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''))
  const file = join(root,'SiteProvision.pem')
  if (command === 'key' || command === 'init') {
    check(values.secret?.length >= 40, 'missing local protection')
    if (command === 'key' && !existsSync(file)) {
      const pair = generateKeyPairSync('ec',{namedCurve:'prime256v1'})
      writeFileSync(file, pair.privateKey.export({ type:'pkcs8', format:'pem',
        cipher:'aes-256-cbc', passphrase:values.secret }), { mode:0o600, flag:'wx' })
    }
    const key = createPrivateKey({ key:readFileSync(file), passphrase:values.secret })
    if (command === 'key') {
      // Only public verification material is exported.
      const spki = createPublicKey(key).export({ type:'spki', format:'der' })
      console.log('PUBLIC ' + spki.toString('base64'))
      return
    }
    values.proof = sign('sha256',Buffer.from(JSON.stringify(['studio-provision-v1',origin,values.login,values.password])),
      { key, dsaEncoding:'ieee-p1363' }).toString('base64')
  }
  check(['init','check'].includes(command), 'operation')
  check(/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.chatgpt\.site$/.test(origin),'site origin')
  const headers = values.gateway ? { 'OAI-Sites-Authorization':'Bearer ' + values.gateway } : {}
  const call = async (path, status, body, cookie, extra) => {
    const response = await fetch(origin+path,{
      redirect:'manual', method:body ? 'POST' : 'GET', signal:AbortSignal.timeout(25000),
      headers:{...headers,...(body && { 'Content-Type':'application/json', origin }),...(cookie && {cookie}),...extra},
      body:body && JSON.stringify(body),
    })
    check(response.status === status, path + ' expected ' + status + ' got ' + response.status)
    if (!path.startsWith('/api/')) return response.text()
    check(response.headers.get('content-type')?.includes('application/json'),path + ' response type')
    const result = await response.json()
    const issued = response.headers.getSetCookie().find(s => s.startsWith('__Host-studio-session='))
    if (issued) check(/HttpOnly/i.test(issued) && /Secure/i.test(issued) && /SameSite=Lax/i.test(issued),'cookie policy')
    return { result, cookie:issued?.split(';')[0] }
  }
  const guest = async cookie => {
    const {result} = await call('/api/state',200,null,cookie)
    check(result.hosted && result.me === null && !result.tasks && !result.users && !result.classes && !result.cacheKey,'private calendar')
  }
  await guest()
  await call('/api/activity',401)
  await call('/api/users',401,{})
  console.log('PASS guest, calendar privacy, directory and audit denied')
  if (!values.gateway) {
    const html = await call('/',200)
    check(html.includes('id="root"') && html.includes('/assets/'),'public application HTML')
    const paths = [...new Set(Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), m => m[1]))]
    check(paths.length >= 2,'static assets')
    await Promise.all(paths.map(path => call(path,200)))
    console.log('PASS public HTML, no redirects and ' + paths.length + ' assets')
  }
  const login = async first => {
    const {cookie} = await call('/api/login',200,{login:values.login,password:values.password},'',
      first && values.proof ? {'X-Studio-Provision':values.proof} : {})
    check(cookie?.length > 40,'session cookie delivery')
    return cookie
  }
  let one, two
  try {
    one = await login(true)
    const { result:state } = await call('/api/state',200,null,one)
    check(state.me?.director === true && state.me?.id === 1,'director identity')
    check(state.users.length >= 1 && Array.isArray(state.tasks) && !!state.studioId,'calendar shape')
    check(!JSON.stringify(state).includes(values.password),'credential privacy')
    const {result:journal} = await call('/api/activity',200,null,one)
    check(journal.entries.some(e => e.actor === 1 && e.action === 'login'),'director activity')
    const { result:parsed } = await call('/api/parse',200,{text:'Учебный семинар 12.02.2032 с 10:25 фото'},one)
    check(parsed.time === '10:25','non-persistent parsing')
    console.log('PASS director, activity, parser, team size ' + state.users.length + ', shoots ' + state.tasks.length + ', intake ' + state.allowRequests)
    two = await login(false)
    const { result:next } = await call('/api/state',200,null,two,{'X-Studio-Revision':state.revision})
    check(next.me?.id === state.me.id && next.studioId === state.studioId && next.revision !== state.revision,'same team on second device')
    await call('/api/logout',200,{},one)
    await guest(one)
    one = undefined
    check((await call('/api/state',200,null,two)).result.me?.director,'separate sessions')
    console.log('PASS two independent logins, shared workspace and targeted logout')
  } finally {
    for (const token of [one,two]) if (token) {
      await call('/api/logout',200,{},token)
      await guest(token)
    }
  }
  console.log('PASS test sessions revoked')
}
try { await run() } catch (e) {
  console.error(e.message?.startsWith('check:') ? e.message : 'Verification failed: ' + (e.cause?.code || e.code || e.name))
  process.exitCode = 1
}
