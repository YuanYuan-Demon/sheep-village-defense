'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { hash } = require('../scripts/battle-determinism.ts');
const { chunks, selectEntries, prepare, evaluateChunk, validateChunk, summarize, target, reportFor, markdown } = require('../scripts/paired-calibration.ts');
const { readEntries, manualBossPolicy } = require('../scripts/player-calibration.ts');

test('fixed 16-pair intervals cover every sample exactly once', () => {
  for (const n of [0, 64, 128, 512, 17]) {
    const indices = chunks(n).flatMap(c => Array.from({ length: c.end - c.start }, (_, i) => c.start + i));
    assert.deepEqual(indices, Array.from({ length: n }, (_, i) => i));
  }
  const entries = [{ id: '01-01' }, { id: '02-01' }];
  assert.deepEqual(selectEntries(entries, '02-01'), [entries[1]]);
  assert.throws(() => selectEntries(entries, '02-01,02-01'), /duplicate/);
});
function battle(leaks = 0, pending = 0) {
  return { resultHash: 'a'.repeat(64), outcome: { leaks, bossLeaks: 0, pending,
    pendingBosses: 0, termination: pending ? 'frame-limit' : 'complete' }, pendingUnits: pending, leakHP: 0 };
}
test('resume rejects altered provenance, duplicate samples and mismatched input', () => {
  const task = { id: '01-01', mode: 'ordinary', start: 0, end: 2, inputs: ['a', 'b'], manifestHash: 'm' };
  const rows = task.inputs.map((input, sample) => ({ input, sample, static: battle(), dynamic: battle() }));
  const cp = { ...task, rows, checksum: hash(rows) };
  assert.deepEqual(validateChunk(task, cp), rows);
  assert.throws(() => validateChunk(task, { ...cp, manifestHash: 'other' }), /Invalid checkpoint/);
  const duplicate = [rows[0], rows[0]];
  assert.throws(() => validateChunk(task, { ...cp, rows: duplicate, checksum: hash(duplicate) }), /input mismatch/);
  assert.throws(() => validateChunk(task, { ...cp, checksum: 'other' }), /Invalid checkpoint/);
});
test('leak, pending and unavailable families never become victories', () => {
  const rows = [battle(), battle(1), battle(0, 1)].map(dynamic => ({ dynamic }));
  const s = summarize(rows, 'dynamic');
  assert.equal(s.wins, 1);
  assert.equal(s.leaks, 1);
  assert.equal(s.pendingWaves, 1);
  assert.equal(s.frameLimitWaves, 1);
  const families = Object.fromEntries(['ordinary','randomBoss','boss'].map(m => [m,
    { complete: true, unavailable: null, dynamic: { waves: 64, wins: 64, pendingWaves: 0 } }]));
  assert.equal(target(families, 'dynamic'), true);
  families.boss.complete = false;
  assert.equal(target(families, 'dynamic'), null);
  families.boss.complete = true;
  families.boss.unavailable = 'missing-boss-data';
  assert.equal(target(families, 'dynamic'), null);
  families.boss.unavailable = null;
  families.boss.dynamic.pendingWaves = 1;
  assert.equal(target(families, 'dynamic'), false);
});

test('同一攻略挂机阵的两种寻路共用手操策略，只在两类 BOSS 波点名',()=>{
  const entry=readEntries().find(e=>e.id==='22-01');
  const B=require('../src/simulation/battle.ts');
  const S=require('../src/evaluation/stability.ts');
  const calls=[];
  const engine={manualBossEnabled:true,planner:require('node:path').resolve(__dirname,'..'),S,B:{...B,
    simulate(_plan,order,config) {
      calls.push([config.pathMode,config.selectFocus]);
      return {leaks:0,bossLeaks:0,pending:0,termination:'complete'};
    },
  }};
  const autoEngine={...engine,manualBossEnabled:false};
  const families={},autoFamilies={};
  for(const mode of ['ordinary','randomBoss','boss']) {
    const meta=prepare(engine,entry,mode).metadata;
    families[mode]=meta;
    const assisted=mode!=='ordinary';
    assert.equal(meta.control,assisted?manualBossPolicy:'auto');
    const automatic=prepare(engine,{...entry,scope:'manual'},mode).metadata;
    assert.equal(automatic.control,'auto');
    autoFamilies[mode]=prepare(autoEngine,entry,mode).metadata;
    assert.deepEqual(autoFamilies[mode],automatic);
    assert.equal(meta.inputs[0]===automatic.inputs[0],!assisted);
    calls.length=0;
    evaluateChunk(autoEngine,entry,mode,16,32);
    assert.equal(calls.length,32);
    assert.ok(calls.every(([,fn])=>fn===undefined));
    calls.length=0;
    evaluateChunk(engine,entry,mode,16,32);
    assert.equal(calls.length,32);
    calls.forEach(([side,fn],i)=>{
      assert.equal(side,i%2?'dynamic':'static');
      if (!assisted) return assert.equal(fn,undefined);
      const targets=[{index:4,boss:true,visible:true,remaining:1}];
      const phase=(16+Math.floor(i/2))%25;
      assert.equal(fn({frame:phase,targets}),4);
      assert.equal(fn({frame:phase+1,targets}),undefined);
      assert.equal(fn,calls[i-i%2][1]);
    });
  }
  const manifest={commit:'a'.repeat(40),manualBossEnabled:true,layouts:[{...entry,families}]};
  const partial=reportFor(manifest,[],new Map());
  const off=reportFor({...manifest,manualBossEnabled:false,layouts:[{...entry,families:autoFamilies}]},[],new Map());
  assert.notEqual(off.manifestHash,partial.manifestHash);
  assert.equal(off.manualBossEnabled,false);
  assert.match(markdown(off),/BOSS 手操模拟已关闭/);
  assert.match(markdown(off),/22-01 .*\| 自动 \|/);
  assert.equal(partial.manualBossEnabled,true);
  assert.deepEqual(partial.layouts[0].idleMetTarget,{static:null,dynamic:null});
  assert.match(markdown(partial),/22-01 .*手操模拟/);
  const task={id:entry.id,mode:'ordinary',key:'ordinary',start:0,end:512};
  const cache=new Map([['ordinary',Array.from({length:512},(_,i)=>({static:battle(),dynamic:battle(i<6?1:0)}))]]);
  const completed=reportFor(manifest,[task],cache).layouts[0];
  assert.deepEqual(completed.idleMetTarget,{static:true,dynamic:false});
  assert.deepEqual(completed.metTarget,{static:null,dynamic:null});
  assert.equal(completed.complete,false);
});
