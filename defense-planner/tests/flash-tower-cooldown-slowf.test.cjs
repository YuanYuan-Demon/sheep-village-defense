'use strict';
const Battle = require('../src/simulation/battle.js');
const BattleData = require('../src/data/data.js');
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/data/data.js');
require('../src/simulation/battle.js');
const B=Battle;
const board=(cells)=>({width:23,height:3,terrain:[[31,...Array(21).fill(10),32],Array(23).fill(10),Array(23).fill(20)],cells});
function trace({resist,secondResist,range=2200,width=900,towerX=0,towerY=1,rateOverride,cooldown,phase=0,speed=5,damage=1,combo=false}={}) {
  const first=B.wolves.dahuil,second=B.wolves.xiaohuil,save=[{...first},{...second}];
  try {
    Object.assign(first,{slowf:resist===undefined?undefined:[resist,range],width,speed,events:[]});
    Object.assign(second,{slowf:secondResist===undefined?undefined:[secondResist,range],width,speed,events:[]});
    const plan=B.prepare(board({B2:{type:'paota',level:1}}));
    Object.assign(plan.roster[0],{x:towerX,y:towerY,range:30,minRange:0,flash:!combo,damage,groundRate:1,airRate:1,
      comboChance:combo?1:0,comboShots:2,extraTargets:0,scatterShots:0,critChance:0,stunChance:0});
    if(rateOverride!==undefined)plan.roster[0].cooldownRate=rateOverride;
    if(cooldown!==undefined)plan.roster[0].cooldown=cooldown;
    const events=[],order=secondResist===undefined?['dahuil']:['dahuil','xiaohuil'];
    const config={baseLevel:10000,score:0,difficulty:1,spacing:1,phase};
    const result=B.simulate(plan,order,{...config,onEvent:e=>events.push(e)});
    assert.deepEqual(B.simulate(plan,order,config),result);
    return {events,shots:events.filter(e=>e.type==='fire').map(e=>e.frame)};
  } finally {
    for(const [i,wolf] of [first,second].entries()){
      for(const key of Object.keys(wolf))if(!Object.hasOwn(save[i],key))delete wolf[key];
      Object.assign(wolf,save[i]);
    }
  }
}
test('攻速按原版宝石替换基数、四舍五入，再对支援倍率向上取整',()=>{
  const skill=BattleData.gemSkills.hei1.sandanta,prior=skill.ChangeRate;
  try {
    skill.ChangeRate=[0,.001,101];
    const plan=B.prepare(board({B2:{type:'sandanta',level:1,gem:'hei1'},C2:{type:'panlong'}}));
    assert.equal(plan.roster[0].cooldownRate,119);
    assert.equal(plan.roster[0].cooldown,22);
  }finally{skill.ChangeRate=prior;}
});
test('真实普通冷却重置2500，按每帧整数速率推进',()=>{
  assert.deepEqual(trace().shots.slice(0,3),[0,84,168]);
});
test('减速0.4使30速率变18，139次扣减才恢复射击',()=>{
  assert.deepEqual(trace({resist:.4}).shots.slice(0,3),[0,139,278]);
});
test('先减小数再截断剩余整数，0.01减速不会把30变成29',()=>{
  assert.deepEqual(trace({resist:.01}).shots.slice(0,3),[0,84,168]);
});
test('先到光环保持强度，后到更强光环不得覆盖',()=>{
  const {events,shots}=trace({resist:.1,secondResist:.4});
  assert.deepEqual(shots.slice(0,3),[0,93,186]);
  const start=events.find(e=>e.type==='slowf-start');
  assert.deepEqual([start.frame,start.wolf,start.factor],[0,0,.9]);
  assert.ok(!events.some(e=>e.type==='slowf-start'&&e.wolf===1&&e.frame<186));
});
test('光环施加使用狼体宽，移除使用塔半宽且在射击后衰减',()=>{
  const {events}=trace({resist:.4,range:1000,width:1500,towerY:1.4,speed:20});
  const start=events.find(e=>e.type==='slowf-start'),end=events.find(e=>e.type==='slowf-end');
  assert.deepEqual([start.frame,end.frame],[0,0]);
  assert.ok(events.indexOf(start)<events.findIndex(e=>e.type==='fire'));
  assert.ok(events.findIndex(e=>e.type==='fire')<events.indexOf(end));
});
test('原版炮塔整数冷却、光环首次施加和移除顺序字节码',()=>{
  const fs=require('node:fs'),{defaultSwf,inspect}=require('../scripts/flash-combat-evidence.cjs');
  const raw=fs.readFileSync(defaultSwf),cache=new Map();
  const op=(cls,method,offset,name,...args)=>{
    const key=cls+'.'+method;
    if(!cache.has(key))cache.set(key,inspect(raw,cls,method));
    assert.deepEqual(cache.get(key).instructions.find(x=>x.offset===offset),{offset,op:name,args});
  };
  op('Tower','rate',122,'callproperty','round',1);
  op('Tower','rate',150,'callproperty','round',1);
  op('Tower','rate',192,'callproperty','ceil',1);
  op('Tower','checkFire',452,'multiply');
  op('Tower','checkFire',453,'subtract');
  op('Tower','checkFire',454,'initproperty','m_cooldownNum');
  op('Tower','checkFire',565,'ifngt',570);
  op('Tower','fire',1336,'initproperty','m_cooldownNum');
  op('Monster','stepMove',1324,'callproperty','startSlowf',0);
  op('Monster','startSlowf',223,'callproperty','distance',1);
  op('Monster','startSlowf',260,'not');
  op('Monster','startSlowf',287,'subtract');
  op('Monster','startSlowf',288,'setproperty','slowf_tower');
  op('BaseUnit','statusDecay',1048,'callproperty','distance',1);
  op('BaseUnit','statusDecay',1109,'callproperty','removeStatus',1);
  op('MapTimer','action',530,'callproperty','checkFire',0);
  op('MapTimer','action',556,'callproperty','statusDecay',1);
});
