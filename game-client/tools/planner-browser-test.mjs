// Exercise the actual planner pages, not just the HTML5 game client.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import B from '../../defense-planner/src/simulation/battle.ts'
import BattleData from '../../defense-planner/src/data/data.js'
import { validatePlan } from '../../defense-planner/web/plan-state.ts'
import { storageKey } from '../../defense-planner/web/plan-storage.ts'
import { siteAssets } from '../../defense-planner/scripts/browser-assets.ts'
import { serve } from '../../defense-planner/server/serve.ts'

const planner = fileURLToPath(new URL('../../defense-planner/', import.meta.url))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-browser-'))
const plan = validatePlan({ ...B.preset(), cells:{}, baseline:{},
  limits:{silver:100000,target:99,samples:1,randomBossSamples:0,bossSamples:0,searchSeconds:1,
    supports:false,gems:{hong1:1}} })
let browser, local, site
async function address(server) {
  if(!server.listening) await once(server,'listening')
  return 'http://127.0.0.1:'+server.address().port+'/'
}
async function close(server) {
  if(!server?.listening)return
  await new Promise((resolve,reject)=>{server.close(error=>error?reject(error):resolve());server.closeAllConnections()})
}
function staticSite(dir) {
  const allowed=new Set(['index.html',...siteAssets])
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css'}
  return http.createServer((req,res)=>{
    const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html'
    if(!allowed.has(name)){res.writeHead(404).end();return}
    res.writeHead(200,{'Content-Type':types[path.extname(name)]+'; charset=utf-8','Cache-Control':'no-store'})
    res.end(fs.readFileSync(path.join(dir,name)))
  }).listen(0,'127.0.0.1')
}
async function smoke(origin, transport) {
  const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'})
  const errors=[]
  try {
    await context.addInitScript(({key,value})=>{
      if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))
    },{key:storageKey,value:plan})
    const page=await context.newPage()
    page.setDefaultTimeout(20000)
    page.on('pageerror',error=>errors.push(error.message))
    page.on('response',response=>{
      if(response.status()>=400&&!response.url().endsWith('/favicon.ico'))errors.push(response.status()+' '+response.url())
    })
    await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort())
    await page.goto(origin)
    const tile=page.locator('#board [data-cell="B2"]')
    await tile.waitFor()
    assert.equal(await page.locator('#board [data-cell]').count(),36)
    await page.locator('#build-tools [data-building="paota"]').click()
    await tile.click()
    assert.match(await tile.getAttribute('class'),/\btower\b/)
    await page.locator('[data-tool="select"]').click()
    await page.locator('#cell-level').fill('2')
    await page.locator('#cell-level').press('Tab')
    await page.locator('#cell-gem').click()
    await page.locator('#cell-gem-menu button').filter({hasText:BattleData.gems.hong1}).click()
    await page.waitForFunction(()=>document.querySelector('#board [data-cell="B2"] .tile-gem'))
    const readPlan=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),storageKey)
    assert.deepEqual((await readPlan()).cells.B2,{type:'paota',level:2,gem:'hong1'})
    await page.reload()
    await tile.waitFor()
    assert.equal(await page.locator('#cell-level').inputValue(),'2')
    await page.locator('#evaluate').click()
    await page.waitForFunction(()=>document.getElementById('run-status').textContent==='评估完成。')
    assert.match(await page.locator('#outputs').innerText(),/普通波/)
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#export').click()])
    const exported=JSON.parse(fs.readFileSync(await download.path(),'utf8'))
    assert.equal(exported.schema,2);assert.deepEqual(exported.cells.B2,{type:'paota',level:2,gem:'hong1'})
    assert.ok(exported.report)
    await page.locator('[data-tool="erase"]').click()
    await tile.click()
    assert.equal((await readPlan()).cells.B2,undefined)
    await page.locator('#import-file').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(exported))})
    await page.waitForFunction(()=>document.getElementById('run-status').textContent==='评估完成。')
    assert.deepEqual((await readPlan()).cells.B2,exported.cells.B2)
    // Exercise the real NDJSON endpoint / real module worker, independently
    // of wall-clock-dependent search quality. The existing full CI retains its samples.
    let requests=0,workers=0
    page.on('request',request=>{if(request.url()===origin+'api/search'&&request.method()==='POST')requests++})
    page.on('worker',()=>workers++)
    const result=await page.evaluate(async({transport,board})=>{
      const {RemoteLayoutSearch}=await import(transport)
      const caps={...board.limits,searchSeed:12345,searchSeconds:1}
      const result=await RemoteLayoutSearch.search({...board,searchMode:'timed'},caps,.99)
      return {hasBoard:Object.hasOwn(result,'board'),tested:result.tested}
    },{transport,board:await readPlan()})
    assert.equal(result.hasBoard,true);assert.ok(Number.isFinite(result.tested))
    if(transport==='/browser-search.js')assert.equal(requests,1)
    else assert.equal(workers,1)
    assert.deepEqual(errors,[])
    console.log('Planner browser smoke passed: '+transport)
  } finally {await context.close()}
}
try {
  execFileSync(process.execPath,[path.join(planner,'scripts/stage-site.ts'),tmp],{cwd:planner})
  local=serve(0);site=staticSite(path.join(tmp,'dist'))
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||chromium.executablePath()})
  await smoke(await address(local),'/browser-search.js')
  await smoke(await address(site),'/web/site-search.js')
} finally {
  if(browser)await browser.close()
  await close(local);await close(site)
  fs.rmSync(tmp,{recursive:true,force:true})
}
