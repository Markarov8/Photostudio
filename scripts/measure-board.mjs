// An isolated, artificial calendar served by a real compiled Site worker.
// Run with: node scripts/measure-board.mjs <Sites build folder> [100 500 2000]
import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { performance } from 'node:perf_hooks'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import { provision } from '../tests/sites-fixture.js'

const { default:worker }=await import(pathToFileURL(resolve(process.argv[2],'dist/server/index.js')))
const browser=await chromium.launch(process.env.CHROMIUM ? {executablePath:process.env.CHROMIUM} : {channel:'chromium'})
const sizes=process.argv.slice(3).map(Number)
try {
  for (const n of sizes.length ? sizes : [100,500,2000]) await measure(n)
} finally { await browser.close() }

async function measure(n) {
  assert.ok(Number.isInteger(n) && n>=50 && n<=5000)
  const {env,admin}=await provision()
  const server=createServer(async(req,res)=>{
    const chunks=[]
    for await(const b of req) chunks.push(b)
    const result=await worker.fetch(new Request(url+req.url,{method:req.method,headers:req.headers,
      body:chunks.length ? Buffer.concat(chunks) : undefined}),env)
    res.writeHead(result.status,Object.fromEntries(result.headers))
    res.end(await result.bytes())
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
  const page=await context.newPage()
  const errors=[]
  page.setDefaultTimeout(14000)
  page.on('pageerror',e=>errors.push(e.message))
  try {
    assert.equal((await page.request.post(url+'/api/login',{data:admin})).status(),200)
    const first=await page.request.post(url+'/api/tasks',{data:{
      title:'День открытых дверей', date:'2041-01-01', time:'10:00', photo:true, video:false,
      location:'Корпус 1, аудитория 301',customer:'Кафедра',contact:'example@example.org',notes:'Подготовить общий кадр и репортаж.'
    }})
    assert.equal(first.status(),200)
    const base=await first.json()
    const {studioId,data}=await env.DB.prepare('SELECT studioId,data FROM team_state WHERE id=?').bind(1).first()
    const s=JSON.parse(data)
    s.taskCount=n
    s.nextTask=n+1
    const rows=[env.DB.prepare('UPDATE team_state SET data=?,revision=? WHERE id=1').bind(JSON.stringify(s),crypto.randomUUID())]
    for(let id=2;id<=n;id++){
      const task={...base,id,title:'Конференция «Технологии '+id+'»',
        date:new Date(Date.UTC(2041,0,1+Math.floor(id/4))).toISOString().slice(0,10),time:(10+id%4*2)+':00',
        status:id%7===0?'cancelled':id%3===0?'done':'open',photoIds:id%3===0?[1]:[],photoId:id%3===0?1:null}
      rows.push(env.DB.prepare('INSERT INTO shoots(owner,id,body,deleted) VALUES(?,?,?,?)').bind('team:'+studioId,id,JSON.stringify(task),0))
    }
    await env.DB.batch(rows)
    const metrics={events:n}
    const start=performance.now()
    await page.goto(url)
    const firstCard=page.locator('article[data-task-id="1"]')
    await firstCard.waitFor()
    metrics.boardMs=Math.round(performance.now()-start)
    metrics.rendered=await page.locator('article.card').count()
    const details=performance.now()
    await firstCard.locator('.stretched').click()
    const dialog=page.locator('dialog[open]')
    const location=dialog.locator('.inlineRow.location .editable')
    await location.waitFor()
    metrics.openMs=Math.round(performance.now()-details)
    await location.click()
    await dialog.locator('form.quickEdit textarea').fill('Новый зал')
    const save=performance.now()
    await dialog.locator('form.quickEdit button[type=submit]').click()
    await location.filter({hasText:'Новый зал'}).waitFor()
    metrics.editMs=Math.round(performance.now()-save)
    await page.locator('.syncBar').waitFor({state:'detached'})
    metrics.syncedMs=Math.round(performance.now()-save)
    const actual=await (await page.request.get(url+'/api/state')).json()
    assert.equal(actual.tasks.length,n)
    assert.equal(actual.tasks.find(task=>task.id===1).location,'Новый зал')
    await page.keyboard.press('Escape')
    await page.locator('dialog[open]').waitFor({state:'detached'})
    await page.locator('header .searchIcon').click()
    const search=page.locator('input[type=search]')
    const startSearch=performance.now()
    await search.fill('Технологии '+n+'»')
    await page.locator('article[data-task-id="'+n+'"]').waitFor()
    assert.equal(await page.locator('article.card').count(),1)
    metrics.searchMs=Math.round(performance.now()-startSearch)
    // The full calendar stays searchable. Scroll to the bottom of two
    // different views, check counts, and open a previously unmounted card.
    await search.fill('')
    await page.keyboard.press('Escape')
    const free=page.locator('.column[data-stage=free]')
    assert.equal(Number(await free.locator('.count').textContent()),
      actual.tasks.filter(t=>t.status==='open' && !t.photoIds.length).length)
    const last=free.locator('.cardPage').last()
    if (await last.count()) {
      await last.evaluate(block=>block.scrollIntoView({block:'end'}))
      const tail=last.locator('article').last()
      await tail.waitFor()
      assert.equal(await tail.evaluate(node=>node.classList.contains('faded')),true)
      await tail.locator('.stretched').click()
      await dialog.locator('.inlineRow.location').waitFor()
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'detached'})
      assert.ok(await page.locator('article.card').count()<100)
    }
    await page.evaluate(()=>window.scrollTo(0,0))
    await page.getByText('Список',{exact:true}).click()
    await page.locator('.taskList .cardPage').last().evaluate(block=>block.scrollIntoView({block:'end'}))
    const final=page.locator('.taskList article[data-task-id="'+n+'"]')
    await final.waitFor()
    await final.locator('.stretched').click()
    await dialog.locator('.inlineRow.location').waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'detached'})
    await page.setViewportSize({width:768,height:960})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),true)
    await page.setViewportSize({width:1430,height:840})
    await page.evaluate(()=>window.scrollTo(0,0))
    await page.locator('.taskList article[data-task-id="1"]').waitFor()
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),true)
    assert.deepEqual(errors,[])
    console.log(JSON.stringify(metrics))
  } finally {
    await context.close()
    env.close()
    server.closeAllConnections()
    server.close()
  }
}
