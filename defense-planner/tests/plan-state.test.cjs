'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const B=require('../src/simulation/battle.ts'), S=require('../src/evaluation/stability.ts');
const {validatePlan,initialSelection}=require('../web/plan-state.ts');
const {createPlanStore,storageKey,searchStorageKey,searchSettingsKey}=require('../web/plan-storage.ts');
const {applyCellTool,resizeManualBoard}=require('../web/board-editor.ts');
test('legacy layout normalization preserves saved cells, baseline and budget without aliasing',()=>{
  const source={...B.preset(),limits:{silver:8306,target:99,samples:128,gems:{hong1:2,lv2:1}}};
  const plan=validatePlan(source);
  assert.deepEqual(plan.cells,source.cells);assert.deepEqual(plan.baseline,source.baseline);
  assert.notEqual(plan.cells,source.cells);assert.equal(plan.limits.gems.hong1,2);
  assert.equal(plan.limits.samples,128);assert.equal(plan.limits.randomBossSamples,S.sampleDefaults.randomBossSamples);
  assert.throws(()=>validatePlan({...source,cells:{Z99:{type:'wall'}}}),/超出棋盘/);
  assert.throws(()=>validatePlan({...source,limits:{...source.limits,silver:'100'}}),/银币预算/);
});
test('store keeps legacy keys, distinct settings, budget gate and history cap',()=>{
  const data=new Map(),store=createPlanStore(()=>({getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}));
  const board=store.load();assert.equal(board.scenario.map,'m1');assert.equal(Object.keys(board.cells).length,0);
  board.cells[initialSelection(board)]={type:'wall'};
  store.save(board);assert.equal(data.get(storageKey),JSON.stringify(board));
  assert.deepEqual(store.load(),board);store.rememberResult(board);
  assert.deepEqual(store.savedReference(board),board.cells);
  assert.equal(store.savedReference({...board,limits:{...board.limits,silver:board.limits.silver-1}}),null);
  assert.equal(store.savedReference({...board,limits:{...board.limits,samples:board.limits.samples+1}}),null);
  for(let i=0;i<35;i++)store.rememberResult({...board,limits:{...board.limits,silver:i}});
  assert.equal(JSON.parse(data.get(searchStorageKey)).length,32);
  const key=searchSettingsKey(board);
  data.set(searchStorageKey,JSON.stringify([{key,silver:0,cells:{Z99:{type:'wall'}}},{key,silver:1,cells:board.cells}]));
  assert.deepEqual(store.savedReference(board),board.cells);
});
test('blocked storage falls back to default map and in-page search history',()=>{
  const store=createPlanStore(()=>{throw Error('blocked')});
  const board=store.load();board.cells[initialSelection(board)]={type:'wall'};
  store.save(board);store.rememberResult(board);assert.deepEqual(store.savedReference(board),board.cells);
});
test('editor mutates only successful placements and preserves manual endpoint rules',()=>{
  const board=validatePlan(B.preset()),snapshot=JSON.stringify(board);
  assert.notEqual(applyCellTool(board,board.entry.cell,'wall'),'');
  assert.notEqual(applyCellTool(board,board.exit.cell,'entry'),'');assert.equal(JSON.stringify(board),snapshot);
  assert.equal(applyCellTool(board,'B1','build','paota'),'');assert.equal(board.cells.B1.type,'paota');
  assert.notEqual(applyCellTool(board,'B1','wall'),'');assert.equal(applyCellTool(board,'B1','erase'),'');
  assert.equal(board.cells.B1,undefined);
  const before=JSON.stringify(board);board.baseline.X24={type:'wall'};
  const blocked=JSON.stringify(board);assert.match(resizeManualBoard(board,3,3),/出界/);
  assert.equal(JSON.stringify(board),blocked);delete board.baseline.X24;assert.equal(JSON.stringify(board),before);
  const terrain=validatePlan(S.loadBoard('m1')),original=JSON.stringify(terrain);
  assert.notEqual(resizeManualBoard(terrain,3,3),'');assert.notEqual(applyCellTool(terrain,'A1','entry'),'');
  assert.equal(JSON.stringify(terrain),original);
});
