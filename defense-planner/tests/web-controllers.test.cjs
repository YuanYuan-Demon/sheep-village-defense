'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const B=require('../src/simulation/battle.ts'),S=require('../src/evaluation/stability.ts');
const {stats}=require('../src/evaluation/evaluation-stats.ts');
const {validatePlan,initialSelection}=require('../web/plan-state.ts');
const {createSearchController}=require('../web/search-controller.ts');
const {createBossPlayback}=require('../web/boss-playback.ts');

const report=()=>({seed:'test',stats:{...stats(),waves:1,wins:1,margin:1},
  randomBoss:{score:0,seed:1,bosses:[],stats:null},
  boss:{score:0,seed:1,bosses:[],order:[],missing:[],stats:null}});
function harness(search) {
  let plan=validatePlan(S.loadBoard('m1'));
  const calls={running:[],statuses:[],saved:0,remembered:0,rendered:[],cleared:0};
  const controller=createSearchController({
    getPlan:()=>plan,setPlan:next=>{plan=next;},valid:()=>true,
    clearOutput:()=>{calls.cleared++;},renderReport:r=>calls.rendered.push(r),
    setRunning:on=>calls.running.push(on),showStatus:(msg,error)=>calls.statuses.push([msg,error]),
    renderBoard:()=>{},save:()=>{calls.saved++;},savedReference:()=>null,
    rememberResult:()=>{calls.remembered++;},remoteSearch:{search},
  });
  return {controller,calls,plan:()=>plan};
}
test('completed search commits cells and report, timeout without review restores prior report',async()=>{
  let timeout=false;
  const h=harness(async(board,caps,target)=>{
    assert.equal(caps.silver,board.limits.silver);assert.equal(target,board.limits.target/100);
    assert.equal(board.searchMode,'timed');
    if(timeout)return {board:null,review:null,tested:0};
    return {board:{...board,cells:{[initialSelection(board)]:{type:'wall'}}},review:report(),tested:2};
  });
  const original=structuredClone(h.plan());
  await h.controller.run('timed');
  assert.deepEqual(h.plan(),{...original,cells:{[initialSelection(original)]:{type:'wall'}}});
  assert.equal(h.calls.saved,1);assert.equal(h.calls.remembered,1);
  const prior=h.controller.getReport();assert.ok(prior);assert.equal(prior.tested,2);
  assert.deepEqual(h.calls.running,[true,false]);
  const saved=structuredClone(h.plan());timeout=true;
  await h.controller.run('timed');
  assert.deepEqual(h.plan(),saved);assert.equal(h.calls.saved,1);assert.equal(h.calls.remembered,1);
  assert.equal(h.controller.getReport(),prior);assert.equal(h.calls.rendered.at(-1),prior);
  assert.match(h.calls.statuses.at(-1)[0],/未找到完成复测的合法阵容/);
});
test('stopped search cannot commit a late result or overwrite the next task',async()=>{
  let begin,release;
  const started=new Promise(resolve=>{begin=resolve;});
  const h=harness(async(board,caps,target,checkpoint,progress,signal)=>{
    return new Promise(resolve=>{release=()=>resolve({board:{...board,cells:{[initialSelection(board)]:{type:'wall'}}},review:report(),tested:1});begin(signal);});
  });
  const original=structuredClone(h.plan());
  const pending=h.controller.run('timed');const signal=await started;
  h.controller.stop();assert.equal(signal.aborted,true);release();await pending;
  assert.deepEqual(h.plan(),original);assert.equal(h.controller.getReport(),null);
  assert.equal(h.calls.saved,0);assert.deepEqual(h.calls.running,[true,false]);
  assert.equal(h.calls.statuses.at(-1)[0],'已停止模拟。');
});
test('boss playback uses shared battle runner, resets path mode and settles pending as unfinished',t=>{
  const elements=new Map(),configs=[],focuses=[];
  function node(tag){
    return {tag,children:[],dataset:{},listeners:{},attributes:{},style:{setProperty(){}},
      classList:{toggle(){}},value:'',append(...nodes){this.children.push(...nodes);},
      replaceChildren(...nodes){this.children=nodes;},setAttribute(k,v){this.attributes[k]=v;},
      removeAttribute(k){delete this.attributes[k];},cloneNode(){return node(tag);},
      addEventListener(k,fn){this.listeners[k]=fn;},showModal(){this.open=true;},remove(){}};
  }
  const document={createElement:node,getElementById(id){if(!elements.has(id))elements.set(id,node(id));return elements.get(id);}};
  const board=validatePlan(S.loadBoard('m1'));
  const id=Object.keys(B.wolves)[0];
  t.mock.method(S,'prepareBossBattle',()=>({plan:{},order:[id],config:{score:1,difficulty:1.3,spacing:60}}));
  t.mock.method(B,'playBattle',function*(plan,order,config){
    configs.push(config);
    const selected=yield {frame:0,targets:[{index:0,id,x:1,y:1,hp:100,maxHP:100,visible:true,boss:true,airborne:false,focused:false}],spawned:1,defeated:0,leaks:0};
    focuses.push(selected);
    return {frames:1,pending:1,leaks:0,bossLeaks:0,defeated:0};
  });
  const errors=[];
  const playback=createBossPlayback({document,getPlan:()=>board,boardBounds:()=>({left:0,top:0,cols:board.width,rows:board.height}),showStatus:(...args)=>errors.push(args)});
  playback.bind();
  document.getElementById('boss-path').value='static';
  playback.openBoss();
  assert.deepEqual(errors,[]);assert.equal(document.getElementById('boss-dialog').open,true);
  const plot=document.getElementById('boss-board').children[0],layer=plot.children[2];
  const button=layer.children[0];
  assert.equal(button.dataset.wolf,'0');
  layer.listeners.click({target:{closest:()=>button}});
  playback.advanceBoss();
  assert.deepEqual(focuses,[0]);assert.equal(document.getElementById('boss-feedback').textContent,'战斗未结算。');
  assert.equal(document.getElementById('boss-run').disabled,true);
  document.getElementById('boss-path').value='dynamic';playback.resetBoss();
  assert.equal(configs.at(-1).pathMode,'dynamic');assert.equal(plot.children[1].style.display,'none');
  assert.equal(document.getElementById('boss-run').disabled,false);
  playback.advanceBoss();assert.deepEqual(focuses,[0,undefined]);
});
