'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const {deriveVolcanoes,instrumentInheritedRebirth,run}=require('../scripts/furnace-volcano-diagnostic.ts');
test('原配置火山周期、范围与状态参数',()=>{
  const data=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../data/maps/barriers.json'),'utf8')).barrier.data;
  const v=deriveVolcanoes(data);
  assert.deepEqual(v.map(x=>[x.period,x.range,x.ratio,x.cap,x.cloud]),[[250,2500,.04,10000,6],[167,2000,.02,5000,4],[167,2000,.02,5000,4]]);
  assert.deepEqual(v.map(x=>[x.anchor,x.x,x.y]),[['F3',6,3],['D7',3.5,6.5],['I7',8.5,6.5]]);
  assert.throws(()=>deriveVolcanoes({}),/Invalid volcanic config/);
  const wrongSize=x_grid=>deriveVolcanoes({...data,zhangai_huoshan2:{...data.zhangai_huoshan2,x_grid}});
  assert.throws(()=>wrongSize(2),/Incomplete volcanic footprint/);
  assert.throws(()=>wrongSize(4),/Unexpected volcanic footprint/);
  assert.throws(()=>wrongSize(0),/Invalid volcanic config/);
});
test('相同正式首个随机BOSS样本的五组诊断均结算、无速降狼漏出',async()=>{
  const rows=await run(1);
  assert.equal(rows.length,5);
  assert.deepEqual(rows.map(r=>r.name),['baseline','reborn-rate','burn-only','burn+cloud','burn+cloud+reborn-rate']);
  assert.ok(rows.every(r=>r.samples===1&&r.pending===0&&r.airLeaks===0));
  // The child now exits in all five branches, with a different damage total.
  assert.ok(rows.every(r=>r.waveDigest===rows[0].waveDigest && !r.noRoute));
  assert.deepEqual(rows.map(r=>[r.bossLeaks,r.leaks,r.groups.daomu6.bossLeakHP]),
    [[1,1,843739],[1,1,843739],[1,1,550265],[1,1,556683],[1,1,556683]]);
  for (const r of rows) {
    assert.deepEqual(r.leaksByWolf, {daomu6X:1});
    assert.equal(r.leakHP, r.groups.daomu6.bossLeakHP);
    assert.deepEqual(r.failed, [{i:0,leaks:1,leakHP:r.leakHP,pending:0,termination:'complete'}]);
  }
  assert.equal(rows[0].pulse.burn,0);assert.equal(rows[0].pulse.cloud,0);
  assert.ok(rows[2].pulse.burn>0);assert.equal(rows[2].pulse.cloud,0);
  assert.ok(rows[3].pulse.cloud>0);
});

test('只有历史转生对照需要修改临时战斗代码，兼容 LF/CRLF 并校验唯一标记',()=>{
  const source=fs.readFileSync(path.resolve(__dirname,'../src/simulation/battle.ts'),'utf8').replace(/\r\n/g,'\n');
  const marker='spawnNear(wolf, wolf.data.reborn!, rebornRate, frame, false, undefined, true);';
  const lf=instrumentInheritedRebirth(source);
  assert.equal(lf,source.replace(marker,marker.replace('rebornRate','wolf.multiplier')));
  assert.equal(instrumentInheritedRebirth(source.replace(/\n/g,'\r\n')),lf);
  assert.throws(()=>instrumentInheritedRebirth(source.replace(marker,'')),/Diagnostic source marker changed/);
  assert.throws(()=>instrumentInheritedRebirth(source+'\n'+marker),/Diagnostic source marker changed/);
});

