'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {loadBoard}=require('../src/evaluation/board-constraints.ts');
const {prepareReview,prepareTraceReview,prepareEvaluator}=require('../src/evaluation/formal-review.ts');
const B=require('../src/simulation/battle.ts');
const fs=require('node:fs');const path=require('node:path');
const Stability=require('../src/evaluation/stability.ts');
const reviewApi=require('../src/evaluation/formal-review.ts');
test('evaluation public entry has one TS source and delegates to the formal review module',()=>{
  assert.equal(fs.existsSync(path.resolve(__dirname,'../src/evaluation/stability.js')),false);
  assert.equal(Stability.evaluateLayout,reviewApi.evaluateLayout);
  assert.equal(Stability.prepareTraceReview,reviewApi.prepareTraceReview);
});
test('priority probes replay in canonical order and match ordinary full review exactly',async()=>{
  const board=loadBoard('m1');
  const review=prepareReview(board,{samples:3,randomBossSamples:0,bossSamples:2});
  const failures=[];
  const expected=await review(board,undefined,(_label,wave)=>failures.push(wave));
  assert.ok(failures.length);
  let seen=0, priority=0;
  const progressive=await review.progressive(board,[1,2,0],()=>{seen++},undefined,{priorityWaves:[failures[0]],onPriority:()=>{priority++}});
  assert.deepEqual(progressive,expected);assert.equal(seen,5);assert.equal(priority,1);
  assert.equal(progressive.randomBoss.stats,null);
});
test('evaluator incorporates cached results without repeating simulation callbacks',async()=>{
  const board=loadBoard('m1'),{plan,waves}=prepareTraceReview(board,'ordinary',2);
  const samples=waves.map(({order,config})=>({order,entranceRolls:config.entranceRolls,combatSeed:config.combatSeed}));
  const run=prepareEvaluator(board);
  const result=B.simulate(plan,waves[0].order,waves[0].config);
  const full=await run(samples);
  let seen=0;
  const replay=await run(samples,()=>{seen++},undefined,undefined,undefined,new Map([[samples[0],result]]));
  assert.deepEqual(replay,full);assert.equal(seen,1);
});
