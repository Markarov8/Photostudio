import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve, join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
import { chromium } from '@playwright/test'
import { database } from '../tests/sites-fixture.js'

const { default: worker } = await import(pathToFileURL(resolve(process.argv[2], 'dist/server/index.js')))
const db = database()
const server = createServer(async (req,res) => {
  try {
    const headers = { ...req.headers, 'oai-authenticated-user-id':'local-preview' }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const result = await worker.fetch(new Request(url + req.url, {
      method:req.method, headers, body:chunks.length ? Buffer.concat(chunks) : undefined
    }), db)
    res.writeHead(result.status,Object.fromEntries(result.headers))
    res.end(await result.bytes())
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
  await page.goto(url)
  const paste = page.getByText('Заполнить из письма',{exact:true})
  await paste.waitFor()
  await page.evaluate(() => document.fonts.ready)
  const devtools = await page.context().newCDPSession(page)
  await devtools.send('Page.enable')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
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
  await page.context().setOffline(false)
  await page.reload()
  await card.waitFor()
  const app = await context.browser().newPage()
  await app.goto(url)
  await app.locator('article').filter({hasText:'Занятия'}).waitFor()
  await app.goto(url+'/request')
  assert.equal(await app.locator('article').count(),0)
  await app.close()
  assert.deepEqual(errors,[])
  console.log('Private worker: desktop and phone, parse, create, claim, installability, offline restart, second session and intake passed.')
} finally {
  await context.close()
  if (dirname(profile) === resolve(tmpdir()) && profile.startsWith(join(tmpdir(),'studio-site-check-'))) {
    rmSync(profile, {recursive:true,force:true,maxRetries:5})
  }
  server.closeAllConnections()
  server.close()
  db.close()
}
