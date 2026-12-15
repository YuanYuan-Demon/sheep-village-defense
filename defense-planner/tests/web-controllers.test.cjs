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

const {boardBounds, renderBoard, renderRoutes}=require('../web/board-view.ts');
test('board bounds preserve manual approaches and terrain dimensions',()=>{
  const manual=validatePlan(B.preset());
  assert.equal(manual.terrain,null);
  const endpoints=[B.outside(manual.entry),B.outside(manual.exit)];
  const left=Math.min(0,...endpoints.map(p=>p[0])),top=Math.min(0,...endpoints.map(p=>p[1]));
  assert.deepEqual(boardBounds(manual),{left,top,cols:Math.max(manual.width-1,...endpoints.map(p=>p[0]))-left+1,
    rows:Math.max(manual.height-1,...endpoints.map(p=>p[1]))-top+1});
  const terrain=validatePlan(S.loadBoard('m1'));
  assert.deepEqual(boardBounds(terrain),{left:0,top:0,cols:terrain.width,rows:terrain.height});
});
test('route view deduplicates shared edges, skips jumps and clears stale paths',()=>{
  const svg={attributes:{},innerHTML:'',setAttribute(k,v){this.attributes[k]=v;},replaceChildren(){this.innerHTML='';}};
  const bounds={left:-1,top:0,cols:5,rows:4};
  renderRoutes(svg,[[[-1,0],[0,0],[1,0],[3,0]],[[0,0],[-1,0]]],bounds);
  assert.equal(svg.attributes.viewBox,'0 0 5 4');
  assert.equal((svg.innerHTML.match(/<line /g)||[]).length,4);
  assert.equal((svg.innerHTML.match(/class="route-arrow"/g)||[]).length,2);
  assert.ok(svg.innerHTML.includes('x1="0.5" y1="0.5" x2="1.5" y2="0.5"'));
  assert.ok(!svg.innerHTML.includes('x2="4.5"'));
  renderRoutes(svg,[],bounds);assert.equal(svg.innerHTML,'');
});
test('board rendering shows upgrades, budget, manual gates and selected cell',()=>{
  const nodes=new Map(), selectors=new Map();
  const element=()=>({children:[],dataset:{},attributes:{},style:{setProperty(k,v){this[k]=v;}},
    classes:new Set(),classList:{add(...names){this.owner.classes=new Set([...this.owner.classes,...names]);}},
    setAttribute(k,v){this.attributes[k]=v;},append(...items){this.children.push(...items);},
    replaceChildren(...items){this.children=items;},querySelector(){return element();}});
  function node(){const el=element();el.classList.owner=el;return el;}
  const get=(map,key)=>{if(!map.has(key))map.set(key,node());return map.get(key);};
  const document={getElementById:id=>get(nodes,id),querySelector:id=>get(selectors,id),
    createElement:node,createDocumentFragment:node};
  const state=validatePlan(B.preset());
  state.cells.B1={type:'paota',level:2,gem:'hong1'};
  state.baseline.B1={type:'paota',level:1,gem:'hong1'};
  let renders=0;
  const icon=()=>node();
  const options={document,state,selected:'B1',buildingName:type=>type,createBuildingIcon:icon,createGemIcon:icon,
    supportEffect:()=>'',supportInfo:()=>'',renderEditor:()=>{renders++;}};
  renderBoard(options);
  const $=id=>nodes.get(id),grid=$('board').children[0].children;
  const selected=grid.find(el=>el.dataset.cell==='B1');
  assert.equal(selected.attributes['aria-pressed'],'true');
  assert.ok(selected.classes.has('upgraded'));assert.ok(selected.classes.has('gem-hong'));
  assert.equal(selected.children[1].textContent,'1→2');
  assert.equal(grid.filter(el=>el.className==='gate').length,2);
  assert.equal($('upgrade-legend').hidden,false);
  const budget=B.budget(state.cells,state.baseline),fmt=new Intl.NumberFormat('zh-CN');
  assert.equal($('full-cost').textContent,fmt.format(budget.total));
  assert.equal($('panel-cost').textContent,fmt.format(budget.panelCost));
  assert.equal($('extra-cost').textContent,fmt.format(budget.incremental));
  assert.equal($('width').disabled,false);assert.equal(renders,1);
  const terrain=validatePlan(S.loadBoard('m1'));
  renderBoard({...options,state:terrain,selected:initialSelection(terrain)});
  assert.equal($('width').disabled,true);assert.equal($('manual-ends').hidden,true);
  assert.equal($('board').children[0].children.filter(el=>el.className==='gate').length,0);
  assert.equal(renders,2);
});

