import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve, join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
import { chromium } from '@playwright/test'
import { provision } from '../tests/sites-fixture.js'

const { default: worker } = await import(pathToFileURL(resolve(process.argv[2], 'dist/server/index.js')))
const { env:db, admin } = await provision()
let damagedIcon = false
const server = createServer(async (req,res) => {
  try {
    if (damagedIcon && req.url === '/icon-192.png') {
      res.writeHead(200,{'content-type':'text/html'}).end('<p>Wrong asset</p>')
      return
    }
    const headers = { ...req.headers }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const result = await worker.fetch(new Request(url + req.url, {
      method:req.method, headers, body:chunks.length ? Buffer.concat(chunks) : undefined
    }), db)
    res.writeHead(result.status,Object.fromEntries(result.headers))
    if (result.headers.get('content-type')?.startsWith('text/html')) {
      // Hosting can append request-specific HTML. It must not be cached
      // or cause integrity checks of static assets to fail.
      res.end((await result.text()).replace('</head>', '<meta name="test-edge" content="' + crypto.randomUUID() + '"></head>'))
    } else res.end(await result.bytes())
  } catch (e) { console.error(e); res.writeHead(500).end() }
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const url = 'http://127.0.0.1:' + server.address().port
// A regular isolated profile is necessary for real Chrome's installability
// check. A new ephemeral BrowserContext is incognito and cannot install apps.
const profile = mkdtempSync(join(tmpdir(),'studio-site-check-'))
const context = await chromium.launchPersistentContext(profile, {
  ...(process.env.CHROMIUM ? { executablePath:process.env.CHROMIUM } : { channel:'chromium' }),
  viewport:{ width:1440, height:940 },
})
const errors = []
try {
  const page = context.pages()[0] || await context.newPage()
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => {if(!r.ok()) errors.push(r.status() + ' ' + new URL(r.url()).pathname)})
  const shot = async name => {
    if (process.env.STUDIO_SNAPSHOTS) await page.screenshot({path:process.env.STUDIO_SNAPSHOTS+'/site-'+name+'.png',animations:'disabled'})
  }
  const changes = []
  page.on('response', r => {
    if (r.url().endsWith('/api/state') && r.status() === 200) changes.push(r.json().catch(() => ({})))
  })
  const btn = (p,name) => p.getByRole('button',{name,exact:true})
  const signIn = async (target, user) => {
    await target.getByLabel('Логин').fill(user.login)
    await target.getByLabel('Пароль').fill(user.password)
    await btn(target,'Войти').click()
    await btn(target,'Профиль').waitFor()
  }
  await page.goto(url)
  await btn(page,'Войти').waitFor()
  assert.equal(await page.locator('article').count(),0)
  await page.evaluate(() => document.fonts.ready)
  await shot('login')
  await page.setViewportSize({width:390,height:844})
  await shot('login-phone')
  await btn(page,'Показать ввод').click()
  assert.equal(await page.getByLabel('Пароль').getAttribute('type'),'text')
  await btn(page,'Скрыть ввод').click()
  assert.equal(await page.getByLabel('Пароль').getAttribute('type'),'password')
  await page.setViewportSize({width:1440,height:940})
  await signIn(page,admin)
  const paste = page.getByText('Заполнить из письма',{exact:true})
  await paste.waitFor()
  await page.evaluate(() => document.fonts.ready)
  const devtools = await page.context().newCDPSession(page)
  await devtools.send('Page.enable')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  assert.equal(await page.locator('meta[name=test-edge]').count(),1)
  assert.equal(await page.evaluate(async () => !!(await caches.match('/index.html'))),false)
  const manifest = await devtools.send('Page.getAppManifest')
  assert.deepEqual(manifest.errors, [])
  const meta = JSON.parse(manifest.data)
  assert.equal(meta.display,'standalone')
  assert.equal(meta.start_url, '/')
  assert.deepEqual(meta.icons.map(x=>x.sizes), ['192x192', '512x512'])
  const install = await devtools.send('Page.getInstallabilityErrors')
  assert.deepEqual(install.installabilityErrors, [])
  await devtools.detach()
  await shot('start')
  await btn(page,'Профиль').click()
  const trust = page.getByRole('switch',{name:'Открывать без интернета'})
  await page.getByText('Копия готова.',{exact:false}).waitFor()
  await trust.uncheck()
  await page.getByText('На общем устройстве оставьте выключенным.',{exact:false}).waitFor()
  await trust.check()
  await page.getByText('Копия готова.',{exact:false}).waitFor()
  await shot('offline-profile')
  await page.keyboard.press('Escape')
  // Simulate partial eviction in this temporary profile. A captive portal
  // with HTTP 200 must not satisfy the integrity check for the missing icon.
  assert.equal(await page.evaluate(async () => {
    const id = (await caches.keys()).find(key => key.startsWith('kadr-static-'))
    return (await caches.open(id)).delete('/icon-192.png')
  }),true)
  damagedIcon = true
  await btn(page,'Профиль').click()
  await page.getByText('Установка не завершена.',{exact:false}).waitFor()
  assert.equal(await page.evaluate(async () => !!(await caches.match('/icon-192.png'))),false)
  damagedIcon = false
  await btn(page,'Проверить ещё раз').click()
  await page.getByText('Копия готова.',{exact:false}).waitFor()
  assert.equal(await page.evaluate(async () => !!(await caches.match('/icon-192.png'))),true)
  await page.keyboard.press('Escape')
  await page.setViewportSize({width:390,height:844})
  await shot('phone')
  await paste.click()
  const panel = page.locator('dialog[open]').first()
  await panel.getByLabel('Описание').fill('На полигоне занятия 17.12 с 09:17 фото институт прокуратуры так мед ( ППС и аспиранты)')
  await panel.getByText('Заполнить карточку').click()
  await panel.locator('input.dmyDate').waitFor()
  assert.match(await panel.locator('input.dmyDate').inputValue(),/^17\.12\.\d{4}$/)
  assert.equal(await panel.locator('input[type=time]').inputValue(),'09:17')
  assert.equal(await panel.getByPlaceholder('Где проводится мероприятие').inputValue(),'полигон')
  await shot('parsed')
  await panel.getByText('Создать съёмку').click()
  await panel.locator('.inlineRow.customer').waitFor()
  assert.match(await panel.locator('.inlineRow.customer').textContent(),/Институт прокуратуры/)
  await panel.getByRole('button',{name:'Взять съёмку'}).click()
  await panel.getByText('Отказаться',{exact:true}).waitFor()
  // A local acknowledgement deliberately precedes delivery of the POST.
  await page.locator('.syncBar').waitFor({ state:'detached' })
  assert.ok((await Promise.all(changes)).some(value => value.delta && value.tasks?.length === 1))
  await page.reload()
  const card = page.locator('article').filter({hasText:'Занятия'})
  await card.waitFor()
  assert.match(await card.textContent(),/Директор/)
  const state = await (await page.request.get(url+'/api/state')).json()
  assert.equal(state.tasks.length,1)
  assert.equal(state.hosted,true)
  await page.context().setOffline(true)
  await page.reload()
  await card.waitFor()
  assert.match(await card.textContent(), /Директор/)
  assert.equal(await page.locator('meta[name=test-edge]').count(),0)
  await page.context().setOffline(false)
  await page.reload()
  await card.waitFor()
  await page.setViewportSize({width:1440,height:940})
  await btn(page,'Команда').click()
  await btn(page,'Добавить сотрудника').click()
  const member = { login:'camera', password:crypto.randomUUID() }
  await panel.getByLabel('Имя и фамилия').fill('Новый фотограф')
  await panel.getByLabel('Логин').fill(member.login)
  await panel.getByLabel('Пароль').fill(member.password)
  assert.equal(await panel.getByLabel('Директор').count(),0)
  await btn(panel,'Сохранить').click()
  await btn(page,'Изменить · Новый фотограф').waitFor()
  await shot('team')
  const staffContext = await context.browser().newContext()
  const app = await staffContext.newPage()
  app.setDefaultTimeout(7500)
  app.on('pageerror', e => errors.push(e.message))
  await app.goto(url)
  await btn(app,'Войти').waitFor()
  assert.equal(await app.locator('article').count(),0)
  await signIn(app,member)
  const theirs = app.locator('article').filter({hasText:'Занятия'})
  await theirs.waitFor()
  assert.match(await theirs.textContent(),/Директор/)
  const stateOf = async p => (await p.request.get(url+'/api/state')).json()
  const employee = await stateOf(app)
  assert.equal(employee.studioId,state.studioId)
  assert.equal(employee.me.director,false)
  assert.equal(employee.tasks[0].id,state.tasks[0].id)
  const blocked = await app.request.post(url+'/api/users',{data:{login:'unauthorized'}})
  assert.equal(blocked.status(),403)
  await btn(app,'Команда').click()
  await app.locator('.team').waitFor()
  assert.equal(await btn(app,'Добавить сотрудника').count(),0)
  assert.equal(await btn(app,'Журнал действий').count(),0)
  const change = await app.request.post(url+'/api/tasks/'+employee.tasks[0].id+'/claim',{data:{role:'photo',take:true}})
  assert.equal(change.status(),200)
  assert.deepEqual((await stateOf(page)).tasks[0].photoIds,[1,employee.me.id])
  await btn(page,'Журнал действий').click()
  await panel.getByText('Запись на съёмку · #1').first().waitFor()
  await shot('activity')
  await page.keyboard.press('Escape')
  // Only encrypted snapshots and journals may persist on this shared Site.
  assert.ok(await app.evaluate(async () => {
    const db = await new Promise(resolve => {
      const o = indexedDB.open('kadr-team-v1')
      o.onsuccess = () => resolve(o.result)
    })
    const snapshot = await new Promise(resolve => {
      const r = db.transaction('studio').objectStore('studio').get('state')
      r.onsuccess = () => resolve(r.result)
    })
    db.close()
    return snapshot.data instanceof ArrayBuffer && !snapshot.tasks && !snapshot.me
  }))
  const otherTab = await app.context().newPage()
  await otherTab.goto(url)
  await otherTab.locator('article').filter({hasText:'Занятия'}).waitFor()
  await btn(app,'Профиль').click()
  await btn(app,'Выйти на этом устройстве').click()
  await btn(app,'Войти').waitFor()
  await btn(otherTab,'Войти').waitFor({timeout:5000})
  assert.equal(await otherTab.evaluate(() => sessionStorage.getItem('kadr-tab-cache-v1')),null)
  await otherTab.close()
  await signIn(app,member)
  await btn(app,'Профиль').click()
  await app.locator('dialog[open] summary').click()
  const changedPassword = crypto.randomUUID()
  await app.getByLabel('Текущий пароль').fill(member.password)
  await app.getByLabel('Новый пароль').fill(changedPassword)
  await btn(app.locator('dialog[open]'),'Сохранить').click()
  await app.getByText('Пароль изменён',{exact:true}).waitFor()
  await app.keyboard.press('Escape')
  await app.reload()
  await theirs.waitFor()
  await btn(page,'Изменить · Новый фотограф').click()
  await panel.getByLabel('Аккаунт активен').uncheck()
  await btn(panel,'Сохранить').click()
  await page.locator('.team').getByText('Отключён',{exact:true}).waitFor()
  await app.reload()
  await btn(app,'Войти').waitFor()
  assert.equal((await stateOf(app)).me,null)
  await app.goto(url+'/request')
  await app.getByText('Сейчас приём заявок закрыт.').waitFor()
  assert.equal(await app.locator('article').count(),0)
  await staffContext.close()
  assert.deepEqual(errors,[])
  console.log('Team Site: no platform identity, login, phone, install, encrypted offline reload, admin provisioning, second account, shared events, rights, activity, logout, disable and private intake passed.')
} finally {
  await context.close()
  if (dirname(profile) === resolve(tmpdir()) && profile.startsWith(join(tmpdir(),'studio-site-check-'))) {
    rmSync(profile, {recursive:true,force:true,maxRetries:5})
  }
  server.closeAllConnections()
  server.close()
  db.close()
}
