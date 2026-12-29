// Real built Site, separate SQLite D1 fixture and a disposable Chromium profile.
// No remote contacts, accounts, calendar entries or credentials are needed.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { performance } from 'node:perf_hooks'
import { resolve, join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
import { chromium } from '@playwright/test'
import { provision } from '../tests/sites-fixture.js'

const { default: worker } = await import(pathToFileURL(resolve(process.argv[2], 'dist/server/index.js')))
const { env:db, admin } = await provision()
const changes = [], reads = []
let portal = false, hold, loseResponse = false
const server = createServer(async (req,res) => {
  try {
    const headers = { ...req.headers }, bytes = []
    for await (const chunk of req) bytes.push(chunk)
    if (portal) {
      res.writeHead(403,{'content-type':'text/html'}).end('<p>Unavailable here</p>')
      return
    }
    const path = req.url.split('?')[0]
    if (req.method === 'POST' && path.startsWith('/api/tasks')) {
      changes.push({ path, id:headers['idempotency-key'] })
    }
    if (path === '/api/state') reads.push(Date.now())
    if (hold && path === hold.path && !headers['x-test-other-tab']) {
      hold.arrived.resolve()
      await hold.resume.promise
    }
    const result = await worker.fetch(new Request(url+req.url,{
      method:req.method, headers, body:bytes.length ? Buffer.concat(bytes) : undefined
    }),db)
    if (loseResponse && req.method === 'POST' && path.startsWith('/api/tasks')) {
      loseResponse = false
      res.destroy()
      return
    }
    res.writeHead(result.status,Object.fromEntries(result.headers))
    res.end(await result.bytes())
  } catch (e) { console.error(e); res.writeHead(500).end() }
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const url = 'http://127.0.0.1:' + server.address().port
const profile = mkdtempSync(join(tmpdir(),'studio-mobile-'))
const errors = []
let browser, page
function pause(path) {
  hold = {path,arrived:Promise.withResolvers(),resume:Promise.withResolvers()}
}
function resume() {
  hold?.resume.resolve()
  hold = undefined
}
async function start(offline=false) {
  if (browser) await browser.close()
  browser = await chromium.launchPersistentContext(profile, {
    ...(process.env.CHROMIUM ? {executablePath:process.env.CHROMIUM} : {channel:'chromium'}),
    viewport:{width:360,height:780}, isMobile:true, hasTouch:true, deviceScaleFactor:2, offline,
  })
  page = browser.pages()[0] || await browser.newPage()
  page.setDefaultTimeout(7500)
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(url)
}
const card = () => page.locator('article').filter({hasText:'Конференция'})
const dialog = () => page.locator('dialog[open]').first()
const button = name => page.getByRole('button',{name,exact:true})
const settled = () => page.locator('.syncBar').waitFor({state:'detached',timeout:15000})
const state = async () => (await page.request.get(url+'/api/state')).json()
async function login(personal) {
  await page.getByLabel('Логин').fill(admin.login)
  await page.getByLabel('Пароль').fill(admin.password)
  await page.locator('.rememberDevice input').setChecked(personal)
  await button('Войти').click()
  await page.locator('header .create').waitFor()
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
}
async function logout(offline = false) {
  if (await dialog().isVisible()) await page.keyboard.press('Escape')
  await page.setViewportSize({width:1320,height:850})
  await button('Профиль').click()
  await button('Выйти на этом устройстве').click()
  if (offline) await page.locator('.noConnection').waitFor()
  else await button('Войти').waitFor()
}
async function edit(key,value,submit=true) {
  await dialog().locator('.inlineRow.'+key+' .editable').click()
  await dialog().locator('form.quickEdit textarea').first().fill(value)
  if (submit) await save(key)
}
async function save(key) {
  await dialog().locator('form.quickEdit button[type=submit]').click()
  await dialog().locator('.inlineRow.'+key).waitFor()
}
async function checkLocalCopy(enabled) {
  // No raw key in web storage; an optional device key is non-extractable.
  const data = await page.evaluate(async () => {
    const open = indexedDB.open('kadr-team-v1')
    const get = req => new Promise(resolve=>{ req.onsuccess = () => resolve(req.result) })
    const conn = await get(open)
    const store = conn.transaction('studio').objectStore('studio')
    const [access,state] = await Promise.all(['device','state'].map(name=>get(store.get(name))))
    conn.close()
    return { key:access?.key?.constructor.name, exportable:access?.key?.extractable,
      encrypted:!!(state && state.data instanceof ArrayBuffer && !state.tasks),
      raw:sessionStorage.getItem('kadr-tab-cache-v1') }
  })
  assert.equal(data.raw,null)
  if (enabled) assert.deepEqual(data,{key:'CryptoKey',exportable:false,encrypted:true,raw:null})
  else assert.equal(data.key,undefined)
}
const shot = async name => {
  if (process.env.STUDIO_SNAPSHOTS)
    await page.screenshot({path:join(process.env.STUDIO_SNAPSHOTS,'site-mobile-'+name+'.png'),animations:'disabled'})
}

try {
  await start()
  await login(true)
  await checkLocalCopy(true)
  await page.getByText('Заполнить из письма',{exact:true}).click()
  const invitation='Конференция «Будущее науки» 17.12.2040 в 11:15 в аудитории Б-110. Фото'
  await dialog().getByLabel('Описание').fill(invitation)
  await dialog().getByText('Заполнить карточку').click()
  assert.match(await dialog().getByLabel('Название',{exact:true}).inputValue(),/Конференция.*Будущее науки/i)
  pause('/api/tasks')
  const before = performance.now()
  await dialog().getByText('Создать съёмку').click()
  await dialog().locator('.inlineRow.location').waitFor()
  const created = performance.now()
  await hold.arrived.promise
  const assign = performance.now()
  await dialog().getByRole('button',{name:'Взять съёмку'}).click()
  await dialog().getByText('Отказаться',{exact:true}).waitFor()
  const claimed = performance.now()
  await edit('location','Зал 2')
  await edit('customer','Проверка черновика',false)
  assert.equal(changes.length,1)
  assert.equal((await state()).tasks.length,0,'all three actions are visible before server has accepted the first')
  await shot('in-flight')
  // Simulate a multi-second server and verify the editor is still active.
  await new Promise(resolve=>setTimeout(resolve,1500))
  assert.equal(await dialog().locator('form.quickEdit textarea').inputValue(),'Проверка черновика')
  const withheld = performance.now()-before
  resume()
  await settled()
  const first = await state()
  assert.equal(first.tasks.length,1)
  assert.equal(first.tasks[0].location,'Зал 2')
  assert.deepEqual(first.tasks[0].photoIds,[1])
  assert.equal(await dialog().locator('form.quickEdit textarea').inputValue(),'Проверка черновика')
  await save('customer')
  await settled()
  assert.equal((await state()).tasks[0].customer,'Проверка черновика')
  assert.deepEqual(changes.map(r=>r.path),['/api/tasks','/api/tasks/1/claim','/api/tasks/1','/api/tasks/1'])
  assert.equal(new Set(changes.map(r=>r.id)).size,4)
  console.log('Response withheld during create, claim, edit and draft (ms):',Math.round(withheld),
    'local create (ms):',Math.round(created-before),'claim (ms):',Math.round(claimed-assign))
  // Also hold a GET from focus/polling while editing.
  pause('/api/state')
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await hold.arrived.promise
  await edit('location','Зал 3')
  assert.match(await dialog().locator('.inlineRow.location').textContent(),/Зал 3/)
  resume()
  await settled()
  assert.equal((await state()).tasks[0].location,'Зал 3')
  // Shut down Chromium completely, including sessionStorage and the worker.
  await start(true)
  await card().waitFor()
  await page.locator('.syncBar').filter({hasText:'Нет связи'}).waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  await shot('offline')
  await card().click()
  await edit('location','Правка без сети')
  await start(true)
  await card().waitFor()
  await card().click()
  assert.match(await dialog().locator('.inlineRow.location').textContent(),/Правка без сети/)
  await checkLocalCopy(true)
  // Remove just the application bundle from this isolated browser. With no
  // network it should show recovery guidance, never erase the local journal.
  const bundle=await page.evaluate(async () => {
    const id=(await caches.keys()).find(key=>key.startsWith('kadr-static-'))
    const key=document.querySelector('script[src*="/assets/"]').src
    return await (await caches.open(id)).delete(key) ? key : null
  })
  assert.ok(bundle)
  await page.reload()
  await page.getByText('Нужно восстановить файлы приложения',{exact:true}).waitFor()
  await checkLocalCopy(true)
  await shot('partial-cache')
  await browser.setOffline(false)
  await page.getByText('Повторить загрузку',{exact:true}).click()
  await card().waitFor()
  assert.equal(await page.evaluate(async key=>!!(await caches.match(key)),bundle),true)
  await settled()
  assert.equal((await state()).tasks[0].location,'Правка без сети')
  // A non-JSON network page must neither drop the queue nor appear as a successful save.
  portal=true
  await page.reload()
  await card().waitFor()
  await page.locator('.syncBar').filter({hasText:'Нет связи'}).waitFor()
  await card().click()
  await edit('location','Зал 4')
  await page.locator('.syncBar').filter({hasText:'Нет связи'}).waitFor()
  portal=false
  await page.evaluate(()=>window.dispatchEvent(new Event('online')))
  await settled()
  assert.equal((await state()).tasks[0].location,'Зал 4')
  // Commit succeeds, but the client loses the reply. The same receipt must
  // be reused and the business action must appear exactly once.
  const beforeLoss=changes.length
  loseResponse=true
  await edit('location','Зал 5')
  await page.waitForFunction(()=>document.querySelector('.syncBar')?.textContent?.includes('Нет связи') || !document.querySelector('.syncBar'))
  await page.evaluate(()=>window.dispatchEvent(new Event('online')))
  await settled()
  assert.equal((await state()).tasks[0].location,'Зал 5')
  assert.ok(changes.length >= beforeLoss+2)
  assert.equal(changes[beforeLoss].id,changes[beforeLoss+1].id)
  // Two people change the same field. An optimistic save must not overwrite
  // a newer server edit or hide the two versions from the conflict dialog.
  const snapshot=(await state()).tasks[0]
  pause('/api/tasks/1')
  await edit('location','Локальная версия')
  await hold.arrived.promise
  const remote=await page.request.post(url+'/api/tasks/1',{
    data:{updatedAt:snapshot.updatedAt, location:'Удалённая версия'},
    headers:{'x-test-other-tab':'yes'}
  })
  assert.equal(remote.status(),200)
  resume()
  await page.locator('.syncBar.conflict').waitFor()
  assert.equal((await state()).tasks[0].location,'Удалённая версия')
  await page.keyboard.press('Escape')
  await button('Открыть очередь').click()
  const item=dialog().locator('.syncEntry')
  await item.getByText('Сервер · Удалённая версия',{exact:true}).waitFor()
  await item.getByText('На устройстве · Локальная версия',{exact:true}).waitFor()
  await shot('conflict')
  page.once('dialog',d=>d.accept())
  await button('Применить мою').click()
  await settled()
  assert.equal((await state()).tasks[0].location,'Локальная версия')
  // An offline burst spanning the 24-change batch boundary needs a second
  // automatic delivery, even without manual refresh or another edit.
  await page.keyboard.press('Escape')
  await card().click()
  const beforeBurst=changes.length
  await browser.setOffline(true)
  await page.locator('.syncBar').filter({hasText:'Нет связи'}).waitFor()
  for (let i=1;i<=27;i++) await edit('location','Кабинет '+i)
  assert.equal(changes.length,beforeBurst)
  await browser.setOffline(false)
  await settled()
  assert.equal((await state()).tasks[0].location,'Кабинет 27')
  assert.equal(new Set(changes.slice(beforeBurst).map(c=>c.id)).size,27)
  await logout()
  await checkLocalCopy(false)
  await start(true)
  await page.locator('.noConnection').waitFor()
  assert.equal(await page.locator('article').count(),0)
  await browser.setOffline(false)
  await button('Войти').waitFor()
  await login(false)
  await checkLocalCopy(false)
  // The trusted tab can continue working. A second offline tab without
  // a key cannot decrypt, delete or overwrite the first tab's journal.
  await browser.setOffline(true)
  const isolated = await browser.newPage()
  await isolated.goto(url)
  await isolated.locator('.noConnection').waitFor()
  await isolated.close()
  await card().click()
  await edit('location','Общий компьютер')
  assert.match(await dialog().locator('.inlineRow.location').textContent(),/Общий компьютер/)
  await start(true)
  await page.locator('.noConnection').waitFor()
  assert.equal(await page.locator('article').count(),0)
  await browser.setOffline(false)
  await card().waitFor()
  await checkLocalCopy(false)
  await settled()
  assert.equal((await state()).tasks[0].location,'Общий компьютер')
  await logout()
  await login(true)
  await checkLocalCopy(true)
  // Simulate older Android WebViews without the Web Locks API.
  await browser.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}))
  await page.reload()
  await card().waitFor()
  const other=await browser.newPage()
  await other.goto(url)
  const second=other.locator('article').filter({hasText:'Конференция'})
  await second.waitFor()
  await browser.setOffline(true)
  await page.locator('.syncBar').waitFor()
  await other.locator('.syncBar').waitFor()
  await card().click()
  await edit('location','Две вкладки',false)
  await second.getByRole('button',{name:'Закрепить',exact:true}).click()
  await Promise.all([save('location'),second.getByRole('button',{name:'Закрепить у себя'}).click()])
  await second.getByRole('button',{name:'Открепить',exact:true}).waitFor()
  await browser.setOffline(false)
  await settled()
  await other.locator('.syncBar').waitFor({state:'detached'})
  const concurrent=await state()
  assert.equal(concurrent.tasks[0].location,'Две вкладки')
  assert.deepEqual(concurrent.pins,[1])
  await other.close()
  // Device logout must be final even when the network is down. No old cookie may reopen it.
  await browser.setOffline(true)
  await logout(true)
  await checkLocalCopy(false)
  await start(true)
  await page.locator('.noConnection').waitFor()
  assert.equal(await page.locator('article').count(),0)
  const signedOut=page.waitForResponse(r=>r.url().endsWith('/api/logout') && r.ok())
  await browser.setOffline(false)
  await signedOut
  await button('Войти').waitFor()
  assert.equal((await state()).me,null)
  assert.deepEqual(errors,[])
  console.log('Mobile: offline cold start, saved edits across restarts, blocked edge, lost reply, conflict resolution, 27 pending edits, logout and shared device passed.')
} catch(error) {
  if (page && !page.isClosed()) await shot('failed').catch(()=>{})
  console.error('Test traffic counts:',changes.length,reads.length,'browser errors:',errors)
  throw error
} finally {
  resume()
  if(browser) await browser.close()
  if(dirname(profile)===resolve(tmpdir()) && profile.startsWith(join(tmpdir(),'studio-mobile-')))
    rmSync(profile,{recursive:true,force:true,maxRetries:5})
  server.closeAllConnections()
  server.close()
  db.close()
}
