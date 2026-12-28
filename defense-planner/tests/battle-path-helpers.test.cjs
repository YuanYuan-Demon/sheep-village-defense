'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { pathFromPoint, landingCells } = require('../src/simulation/battle-path-helpers.ts');
const { routeLayer, terrainLandmarks } = (() => ({ ...require('../src/simulation/route-graph.ts'), ...require('../src/simulation/terrain.ts') }))();
const board = (terrain) => ({width:terrain[0].length,height:terrain.length,terrain,cells:{}});
const layer = b => routeLayer(b,false,terrainLandmarks(b));
test('sub-cell point approaching next grid preserves fractional progress',()=>{
  const b=board([[31,10,10,32]]);
  const route=pathFromPoint(b,layer(b),1.25,0);
  assert.deepEqual(route,{route:[[1,0],[2,0],[3,0]],progress:.25});
});
test('unreachable open position falls back to reachable route; disconnected board is not a route',()=>{
  const b=board([[31,20,10,32]]);
  const route=pathFromPoint(b,layer(b),0,0);
  assert.deepEqual(route,{route:[[2,0],[3,0]],progress:0});
  assert.deepEqual(pathFromPoint(b,{isOpen:()=>false,exits:new Set(),visitNeighbors:()=>{}},0,0),{route:null,progress:0});
});
test('landing candidates use reverse distance, exact interval and nearest fallback',()=>{
  const b=board([[31,10,10,10,32]]);
  assert.deepEqual(landingCells(b,2,3),[[2,0],[1,0]]);
  assert.deepEqual(landingCells(b,99,100),[[0,0]]);
});

test('静态地形先抽欧氏圆环，再将有障碍的候选投到可达非传送格',()=>{
  const {terrainAirborneRoute}=require('../src/simulation/battle-path-helpers.ts');
  const b=board([[31,10,10,10,32],[10,10,10,10,10]]);
  b.barrierCells=['C1'];
  const path=[[0,0],[1,0],[1,1],[2,1],[3,1],[3,0],[4,0]];
  const draws=[0,.9,.5];
  const {route,placement}=terrainAirborneRoute(b,layer(b),[path],2,2,()=>draws.shift());
  assert.equal(placement.method,'ring');
  assert.deepEqual(placement.ring,[2,0]);
  assert.deepEqual(placement.grid,[3,0]);
  assert.deepEqual(route,[[3,0],[4,0]]);
  assert.deepEqual(draws,[]);
  assert.equal(b.cells.C1,undefined);
});
test('圆环无候选时沿可达入口路径回退，无有效入口时保留无路状态',()=>{
  const {terrainAirborneRoute}=require('../src/simulation/battle-path-helpers.ts');
  const b=board([[31,10,10,32]]), path=[[0,0],[1,0],[2,0],[3,0]];
  const fallback=terrainAirborneRoute(b,layer(b),[path],7,9,()=>.5);
  assert.equal(fallback.placement.method,'path-fallback');
  assert.deepEqual(fallback.route,path);
  assert.notEqual(fallback.route,path);
  assert.deepEqual(terrainAirborneRoute(b,layer(b),[null],7,9,()=>.5),
    {route:null,placement:{method:'unresolved',ring:null}});
});
test('烈焰熔炉同一种子静态和动态共用圆环、随机扰动及障碍投影',()=>{
  const B=require('../src/simulation/battle.ts'),S=require('../src/evaluation/stability.ts');
  const fixture=require('../layouts/烈焰熔炉-玩家-严谨挂机-144w.json');
  const {plan,waves:[{order,config}]}=S.prepareTraceReview(fixture,'ordinary',1);
  function replay(pathMode) {
    const samples=[],routes=[];
    const result=B.simulate(plan,order,{...config,pathMode,onEvent:e=>{
      if(e.type==='airborne-placement') {
        assert.equal(e.method,'ring');
        const d=Math.hypot(e.ring[0]-12,e.ring[1]-5);
        assert.ok(d>=7&&d<=9);
        assert.ok(!fixture.barrierCells.includes(B.cellKey(...e.grid)));
        samples.push([e.ring,e.raw,e.grid]);
      }
      if(e.type==='spawn'&&e.id==='sujiangl')routes.push(e.route.length-1);
    }});
    assert.equal(result.pending,0);
    assert.ok(routes.length>0&&routes.every(n=>n>=24&&n<=38));
    assert.equal(samples.length,routes.length);
    return samples;
  }
  assert.deepEqual(replay('static'),replay('dynamic'));
});

test('空降排除传送入口，出口仍可作为落点',()=>{
  const {terrainAirborneRoute}=require('../src/simulation/battle-path-helpers.ts');
  const b=board([[31,41,42,10,32]]);
  const drop=radius=>terrainAirborneRoute(b,layer(b),[],radius,radius,()=>.5).placement;
  assert.deepEqual(drop(3).ring,[1,0]);
  assert.notDeepEqual(drop(3).grid,[1,0]);
  assert.deepEqual(drop(2).grid,[2,0]);
});

test('飞行转生先选最近非传送入口格，再寻路，不能跳到更远的连通区域',()=>{
  const {terrainRebirthRoute}=require('../src/simulation/battle-path-helpers.ts');
  const b=board([[31,10,41,20,42,10,32]]);
  const isolated=terrainRebirthRoute(b,layer(b),[1.9,0]);
  assert.deepEqual(isolated.jostle.target,[1.4,0]);
  // A portal is a valid next waypoint, but not a landing.
  assert.equal(isolated.blocked,false);
  const split=board([[31,10,20,20,10,32]]);
  const blocked=terrainRebirthRoute(split,layer(split),[1.1,0]);
  assert.equal(blocked.blocked,true);
  assert.deepEqual(blocked.point,[1.1,0]);
  assert.equal(blocked.jostle,undefined);
});

test('post-shift route resumes at the fractional point and cannot teleport across a disconnected island',()=>{
  const { routeAfterShift } = require('../src/simulation/battle-path-helpers.ts');
  const floor=layer(board([[31,20,10,10,32]]));
  assert.deepEqual(routeAfterShift(floor,0,0),{route:null,progress:0});
  assert.deepEqual(routeAfterShift(floor,1,0),{route:null,progress:0});
  assert.deepEqual(routeAfterShift(floor,2.25,0),{route:[[2,0],[3,0],[4,0]],progress:.25});
  const returning=routeAfterShift(floor,2.8,0);
  assert.equal(returning.approach,true);
  assert.ok(Math.abs(returning.progress-.8)<1e-12);
});
test('shift retries halve distance and a second hit combines the remaining displacement',()=>{
  const { createShiftMotion } = require('../src/simulation/shift-motion.ts');
  const b=board([[31,10,10,41,20,42,32]]), trials=[];
  const motion=createShiftMotion(b,x=>{trials.push(x);return x<3;});
  const unit={x:1,y:0,bottom:0};
  assert.equal(motion.knockback(unit,0,4),true);
  assert.deepEqual(trials,[5,3,2]);
  assert.equal(motion.advanceShift(unit,unit.shift),false);
  assert.equal(unit.x,1.2);
  assert.equal(motion.knockback(unit,0,.2),true);
  assert.deepEqual(unit.shift,{dx:1000,dy:0,frames:5,reason:'knockback'});
  for(let tick=1;tick<=5;tick++) assert.equal(motion.advanceShift(unit,unit.shift),tick===5);
  assert.equal(unit.x,2.2);
  assert.equal(motion.knockback(unit,0,4),false);
});
