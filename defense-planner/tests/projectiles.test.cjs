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
test('碰撞预筛保留斜向投影与两次截断共同挽回的边界命中', () => {
  // From (500, 0) the unprojected center distance exceeds 113 subunits.
  // Projecting both axes gives (79, 79), then 111 - 301 / 3 truncates to 10.
  const edge = wolf(1, { x: .579999, y: .079999, data: { width: 301 } });
  const tied = wolf(2, { ...edge, index: 2, y: -.079999 });
  const high = wolf(3, { x: .5, bottom: 1.001 });
  const hidden = wolf(4, { ...edge, index: 4, invisibleUntil: 1 });
  const outside = wolf(5, { ...edge, index: 5, x: .581 });
  for (const splashRadius of [.010, .011]) {
    const h = harness([high, hidden, edge, tied, outside]);
    h.fire(tower({ cannon: true, splashRadius }), wolf());
    h.moveBullets(0);
    assert.deepEqual(h.hits.map(hit => [hit[0], hit[4]]), splashRadius === .010
      ? [[1, 'direct']] : [[1, 'direct'], [4, 'splash'], [2, 'splash']]);
  }
});
test('穿透弹沿用连续坐标，不将普通弹的整数投影用于命中判定', () => {
  const wide = { data: { width: 301 }, y: .079999 };
  const outside = wolf(1, { ...wide, x: 1.079999 });
  const edge = wolf(2, { ...wide, x: 1.078 });
  const h = harness([outside, edge]);
  h.launchPiercing(tower({ range: -.006, speed: 1 }), edge, aim);
  h.movePiercingBullets(0);
  assert.deepEqual(h.hits.map(hit => hit[0]), [2]);
  const miss = harness([outside]);
  miss.launchPiercing(tower({ range: -.006, speed: 1 }), outside, aim);
  miss.movePiercingBullets(0);
  assert.deepEqual(miss.hits, []);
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

test('斜向近射先截断初速、绝对发射点和各轴位移，逐帧不积累小数', () => {
  const w = wolf(0, { x: 1, y: 1 });
  const h = harness([w]);
  h.fire(tower({ x: 2, y: 2, arc: -.003 }), w);
  for (let frame = 0; frame < 3; frame++) h.moveBullets(frame);
  // distance = 1414, speed = 106, origin = (1752,1752), step = (-74,-74).
  assert.deepEqual(h.events.map(e => [e.x, e.y, e.z, e.vz]), [
    [1.678, 1.678, 1.017, .017], [1.604, 1.604, 1.031, .014], [1.53, 1.53, 1.042, .011],
  ]);
});

test('超射程先截断附加下坠，导引加速和高度也在各自写入时截断', () => {
  const w = wolf(0);
  const h = harness([w]);
  h.fire(tower({ range: .3, arc: -.003, guide: [.25, 0, 1.9] }), w);
  h.moveBullets(0);
  h.moveBullets(1);
  // age 1: vz = int(20 - 14 * 350/300) - 3 = 0. Guide speed 151.
  // age 2: vz = int(-14 * 501/300) - 3 = -26. Guide writes 978 and -6.
  assert.deepEqual(h.events.map(e => [e.x, e.y, e.z, e.vz]), [
    [.501, 0, 1, 0], [.653, 0, .978, -.006],
  ]);
});

test('塔心重合与过近导致水平速度归零时轨迹保持有限，落地仍可结算', () => {
  for (const x of [0, .001]) {
    const w = wolf(0, { x });
    const h = harness([w]);
    h.fire(tower({ height: .01, arc: -.01, cannon: true }), w);
    h.moveBullets(0);
    assert.deepEqual(h.events.map(e => [e.type, e.x, e.y]), [['projectile-state', 0, 0], ['impact', 0, 0]]);
    assert.deepEqual([h.events[0].z, h.events[0].vz], [0, -.01]);
    assert.equal(h.hits[0][4], 'splash');
  }
});
