'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {stats,addResult,confidence}=require('../src/evaluation/evaluation-stats.ts');
test('successful, leaked and unfinished waves have separate accounting',()=>{
  const s=stats();
  addResult(s,{leaks:0,pending:0,leakHP:0,minMargin:2,frames:90,termination:'complete'});
  addResult(s,{leaks:1,pending:0,leakHP:12,minMargin:.1,bossLeaks:1,frames:100,termination:'complete'});
  addResult(s,{leaks:0,pending:2,leakHP:0,minMargin:.1,pendingUnits:3,pendingBosses:1,pendingHP:7,pendingProgress:1.5,termination:'no-progress',extendedFrames:3000,frames:5000});
  assert.deepEqual(s,{waves:3,wins:1,pending:1,leaks:1,leakHP:12,margin:2,pendingUnits:3,pendingBosses:1,pendingHP:7,pendingProgress:1.5,frameLimitWaves:0,noProgressWaves:1,extendedWaves:1,extendedFrames:3000,simulatedFrames:5190,longestBattleFrames:5000,bossLeaks:1});
});
test('legacy residual counts and Wilson bounds retain established behavior',()=>{
  const s=stats();addResult(s,{leaks:0,pending:2,leakHP:0,minMargin:Infinity,termination:'frame-limit'});
  assert.equal(s.pendingUnits,2);assert.equal(s.frameLimitWaves,1);assert.equal(s.wins,0);
  const [lo,hi]=confidence({wins:50,waves:100});assert(Math.abs(lo-.40382982859)<1e-9);assert(Math.abs(hi-.59617017141)<1e-9);
  assert.equal(confidence({wins:0,waves:100})[0],0);
});

test('canary: unfinished zero-leak wave cannot count as a win or change successful margin',()=>{
  const s=stats();
  addResult(s,{leaks:0,pending:0,leakHP:0,minMargin:3});
  addResult(s,{leaks:0,pending:1,leakHP:0,minMargin:0,termination:'frame-limit'});
  assert.equal(s.waves,2);
  assert.equal(s.wins,1);
  assert.equal(s.pending,1);
  assert.equal(s.margin,3);
  assert.equal(s.frameLimitWaves,1);
});
