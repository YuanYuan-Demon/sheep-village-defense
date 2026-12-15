'use strict';
const Battle = require('../src/simulation/battle.ts');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.ts');
const B=Battle;
const divide = { kind:'divide', health:[1,2,3,4], warmup:0, cooldown:100, chance:1, duration:5, params:[2,.35] };
const board=cells=>({width:23,height:3,terrain:[[31,...Array(21).fill(10),32],Array(23).fill(10),Array(23).fill(20)],cells});
function run(pathMode, {repeat=false, short=false, unrelated=false}={}) {
  const a=B.wolves.dahuil,b=B.wolves.xiaohuil,save=[{...a},{...b}];
  try {
    Object.assign(a,{events:unrelated?[]:[{...divide,cooldown:repeat?0:100,duration:repeat?.4:short?.06:5}],speed:unrelated?10:20});
    Object.assign(b,{events:unrelated?[divide]:[],speed:30});
    const plan=B.prepare(board(repeat||unrelated?{B2:{type:'shaota',level:1}}:{}));
    if(repeat)Object.assign(plan.roster[0],{x:0,y:1,range:30,flash:true,damage:1e9,cooldown:1000});
    if(unrelated)Object.assign(plan.roster[0],{x:5,y:1,range:30,minRange:0,flash:false,lightning:true,damage:1,
      groundRate:1,airRate:1,cooldown:5,comboChance:0,extraTargets:0,bounceCount:0,critChance:0,stunChance:0});
    const events=[],order=unrelated?['dahuil','xiaohuil']:['dahuil'];
    const config={baseLevel:unrelated?10000:1,score:0,difficulty:1,spacing:1,pathMode,phase:repeat?10:0};
    const result=B.simulate(plan,order,{...config,traceInterval:1,onEvent:e=>events.push(e)});
    assert.deepEqual(B.simulate(plan,order,config),result);
    assert.equal(result.pending,0);
    return {events,result};
  } finally {
    for(const [i,wolf] of [a,b].entries()){
      for(const key of Object.keys(wolf))if(!Object.hasOwn(save[i],key))delete wolf[key];
      Object.assign(wolf,save[i]);
    }
  }
}
for(const pathMode of ['static','dynamic']){
  test(pathMode+' 分身含随机本体槽位、沿行进方向且短寿命向零截断',()=>{
    const {events,result}=run(pathMode,{short:true});
    const mirror=events.find(e=>e.type==='mirror');
    assert.ok(mirror);
    assert.deepEqual([mirror.frame,mirror.body,mirror.count,mirror.direction],[3,2,3,[1,0]]);
    const copies=events.filter(e=>e.type==='spawn'&&e.cloneOf===0);
    assert.equal(copies.length,2);
    assert.ok(copies.every(e=>e.y===0));
    const body=events.find(e=>e.type==='state'&&e.wolf===0&&e.frame===3);
    assert.ok(Math.abs(body.x-(mirror.origin[0]+.75))<.000001);
    assert.deepEqual(events.filter(e=>e.type==='clone-end').map(e=>[e.frame,e.wolf]),[[4,1],[4,2]]);
    assert.deepEqual([result.leaks,result.defeated],[1,0]);
  });
  test(pathMode+' 旧分身仍存活时允许再次施法并先清旧镜像',()=>{
    const {events,result}=run(pathMode,{repeat:true});
    assert.deepEqual(events.filter(e=>e.type==='cast'&&e.skill==='divide').map(e=>e.frame),[3,8]);
    const transition=events.filter(e=>e.frame===8&&['cast','clone-end','mirror','spawn'].includes(e.type));
    assert.deepEqual(transition.map(e=>e.type),['cast','clone-end','clone-end','mirror','spawn','spawn']);
    assert.deepEqual(transition.filter(e=>e.type==='clone-end').map(e=>e.wolf),[1,2]);
    assert.deepEqual(transition.filter(e=>e.type==='spawn').map(e=>e.cloneOf),[0,0]);
    assert.deepEqual([result.leaks,result.defeated],[0,1]);
  });
  test(pathMode+' 分身不会解除其他狼的正常炮塔锁定',()=>{
    const {events}=run(pathMode,{unrelated:true});
    const shots=events.filter(e=>e.type==='fire').slice(0,6).map(e=>[e.frame,e.wolf]);
    assert.deepEqual(shots,[[0,0],[5,0],[10,0],[15,0],[20,0],[25,0]]);
    assert.equal(events.find(e=>e.type==='cast'&&e.skill==='divide').frame,3);
  });
}
test('原版镜像随机本体、旧分身清理、生命值、失锁及寿命字节码',()=>{
  const fs=require('node:fs'),{defaultSwf,inspect}=require('../scripts/flash-combat-evidence.cjs');
  const raw=fs.readFileSync(defaultSwf),cache=new Map();
  const op=(cls,method,offset,name,...args)=>{
    const key=cls+'.'+method;
    if(!cache.has(key))cache.set(key,inspect(raw,cls,method));
    assert.deepEqual(cache.get(key).instructions.find(x=>x.offset===offset),{offset,op:name,args});
  };
  op('Monster','eventSkill',818,'callproperty','checkEvent',0);
  op('Monster','eventSkill',865,'callproperty','random',0);
  op('Monster','eventSkill',875,'callproperty','floor',1);
  op('Monster','eventSkill',897,'callproperty','secondToFrame',1);
  op('Monster','eventSkill',939,'callproperty','clearAllMirror',0);
  op('Monster','eventSkill',969,'getproperty','DEFAULT_DISTANCE');
  op('Monster','eventSkill',983,'callproperty','getShiftSubPos',3);
  op('Monster','eventSkill',1087,'setproperty','hpMax');
  op('Monster','eventSkill',1112,'setproperty','mirrorLife');
  op('Monster','eventSkill',1153,'callproperty','findPath',0);
  op('Monster','eventSkill',1180,'callproperty','initMonster',0);
  op('Monster','eventSkill',1209,'setproperty','hp');
  op('Monster','eventSkill',1338,'setproperty','isAwayAim');
  op('Monster','eventSkill',1428,'ifle',956);
  op('Monster','eventSkill',1483,'callproperty','removeAllStatus',0);
  op('Monster','clearAllMirror',111,'callproperty','dead',0);
  op('Monster','stepMove',496,'greaterthan');
  op('Monster','mouseClick',396,'initproperty','isAwayAim');
  op('Monster','getShiftSubPos',245,'callproperty','getShiftSubPos',4);
});
