'use strict';
// Serve only in-memory responses, even for the initial navigation. No live gateway.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const archive = path.resolve(__dirname, '../../archive/flash-original');
const ruffle = path.join(__dirname, 'node_modules/@ruffle-rs/ruffle');
const origin = 'https://offline.invalid';
const files = new Map();
for (const { path: name } of require(path.join(archive, 'manifest.json')).files) {
  files.set('/images/swf/' + name, path.join(archive, name));
}
for (const name of fs.readdirSync(ruffle).filter(s => /\.(js|wasm)$/.test(s))) {
  files.set('/' + name, path.join(ruffle, name));
}
const html = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self' blob: data: 'unsafe-inline' 'wasm-unsafe-eval'; connect-src 'self'">
<script>window.RufflePlayer={config:{preferredRenderer:"canvas",autoplay:"on",unmuteOverlay:"hidden",allowScriptAccess:false,
allowNetworking:"internal",openUrlMode:"deny",polyfills:false,logLevel:"warn"}}</script>
<script src="/ruffle.js"></script><body><script>
const player=window.RufflePlayer.newest().createPlayer();
player.style.cssText='width:760px;height:650px';
document.body.append(player);
player.ruffle().load({url:"/images/swf/TDSheepMain.swf",parameters:{
  media_url:location.origin,base_url:location.origin,session_name:"offline",session_value:"fixture",
  lang:"cn",xc_publish:"cn_cn",where:"local",pf:"local",loading_url:"loadingAD_001.swf",version:"0"
}});
</script>`;

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    const served = new Set();
    const denied = [];
    let gateway = false;
    let configCall = false;
    const required = ['TDSheepMain.swf','gameImg/loadingAD_001.swf','gameUI/loading_cn.swf','xmlFile/initXML.xml','MainClass.swf','gameUI/landform.swf','xmlFile/string_cn.xml','xmlFile/guide.xml','xmlFile/dream.xml','gameUI/material.swf','gameUI/wolf.swf','gameUI/tower.swf','gameUI/sheep.swf','gameUI/bullet.swf','gameUI/effect.swf','gameUI/item.swf','gameUI/skill.swf','gameUI/dynamic/TheWorld.swf','gameUI/qqvip.swf','gameUI/dynamic/TheStronghold.swf','gameUI/dynamic/TheStronghold_tame.swf','gameUI/dynamic/TheStronghold_arena.swf','gameUI/Font_num_HYHHJ.swf'];
    const ready = () => required.every(name => served.has('/images/swf/' + name));
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const key = url.pathname;
      if (url.origin === origin && request.method() === 'GET') {
        if (key === '/') return route.fulfill({ contentType: 'text/html', body: html });
        if (files.has(key)) {
          const contentType = { '.js': 'text/javascript', '.wasm': 'application/wasm',
            '.swf': 'application/x-shockwave-flash', '.xml': 'text/xml' }[path.extname(key)];
          await route.fulfill({ path: files.get(key), contentType });
          console.error("local", key);
          served.add(key);
          return;
        }
      }
      if (url.origin === origin && key === '/gateway/' && request.method() === 'POST') {
        gateway = true;
        const body = request.postDataBuffer();
        configCall ||= !!body && body.includes('http_api') && body.includes('sys.get_config');
      }
      denied.push([request.method(), key]);
      await route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    page.on('pageerror', e => console.error(e.message));
    page.on('console', m => { if (m.type() === 'error') console.error(m.text().slice(0, 200)); });
    await page.goto(origin);
    for (let i = 0; i < 720 && !(gateway && ready()); i++) await page.waitForTimeout(250);
    console.log(JSON.stringify({ chromium: browser.version(), served: [...served], denied, configCall }, null, 2));
    for (const name of required) {
      assert(served.has('/images/swf/' + name), name);
    }
    assert(gateway, 'Expected an intercepted gateway POST');
    assert(configCall, 'Expected the http_api and sys.get_config strings in the blocked body');
    assert.deepEqual(denied, [['POST', '/gateway/']]);
  } finally {
    await browser.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
