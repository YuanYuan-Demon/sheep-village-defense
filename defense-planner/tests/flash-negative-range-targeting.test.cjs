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
    Object.assign(tower,{damage:1,cooldown:20,comboChance:['combo','cloud','prepared','abort'].includes(mode)?1:0,
      comboShots:2,critChance:0,stunChance:0});
    if(mode!=='prepared')Object.assign(tower,{x:4,y:0,lanes:[
      {dx:-1,dy:0,length:5.5},{dx:1,dy:0,length:5.5},{dx:0,dy:1,length:1.5},{dx:0,dy:-1,length:.5}]});
    if(mode==='grid'){tower.y=.49;tower.pierceRadius=.01;wolf.width=100;}
    if(mode==='range')tower.x=6;
    if(mode==='blocked')tower.lanes[0].length=3.5;
    if(mode==='same')tower.x=0;
    if(mode==='abort'){tower.x=1;wolf.speed=1000;}
    if(mode==='hidden')wolf.events=[{...skill,kind:'invisible'}];
    if(mode==='cloud')wolf.events=[{...skill,kind:'cloud',duration:.04,params:[10000,.4]}];
    const order=['retain','tie'].includes(mode)?['dahuil','dahuil']:['dahuil'];
    const config={baseLevel:1000,score:0,difficulty:1,spacing:1,pathMode,
      phase:['hidden','cloud'].includes(mode)?3:0,entranceRule:mode==='tie'?0:1};
    const events=[],result=B.simulate(plan,order,{...config,onEvent:e=>events.push(e)});
    assert.equal(result.pending,0);
    assert.deepEqual(B.simulate(plan,order,config),result);
    return {events,shots:events.filter(e=>e.type==='fire')};
  } finally {for(const key of Object.keys(wolf))if(!Object.hasOwn(save,key))delete wolf[key];Object.assign(wolf,save);}
}
test('真实准备的负射程 -0.006 按六格上限，两帧连击回调及同帧冷却',()=>{
  const {shots}=run({mode:'prepared'});
  assert.deepEqual(shots.slice(0,6).map(e=>[e.frame,!!e.combo,e.direction]),[
    [0,false,[-1,0]],[2,true,[-1,0]],[4,true,[-1,0]],[23,false,[-1,0]],[25,true,[-1,0]],[27,true,[-1,0]]]);
});
test('格子同行资格独立于弹丸宽度，静态和动态均在首帧射击',()=>{
  for(const pathMode of ['static','dynamic']){
    const {shots}=run({mode:'grid',pathMode});
    assert.deepEqual([shots[0].frame,shots[0].direction],[0,[-1,0]]);
  }
});
test('六格边界及首个阻挡格不允许新索敌',()=>{
  for(const mode of ['range','blocked']){
    const {shots}=run({mode});
    assert.equal(shots[0].frame,58);
    assert.deepEqual(shots[0].direction,[-1,0]);
  }
});
test('负射程新索敌允许隐藏狼，射击并不表示已经命中',()=>{
  const {events,shots}=run({mode:'hidden'});
  assert.equal(events.find(e=>e.type==='cast'&&e.skill==='invisible').frame,3);
  assert.deepEqual(shots.slice(0,3).map(e=>e.frame),[3,23,43]);
});
test('保留合法旧目标而不追逐后来更近的狼，同格距保留先枚举者',()=>{
  for(const mode of ['retain','tie']){
    const {shots}=run({mode});
    assert.deepEqual(shots.slice(0,3).map(e=>e.wolf),[0,0,0]);
  }
});
test('乌云取消负射程连击并冻结冷却',()=>{
  const {events,shots}=run({mode:'cloud'});
  const cloud=events.find(e=>e.type==='cloud');
  assert.deepEqual([cloud.frame,cloud.until],[5,15]);
  assert.deepEqual(shots.slice(0,4).map(e=>[e.frame,!!e.combo]),[[3,false],[33,false],[35,true],[37,true]]);
});
test('同格没有射击方向，离开该格后才正常开火',()=>{
  const {shots}=run({mode:'same'});
  assert.deepEqual([shots[0].frame,shots[0].direction],[58,[1,0]]);
});
test('回调时目标进入同格则放弃该发',()=>{
  const {shots}=run({mode:'abort'});
  assert.equal(shots[0].frame,0);
  assert.ok(!shots.some(e=>e.frame===2||e.frame===4));
});
test('原版负射程格索敌、严格方向半径和回调实际目标字节码',()=>{
  const fs=require('node:fs'),{defaultSwf,inspect}=require('../scripts/flash-combat-evidence.cjs');
  const raw=fs.readFileSync(defaultSwf),cache=new Map();
  const op=(cls,method,offset,name,...args)=>{
    const key=cls+'.'+method;
    if(!cache.has(key))cache.set(key,inspect(raw,cls,method));
    assert.deepEqual(cache.get(key).instructions.find(x=>x.offset===offset),{offset,op:name,args});
  };
  op('Tower','checkFire',1365,'pushtrue');
  op('Tower','checkFire',1366,'callproperty','getNearestGridMonster',5);
  op('Wave','getNearestGridMonster',168,'callproperty','abs',1);
  op('Wave','getNearestGridMonster',209,'callproperty','getDirRadiiList',2);
  op('Wave','getNearestGridMonster',561,'ifnlt',573);
  op('Wave','getNearestGridMonster',651,'ifnlt',663);
  op('Wave','getNearestGridMonster',741,'ifnlt',753);
  op('Wave','getNearestGridMonster',831,'ifnlt',843);
  op('Wave','getNearestGridMonster',922,'ifnlt',956);
  op('GameMap','getDirRadiiList',101,'callproperty','canWalk',2);
  op('GameMap','getDirRadiiList',126,'iflt',85);
  op('Monster','isInternally',242,'callproperty','checkThrough',2);
  op('Monster','isInternally',293,'ifnlt',299);
  op('Monster','isInternally',340,'ifnlt',346);
  op('Tower','fire',614,'getproperty','target');
  op('Tower','fire',616,'callproperty','getDir',1);
  op('Tower','fire',634,'returnvoid');
  op('Tower','fire',1336,'initproperty','m_cooldownNum');
  op('Tower','castComboAttack',64,'callproperty','fire',1);
});
