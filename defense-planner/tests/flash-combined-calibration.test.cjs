'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B=Battle;
const skill={health:[1,2,3,4],warmup:0,cooldown:100,chance:1,duration:10,params:[]};
function run({mode='combo',pathMode='static'}={}) {
  const wolf=B.wolves.dahuil,save={...wolf};
  try {
    Object.assign(wolf,{events:[],speed:10,width:900});
    const terrain=[[31,...Array(19).fill(10),32],Array(21).fill(10),Array(21).fill(20)];
    const cells={B2:{type:'bodongta',level:1,gem:'hei2'}};
    if(mode==='prepared') {delete cells.B2; cells.E1={type:'bodongta',level:1,gem:'hei2'};}
    if(mode==='retain') terrain[0][2]=31;
    if(mode==='tie') terrain[0][8]=31;
    const plan=B.prepare({width:21,height:3,terrain,cells});
    const tower=plan.roster[0];
    assert.equal(tower.range,-.006);
    Object.assign(tower,{damage:1,cooldown:20,comboChance:['combo','cloud','prepared','abort','slowCombo','slowCloud'].includes(mode)?1:0,
      comboShots:2,critChance:0,stunChance:0});
    if(mode!=='prepared')Object.assign(tower,{x:4,y:0,lanes:[
      {dx:-1,dy:0,length:5.5},{dx:1,dy:0,length:5.5},{dx:0,dy:1,length:1.5},{dx:0,dy:-1,length:.5}]});
    if(mode==='grid'){tower.y=.49;tower.pierceRadius=.01;wolf.width=100;}
    if(mode==='range')tower.x=6;
    if(mode==='blocked')tower.lanes[0].length=3.5;
    if(mode==='same')tower.x=0;
    if(mode==='abort'){tower.x=1;wolf.speed=1000;}
    if(mode==='hidden')wolf.events=[{...skill,kind:'invisible'}];
    if(['slowCombo','slowCloud'].includes(mode)){wolf.slowf=[.4,100000];tower.cooldownRate=10;}
    if(['cloud','slowCloud'].includes(mode))wolf.events=[{...skill,kind:'cloud',duration:.04,params:[10000,.4]}];
    const order=['retain','tie'].includes(mode)?['dahuil','dahuil']:['dahuil'];
    const config={baseLevel:1000,score:0,difficulty:1,spacing:1,pathMode,
      phase:['hidden','cloud','slowCloud'].includes(mode)?3:0,entranceRule:mode==='tie'?0:1};
    const events=[],result=B.simulate(plan,order,{...config,onEvent:e=>events.push(e)});
    assert.equal(result.pending,0);
    assert.deepEqual(B.simulate(plan,order,config),result);
    return {events,shots:events.filter(e=>e.type==='fire')};
  } finally {for(const key of Object.keys(wolf))if(!Object.hasOwn(save,key))delete wolf[key];Object.assign(wolf,save);}
}
for (const pathMode of ['static','dynamic']) {
  test(pathMode+' 波动塔两帧连击成功重置整数冷却，减速后下一发在37帧',()=>{
    const {shots}=run({mode:'slowCombo',pathMode});
    assert.deepEqual(shots.slice(0,6).map(e=>[e.frame,!!e.combo]),[[0,false],[2,true],[4,true],[37,false],[39,true],[41,true]]);
  });
  test(pathMode+' 乌云取消连击并冻结减速整数冷却',()=>{
    const {events,shots}=run({mode:'slowCloud',pathMode});
    const cloud=events.find(e=>e.type==='cloud');
    assert.deepEqual([cloud.frame,cloud.until],[5,15]);
    assert.deepEqual(shots.slice(0,4).map(e=>[e.frame,!!e.combo]),[[3,false],[47,false],[49,true],[51,true]]);
  });
}

