'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {ringCandidates,nearestLanding,perturb,chooseRing,randomPathLength,fallbackIndex}=require('../src/simulation/flash-airborne-geometry.ts');

test('圆环按欧氏距离枚举，允许建筑格，仅过滤无效地形',()=>{
  const r=ringCandidates({width:5,height:5,center:[2,2],minimum:2,maximum:2,isEffective:(x,y)=>x!==0});
  assert.deepEqual(r,[[2,0],[2,4],[4,2]]);
  const diag=ringCandidates({width:5,height:5,center:[2,2],minimum:2,maximum:3,isEffective:()=>true});
  assert.ok(diag.some(p=>p[0]===4&&p[1]===4)); // Euclidean sqrt(8), Manhattan 4
  assert.ok(!diag.some(p=>p[0]===3&&p[1]===3));
});
test('连续扰动两轴独立，拒绝无效随机值',()=>{
  const values=[0,.75];
  assert.deepEqual(perturb([2,3],()=>values.shift()),[1.6,3.2]);
  assert.throws(()=>perturb([0,0],()=>1),/Random sample/);
});
test('最近点用连续距离排序并保留同轴坐标、排除传送阵',()=>{
  const walk=(x,y)=>[[2,2],[3,2],[2,3]].some(p=>p[0]===x&&p[1]===y);
  const result=nearestLanding([2.35,2.1],walk,(x,y)=>x===2&&y===2);
  assert.deepEqual(result,{grid:[3,2],sub:[2.6,2.1]});
  assert.deepEqual(nearestLanding([2.35,2.1],walk,()=>false),{grid:[2,2],sub:[2.35,2.1]});
  assert.deepEqual(nearestLanding([2.35,2.1],walk,(x,y)=>x===2&&y===2||x===3),{grid:[2,3],sub:[2.35,2.6]});
});
test('半径四格为欧氏圆，不以更远候选冒充合法落点',()=>{
  assert.equal(nearestLanding([0,0],(x,y)=>x===3&&y===3,()=>false),null);
  assert.deepEqual(nearestLanding([0,0],(x,y)=>x===4&&y===0,()=>false),{grid:[4,0],sub:[3.6,0]});
  assert.equal(nearestLanding([0,0],()=>false,()=>false),null);
});

test('单出口圆环为空时重选，随机出口落点过于靠近另一出口时拒绝',()=>{
  let draws=0;
  assert.equal(chooseRing({width:3,height:1,exits:[[2,0]],minimum:4,maximum:4,isEffective:()=>true,
    random:()=>{draws++;return 0}}),null);
  assert.equal(draws,3); // first empty ring, random exit, second empty ring
  const samples=[0,0];
  assert.equal(chooseRing({width:5,height:1,exits:[[4,0],[1,0]],minimum:3,maximum:3,isEffective:()=>true,
    random:()=>samples.shift()}),null);
  assert.equal(samples.length,0);
});

test('兜底长度为闭区间整数，固定长度不耗随机数，索引按原版偏移并保留上界',()=>{
  assert.equal(randomPathLength(7,9,()=>.999),9);
  assert.equal(randomPathLength(7,7,()=>{throw Error('unnecessary draw')}),7);
  assert.equal(fallbackIndex(20,8,()=>.5),8);
  assert.equal(fallbackIndex(4,9,()=>0),0);
});

test('等距离落点保持 X 优先枚举顺序，传送阵被排除后继续选择下一格',()=>{
  const walk=(x,y)=>(x===1&&y===2)||(x===2&&y===1)||(x===2&&y===3)||(x===3&&y===2);
  assert.deepEqual(nearestLanding([2,2],walk,()=>false),{grid:[1,2],sub:[1.4,2]});
  assert.deepEqual(nearestLanding([2,2],walk,(x,y)=>x===1&&y===2),{grid:[2,1],sub:[2,1.4]});
});

test('无出口直接返回空落点，不访问地形也不消耗随机数',()=>{
  assert.equal(chooseRing({width:5,height:5,exits:[],minimum:1,maximum:2,
    isEffective:()=>{throw Error('unexpected terrain query')},
    random:()=>{throw Error('unexpected random draw')}}),null);
});
