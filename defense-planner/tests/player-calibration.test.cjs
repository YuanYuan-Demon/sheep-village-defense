'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { counts, parseIndex, shardEntries, reviewLayout, meetsIdleTarget, bossFocusForSample } = require('../scripts/player-calibration.ts');
test('攻略正式布局索引全部可定位且各分片不重不漏', () => {
  const root = path.resolve(__dirname, '../layouts');
  const entries = parseIndex(fs.readFileSync(path.join(root, '玩家布局总索引.md'), 'utf8'));
  assert.equal(entries.length, 81);
  assert.ok(entries.every(e => fs.existsSync(path.join(root, e.file))));
  const ids = Array.from({ length: 9 }, (_, i) => shardEntries(entries, i + 1, 9)).flat().map(e => e.id);
  assert.deepEqual(ids.sort(), entries.map(e => e.id).sort());
  assert.equal(entries.filter(e => e.scope === 'manual').length, 30);
  assert.equal(entries.filter(e => e.scope === 'boss-only').length, 1);
  assert.equal(entries.filter(e => e.scope === 'reported-idle').length, 38);
  assert.throws(() => shardEntries(entries, 0, 9), /Invalid shard/);
  assert.throws(() => parseIndex('| 01-01 | A | 正式布局 | [a](../a.json) | |'), /Invalid/);
  assert.throws(() => parseIndex('| 01-01 | A | 正式布局 | [a](a.json) | |\n| 01-01 | B | 正式布局 | [b](b.json) | |'), /duplicate/);
});
test('玩家挂机只按完整普通波样本判断，保留 99% 阈值',()=>{
  assert.equal(meetsIdleTarget('reported-idle',{waves:512,wins:507}),true);
  assert.equal(meetsIdleTarget('reported-idle',{waves:512,wins:506}),false);
  assert.equal(meetsIdleTarget('reported-idle',{waves:511,wins:511}),null);
  for (const scope of ['extreme','manual','boss-only','unknown'])
    assert.equal(meetsIdleTarget(scope,{waves:512,wins:512}),null);
});
test('点名仅使用当前可见 BOSS，每个游戏秒一次，剩余路程相同时保留第一只',()=>{
  const selectBossFocus=bossFocusForSample(0);
  const targets=[
    {index:0,boss:false,visible:true,remaining:0},
    {index:1,boss:true,visible:false,remaining:.2},
    {index:2,boss:true,visible:true,remaining:5},
    {index:3,boss:true,visible:true,remaining:2},
    {index:4,boss:true,visible:true,remaining:2},
  ];
  assert.equal(selectBossFocus({frame:0,targets}),3);
  assert.equal(selectBossFocus({frame:24,targets}),undefined);
  assert.equal(selectBossFocus({frame:25,targets:targets.slice(0,2)}),undefined);
  targets[1].visible=true;
  assert.equal(selectBossFocus({frame:50,targets}),1);
  const shifted=bossFocusForSample(37);
  assert.equal(shifted({frame:0,targets}),undefined);
  assert.equal(shifted({frame:12,targets}),1);
  assert.equal(shifted({frame:37,targets}),1);
});
test('固定全样本复测不改预算、布局或缺项判定', async () => {
  const fixture = { schema: 2, scenario: { map: 'm', score: 1 }, cells: {}, limits: { silver: 1, samples: 2 } };
  const original = JSON.stringify(fixture);
  const B = { budget: () => ({ total: 1, panelCost: 1 }), maps: { m: { randomBoss: [], boss: ['missing'] } } };
  const S = { canEvaluate: () => ({}), validateCandidate: () => true, evaluateLayout: async (board, _, options) => {
    assert.deepEqual(board.limits, { silver: 1, ...counts });
    assert.equal(options.terminationPolicy, 'adaptive');
    return { seed: 'fixed', stats: { waves: 512, wins: 512 }, randomBoss: { stats: null },
      boss: { stats: null, missing: ['missing'] } };
  } };
  const result = await reviewLayout({ id: '01-01' }, fixture, B, S);
  assert.equal(result.metTarget, null);
  assert.deepEqual(result.unavailable, { randomBoss: 'no-random-boss', boss: 'missing-boss-data' });
  const idle={id:'22-01',scope:'reported-idle'};
  const missing=await reviewLayout(idle,fixture,B,S,{manualBossEnabled:true});
  assert.equal(missing.manualBossEnabled,true);
  assert.equal(missing.idleMetTarget,true);
  assert.equal(missing.metTarget,null);
  assert.equal(missing.manualBoss.randomBoss,null);
  assert.equal(missing.manualBoss.boss,null);
  assert.equal(JSON.stringify(fixture), original);
  await assert.rejects(reviewLayout({ id: '01-01' }, fixture, B, { ...S, validateCandidate: () => false }), /validation/);
  await assert.rejects(reviewLayout({ id: '01-01' }, fixture, B, { ...S, evaluateLayout: async () => ({ stats: { waves: 511 } }) }), /Incomplete/);
});

test('默认不触发手操，开启后只复跑挂机阵且拒绝换种子或少跑 BOSS 样本', async()=>{
  const fixture={schema:2,scenario:{map:'m',score:1},cells:{},limits:{}};
  const B={budget:()=>({total:0,panelCost:0}),maps:{m:{randomBoss:['boss'],boss:[]}}};
  const S={canEvaluate:()=>({}),validateCandidate:()=>true,evaluateLayout:async()=>({
    stats:{waves:512,wins:512},randomBoss:{seed:123,stats:{waves:128,wins:0}},boss:{stats:null,missing:[]},
  })};
  const idle={scope:'reported-idle'};
  const automatic=await reviewLayout(idle,fixture,B,S);
  assert.equal(automatic.manualBossEnabled,false);
  assert.equal(automatic.manualBoss,null);
  assert.equal(automatic.idleMetTarget,true);
  assert.equal(automatic.randomBoss.wins,0);
  const nonIdle=await reviewLayout({scope:'manual'},fixture,B,S,{manualBossEnabled:true});
  assert.equal(nonIdle.manualBossEnabled,true);
  assert.equal(nonIdle.manualBoss,null);
  for(const [seed,length] of [[124,128],[123,127]]) {
    const prepareTraceReview=()=>({seed,waves:Array(length),unavailableReason:null});
    await assert.rejects(reviewLayout(idle,fixture,B,{...S,prepareTraceReview},{manualBossEnabled:true}),/Mismatched manual review/);
  }
});
