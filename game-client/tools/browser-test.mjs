import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { readdirSync } from 'node:fs'

const files = readdirSync('dist', { recursive: true })
assert(!files.some((file) => /ruffle|\.(swf|as|pcode|wasm)$/i.test(file)))
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || chromium.executablePath() })
const errors = []
try {
  const context = await browser.newContext({ viewport: { width: 1260, height: 810 }, hasTouch: true })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('requestfailed', (req) => console.error('FAILED', req.url(), req.failure()))
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => console.error('[page console]', message.type(), message.text()))
  page.on('request', (req) => {
    if (req.url().startsWith('http') && !req.url().startsWith(url)) errors.push(req.url())
  })
  const text = (id) => page.locator('#' + id).innerText()
  const click = (id) => page.locator('#' + id).click()
  const action = (name) => page.getByRole('button', { name, exact: true }).click()
  async function tile(key, touch = false) {
    const { x, y, width, height } = await page.locator('canvas').boundingBox()
    const left = x + ((30 + (key.charCodeAt(0) - 65) * 60) * width) / 760
    const top = y + ((199 + (Number(key[1]) - 1) * 48) * height) / 570
    if (touch) await page.touchscreen.tap(left, top)
    else await page.mouse.click(left, top)
  }
  const ready = () => page.getByText('点选防御塔建造', { exact: false }).waitFor()
  const saved = () => page.getByText('已保存', { exact: true }).waitFor()
  const title = async () => {
    await page.locator('dialog[open]').waitFor({ timeout: 35000 })
    return page.locator('h2').innerText()
  }

  await page.goto(url)
  await ready()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  assert.equal(await text('money'), '1,983')
  await click('shaota')
  await tile('B5')
  assert.match(await text('hint'), /通路/)
  await tile('A1')
  assert.match(await text('hint'), /不能建造/)
  await tile('C1')
  assert.equal(await text('money'), '1,767')
  await tile('C1')
  await click('upgrade')
  assert.match(await text('tower'), /Lv.10/)
  await saved()
  await context.setOffline(true)
  await page.reload()
  await ready()
  assert.equal(await text('money'), '1,560')
  // A second tab holds the old revision; the first tab commits another change.
  const stale = await context.newPage()
  await stale.goto(url)
  await stale.getByText('点选防御塔建造', {exact:false}).waitFor()
  await tile('C1')
  await click('upgrade')
  await saved()
  const box = await stale.locator('canvas').boundingBox()
  await stale.mouse.click(box.x + 150 * box.width / 760, box.y + 199 * box.height / 570)
  await stale.locator('#sell').click()
  await stale.getByText('存档冲突，请刷新', {exact:true}).waitFor()
  await stale.close()
  await page.reload()
  await ready()
  assert.equal(await text('money'), '1,280')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(400)
  await tile('C1', true)
  assert.match(await text('tower'), /Lv.15/)
  await page.locator('#sell').tap()
  assert.equal(await text('money'), '1,983')
  console.log('PASS desktop build, path validation, upgrade, offline reload, touch sell')

  await page.setViewportSize({ width: 1280, height: 850 })
  await page.waitForTimeout(400)
  page.on('worker', (worker) => {
    worker.on('console', (message) => console.error('[worker]', message.type(), message.text()))
    worker.on('pageerror', (error) => console.error('[worker pageerror]', error.message))
  })
  await click('start')
  await page.locator('#pause').waitFor({ state: 'visible' }).catch(async (error) => {
    console.error('[pause diagnostic]', JSON.stringify({
      hint: await text('hint'),
      fightHidden: await page.locator('#fight').evaluate((node) => node.hidden),
      buildHidden: await page.locator('#build').evaluate((node) => node.hidden),
    }))
    throw error
  })
  await click('pause')
  const paused = await text('count')
  await page.waitForTimeout(450)
  assert.equal(await text('count'), paused)
  await click('pause')
  await click('speed')
  await click('speed')
  await click('back')
  assert.equal(await text('wave'), '1')
  // Start a new Worker immediately after cancellation; the withdrawn replay must not settle it.
  await click('start')
  await click('pause')
  await click('back')
  await page.waitForTimeout(300)
  assert.equal(await text('wave'), '1')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  for (const key of ['E2', 'F3', 'D4']) {
    await tile(key)
    await click('sell')
  }
  await click('start')
  assert.equal(await title(), '防守失败')
  await action('重新布阵')
  console.log('PASS pause, resume, speed, withdrawal and no-tower loss')

  for (let wave = 1; wave <= 3; wave++) {
    assert.equal(await text('wave'), String(wave))
    await click('suggest')
    assert.equal(await title(), '推荐布阵')
    await action('应用布阵')
    await click('start')
    assert.equal(await title(), wave === 3 ? '巴罗村守住了！' : '防守成功')
    assert.match(await page.locator('dialog p').innerText(), /击败 6 只.*漏过 0 只/)
    await action(wave === 3 ? '完成' : '准备下一波')
    await saved()
    console.log('PASS offline Worker simulation and settlement, wave', wave)
  }
  await page.reload()
  await page.getByText('再来一局').waitFor()
  await click('start')
  assert.equal(await text('wave'), '1')
  assert.equal(await text('money'), '1,983')
  assert.deepEqual(errors, [])
  console.log('PASS completed save and restart, no page errors or external page requests')
} finally {
  await browser.close()
  await server.close()
}
