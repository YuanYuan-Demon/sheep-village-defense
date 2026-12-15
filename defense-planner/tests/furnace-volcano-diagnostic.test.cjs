'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const {deriveVolcanoes,instrumentBattle,run}=require('../scripts/furnace-volcano-diagnostic.cjs');
test('原配置火山周期、范围与状态参数',()=>{
  const data=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../data/maps/barriers.json'),'utf8')).barrier.data;
  const v=deriveVolcanoes(data);
  assert.deepEqual(v.map(x=>[x.period,x.range,x.ratio,x.cap,x.cloud]),[[250,2500,.04,10000,6],[167,2000,.02,5000,4],[167,2000,.02,5000,4]]);
  assert.throws(()=>deriveVolcanoes({}),/Invalid volcanic config/);
});
test('相同正式首个随机BOSS样本的五组诊断均结算、无速降狼漏出',async()=>{
  const rows=await run(1);
  assert.equal(rows.length,5);
  assert.deepEqual(rows.map(r=>r.name),['baseline','reborn-rate','burn-only','burn+cloud','burn+cloud+reborn-rate']);
  assert.ok(rows.every(r=>r.samples===1&&r.pending===0&&r.airLeaks===0));
  // Fixed diagnostic results, not Flash truth: the two cloud variants now
  // finish without any leak; keep every variant and the exact sample.
  assert.deepEqual(rows.map(r=>[r.bossLeaks,r.leaks]),[[1,1],[1,1],[1,1],[0,0],[0,0]]);
  assert.equal(rows[0].pulse.burn,0);assert.equal(rows[0].pulse.cloud,0);
  assert.ok(rows[2].pulse.burn>0);assert.equal(rows[2].pulse.cloud,0);
  assert.ok(rows[3].pulse.cloud>0);
});

test('火山插桩对 LF/CRLF 源码一致且保持严格唯一标记检查',()=>{
  const source=fs.readFileSync(path.resolve(__dirname,'../src/simulation/battle.ts'),'utf8').replace(/\r\n/g,'\n');
  const marker='      fireTowers(frame);\n      moveBullets(frame);';
  const effects={burn:true,cloud:true,reborn:true};
  const instrument=code=>instrumentBattle(code,{},[],effects);
  const lf=instrument(source);
  assert.notEqual(lf,source);
  assert.equal(instrument(source.replace(/\n/g,'\r\n')),lf);
  assert.throws(()=>instrument(source.replace(marker,'      fireTowers(frame);\n      /* changed marker */\n      moveBullets(frame);')),/Diagnostic source marker changed/);
  assert.throws(()=>instrument(source+'\n'+marker),/Diagnostic source marker changed/);
});

test('障碍诊断只修改路径图副本且保持 LF/CRLF 和严格唯一标记检查',()=>{
  const {instrumentRouteGraph}=require('../scripts/furnace-airborne-diagnostic.cjs');
  const source=fs.readFileSync(path.resolve(__dirname,'../src/simulation/route-graph.ts'),'utf8').replace(/\r\n/g,'\n');
  const marker="const isOpen = (x: number, y: number) => flying ? canFly(board, x, y) : groundOpen(board, x, y, key => barriers.has(key));";
  const patched=instrumentRouteGraph(source);
  assert.equal(patched,source.replace(marker,"const isOpen = (x: number, y: number) => flying ? canFly(board, x, y) : groundOpen(board, x, y, key => barriers.has(key) || globalThis.diagnosticBlocked.has(key));"));
  assert.equal(instrumentRouteGraph(source.replace(/\n/g,'\r\n')),patched);
  assert.throws(()=>instrumentRouteGraph(source.replace(marker,'/* missing marker */')),/Diagnostic source marker changed/);
  assert.throws(()=>instrumentRouteGraph(source+'\n'+marker),/Diagnostic source marker changed/);
});

test('火山封塔插桩只修改临时攻击模块并保持唯一标记检查',()=>{
  const {instrumentTowerCombat}=require('../scripts/furnace-volcano-diagnostic.cjs');
  const source=fs.readFileSync(path.resolve(__dirname,'../src/simulation/tower-combat.ts'),'utf8').replace(/\r\n/g,'\n');
  const marker="      if (tower.focus && !canFocus(tower, tower.focus, frame)) tower.focus = null;";
  const patched=instrumentTowerCombat(source);
  assert.equal(patched,source.replace(marker,"      if(frame < (tower.volcanicCloudUntil??0)){if(frame>0&&frame-1<tower.ready)tower.ready++;return;}\n      if (tower.focus && !canFocus(tower, tower.focus, frame)) tower.focus = null;"));
  assert.equal(instrumentTowerCombat(source.replace(/\n/g,'\r\n')),patched);
  assert.throws(()=>instrumentTowerCombat(source.replace(marker,'/* missing marker */')),/Diagnostic source marker changed/);
  assert.throws(()=>instrumentTowerCombat(source+'\n'+marker),/Diagnostic source marker changed/);
});
