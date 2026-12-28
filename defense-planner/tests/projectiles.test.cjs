'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createProjectiles } = require('../src/simulation/projectiles.ts');
const { gemEffects } = require('../src/simulation/tower-attributes.ts');
const board = (terrain = [[31,10,10,10,32]]) => ({width:terrain[0].length,height:terrain.length,terrain,cells:{}});
const wolf=(index=0,extra={})=>({index,x:2,y:0,hp:100,data:{width:0},airborne:false,flying:false,
  invisibleUntil:0,tauntUntil:0,bottom:0,height:2,...extra});
const tower=(extra={})=>({key:'A1',x:0,y:0,...gemEffects('shaota',1),damage:10,range:10,
  height:1,speed:.15,arc:0,guide:null,magic:false,cannon:false,projectileRadius:.01,
  splashRadius:.5,splashMultiplier:.25,pierceHits:2,...extra});
const aim={dx:1,dy:0,length:4.5};
function harness(activeWolves,extra={}){
  const events=[],hits=[];
  const system=createProjectiles({board:board(),activeWolves,dynamic:false,traceProjectiles:true,
    onEvent:e=>events.push(e),attack:(w,d,f,t,m,s,a,g)=>hits.push([w.index,d,f,m,s,a,g]),...extra});
  return {...system,events,hits};
}
test('ordinary collision retains first equal target, filters hidden and vertical mismatch, cannon splash strict radius',()=>{
  const aimWolf=wolf(0),hidden=wolf(1,{x:.5,invisibleUntil:10}),high=wolf(2,{x:.5,bottom:2}),
    first=wolf(3,{x:.5}),second=wolf(4,{x:.5}),edge=wolf(5,{x:1});
  const h=harness([aimWolf,hidden,high,first,second,edge]);
  h.fire(tower({cannon:true}),aimWolf);h.moveBullets(0);
  assert.deepEqual(h.events.map(e=>e.type),['projectile-state','impact']);
  assert.equal(h.events[0].projectile,1);assert.equal(h.events[0].x,.5);assert.equal(h.events[1].wolf,3);
  assert.deepEqual(h.hits.map(([i,d,f,m,s])=>[i,d,m,s]),[[3,10,1,'direct'],[1,10,.25,'splash'],[4,10,.25,'splash']]);
  h.moveBullets(1);assert.equal(h.events.length,2);
});
test('发射后隐身按碰撞帧筛选，解除帧可直击，仍隐身时只受旁边目标引发的溅射',()=>{
  for(const until of [53,54]){
    const boss=wolf(0),other=wolf(1),h=harness([boss,other]);
    h.fire(tower({cannon:true,speed:.825}),boss);
    h.moveBullets(52);
    assert.equal(h.hits.length,0);
    boss.invisibleUntil=until;
    h.moveBullets(53);
    const direct=until===53?0:1;
    assert.deepEqual(h.events.filter(e=>e.type==='projectile-state').map(e=>[e.target,e.projectile]),[[0,1],[0,1]]);
    assert.deepEqual(h.hits.map(([i,d,f,m,s])=>[i,f,m,s]),[[direct,53,1,'direct'],[1-direct,53,.25,'splash']]);
  }
});
test('steep cannon impacts ground before horizontal update and only splashes',()=>{
  const target=wolf(0,{height:.1}),near=wolf(1,{x:.1,bottom:0,height:1});
  const h=harness([target,near]);
  h.fire(tower({height:.1,arc:-.5,speed:2,cannon:true}),target);
  h.moveBullets(0);
  assert.deepEqual(h.events.map(e=>e.type),['projectile-state','impact']);
  assert.equal(h.events[0].z,0);assert.equal(h.events[0].x,0);assert.equal(h.events[1].wolf,undefined);
  assert.deepEqual(h.hits.map(([i,d,f,m,s])=>[i,m,s]),[[1,.25,'splash']]);
});
test('ordinary and piercing share trace IDs, ordinary update is newest first and instances are isolated',()=>{
  const w=wolf(0),t=tower({projectileRadius:0}),p=tower({range:-.006,speed:.1,projectileRadius:0});
  const h=harness([w]),other=harness([w]);
  h.fire(t,w);h.launchPiercing(p,w,aim);h.fire(t,w);other.fire(t,w);
  h.moveBullets(0);h.movePiercingBullets(0);other.moveBullets(0);
  assert.deepEqual(h.events.filter(e=>e.type==='projectile-state').map(e=>e.projectile),[3,1,2]);
  assert.equal(other.events[0].projectile,1);
});
test('dead guided target retains finite-range heading and unlimited-range disables direct hits',()=>{
  const dead=wolf(0,{hp:0}),finite=harness([dead]),unlimited=harness([dead]);
  const t=tower({guide:[.5,0,100]});
  finite.fire(t,dead);unlimited.fire({...t,range:0x7fffffff/1000},dead);
  finite.moveBullets(0);unlimited.moveBullets(0);
  assert.equal(finite.events[0].active,true);assert.equal(unlimited.events[0].active,false);
  assert.equal(finite.events[0].x,.6);assert.equal(unlimited.events[0].x,.6);
});
test('piercing is ground attack even during descent and hits at most one new wolf each frame',()=>{
  const flying=wolf(0,{x:1,flying:true,airborne:true}),drop=wolf(1,{x:1,airborne:true,bottom:2,invisibleUntil:100}),
    other=wolf(2,{x:1}),next=wolf(3,{x:2});
  const h=harness([flying,drop,other,next],{dynamic:true});
  h.launchPiercing(tower({range:-.006,speed:1,projectileRadius:.01}),drop,aim);
  h.movePiercingBullets(0);h.movePiercingBullets(1);h.movePiercingBullets(2);
  assert.deepEqual(h.hits,[[1,10,0,1,'direct',0,true],[3,10,1,1,'direct',0,true]]);
  assert.deepEqual(h.events.map(e=>e.type),['projectile-state','impact','projectile-state','impact']);
});
test('piercing expires on the frame after entering blocked cell; legacy cannon expiry omits trace ID if disabled',()=>{
  const w=wolf(0,{x:1}),h=harness([w],{board:board([[31,20,32]])});
  h.launchPiercing(tower({range:-.006,speed:1,pierceHits:3}),w,aim);
  h.movePiercingBullets(0);h.movePiercingBullets(1);
  assert.deepEqual(h.events.map(e=>e.type),['projectile-state','impact','projectile-state','projectile-expired']);
  assert.equal(h.events[2].active,false);
  const other=harness([wolf()],{traceProjectiles:false,cannonLifetime:1});
  other.fire(tower({cannon:true}),wolf());other.moveBullets(0);
  assert.equal(other.events.length,1);assert.equal(other.events[0].type,'projectile-expired');
  assert.equal(Object.hasOwn(other.events[0],'projectile'),false);
});