const {createCellEditor,supportInfo,supportEffect}=require('../web/cell-editor.ts');
function cellEditorHarness(){
  let plan=validatePlan(B.preset()),selected='B1',updates=0;
  plan.cells={B1:{type:'paota',level:2,gem:'hong1'},C3:{type:'niulang'},C1:{type:'shaota',level:1},
    C4:{type:'paota',level:1},D4:{type:'shaota',level:1},C6:{type:'shaota',level:1},D5:{type:'denglou'}};
  const elements=new Map(),buildings=[],gems=[];
  const node=()=>({listeners:{},value:'',valueAsNumber:0,disabled:false,valid:true,
    reportValidity(){return this.valid;},addEventListener(k,fn){this.listeners[k]=fn;}});
  const $=id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id);};
  const buttons=Object.entries(plan.cells).filter(([,cell])=>'level' in cell).map(([key])=>{
    const classes=new Set();
    return {dataset:{cell:key},classes,classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);}}};
  });
  $('board').querySelectorAll=selector=>{assert.equal(selector,'.tower');return buttons;};
  const ui=createCellEditor({document:{getElementById:$},getPlan:()=>plan,getSelected:()=>selected,
    renderCellBuildingPicker:(...args)=>buildings.push(args),renderCellGemPicker:(...args)=>gems.push(args),updateBoard:()=>{updates++;}});
  ui.bind();
  return {ui,$,buttons,buildings,gems,plan:()=>plan,replace:next=>{plan=next;},select:key=>{selected=key;},updates:()=>updates};
}
test('cell editor renders level, gem, empty and blocked selection using live plan',()=>{
  const h=cellEditorHarness(),input=h.$('cell-level');
  h.ui.renderEditor();
  assert.equal(h.$('selected-cell').textContent,'B1');
  assert.deepEqual(h.buildings.at(-1),[true,'paota']);
  assert.deepEqual(h.gems.at(-1),[true,'hong1']);
  assert.equal(input.disabled,false);assert.equal(input.value,'2');assert.equal(input.max,String(B.towers.paota.lev_max));
  h.select('A2');h.ui.renderEditor();
  assert.deepEqual(h.buildings.at(-1),[true,'']);assert.deepEqual(h.gems.at(-1),[false,'']);
  assert.equal(input.disabled,true);assert.equal(input.value,'');assert.equal(input.max,'100');
  h.select('A1');h.ui.renderEditor();
  assert.deepEqual(h.buildings.at(-1),[false,'']);assert.equal(input.disabled,true);
  const next=structuredClone(h.plan());next.cells.B1={type:'shaota',level:4,gem:'lv2'};
  h.replace(next);h.select('B1');h.ui.renderEditor();
  assert.equal(input.value,'4');assert.deepEqual(h.gems.at(-1),[true,'lv2']);
});
test('support aura highlights only aligned towers within range and clears on selection change',()=>{
  const h=cellEditorHarness();h.select('C3');h.ui.renderEditor();
  const highlighted=()=>h.buttons.filter(b=>b.classes.has('aura-target')).map(b=>b.dataset.cell);
  assert.deepEqual(highlighted(),['C1','C4']);
  assert.equal(h.$('selected-support').hidden,false);
  assert.equal(h.$('selected-support').textContent,supportInfo(B.supports.niulang)+' · 范围内 2 座塔');
  assert.equal(supportEffect(B.supports.niulang),'攻击 +20%');
  assert.deepEqual(h.gems.at(-1),[false,'']);
  h.select('D5');h.ui.renderEditor();
  assert.deepEqual(highlighted(),[]);assert.equal(h.$('selected-support').hidden,false);
  assert.equal(h.$('selected-support').textContent,'节日装饰 · 15 银币 · 阻挡地面狼');
  h.select('B1');h.ui.renderEditor();assert.equal(h.$('selected-support').hidden,true);
  assert.equal(h.$('selected-support').textContent,'');assert.deepEqual(highlighted(),[]);
});
test('tower level changes validate real tower bounds and never modify supports or stale plans',()=>{
  const h=cellEditorHarness(),input=h.$('cell-level');h.ui.renderEditor();
  const change=value=>{input.value=String(value);input.valueAsNumber=value;input.listeners.change();};
  change(3);assert.equal(h.plan().cells.B1.level,3);assert.equal(h.updates(),1);
  for(const bad of [0,1.5,NaN,Infinity,B.towers.paota.lev_max+1])change(bad);
  input.valid=false;change(4);input.valid=true;
  assert.equal(h.plan().cells.B1.level,3);assert.equal(h.updates(),1);
  const old=h.plan(),next=structuredClone(old);h.replace(next);change(4);
  assert.equal(old.cells.B1.level,3);assert.equal(next.cells.B1.level,4);assert.equal(h.updates(),2);
  h.select('C3');change(5);assert.equal('level' in next.cells.C3,false);
  h.select('Z1');change(5);assert.equal(next.cells.Z1,undefined);assert.equal(h.updates(),2);
});