const divideSkill={kind:'divide',health:[1,2,3,4],warmup:0,cooldown:100,chance:1,duration:5,params:[2,.35]};
function runMirror(pathMode,{unrelated=false,manual=false,slow=false,abort=false}={}) {
  const a=B.wolves.dahuil,b=B.wolves.xiaohuil,save=[{...a},{...b}];
  try {
    const divide={...divideSkill,duration:abort?.04:5};
    Object.assign(a,{events:unrelated?[]:[divide],speed:abort?200:10,width:900,slowf:slow?[.4,100000]:undefined});
    Object.assign(b,{events:unrelated?[divide]:[],speed:10,width:900,slowf:undefined});
    const terrain=[[...Array(20).fill(10),32],Array(21).fill(10),Array(21).fill(20)];
    terrain[0][abort?0:4]=31;
    const plan=B.prepare({width:21,height:3,terrain,cells:{B2:{type:'bodongta',level:1,gem:'hei2'}}});
    Object.assign(plan.roster[0],{x:unrelated?7:1,y:0,damage:1,cooldown:10,cooldownRate:10,
      comboChance:1,comboShots:2,critChance:0,stunChance:0,lanes:[
        {dx:-1,dy:0,length:5.5},{dx:1,dy:0,length:5.5},{dx:0,dy:1,length:1.5},{dx:0,dy:-1,length:.5}]});
    const order=unrelated?['dahuil','xiaohuil']:['dahuil'];
    const config={baseLevel:1000,score:0,difficulty:1,spacing:1,pathMode,traceInterval:1,
      selectFocus:manual?view=>view.frame===5?0:undefined:undefined};
    const events=[],result=B.simulate(plan,order,{...config,onEvent:e=>events.push(e)});
    assert.equal(result.pending,0);
    assert.deepEqual(B.simulate(plan,order,config),result);
    const mirror=events.find(e=>e.type==='mirror');
    assert.deepEqual([mirror.frame,mirror.wolf,mirror.body,mirror.count],[3,unrelated?1:0,2,3]);
    return {events,shots:events.filter(e=>e.type==='fire').map(e=>[e.frame,e.wolf,!!e.combo,e.direction])};
  } finally {
    for(const [i,wolf] of [a,b].entries()){
      for(const key of Object.keys(wolf))if(!Object.hasOwn(save[i],key))delete wolf[key];
      Object.assign(wolf,save[i]);
    }
  }
}
for(const pathMode of ['static','dynamic']){
  for(const slow of [false,true]){
    test(pathMode+' 分身保留已安排连击且普通攻击重新索敌'+(slow?'（减速）':''),()=>{
      const {shots,events}=runMirror(pathMode,{slow});
      const next=slow?20:13;
      assert.deepEqual(shots.slice(0,6),[
        [0,0,false,[1,0]],[2,0,true,[1,0]],[4,0,true,[1,0]],
        [next,1,false,[1,0]],[next+2,1,true,[1,0]],[next+4,1,true,[1,0]]]);
      const state=events.filter(e=>e.type==='state'&&e.frame===next);
      assert.ok(Math.round(state.find(e=>e.wolf===1).x)<Math.round(state.find(e=>e.wolf===0).x));
      if(slow)assert.ok(events.some(e=>e.type==='slowf-start'&&e.frame===0&&e.factor===.6));
    });
    test(pathMode+' 分身进入同格取消该发且不重置冷却'+(slow?'（减速）':''),()=>{
      const {shots,events}=runMirror(pathMode,{slow,abort:true});
      const next=slow?18:11;
      assert.deepEqual(shots.slice(0,5),[
        [0,0,false,[-1,0]],[2,0,true,[-1,0]],
        [next,0,false,[1,0]],[next+2,0,true,[1,0]],[next+4,0,true,[1,0]]]);
      assert.equal(Math.round(events.find(e=>e.type==='state'&&e.frame===4&&e.wolf===0).x),1);
      assert.deepEqual(events.filter(e=>e.type==='clone-end').map(e=>[e.frame,e.wolf]),[[4,1],[4,2]]);
    });
  }
  test(pathMode+' 无关狼分身不解除较远的合法旧锁定',()=>{
    const {shots,events}=runMirror(pathMode,{unrelated:true});
    assert.deepEqual(shots.slice(0,6),[
      [0,0,false,[-1,0]],[2,0,true,[-1,0]],[4,0,true,[-1,0]],
      [13,0,false,[-1,0]],[15,0,true,[-1,0]],[17,0,true,[-1,0]]]);
    const state=events.filter(e=>e.type==='state'&&e.frame===13);
    assert.ok(Math.round(state.find(e=>e.wolf===1).x)>Math.round(state.find(e=>e.wolf===0).x));
  });
  test(pathMode+' 手动重新集火分身本体恢复锁定',()=>{
    const {shots,events}=runMirror(pathMode,{manual:true});
    assert.deepEqual(shots.slice(0,6),[
      [0,0,false,[1,0]],[2,0,true,[1,0]],[4,0,true,[1,0]],
      [13,0,false,[1,0]],[15,0,true,[1,0]],[17,0,true,[1,0]]]);
    const focus=events.find(e=>e.type==='focus');
    assert.deepEqual([focus.frame,focus.wolf,focus.towers],[5,0,['B2']]);
  });
}
