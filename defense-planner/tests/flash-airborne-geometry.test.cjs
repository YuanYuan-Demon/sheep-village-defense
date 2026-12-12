'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {ringCandidates,nearestLanding,perturb}=require('../scripts/flash-airborne-geometry.cjs');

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
