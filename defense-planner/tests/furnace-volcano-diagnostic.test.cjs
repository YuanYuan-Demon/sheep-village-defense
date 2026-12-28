'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const {deriveVolcanoes,instrumentBattle,run}=require('../scripts/furnace-volcano-diagnostic.ts');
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
  // All variants now leak the child. Keep the full health ledger separate
  // so a change in the burn or cloud arm cannot hide behind the same count.
  assert.ok(rows.every(r=>r.waveDigest===rows[0].waveDigest && !r.noRoute));
  assert.deepEqual(rows.map(r=>[r.bossLeaks,r.leaks,r.groups.daomu6.bossLeakHP]),
    [[1,1,823996],[1,1,823996],[1,1,522922],[1,1,550283],[1,1,550283]]);
  for (const r of rows) assert.deepEqual(r.leaksByWolf,{daomu6X:1});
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

test('旧空降对照只切换临时副本的落点分支，兼容 LF/CRLF 并拒绝缺失或重复标记',()=>{
  const {instrumentLegacyLanding}=require('../scripts/furnace-airborne-diagnostic.ts');
  const source=fs.readFileSync(path.resolve(__dirname,'../src/simulation/battle.ts'),'utf8').replace(/\r\n/g,'\n');
  const marker='if (board.terrain) {\n          const drop = terrainAirborneRoute(';
  const patched=instrumentLegacyLanding(source);
  assert.equal(patched,source.replace(marker,marker.replace('board.terrain','false')));
  assert.equal(instrumentLegacyLanding(source.replace(/\n/g,'\r\n')),patched);
  assert.throws(()=>instrumentLegacyLanding(source.replace(marker,'/* missing marker */')),/Diagnostic source marker changed/);
  assert.throws(()=>instrumentLegacyLanding(source+'\n'+marker),/Diagnostic source marker changed/);
});

test('空降四组对照使用相同正式波，分开统计隐身、转生和普通狼漏出',async()=>{
  const {run}=require('../scripts/furnace-airborne-diagnostic.ts');
  const rows=await run(2,()=>{},{mode:'randomBoss'});
  assert.deepEqual(rows.map(row=>row.groundSteps),[19,35,19,35]);
  assert.deepEqual(rows.map(row=>row.case),['baseline','barrier-only','euclidean-only','euclidean+barrier']);
  assert.ok(rows.every(row=>row.waveDigest===rows[0].waveDigest && !row.noRoute && !row.pending));
  const current=rows.at(-1);
  assert.deepEqual(current.leaksByWolf,{daomu6X:1,daomu1:1});
  assert.equal(current.bosses.daomu6.leaks,0);
  assert.deepEqual(current.bosses.daomu6X.routeSteps,{2:1});
  assert.equal(current.focusOriginalBoss,false);
  assert.equal(current.bosses.daomu1.hideCasts,9);
  assert.deepEqual(current.timing.hideWindows,{147:9});
  assert.ok(current.timing.hiddenDamage.light>0 && current.timing.hiddenDamage.splash>0);
  assert.deepEqual(current.timing.rebirthDelays,{123:1});
  assert.deepEqual(current.timing.rebirthCells,{'K6→K6':{count:1,leaks:1}});
  assert.equal(current.timing.jostles,0);
  assert.equal(current.airLeaks,0);
  assert.equal(current.stats.attempts,current.airCount);
  const [visible]=await run(2,()=>{},{mode:'randomBoss',variant:current.case,withoutHide:true});
  assert.equal(visible.waveDigest,current.waveDigest);
  assert.equal(visible.bosses.daomu1.leaks,0);
  assert.ok(visible.bosses.daomu1.hideCasts>0);
  assert.deepEqual(visible.timing.hideWindows,{0:visible.bosses.daomu1.hideCasts});
  assert.deepEqual(visible.timing.hiddenDamage,{});
  assert.deepEqual(visible.bosses.daomu6X,current.bosses.daomu6X);
  const [focused]=await run(2,()=>{},{mode:'randomBoss',variant:current.case,focusOriginalBoss:true});
  assert.equal(focused.waveDigest,current.waveDigest);
  assert.equal(focused.focusOriginalBoss,true);
  assert.equal(focused.withoutHide,false);
  assert.deepEqual(focused.timing.hideWindows,{147:focused.bosses.daomu1.hideCasts});
  assert.deepEqual(focused.timing.rebirthCells,{'E5→E5':{count:1,leaks:0}});
  assert.equal(focused.timing.jostles,0);
  assert.deepEqual(focused.leaksByWolf,{daomu1:1});
  // Sample 0 now dies on open ground. Extend the same prefix to include
  // a blocked spawn with jostle and an actual child exit (sample 5).
  const [extended]=await run(6,()=>{},{mode:'randomBoss',variant:current.case,focusOriginalBoss:true});
  assert.deepEqual([extended.noRoute,extended.pending,extended.airLeaks],[0,0,0]);
  assert.equal(extended.timing.jostles,1);
  assert.deepEqual(extended.timing.rebirthCells,{
    'E5→E5':{count:2,leaks:0},'E6→E6':{count:1,leaks:0},'J6→I6':{count:1,leaks:1}
  });
  assert.deepEqual(extended.leaksByWolf,{daomu1:2,shanzeil:4,daomu6X:1});
  await assert.rejects(run(1,()=>{},{mode:'ordinary',withoutHide:true}),/randomBoss/);
  await assert.rejects(run(1,()=>{},{mode:'ordinary',focusOriginalBoss:true}),/randomBoss/);
});

test('火山封塔插桩只修改临时攻击模块并保持唯一标记检查',()=>{
  const {instrumentTowerCombat}=require('../scripts/furnace-volcano-diagnostic.ts');
  const source=fs.readFileSync(path.resolve(__dirname,'../src/simulation/tower-combat.ts'),'utf8').replace(/\r\n/g,'\n');
  const marker="      if (tower.focus && !canFocus(tower, tower.focus, frame)) tower.focus = null;";
  const patched=instrumentTowerCombat(source);
  assert.equal(patched,source.replace(marker,"      if(frame < (tower.volcanicCloudUntil??0)){if(frame>0&&frame-1<tower.ready)tower.ready++;return;}\n      if (tower.focus && !canFocus(tower, tower.focus, frame)) tower.focus = null;"));
  assert.equal(instrumentTowerCombat(source.replace(/\n/g,'\r\n')),patched);
  assert.throws(()=>instrumentTowerCombat(source.replace(marker,'/* missing marker */')),/Diagnostic source marker changed/);
  assert.throws(()=>instrumentTowerCombat(source+'\n'+marker),/Diagnostic source marker changed/);
});

test('普通波火山实验分离燃烧和封塔，使用相同波次且不生成虚构的 BOSS 分组',async()=>{
  const rows=await run(1,()=>{},{mode:'ordinary'});
  assert.deepEqual(rows.map(r=>[r.name,r.pulse.burn>0,r.pulse.cloud>0]),[
    ['baseline',false,false],['burn-only',true,false],['cloud-only',false,true],['burn+cloud',true,true]
  ]);
  for (const row of rows) {
    assert.equal(row.waveDigest,rows[0].waveDigest);
    assert.equal(row.pending,0);
    assert.deepEqual(row.groups,{});
    assert.deepEqual(row.leakTypes,row.leaksByWolf);
  }
  await assert.rejects(run(1,()=>{},{mode:'boss'}),/Unknown diagnostic mode/);
});
