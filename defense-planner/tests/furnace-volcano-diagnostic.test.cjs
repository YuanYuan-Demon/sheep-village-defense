'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const {deriveVolcanoes,run}=require('../scripts/furnace-volcano-diagnostic.cjs');
test('原配置火山周期、范围与状态参数',()=>{
  const data=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../data/maps/barriers.json'),'utf8')).barrier.data;
  const v=deriveVolcanoes(data);
  assert.deepEqual(v.map(x=>[x.period,x.range,x.ratio,x.cap,x.cloud]),[[250,2500,.04,10000,6],[167,2000,.02,5000,4],[167,2000,.02,5000,4]]);
  assert.throws(()=>deriveVolcanoes({}),/Invalid volcanic config/);
});
test('相同正式首个随机BOSS样本的五组诊断均结算、无速降狼漏出',()=>{
  const rows=run(1);
  assert.equal(rows.length,5);
  assert.deepEqual(rows.map(r=>r.name),['baseline','reborn-rate','burn-only','burn+cloud','burn+cloud+reborn-rate']);
  assert.ok(rows.every(r=>r.samples===1&&r.pending===0&&r.airLeaks===0&&r.bossLeaks===1&&r.leaks===1));
  assert.equal(rows[0].pulse.burn,0);assert.equal(rows[0].pulse.cloud,0);
  assert.ok(rows[2].pulse.burn>0);assert.equal(rows[2].pulse.cloud,0);
  assert.ok(rows[3].pulse.cloud>0);
});