test('两组火山联合诊断在前 20 场中仅下标 19 零漏，失败列表排除该场', async () => {
  for (const variant of ['burn+cloud', 'burn+cloud+reborn-rate']) {
    const [row] = await run(20, () => {}, { mode: 'randomBoss', variant });
    assert.deepEqual([row.samples, row.pending, row.noRoute], [20, 0, 0]);
    assert.deepEqual(row.failed.map(wave => wave.i), Array.from({ length: 19 }, (_, i) => i));
    const group = row.groups.daomu6;
    assert.deepEqual([group.samples, group.children, group.bossLeaks, group.passed], [13, 13, 12, 1]);
    assert.equal(group.childHPMin, 967599);
    assert.equal(group.childHPMax, variant === 'burn+cloud' ? 1257879 : 967599);
  }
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
  assert.deepEqual(current.bosses.daomu6X.routeSteps,{3:1});
  assert.equal(current.focusOriginalBoss,false);
  assert.equal(current.bosses.daomu1.hideCasts,10);
  assert.deepEqual(current.timing.hideWindows,{147:10});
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
  assert.deepEqual(focused.leaksByWolf,{shanzeil:1,daomu1:1});
  // Keep both prefixes. The first now includes a blocked J6 spawn,
  // and the longer prefix also exercises two D5 displacements.
  const [extended]=await run(6,()=>{},{mode:'randomBoss',variant:current.case,focusOriginalBoss:true});
  assert.deepEqual([extended.noRoute,extended.pending,extended.airLeaks],[0,0,0]);
  assert.equal(extended.timing.jostles,1);
  assert.deepEqual(extended.timing.rebirthCells,{
    'E5→E5':{count:2,leaks:0},'E6→E6':{count:1,leaks:0},'J6→I6':{count:1,leaks:1}
  });
  assert.deepEqual(extended.leaksByWolf,{daomu1:1,shanzeil:4,daomu6X:1});
  const [blocked]=await run(15,()=>{},{mode:'randomBoss',variant:current.case,focusOriginalBoss:true});
  assert.deepEqual([blocked.noRoute,blocked.pending,blocked.airLeaks,blocked.timing.jostles],[0,0,0,3]);
  assert.deepEqual(blocked.timing.rebirthCells,{
    'E5→E5':{count:4,leaks:0},'E6→E6':{count:2,leaks:0},
    'J6→I6':{count:1,leaks:1},'D5→E5':{count:2,leaks:0}
  });
  assert.deepEqual(blocked.leaksByWolf,{daomu1:2,shanzeil:4,daomu6X:1});
  await assert.rejects(run(1,()=>{},{mode:'ordinary',withoutHide:true}),/randomBoss/);
  await assert.rejects(run(1,()=>{},{mode:'ordinary',focusOriginalBoss:true}),/randomBoss/);
});

test('随机和关底 BOSS 可选手操，复用全自动组的输入及当前转生倍率',async()=>{
  for (const [mode, variant] of [['boss','burn+cloud'],['randomBoss','burn+cloud+reborn-rate']]) {
    const [auto]=await run(1,()=>{},{mode,variant});
    const [manual]=await run(1,()=>{},{mode,variant,manualBoss:true});
    assert.equal(auto.manualBoss,false);
    assert.equal(manual.manualBoss,true);
    assert.equal(manual.waveDigest,auto.waveDigest);
    assert.ok(auto.pulse.cloud>0 && manual.pulse.cloud>0);
    assert.equal(manual.pending+auto.pending,0);
    if (mode==='boss') {
      assert.deepEqual([manual.routeMin,manual.routeMax,manual.meanAirSteps],[null,null,null]);
      assert.deepEqual(manual.groups,{});
      assert.equal(auto.wins+manual.wins,2);
    }
  }
  const [focused]=await run(1,()=>{},{mode:'randomBoss',variant:'reborn-rate',manualBoss:true});
  assert.deepEqual([focused.wins,focused.leaks,focused.pending],[1,0,0]);
  await assert.rejects(run(1,()=>{},{mode:'ordinary',manualBoss:true}),/BOSS mode/);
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
  await assert.rejects(run(1,()=>{},{mode:'unsupported'}),/Unknown diagnostic mode/);
});

test('同一火山实验可单独切换隐身对照与逐帧点名，拒绝同时选择两种点名策略', async()=>{
  const {parseDiagnosticArgs}=require('../scripts/furnace-airborne-diagnostic.ts');
  const read=async flags=>{
    const {samples,...options}=parseDiagnosticArgs(['--mode','randomBoss','--samples','2',
      '--variant','burn+cloud+reborn-rate',...flags]);
    return (await run(samples,()=>{},options))[0];
  };
  const standard=await read(['--manual-boss']);
  const every=await read(['--focus-original-boss']);
  const visible=await read(['--manual-boss','--without-hide']);
  assert.equal(standard.manualBoss,true);
  assert.equal(every.focusOriginalBoss,true);
  assert.equal(every.manualBoss,false);
  assert.equal(visible.withoutHide,true);
  for(const row of [standard,every,visible]){
    assert.equal(row.waveDigest,standard.waveDigest);
    assert.equal(row.pending+row.noRoute,0);
    assert.ok(row.pulse.burn>0 && row.pulse.cloud>0);
    assert.deepEqual(row.timing.hideWindows,{[row.withoutHide?0:147]:row.bosses.daomu1.hideCasts});
  }
  assert.equal(visible.bosses.daomu1.hiddenLeaks,0);
  await assert.rejects(read(['--manual-boss','--focus-original-boss']),/without --focus-original-boss/);
});
