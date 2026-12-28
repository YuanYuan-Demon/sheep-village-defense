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

test('report display distinguishes rounded perfect rate, pending waves and actual budget',()=>{
  const {renderResult}=require('../web/report-view.ts');
  const {stats}=require('../src/evaluation/evaluation-stats.ts');
  const board=validatePlan(S.loadBoard('m1'));
  function node(tag){return {tag,children:[],style:{},attributes:{},append(...nodes){this.children.push(...nodes);},setAttribute(key,value){this.attributes[key]=value;}}}
  const document={createElement:node,createDocumentFragment:()=>node('fragment')};
  const ordinary={...stats(),waves:1000000,wins:999999,pending:1,margin:1};
  const report={map:'m1',score:board.scenario.score,difficulty:1.3,seed:'123',stats:ordinary,
    budget:B.budget(board.cells,board.baseline),ground:[],
    randomBoss:{score:0,seed:1,bosses:[],stats:null},
    boss:{score:0,seed:1,bosses:[],order:[],missing:[],stats:null}};
  const output=renderResult(report,board,document);
  const descendants=root=>[root,...root.children.flatMap(descendants)];
  const nodes=descendants(output);
  assert.ok(nodes.some(n=>n.textContent==='<100.00%'));
  assert.ok(nodes.some(n=>n.textContent?.includes('1 次未结算')));
  assert.ok(nodes.some(n=>n.textContent?.includes('1 波未结算，按未通过计。')));
  assert.ok(nodes.some(n=>n.textContent?.includes('实际造价')&&n.textContent.includes('通关造价（仅塔）')));
  assert.ok(nodes.some(n=>n.textContent?.includes('不代表真实通关概率保证')));
  const meter=nodes.find(n=>n.attributes.role==='meter');
  assert.equal(meter.attributes['aria-valuetext'],'999999 / 1000000 零漏通关');
});

test('导入、保存、导出和 HTTP 搜索保留火山占格，历史参考按障碍布局隔离',async()=>{
  const {serializePlan,readPlan}=require('../web/plan-io.ts');
  const {validateSearch}=require('../server/search-request.ts');
  const fixture=require('../layouts/烈焰熔炉-玩家-严谨挂机-144w.json');
  const board=validatePlan(fixture);
  assert.deepEqual(board.barrierCells,fixture.barrierCells);
  assert.notEqual(board.barrierCells,fixture.barrierCells);
  const json=serializePlan(board,null);
  const imported=await readPlan({size:Buffer.byteLength(json),text:async()=>json});
  const data=new Map(),store=createPlanStore(()=>({getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}));
  store.save(imported);
  const reloaded=store.load();
  assert.deepEqual(reloaded,board);
  const request={board:reloaded,caps:board.limits,target:.99};
  const validated=validateSearch(request).board;
  assert.deepEqual(validated.barrierCells,fixture.barrierCells);
  assert.equal(B.findRoutes(validated).ground[0].length-1,35);
  assert.deepEqual(B.budget(validated.cells),B.budget(fixture.cells));
  store.rememberResult(board);
  assert.equal(store.savedReference({...board,barrierCells:[]}),null);
  assert.deepEqual(store.savedReference({...board,barrierCells:[...board.barrierCells].reverse()}),board.cells);
  for (const barrierCells of [null, 'F3', ['F3','F3'], ['A5'], ['B1'], ['A1'], ['X24']]) {
    const invalid={...board,barrierCells};
    assert.throws(()=>validatePlan(invalid));
    assert.throws(()=>validateSearch({...request,board:invalid}));
  }
  assert.throws(()=>validatePlan({...board,barrierCells:['H1'],baseline:{H1:{type:'wall'}}}));
});
test('手工棋盘调整尺寸和入口时保留固定障碍物',()=>{
  const board=validatePlan(B.preset());
  const key=String.fromCharCode(64+board.width)+'1';
  board.barrierCells=[key];
  assert.notEqual(applyCellTool(board,key,'entry'),'');
  assert.notEqual(applyCellTool(board,key,'wall'),'');
  assert.match(resizeManualBoard(board,board.width-1,board.height),/障碍物/);
});
