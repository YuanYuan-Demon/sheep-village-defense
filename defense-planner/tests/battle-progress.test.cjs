'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { progressSnapshot, hasProgress }=require('../src/simulation/battle-progress.ts');
const counters={spawned:1,defeated:0,leaks:0};
const wolf=(index=0,extra={})=>({index,hp:100,progress:1,finish:5,descentHeight:0,...extra});
test('ignore absent route slots, dead wolves and copies',()=>{
  const parent=wolf(),dead=wolf(1,{hp:0}),copy=wolf(2,{cloneOf:parent});
  const result=progressSnapshot([parent,{hp:0},dead,copy],false,counters);
  assert.deepEqual([...result.live],[[0,{hp:100,progress:-4,descent:0}]]);
});
test('dynamic progress ignores repeated positions and route rewinds',()=>{
  const w=wolf(0,{forwardPositions:new Set(['0:0','1:0'])});
  const before=progressSnapshot([w],true,counters);
  w.progress=5;w.forwardPositions.add('1:0');
  assert.equal(hasProgress(before,progressSnapshot([w],true,counters)),false);
  w.progress=.1;w.forwardPositions.add('2:0');
  assert.equal(hasProgress(before,progressSnapshot([w],true,counters)),true);
});
test('static progress, damage, descent and completed/spawned counters reset stall window',()=>{
  const w=wolf(0,{descentHeight:2000}),before=progressSnapshot([w],false,counters);
  for(const extra of [{progress:1.02},{hp:99},{descentHeight:1900}]){
    assert.equal(hasProgress(before,progressSnapshot([{...w,...extra}],false,counters)),true);
  }
  assert.equal(hasProgress(before,progressSnapshot([{...w,progress:1.005}],false,counters)),false);
  for(const k of ['spawned','defeated','leaks'])assert.equal(hasProgress(before,progressSnapshot([w],false,{...counters,[k]:counters[k]+1})),true);
});

test('static route resets compare distance left and ignore a stranded unit',()=>{
  const snapshot = extra => progressSnapshot([wolf(0,extra)],false,counters);
  const before=snapshot({progress:8,finish:15});
  assert.equal(hasProgress(before,snapshot({progress:.2,finish:6})),true);
  assert.equal(hasProgress(before,snapshot({progress:9,finish:18})),false);
  assert.equal(hasProgress(before,snapshot({progress:0,finish:1,blocked:true})),false);
});
